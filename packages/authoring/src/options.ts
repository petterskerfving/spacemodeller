// Click to add (see "Click to add" in the spec): the places a new item could go, without
// a gesture saying where, each one a place the place intent accepts, and picking one is
// placing there. Placing has one implementation, `place`; this only finds where to ask
// it. Nothing here asks what a thing is: the places come from connectors, the places
// others offer and the behaviours the item carries.

import type {
  ConnectorDef,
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
  connectorsOf,
  isLevel,
  lineSpan,
  middleAsDomainSays,
} from "@space-model/core";
import {
  addresses,
  compatibleKinds,
  connectorPosition,
  isMated,
  placement,
} from "./connectors.js";
import { frameOnLine, rotateY } from "./hosts.js";
import { landingsOf, optionRankOf } from "./landing.js";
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
   * seam or end, or a free connector, rather than a free line or surface's middle.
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

/**
 * The places `item`, a type or a template, could be added in the session's model, best
 * first (decided with the owner 18 Dec 2026, see "Click to add" in the spec): each one a
 * place the place intent lands it at when asked as the option says, each landing once.
 * Looked for where something offers it a place (a set's free slot, a row's seams and
 * ends, a free point connector it mates with) and at the middle of each line or surface
 * it can stand by (a room's floor at the room's middle, a top at its middle), and beside
 * what is in the model, or at the origin of an empty one. Ordered: those that mate with
 * or join what is selected first, then those offered before free middles, then as the
 * behaviours it carries rank them (`LandingRules.optionRank`), then nearest the middle
 * of what is in the model. Pure: the same session and ask give the same list.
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
  // Each probe is a place to ask for, with places nearby to try in turn where it is
  // refused, as the middle of a top where something stands already.
  const probes: { asks: PlaceAsk[]; offered: boolean; on?: EntityId }[] = [
    ...(made ? offeredProbes(made) : []).map((a) => ({
      asks: [a],
      offered: true,
    })),
    ...middleProbes(model, item, yaw).map(({ asks, on }) => ({
      asks,
      offered: false,
      on,
    })),
    { asks: [{ at: besideAll(model, made), yaw }], offered: false },
  ];
  const selected = selectionAround(model, ask.selection ?? []);
  const middle = middleOfModel(model);
  const found: (PlaceOption & { order: readonly number[]; on: string })[] = [];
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
          ))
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
    // A free middle, or the place beside it all, standing on what another free one
    // stands on already, such as the same top, is that one.
    const on = standsOn(after, result.step.created, entity);
    const again =
      !probe.offered && found.some((o) => !o.offered && o.on === on);
    if (same || again) continue;
    const bySelection = touches(after, result.step.created, entity, selected);
    found.push({
      ask: tried.ask,
      label: result.step.label,
      pose,
      preview: result.session,
      entity,
      offered: probe.offered,
      bySelection,
      on,
      order: [
        bySelection ? 0 : 1,
        probe.offered ? 0 : 1,
        ...optionRankOf(after, entity),
        gap(pose.position, middle),
      ],
    });
  }
  return found
    .map((o, i) => ({ o, i }))
    .sort((a, b) => byOrder(a.o.order, b.o.order) || a.i - b.i)
    .map(({ o: { order: _, on: __, ...option } }) => option);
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
 * carried out on a fork and asked for where the item then is, drawn in as a drag is.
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
 * domain says (`middleAsDomainSays`), or the middle of its bounds; up a surface that has
 * no top, at its foot. A line or surface without bounds whose domain names no middle,
 * such as the world's floor, offers none here.
 */
function middleProbes(
  model: Model,
  item: TypeRef,
  yaw: number,
): { asks: PlaceAsk[]; on: EntityId }[] {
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
  // The item's origin asked so that its connector comes to the point.
  const originFor = (point: Vec3, mine: ConnectorDef | undefined): Vec3 => {
    const off = mine ? rotateY(mine.frame.position, yaw) : [0, 0, 0];
    return [point[0] - off[0], point[1] - off[1], point[2] - off[2]];
  };
  const out: { asks: PlaceAsk[]; on: EntityId }[] = [];
  for (const [id] of model.entities) {
    if (!placement(model, id)) continue;
    for (const def of connectorsOf(model, id)) {
      if (!kinds.has(def.kind) || def.snap) continue;
      const mine = kinds.get(def.kind);
      const ref = { entity: id, connector: def.name };
      if (def.line || def.surface) {
        const domain = middleAsDomainSays(model, ref);
        const points = domain ? [domain] : spotsOn(model, def, ref);
        if (points.length > 0)
          out.push({
            asks: points.map((p) => ({ at: originFor(p, mine), yaw })),
            on: id,
          });
        continue;
      }
      for (const at of addresses(def)) {
        const target = at === undefined ? ref : { ...ref, at };
        if (isMated(model, target)) continue;
        const point = connectorPosition(model, target);
        if (point)
          out.push({ asks: [{ at: originFor(point, mine), yaw }], on: id });
      }
    }
  }
  return out;
}

/** A connector that mates at one point: no line, surface, lattice or snap. */
function isPoint(def: ConnectorDef): boolean {
  return !def.line && !def.surface && !def.grid && !def.snap;
}

/**
 * Where to try the item on a bounded line or surface `def` of `ref`, in the world: its
 * middle, then halfway from it to each end and corner, nearest first (chosen while
 * building: the place intent refuses a place on a top where something stands, rather
 * than moving it aside). Up a surface that has no top, at its foot. None on a line or
 * surface without bounds.
 */
function spotsOn(
  model: Model,
  def: ConnectorDef,
  ref: { entity: EntityId; connector: string },
): Vec3[] {
  const line = alongLine(def);
  const span = line && lineSpan(line);
  if (!span) return [];
  const at = (f: number) => span[0] + (span[1] - span[0]) * f;
  let ups: (number | undefined)[] = [undefined];
  if (def.surface) {
    const [low, high] = def.surface.upEnds ?? [-Infinity, Infinity];
    if (Number.isFinite(low) && Number.isFinite(high))
      ups = [0.5, 0.25, 0.75].map((f) => low + (high - low) * f);
    else if (Number.isFinite(low)) ups = [low];
    else if (Number.isFinite(high)) ups = [high];
    else if (!isLevel(def.surface)) ups = [0];
    else return [];
  }
  const tries: { along: number; up: number | undefined; far: number }[] = [];
  for (const [i, f] of [0.5, 0.25, 0.75].entries())
    for (const [j, up] of ups.entries())
      tries.push({ along: at(f), up, far: (i > 0 ? 1 : 0) + (j > 0 ? 1 : 0) });
  return tries
    .sort((a, b) => a.far - b.far)
    .flatMap((t) => {
      const p = frameOnLine(model, ref, t.along, t.up)?.position;
      return p ? [p] : [];
    });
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
