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
  behavioursOn,
  carriersOf,
  connectorDefinition,
  connectorsOf,
  isLevel,
  lineSpan,
  middleAsDomainSays,
  rowOf,
  typeRowOf,
  waysOf,
} from "@space-model/core";
import {
  addresses,
  compatibleKinds,
  connectorPosition,
  isMated,
  placement,
} from "./connectors.js";
import { frameOnLine, normalizeYaw, rotateY, unit } from "./hosts.js";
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
  /**
   * Short notes on why it ranks where it does, such as "by the selection", "offered",
   * "against a line's end" or "chosen by kitchen/from-corner" (see "A domain chooses the
   * first place" under "Click to add" in the spec).
   */
  readonly why: readonly string[];
  /** Whether it stands against an end of the line or surface it is on (see `endsOn`). */
  readonly end: boolean;
}

/** What click to add is given besides the item. */
export interface OptionsAsk {
  /** What is selected: places on it, in it or beside it in its row come first. */
  readonly selection?: readonly EntityId[];
  /** Which way it faces where nothing sets its facing (radians); +z by default. */
  readonly yaw?: number;
  /**
   * The full list: every legal place tried, those the short list leaves out included,
   * such as a bare wall where something better is (decided with the owner 23 Dec 2026).
   */
  readonly all?: boolean;
}

/**
 * Which of the places `options` (every legal place tried, best first) to put first, as
 * the behaviour `type` says with its `params`; undefined where it names none. The hook a
 * behaviour may carry (see `Behaviour.firstPlace`), with what it is asked.
 */
export type FirstPlace<P = unknown> = (
  model: Model,
  options: readonly PlaceOption[],
  params: P,
) => number | undefined;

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
  /** Whether it must then hang on something (`true`) or not (`false`), see `hangs`. */
  readonly hung?: boolean;
  /**
   * The middle of a surface that is not level, such as a bare wall: offered only where
   * nothing better is (the owner, 21 Dec 2026), and never over a part that guides the
   * item but says no usual place for it (see `overNoPlace`).
   */
  readonly bare?: boolean;
  /**
   * Known to leave open what the item needs, such as a hood in a wall row while a stove
   * has none: tried only while nothing better is found.
   */
  readonly lacking?: boolean;
  /**
   * Against an end of a line or upright surface: tried where the item carries a
   * `firstPlace` hook or the full list is asked for, and in the short list only where a
   * hook chooses it (decided with the owner 23 Dec 2026).
   */
  readonly end?: boolean;
}

/** How much worse a place is that leaves open what the item needs, or is a bare wall. */
const LACKING = 2;
const BARE = 1;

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
  // With a hook to choose the first place, every place is tried, so the short list and
  // the full one put the same place first.
  const choosers = made ? choosersOf(made.editor.model, made.id) : [];
  const thorough = ask.all === true || choosers.length > 0;
  const offers = made ? offeredProbes(made) : [];
  const middles = middleProbes(model, item, yaw, thorough);
  // Hung on a wall without ends, whose middle nothing says, as high as it hangs.
  const hanging = hungBeside(model, item, besideAll(model, made), yaw);
  // The better places first, so the rest need not be tried once one is found.
  const probes: Probe[] = [
    ...offers.filter((p) => !p.lacking),
    ...guideProbes(model, item),
    ...middles.filter((p) => !p.bare && !p.end),
    ...offers.filter((p) => p.lacking),
    ...middles.filter((p) => p.bare && !p.end),
    ...hanging,
    // What hangs and may stand as well, such as a wall cabinet on legs, is offered only
    // where it hangs (the owner, 28 Dec 2026, see "Furniture domain: legs" in the spec).
    ...(hangsOrStands(model, item)
      ? []
      : [
          {
            asks: [{ at: besideAll(model, made), yaw }],
            offered: false,
            // On a wall it is only where the floor's point met it: no place for what is
            // offered one as high as it hangs.
            ...(hanging.length > 0 ? { hung: false } : {}),
          },
        ]),
    ...middles.filter((p) => p.end),
  ];
  const selected = selectionAround(
    model,
    (ask.selection ?? []).flatMap((id) => [id, ...carriersOf(model, id)]),
  );
  const middle = middleOfModel(model);
  const found: (PlaceOption & {
    order: readonly number[];
    on: string;
    lastResort: number;
    extra: boolean;
  })[] = [];
  for (const probe of probes) {
    // No better than what is found already, so it would not be listed; tried only where
    // every place is, and then only as an extra: one that never hides a place the short
    // search finds, so the full list holds every place of the short one.
    const extra =
      (probe.lacking === true ||
        (probe.bare === true && selected.size === 0)) &&
      found.some((o) => !o.extra && o.lastResort === 0);
    if (extra && !thorough) continue;
    // What this one is weighed against: an extra against every place found, any other
    // only against those the short search finds too.
    const against = extra ? found : found.filter((o) => !o.extra);
    // Asked where one is found already, it would land there again.
    const [asked] = probe.asks;
    if (
      asked?.at &&
      against.some((o) => samePose(o.pose, asked.at as Vec3, asked.yaw ?? 0))
    )
      continue;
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
          linedUp(
            result.session.editor.model,
            result.step.entity,
            probe.guide,
          )) &&
        !(
          probe.bare &&
          overNoPlace(result.session.editor.model, result.step.entity)
        )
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
    // Over a part where a row's own place, at the row's height, is offered already.
    if (
      probe.guide &&
      against.some(
        (o) =>
          o.offered &&
          linedUp(o.preview.editor.model, o.entity, probe.guide as Guide),
      )
    )
      continue;
    // A free middle, or the place beside it all, standing on what another free one
    // stands on already, such as the same top, is that one; not one against an end.
    const on = standsOn(after, result.step.created, entity);
    const twin = (o: (typeof found)[number]) =>
      samePose(o.pose, pose.position, pose.yaw) ||
      (!probe.offered && !probe.end && !o.offered && !o.end && o.on === on);
    if (against.some(twin)) continue;
    // An extra this one is: it takes that one's place.
    for (let i = found.length - 1; i >= 0; i--)
      if (twin(found[i] as (typeof found)[number])) found.splice(i, 1);
    const bySelection = touches(after, result.step.created, entity, selected);
    const lacking = openNeeds(after, entity).length > 0;
    const hung = hangs(after, result.step.created, entity);
    if (probe.hung !== undefined && probe.hung !== hung) continue;
    const bare = !probe.offered && hung && probe.on === undefined;
    const lastResort =
      (lacking ? LACKING : 0) +
      ((probe.bare || bare) && !bySelection ? BARE : 0);
    found.push({
      ask: tried.ask,
      label: result.step.label,
      pose,
      preview: result.session,
      entity,
      offered: probe.offered,
      bySelection,
      end: probe.end === true,
      why: [
        ...(bySelection ? ["by the selection"] : []),
        ...(probe.offered ? ["offered"] : []),
        ...(probe.end ? ["against a line's end"] : []),
        ...(lacking ? ["leaves open what it needs"] : []),
        ...(lastResort > 0 ? ["only where nothing better"] : []),
      ],
      on,
      lastResort,
      extra,
      order: [
        bySelection ? 0 : 1,
        probe.offered ? 0 : 1,
        ...optionRankOf(after, entity),
        gap(pose.position, middle),
      ],
    });
  }
  const ranked = found
    .map((o, i) => ({ o, i }))
    .sort(
      (a, b) =>
        a.o.lastResort - b.o.lastResort ||
        byOrder(a.o.order, b.o.order) ||
        a.i - b.i,
    )
    .map(({ o }) => o);
  const strip = ({
    order: _,
    on: __,
    lastResort: ___,
    extra: ____,
    ...option
  }: (typeof found)[number]): PlaceOption => option;
  const stripped = new Map(ranked.map((o) => [o, strip(o)]));
  const as = (o: (typeof found)[number]) => stripped.get(o) as PlaceOption;
  const every = ranked.map(as);
  const kept = ranked.filter((o) => !o.extra);
  const best = Math.min(...kept.map((o) => o.lastResort));
  const short = kept.filter((o) => o.lastResort === best && !o.end).map(as);
  const listed = ask.all ? every : short;
  // The first place as the behaviours the item carries choose it, from every place.
  for (const { type, choose } of choosers) {
    const n = choose(model, every);
    const chosen = n === undefined ? undefined : every[n];
    if (!chosen) continue;
    return [
      { ...chosen, why: [`chosen by ${type}`, ...chosen.why] },
      ...listed.filter((o) => o !== chosen),
    ];
  }
  return listed;
}

/**
 * The `firstPlace` hooks of the behaviours `entity` carries in `model`, in the order it
 * carries them, each with its parameters (see "A domain chooses the first place" under
 * "Click to add" in the spec).
 */
function choosersOf(
  model: Model,
  entity: EntityId,
): {
  type: string;
  choose: (m: Model, o: readonly PlaceOption[]) => number | undefined;
}[] {
  return behavioursOn(model, entity).flatMap(({ behaviour, params }) => {
    const hook = behaviour.firstPlace;
    return hook
      ? [
          {
            type: behaviour.type,
            choose: (m: Model, o: readonly PlaceOption[]) => hook(m, o, params),
          },
        ]
      : [];
  });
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
  return a.label === b.label && samePose(a.pose, b.pose.position, b.pose.yaw);
}

/** True where `pose` is at `position`, facing `yaw`. */
function samePose(pose: Frame, position: Vec3, yaw: number): boolean {
  return gap(pose.position, position) < SAME && Math.abs(pose.yaw - yaw) < SAME;
}

/** The item made out of the way on a fork, as the place intent makes it first. */
interface Made {
  readonly editor: Editor;
  readonly id: EntityId;
  /** Its origin's x, past everything in the model. */
  readonly away: number;
}

/** True for a type that hangs in its own row and lines up another way as well. */
export function hangsOrStands(model: Model, item: TypeRef): boolean {
  const type = model.types.get(item);
  return (
    type !== undefined &&
    typeRowOf(type)?.up !== undefined &&
    waysOf(type).length > 1
  );
}

/**
 * `item` made on a fork of the session, past everything in the model, facing `yaw`: as
 * high as it hangs, if it may stand as well, so the places found are those it hangs in.
 */
function madeAway(
  session: Session,
  item: TypeRef,
  yaw: number,
): Made | undefined {
  const editor = session.editor.fork();
  const model = editor.model;
  const make = makerFor(session, editor);
  const away = pastEverything(editor.model);
  const [mine] = hangsOrStands(model, item)
    ? hungBeside(model, item, [0, 0, 0], yaw)
    : [];
  const high = mine?.asks[0]?.at?.[1] ?? 0;
  const transform = { position: [away, high, 0] as Vec3, yaw };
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
function offeredProbes(made: Made): Probe[] {
  const { editor, id, away } = made;
  const out: Probe[] = [];
  const seen = new Set<string>();
  const add = (ask: PlaceAsk & { at: Vec3; yaw: number }, lacking: boolean) => {
    // Several landings can come to one place, such as a seam opened either way.
    const key = [...ask.at, ask.yaw].map((v) => Math.round(v * 1e4)).join();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      asks: [ask],
      offered: true,
      ...(ask.onto ? { on: ask.onto.entity } : {}),
      ...(lacking ? { lacking } : {}),
    });
  };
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
        add(
          {
            at: at.position,
            yaw: at.yaw,
            snap: true,
            ...(landing.target ? { onto: landing.target } : {}),
          },
          openNeeds(fork.model, id).length > 0,
        );
    } else if (landing.pose && !near(landing.pose.position)) {
      add({ at: landing.pose.position, yaw: landing.pose.yaw }, false);
    }
  }
  return out;
}

/**
 * Where to ask for the item at the middle of each line or surface, and on each free point,
 * that a point connector of it (or of an article its template fills, but for one standing
 * on another of its articles, such as a plant on its table) mates with: as its
 * domain says (`middleAsDomainSays`), where a line says things usually go on it, or the
 * middle of its bounds; up a surface that has no top, as high as the item usually hangs
 * (`hangsAt`). A line or surface without bounds whose domain names no middle, such as the
 * world's floor, offers none here.
 */
function middleProbes(
  model: Model,
  item: TypeRef,
  yaw: number,
  ends = false,
): Probe[] {
  const template = model.templates.get(item);
  const own = template
    ? []
    : (model.types.get(item)?.connectors ?? []).filter(isPoint);
  const types = template
    ? template.slots.flatMap((s) => (s.fill && !s.on ? [s.fill] : []))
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
            ...(def.surface && !level ? { bare: true } : {}),
          });
        if (ends && !domain && !level && !rises(def) && !template && mine)
          for (const p of endsOn(model, item, def, ref, mine, facing))
            out.push({
              asks: [{ at: originFor(p, mine, facing), yaw: facing }],
              offered: false,
              on: id,
              end: true,
              ...(def.surface ? { bare: true } : {}),
            });
        continue;
      }
      for (const at of addresses(def)) {
        const target = at === undefined ? ref : { ...ref, at };
        if (isMated(model, target)) continue;
        const point = connectorPosition(model, target);
        if (!point) continue;
        if (template || at !== undefined) {
          out.push({
            asks: [{ at: originFor(point, mine, yaw), yaw }],
            offered: false,
            on: id,
          });
          continue;
        }
        // By each connector of its own that mates there, facing as the point does: a
        // wall cabinet beside a corner one goes on either side of it by its other side.
        const there = placement(model, id)?.yaw ?? 0;
        for (const by of own) {
          if (!compatibleKinds(model, by.kind).has(def.kind)) continue;
          const facing = normalizeYaw(
            there + (def.frame.yaw ?? 0) - (by.frame.yaw ?? 0),
          );
          out.push({
            asks: [
              { at: originFor(point, by, facing), yaw: facing, onto: target },
            ],
            offered: true,
            on: id,
          });
        }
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
      bare: true,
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

/**
 * True where `entity` hangs over a part on the same wall that guides it but says no usual
 * place for it on its guide, such as a stove, which a hood goes over: both mate with one
 * entity, and seen from above their envelopes overlap.
 */
function overNoPlace(model: Model, entity: EntityId): boolean {
  const kinds = new Set(
    connectorsOf(model, entity)
      .filter((d) => d.snap && !d.line)
      .flatMap((d) => [...compatibleKinds(model, d.kind)]),
  );
  if (kinds.size === 0) return false;
  const matesOf = (id: EntityId) =>
    (model.entities.get(id)?.components.mates ?? []).map((m) => m.other.entity);
  const on = new Set(matesOf(entity));
  for (const [id] of model.entities) {
    if (id === entity || !matesOf(id).some((m) => on.has(m))) continue;
    const guides = connectorsOf(model, id).some(
      (d) =>
        d.snap && d.line && kinds.has(d.kind) && d.line.usual === undefined,
    );
    if (guides && overlapFromAbove(model, entity, id)) return true;
  }
  return false;
}

/** True where the envelopes of `a` and `b` overlap, seen from above, along `b`'s axes. */
function overlapFromAbove(model: Model, a: EntityId, b: EntityId): boolean {
  const boxIn = (id: EntityId) => {
    const type = model.entities.get(id)?.components.instanceOf;
    const envelope =
      type === undefined ? undefined : model.types.get(type)?.envelope;
    const at = placement(model, id);
    const from = placement(model, b);
    if (!envelope || !at || !from) return undefined;
    const { size, min = [0, 0, 0] } = envelope;
    const corners = [min[0], min[0] + size[0]].flatMap((x) =>
      [min[2], min[2] + size[2]].map((z) => {
        const p = rotateY([x, 0, z], at.yaw);
        return rotateY(
          [
            at.position[0] + p[0] - from.position[0],
            0,
            at.position[2] + p[2] - from.position[2],
          ],
          -from.yaw,
        );
      }),
    );
    const xs = corners.map((c) => c[0]);
    const zs = corners.map((c) => c[2]);
    return {
      x: [Math.min(...xs), Math.max(...xs)] as const,
      z: [Math.min(...zs), Math.max(...zs)] as const,
    };
  };
  const p = boxIn(a);
  const q = boxIn(b);
  if (!p || !q) return false;
  const over = (m: readonly [number, number], n: readonly [number, number]) =>
    Math.min(m[1], n[1]) - Math.max(m[0], n[0]) > SAME;
  return over(p.x, q.x) && over(p.z, q.z);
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
    const on = upsOn(def.surface, hung);
    if (!on) return [];
    ups = on;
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
 * Where the item's connector `mine` is, facing `facing`, with the item against each end
 * of the bounded line or upright surface `def` of `ref`, in the world: its envelope's side
 * at the end, as high up the surface as its middle is tried (see `spotsOn`). None for a
 * line or surface without both ends, or an item without an envelope.
 */
function endsOn(
  model: Model,
  item: TypeRef,
  def: ConnectorDef,
  ref: ConnectorRef,
  mine: ConnectorDef,
  facing: number,
): Vec3[] {
  const line = alongLine(def);
  const span = line && lineSpan(line);
  const envelope = model.types.get(item)?.envelope;
  if (!span?.every(Number.isFinite) || !envelope) return [];
  const up = def.surface
    ? upsOn(def.surface, hangsAt(model, item, mine))?.[0]
    : undefined;
  if (def.surface && up === undefined) return [];
  const a = frameOnLine(model, ref, 0, up)?.position;
  const b = frameOnLine(model, ref, 1, up)?.position;
  if (!a || !b) return [];
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const dot = (v: Vec3) => v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
  // The envelope along the line, from the item's connector.
  const { size, min = [0, 0, 0] } = envelope;
  const own = dot(rotateY(mine.frame.position, facing));
  const along = [min[0], min[0] + size[0]].flatMap((x) =>
    [min[2], min[2] + size[2]].map(
      (z) => dot(rotateY([x, 0, z], facing)) - own,
    ),
  );
  const lo = Math.min(...along);
  const hi = Math.max(...along);
  if (hi - lo > span[1] - span[0]) return [];
  return [span[0] - lo, span[1] - hi].flatMap((t) => {
    const p = frameOnLine(model, ref, t, up)?.position;
    return p ? [p] : [];
  });
}

/**
 * How far up a surface `surface` the item is tried, best first, as it hangs (`hung`, see
 * `hangsAt`); undefined for a level surface without bounds up it.
 */
function upsOn(
  surface: NonNullable<ConnectorDef["surface"]>,
  hung: { up: number; own: boolean } | undefined,
): number[] | undefined {
  const [low, high] = surface.upEnds ?? [-Infinity, Infinity];
  if (Number.isFinite(low) && Number.isFinite(high))
    return [0.5, 0.25, 0.75].map((f) => low + (high - low) * f);
  if (Number.isFinite(low)) return [low + (hung?.up ?? 0)];
  if (Number.isFinite(high)) return [high];
  if (!isLevel(surface)) return [hung?.up ?? 0];
  return undefined;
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
