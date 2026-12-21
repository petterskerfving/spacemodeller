// Click to add (see "Click to add" in the spec): the places a new item could go, without
// a gesture saying where, each one a place the place intent accepts, and picking one is
// placing there. Placing has one implementation, `place`; this only finds where to ask
// it. Nothing here asks what a thing is: the places come from connectors, the places
// others offer and the behaviours the item carries.

import type {
  ConnectorDef,
  ConnectorRef,
  Editor,
  EntityId,
  Frame,
  Model,
  TypeRef,
  Vec3,
  Violation,
} from "@space-model/core";
import {
  alongLine,
  connectorDefinition,
  connectorsOf,
  isLevel,
  lineSpan,
  middleAsDomainSays,
  rowOf,
} from "@space-model/core";
import {
  addresses,
  compatibleKinds,
  connectorPosition,
  isMated,
  placement,
} from "./connectors.js";
import { frameOnLine, rotateY, unit } from "./hosts.js";
import { landingsOf, openNeeds, optionRankOf } from "./landing.js";
import { type PlaceAsk, place } from "./place.js";
import { type ActionResult, makerFor, type Session } from "./session.js";
import { fillTemplate } from "./templates.js";

/** One place a new item could go: asked for as `ask`, it lands at `pose`. */
export interface PlaceOption {
  /** What to ask the place intent: picking the option is `place(session, item, ask)`. */
  readonly ask: PlaceAsk;
  /** The step's name, as the landing names where it goes ("Add Chair 3 to Dining set 1"). */
  readonly label: string;
  /** Where the new item stands once added, in the world. */
  readonly pose: Frame;
  /** The session once it is added there, for a client to draw it as a ghost. */
  readonly preview: Session;
  /** The new item's id in `preview`. */
  readonly entity: EntityId;
  /**
   * Whether the place is one something offers it, such as a set's free slot, a row's
   * seam or end, a free connector, or over a part that guides it, rather than a free
   * line or surface's middle.
   */
  readonly offered: boolean;
  /** Whether it mates with, or joins, what is selected (see `OptionsAsk.selection`). */
  readonly bySelection: boolean;
}

/** What click to add is given besides the item. */
export interface OptionsAsk {
  /** What is selected: places on it, in it or beside it in its row come first. */
  readonly selection?: readonly EntityId[];
  /** Which way it faces where nothing sets its facing (radians); +z by default. */
  readonly yaw?: number;
}

/** How far apart two options must land to count as two (metres, radians). */
const SAME = 1e-3;

/** A place to ask for, with places nearby to try in turn where it is refused. */
interface Probe {
  readonly asks: readonly PlaceAsk[];
  readonly offered: boolean;
  /** What it must then mate with: whose line, surface or point it is. */
  readonly on?: EntityId;
  /** The guide it must then be lined up by. */
  readonly guide?: Guide;
  /** Whether it must then hang on something (see `hangs`). */
  readonly hung?: boolean;
  /**
   * Offered only where nothing better is (the owner, 21 Dec 2026): 1 for the middle of a
   * surface that is not level, such as a bare wall. A place where the item lacks what it
   * needs, such as a hood in a wall row while a stove has none, comes after those too.
   */
  readonly lastResort?: 1;
  /** Beside what is in the model, on the floor: no place for what then hangs. */
  readonly beside?: boolean;
}

/** A guide of the model's that lines up the item's own guide point `own`. */
interface Guide {
  readonly line: ConnectorRef;
  readonly own: string;
  readonly at: Vec3;
}

/**
 * The places `item`, a type or a template, could be added in the session's model, best
 * first (decided with the owner 18 Dec 2026, see "Click to add" in the spec): each one a
 * place the place intent lands it at when asked as the option says, each landing once.
 * Looked for where something offers it a place (a set's free slot, a row's seams and
 * ends, a free point connector it mates with) and at the middle of each line or surface
 * it can stand by (a room's floor at the room's middle, a top at its middle), and beside
 * what is in the model, or at the origin of an empty one; and over each part that guides
 * it, where the guide says it usually goes. Ordered: those that mate with or join what
 * is selected first, then those offered before free middles, then as the behaviours it
 * carries rank them (`LandingRules.optionRank`), then nearest the middle of what is in
 * the model. A bare wall's middle is listed only where nothing better is, and a place
 * that leaves open what the item needs, such as a hood in a wall row while a stove has
 * none, only where no other is. Pure: the same session and ask give the same list.
 */
export function addOptions(
  session: Session,
  item: TypeRef,
  ask: OptionsAsk = {},
): PlaceOption[] {
  const model = session.editor.model;
  if (!model.templates.has(item) && !model.types.has(item)) return [];
  const yaw = ask.yaw ?? 0;
  const made = madeAway(session, item, yaw);
  const probes: Probe[] = [
    ...(made ? offeredProbes(made) : []).map((a) => ({
      asks: [a],
      offered: true,
    })),
    ...guideProbes(model, item),
    ...middleProbes(model, item, yaw),
    // Hung on a wall without ends, whose middle nothing says, as high as it hangs.
    ...hungBeside(model, item, besideAll(model, made), yaw),
    {
      asks: [{ at: besideAll(model, made), yaw }],
      offered: false,
      beside: true,
    },
  ];
  const selected = selectionAround(model, ask.selection ?? []);
  const middle = middleOfModel(model);
  const found: (PlaceOption & {
    order: readonly number[];
    on: string;
    lastResort: number;
  })[] = [];
  for (const probe of probes) {
    let tried: { ask: PlaceAsk; result: ActionResult } | undefined;
    for (const a of probe.asks) {
      const result = place(session, item, a);
      // On a line, surface or point, only where it then mates with what offers it.
      if (
        result.ok &&
        (probe.on === undefined ||
          touches(
            result.session.editor.model,
            result.step.created,
            result.step.entity,
            new Set([probe.on]),
          )) &&
        (probe.guide === undefined ||
          linedUp(result.session.editor.model, result.step.entity, probe.guide))
      ) {
        tried = { ask: a, result };
        break;
      }
    }
    if (!tried?.result.ok) continue;
    const { result } = tried;
    const after = result.session.editor.model;
    const entity = result.step.entity;
    const pose = placement(after, entity);
    if (!pose) continue;
    const same = found.find(
      (o) =>
        gap(o.pose.position, pose.position) < SAME &&
        Math.abs(o.pose.yaw - pose.yaw) < SAME,
    );
    // Over a part where a row's own place, at the row's height, is offered already.
    if (
      probe.guide &&
      found.some(
        (o) =>
          o.offered &&
          linedUp(o.preview.editor.model, o.entity, probe.guide as Guide),
      )
    )
      continue;
    // A free middle, or the place beside it all, standing on what another free one
    // stands on already, such as the same top, is that one.
    const on = standsOn(after, result.step.created, entity);
    const again =
      !probe.offered && found.some((o) => !o.offered && o.on === on);
    if (same || again) continue;
    const bySelection = touches(after, result.step.created, entity, selected);
    const lacking = openNeeds(after, entity).length > 0;
    // Beside it all, but on a wall, is only where the floor's point met it, whose own
    // middle is offered.
    const hung = hangs(after, result.step.created, entity);
    if (probe.beside ? hung : probe.hung && !hung) continue;
    const lastResort = lacking ? 2 : bySelection ? 0 : (probe.lastResort ?? 0);
    found.push({
      ask: tried.ask,
      label: result.step.label,
      pose,
      preview: result.session,
      entity,
      offered: probe.offered,
      bySelection,
      on,
      lastResort,
      order: [
        bySelection ? 0 : 1,
        probe.offered ? 0 : 1,
        ...optionRankOf(after, entity),
        gap(pose.position, middle),
      ],
    });
  }
  const best = Math.min(...found.map((o) => o.lastResort));
  return found
    .filter((o) => o.lastResort === best)
    .map((o, i) => ({ o, i }))
    .sort((a, b) => byOrder(a.o.order, b.o.order) || a.i - b.i)
    .map(({ o: { order: _, on: __, lastResort: ___, ...option } }) => option);
}

/**
 * Picks option `n` (counted from 1) of `addOptions(session, item, ask)`, worked out again
 * on the session as it is, and places it there: `place` asked as the option says. With
 * `offered`, the list it was picked from, the pick is refused as `options-changed`
 * where the model changed so that option `n` is no longer the same place (decided with
 * the owner 18 Dec 2026); refused as `no-such-option` where there is no option `n`.
 */
export function pickOption(
  session: Session,
  item: TypeRef,
  n: number,
  ask: OptionsAsk = {},
  offered?: readonly PlaceOption[],
): ActionResult {
  const options = addOptions(session, item, ask);
  const option = options[n - 1];
  if (!Number.isInteger(n) || n < 1 || !option)
    return refusal(
      "no-such-option",
      `there is no option ${n}: ${options.length} on offer`,
    );
  const before = offered?.[n - 1];
  if (offered && (!before || !samePlace(before, option)))
    return refusal(
      "options-changed",
      `the model changed since the options were listed: option ${n} is now ${option.label}; list them again`,
    );
  return place(session, item, option.ask);
}

/** True when `a` and `b` land the item at the same place, named the same. */
export function samePlace(a: PlaceOption, b: PlaceOption): boolean {
  return (
    a.label === b.label &&
    gap(a.pose.position, b.pose.position) < SAME &&
    Math.abs(a.pose.yaw - b.pose.yaw) < SAME
  );
}

/** The item made out of the way on a fork, as the place intent makes it first. */
interface Made {
  readonly editor: Editor;
  readonly id: EntityId;
  /** Its origin's x, past everything in the model. */
  readonly away: number;
}

/** `item` made on a fork of the session, past everything in the model, facing `yaw`. */
function madeAway(
  session: Session,
  item: TypeRef,
  yaw: number,
): Made | undefined {
  const editor = session.editor.fork();
  const make = makerFor(session, editor);
  const away = pastEverything(editor.model);
  const transform = { position: [away, 0, 0] as Vec3, yaw };
  if (editor.model.templates.has(item)) {
    const made = fillTemplate(editor, make, [], [], item, { transform });
    return typeof made === "string" ? { editor, id: made, away } : undefined;
  }
  const part = make.part(item, { transform });
  return editor.dispatch(part).ok ? { editor, id: part.id, away } : undefined;
}

/**
 * Where to ask for the places something offers the item, as the landing finds them for
 * one made out of the way: a set's free slot, a row's seam or end, a free point. Each is
 * carried out on a fork and asked for where the item then is, drawn in as a drag is. A
 * place anywhere on a line or surface is none of these: it is only where the item, made
 * out of the way, is nearest to it, such as the end of a wall. Its middle is asked for
 * instead (see `middleProbes`).
 */
function offeredProbes(made: Made): PlaceAsk[] {
  const { editor, id, away } = made;
  const out: PlaceAsk[] = [];
  // A place out of the way, as one standing where it was made, is no place to offer.
  const near = (p: Vec3) => Math.abs(p[0] - away) < away / 2;
  for (const landing of landingsOf(editor.model, id, [0, 0, 0], {
    made: true,
    everywhere: true,
  })) {
    const target =
      landing.target && connectorDefinition(editor.model, landing.target);
    if (target?.line || target?.surface) continue;
    if (landing.carry) {
      const fork = editor.fork();
      if (!landing.carry(fork).ok) continue;
      const at = placement(fork.model, id);
      if (at && !near(at.position))
        out.push({
          at: at.position,
          yaw: at.yaw,
          snap: true,
          ...(landing.target ? { onto: landing.target } : {}),
        });
    } else if (landing.pose && !near(landing.pose.position)) {
      out.push({ at: landing.pose.position, yaw: landing.pose.yaw });
    }
  }
  return out;
}

/**
 * Where to ask for the item at the middle of each line or surface, and on each free point,
 * that a point connector of it (or of an article its template fills) mates with: as its
 * domain says (`middleAsDomainSays`), where a line says things usually go on it, or the
 * middle of its bounds; up a surface that has no top, as high as the item usually hangs
 * (`hangsAt`). A line or surface without bounds whose domain names no middle, such as the
 * world's floor, offers none here.
 */
function middleProbes(model: Model, item: TypeRef, yaw: number): Probe[] {
  const template = model.templates.get(item);
  const own = template
    ? []
    : (model.types.get(item)?.connectors ?? []).filter(isPoint);
  const types = template
    ? template.slots.flatMap((s) => (s.fill === undefined ? [] : [s.fill]))
    : [item];
  const kinds = new Map<string, ConnectorDef | undefined>();
  for (const type of types)
    for (const def of model.types.get(type)?.connectors ?? [])
      if (isPoint(def))
        for (const k of compatibleKinds(model, def.kind))
          if (!kinds.has(k))
            kinds.set(
              k,
              own.find((o) => o.name === def.name),
            );
  const out: Probe[] = [];
  for (const [id] of model.entities) {
    if (!placement(model, id)) continue;
    for (const def of connectorsOf(model, id)) {
      if (!kinds.has(def.kind) || def.snap) continue;
      const mine = kinds.get(def.kind);
      const ref = { entity: id, connector: def.name };
      if (def.line || def.surface) {
        const domain = middleAsDomainSays(model, ref);
        const points = domain
          ? [domain]
          : spotsOn(model, def, ref, mine && hangsAt(model, item, mine));
        // What it stands on sets its facing, but for a level surface.
        const level = def.surface !== undefined && isLevel(def.surface);
        const facing =
          level || !mine ? yaw : (facingAt(model, ref, mine) ?? yaw);
        if (points.length > 0)
          out.push({
            asks: points.map((p) => ({
              at: originFor(p, mine, facing),
              yaw: facing,
            })),
            offered: false,
            on: id,
            ...(def.surface && !level ? { lastResort: 1 as const } : {}),
          });
        continue;
      }
      for (const at of addresses(def)) {
        const target = at === undefined ? ref : { ...ref, at };
        if (isMated(model, target)) continue;
        const point = connectorPosition(model, target);
        if (point)
          out.push({
            asks: [{ at: originFor(point, mine, yaw), yaw }],
            offered: false,
            on: id,
          });
      }
    }
  }
  return out;
}

/** Where the item's origin is, facing `yaw`, with its connector `mine` at `point`. */
function originFor(
  point: Vec3,
  mine: ConnectorDef | undefined,
  yaw: number,
): Vec3 {
  const off = mine ? rotateY(mine.frame.position, yaw) : [0, 0, 0];
  return [point[0] - off[0], point[1] - off[1], point[2] - off[2]];
}

/** How the item faces with its connector `mine` mated on the line or surface `ref`. */
function facingAt(
  model: Model,
  ref: ConnectorRef,
  mine: ConnectorDef,
): number | undefined {
  const at = frameOnLine(model, ref, 0);
  return at && at.yaw - (mine.frame.yaw ?? 0);
}

/**
 * How far up what it hangs on the item's connector `mine` goes where nothing else says:
 * as its row says for its back (`RunConnectors.up`), such as the top line of a row of
 * wall cabinets; else as high as leaves the item standing on the foot of it, never below.
 */
function hangsAt(
  model: Model,
  item: TypeRef,
  mine: ConnectorDef,
): { up: number; own: boolean } {
  const row = rowOf(model, item);
  if (row?.back === mine.name && row.up !== undefined)
    return { up: row.up, own: true };
  const low = model.types.get(item)?.envelope?.min?.[1] ?? 0;
  return { up: Math.max(0, mine.frame.position[1] - low), own: false };
}

/**
 * Over each part of the model that guides the item and says where on its guide things
 * usually go (`ConnectorLine.usual`): the item with its own guide point there, such as a
 * wall cabinet centred over a base section, 55 cm over its worktop (the owner, 21 Dec
 * 2026). Offered only where it then hangs lined up by that guide.
 */
function guideProbes(model: Model, item: TypeRef): Probe[] {
  const points = (model.types.get(item)?.connectors ?? []).filter(
    (d) => d.snap && !d.line && !d.surface && !d.grid,
  );
  const out: Probe[] = [];
  for (const own of points) {
    const kinds = compatibleKinds(model, own.kind);
    for (const [id] of model.entities) {
      if (!placement(model, id)) continue;
      for (const def of connectorsOf(model, id)) {
        const usual = def.snap ? def.line?.usual : undefined;
        if (usual === undefined || !kinds.has(def.kind)) continue;
        const line = { entity: id, connector: def.name };
        const at = frameOnLine(model, line, usual);
        if (!at) continue;
        const yaw = at.yaw - (own.frame.yaw ?? 0);
        out.push({
          asks: [{ at: originFor(at.position, own, yaw), yaw }],
          offered: true,
          guide: { line, own: own.name, at: at.position },
        });
      }
    }
  }
  return out;
}

/**
 * The item beside what is in the model (`at`), as high as its row says it hangs (see
 * `hangsAt`): on a wall without ends, as before its room is closed, which has no middle.
 */
function hungBeside(
  model: Model,
  item: TypeRef,
  at: Vec3,
  yaw: number,
): Probe[] {
  const back = rowOf(model, item)?.back;
  const mine = model.types
    .get(item)
    ?.connectors?.find((c) => c.name === back && isPoint(c));
  const hung = mine && hangsAt(model, item, mine);
  if (!mine || !hung?.own) return [];
  const up = hung.up - mine.frame.position[1];
  return [
    {
      asks: [{ at: [at[0], at[1] + up, at[2]], yaw }],
      offered: false,
      hung: true,
      lastResort: 1,
    },
  ];
}

/**
 * True where `entity` hangs with its guide point on `guide`'s line, at any height, as
 * the row beside it may set that; where it was moved off it, as by a neighbour in the
 * way, or it hangs on nothing, it is no place over that part.
 */
function linedUp(model: Model, entity: EntityId, guide: Guide): boolean {
  const own = connectorPosition(model, { entity, connector: guide.own });
  const def = connectorDefinition(model, guide.line);
  const at = placement(model, guide.line.entity);
  if (!own || !def?.line || !at || openNeeds(model, entity).length > 0)
    return false;
  const d = unit(rotateY(def.line.direction, at.yaw));
  const g = guide.at;
  const off: Vec3 = [own[0] - g[0], own[1] - g[1], own[2] - g[2]];
  const along = off[0] * d[0] + off[1] * d[1] + off[2] * d[2];
  return gap(off, [along * d[0], along * d[1], along * d[2]]) < SAME;
}

/** True for a line straight up, such as the edge where two walls meet. */
function rises(def: ConnectorDef | undefined): boolean {
  return def?.line !== undefined && unit(def.line.direction)[1] > 1 - 1e-9;
}

/**
 * True when what was added mates outside itself with a surface that is not level, such
 * as a wall, or a line straight up.
 */
function hangs(
  model: Model,
  created: readonly EntityId[],
  entity: EntityId,
): boolean {
  const own = new Set([entity, ...created]);
  return [...own].some((id) =>
    (model.entities.get(id)?.components.mates ?? []).some((m) => {
      if (own.has(m.other.entity)) return false;
      const on = connectorDefinition(model, m.other);
      return on?.surface ? !isLevel(on.surface) : rises(on);
    }),
  );
}

/** A connector that mates at one point: no line, surface, lattice or snap. */
function isPoint(def: ConnectorDef): boolean {
  return !def.line && !def.surface && !def.grid && !def.snap;
}

/**
 * Where to try the item on a bounded line or surface `def` of `ref`, in the world: its
 * middle, then halfway from it to each end and corner, nearest first (chosen while
 * building: the place intent refuses a place on a top where something stands, rather
 * than moving it aside). A line that says where things usually go on it is tried there
 * first. Up a surface that has no top, or a line without bounds that rises, it is where
 * the item hangs (`hung`, see `hangsAt`), on a line only where its own row says so. None
 * on any other line or surface without bounds.
 */
function spotsOn(
  model: Model,
  def: ConnectorDef,
  ref: ConnectorRef,
  hung: { up: number; own: boolean } | undefined,
): Vec3[] {
  const line = alongLine(def);
  const span = line && lineSpan(line);
  const point = (along: number) => {
    const p = frameOnLine(model, ref, along)?.position;
    return p ? [p] : [];
  };
  const usual = def.line?.usual;
  if (!span?.every(Number.isFinite)) {
    if (usual !== undefined) return point(usual);
    return rises(def) && hung?.own ? point(hung.up) : [];
  }
  const at = (f: number) => span[0] + (span[1] - span[0]) * f;
  let ups: (number | undefined)[] = [undefined];
  if (def.surface) {
    const [low, high] = def.surface.upEnds ?? [-Infinity, Infinity];
    if (Number.isFinite(low) && Number.isFinite(high))
      ups = [0.5, 0.25, 0.75].map((f) => low + (high - low) * f);
    else if (Number.isFinite(low)) ups = [low + (hung?.up ?? 0)];
    else if (Number.isFinite(high)) ups = [high];
    else if (!isLevel(def.surface)) ups = [hung?.up ?? 0];
    else return [];
  }
  const tries: { along: number; up: number | undefined; far: number }[] = [];
  for (const [i, f] of [0.5, 0.25, 0.75].entries())
    for (const [j, up] of ups.entries())
      tries.push({ along: at(f), up, far: (i > 0 ? 1 : 0) + (j > 0 ? 1 : 0) });
  return [
    ...(usual === undefined ? [] : point(usual)),
    ...tries
      .sort((a, b) => a.far - b.far)
      .flatMap((t) => {
        const p = frameOnLine(model, ref, t.along, t.up)?.position;
        return p ? [p] : [];
      }),
  ];
}

/**
 * Beside what is in the model, on the floor: half a metre past the furthest part along
 * x, the item's nearest side then, level with the middle of the parts across; the origin
 * when nothing is placed.
 */
function besideAll(model: Model, made: Made | undefined): Vec3 {
  const box = boxOf(model, [...model.entities.keys()]);
  if (!box) return [0, 0, 0];
  const own = made && boxOf(made.editor.model, partsOfMade(made));
  const reach = own ? made.away - own.min[0] : 0;
  return [box.max[0] + 0.5 + reach, 0, (box.min[2] + box.max[2]) / 2];
}

/** The parts of the made item: itself and its members, at any depth. */
function partsOfMade(made: Made): EntityId[] {
  return [...selectionAround(made.editor.model, [made.id])];
}

/** The box round the envelopes of `ids` that are placed, in the world, seen from above. */
function boxOf(
  model: Model,
  ids: readonly EntityId[],
): { min: Vec3; max: Vec3 } | undefined {
  let box: { min: Vec3; max: Vec3 } | undefined;
  for (const id of ids) {
    const type = model.entities.get(id)?.components.instanceOf;
    const envelope =
      type === undefined ? undefined : model.types.get(type)?.envelope;
    const at = envelope && placement(model, id);
    if (!envelope || !at) continue;
    const min = envelope.min ?? [0, 0, 0];
    for (const x of [min[0], min[0] + envelope.size[0]])
      for (const z of [min[2], min[2] + envelope.size[2]]) {
        const r = rotateY([x, 0, z], at.yaw);
        const p: Vec3 = [at.position[0] + r[0], 0, at.position[2] + r[2]];
        box = box
          ? {
              min: [Math.min(box.min[0], p[0]), 0, Math.min(box.min[2], p[2])],
              max: [Math.max(box.max[0], p[0]), 0, Math.max(box.max[2], p[2])],
            }
          : { min: p, max: p };
      }
  }
  return box;
}

/** The middle of where the parts of `model` are; the origin with none. */
function middleOfModel(model: Model): Vec3 {
  const at = partPositions(model);
  if (at.length === 0) return [0, 0, 0];
  const sum = at.reduce(
    (s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]] as Vec3,
    [0, 0, 0] as Vec3,
  );
  return [sum[0] / at.length, sum[1] / at.length, sum[2] / at.length];
}

/** Where each placed part of a type with an envelope is, in the world. */
function partPositions(model: Model): Vec3[] {
  const out: Vec3[] = [];
  for (const [id, e] of model.entities) {
    const type = e.components.instanceOf;
    if (type === undefined || !model.types.get(type)?.envelope) continue;
    const at = placement(model, id);
    if (at) out.push(at.position);
  }
  return out;
}

/** An x past everything placed in `model` (metres), by a margin: out of the way. */
function pastEverything(model: Model): number {
  let x = 0;
  for (const [id] of model.entities) {
    const at = placement(model, id);
    if (at) x = Math.max(x, Math.abs(at.position[0]));
  }
  return x + 1000;
}

/** The selected entities and everything in them. */
function selectionAround(
  model: Model,
  selection: readonly EntityId[],
): ReadonlySet<EntityId> {
  const out = new Set<EntityId>();
  const visit = (id: EntityId) => {
    if (out.has(id) || !model.entities.has(id)) return;
    out.add(id);
    for (const m of model.entities.get(id)?.components.members ?? []) visit(m);
  };
  for (const id of selection) visit(id);
  return out;
}

/**
 * True when what was added (`created`, its group `entity`) mates with something in
 * `selected`, or is put in a group that is: on a selected table's top, in a selected
 * set's slot, beside a selected section in its row.
 */
function touches(
  model: Model,
  created: readonly EntityId[],
  entity: EntityId,
  selected: ReadonlySet<EntityId>,
): boolean {
  if (selected.size === 0) return false;
  for (const id of new Set([entity, ...created])) {
    const e = model.entities.get(id);
    if (!e) continue;
    if ((e.components.mates ?? []).some((m) => selected.has(m.other.entity)))
      return true;
    const seen = new Set<EntityId>();
    for (
      let at = e.components.parent;
      at !== undefined && !seen.has(at);
      at = model.entities.get(at)?.components.parent
    ) {
      if (selected.has(at)) return true;
      seen.add(at);
    }
  }
  return false;
}

/** What the parts added (`created`, its group `entity`) mate with outside them, as a key. */
function standsOn(
  model: Model,
  created: readonly EntityId[],
  entity: EntityId,
): string {
  const own = new Set([entity, ...created]);
  const out = new Set<string>();
  for (const id of own)
    for (const m of model.entities.get(id)?.components.mates ?? [])
      if (!own.has(m.other.entity))
        out.add(`${m.other.entity}/${m.other.connector}`);
  return [...out].sort().join(" ");
}

function byOrder(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? Number.NEGATIVE_INFINITY;
    const y = b[i] ?? Number.NEGATIVE_INFINITY;
    if (x !== y) return x - y;
  }
  return 0;
}

function gap(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function refusal(
  code: string,
  message: string,
): { ok: false; violations: readonly Violation[] } {
  return { ok: false, violations: [{ code, message }] };
}
