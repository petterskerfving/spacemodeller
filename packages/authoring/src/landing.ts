// Where a moved thing lands (see "One move for everything, by its connectors and
// behaviours" in the spec): the place nearest to where the move asks for, at any distance,
// where all of its required connectors mate at once. What moves is the thing with
// everything in it, such as a shelf with its pins. Generic: it reads only connectors,
// their kinds and `required`, never what the thing is.

import {
  alongLine,
  behavioursOn,
  COVERS_HOLE,
  type Command,
  type ConnectorDef,
  type ConnectorRef,
  connectorDefinition,
  connectorsOf,
  covers,
  type Editor,
  type EntityId,
  groundAt,
  hasRoom,
  isLevel,
  lineSpan,
  type Model,
  makeGroundAt,
  obstacleOnTheWay,
  obstacleRefusal,
  obstacleShift,
  type Transform,
  type Vec3,
  type Violation,
  waysOfPart,
} from "@space-model/core";
import { type Commands, heldBy, moveOn } from "./assembly.js";
import {
  addresses,
  compatibleKinds,
  connectorPosition,
  isMated,
  placement,
} from "./connectors.js";
import { pinOn, regroundOn } from "./ground.js";
import {
  type Frame,
  frameOf,
  frameOnLine,
  HELD_NO_ROOM,
  normalizeYaw,
  partFor,
  worldOf,
} from "./hosts.js";
import { nearestAlong, nearestUp } from "./lines.js";
import { fitOn, partsOf } from "./references.js";
import { whatMoves } from "./release.js";
import { type ActionResult, act, type Session } from "./session.js";
import { parentOnTop } from "./tops.js";
import { refusalFor, wayTo } from "./way.js";

/**
 * One place the moving thing could land, and how far off it is: where a required
 * connector of it could mate, or a place something in the model offers it (see
 * `PlaceOffers`), such as a slot of a set.
 */
export interface Landing {
  /** The part of the moving thing whose connector mates there, such as a shelf's pin. */
  readonly part: EntityId;
  /** That part's connector; none for a place offered that mates nothing. */
  readonly connector?: string;
  /** What it mates with: a line, a surface, or a point (one point of a lattice). */
  readonly target?: ConnectorRef;
  /** On a line or surface, where along it. */
  readonly along?: number;
  /** On a surface, how far up it. */
  readonly up?: number;
  /**
   * On a point, where the moving thing would be in the world: moved, and on a point of
   * its own turned to face as the point does, as a corner part into a room's corner; on
   * a lattice's point not turned.
   */
  readonly pose?: Frame;
  /** From where the move asks its middle to be (metres): see `landingsOf`. */
  readonly distance: number;
  /**
   * Among landings as far off, which first: compared number by number, lowest first,
   * after those with none. Set by a behaviour's landing rules (see `LandingRules`).
   */
  readonly rank?: readonly number[];
  /**
   * How to land here, where a behaviour the thing carries says (see `LandingRules`):
   * the commands, sent to `editor`, that let go of its mates and mate it here, such as
   * taking a section out of its row and into a seam of another. Without it the landing
   * lets go of every mate it has with the rest and mates `connector` with `target`.
   * It may name the step, such as "Move Chair 1 to Dining set 2".
   */
  readonly carry?: (editor: Editor) => Carried;
  /**
   * Whether `carry` moves everything that moves with the thing (`LandingAsk.with`), such
   * as a whole row slid along its wall, rather than the thing alone. Only such landings
   * are tried when more than the thing is selected.
   */
  readonly movesAll?: boolean;
  /**
   * Whether it is along the line or surface the thing stands on already, as a place in its
   * row is. Refused there because what it holds has no room (`HELD_NO_ROOM`), it stays
   * where it was rather than go somewhere further off, such as the wall across the room
   * (decided with the owner 21 Dec 2026).
   */
  readonly ownLine?: boolean;
  /**
   * Whether `carry` turns it as asked (`LandingAsk.turn`), about its origin as the move
   * does, such as a row on the floor turned where it stands; without it a turn passes
   * over a landing that `carry` carries out (`not-turnable`).
   */
  readonly turns?: boolean;
}

/** Commands that carry out a landing, perhaps with a name for the step. */
export type Carried =
  | { ok: true; commands: Command[]; label?: string }
  | { ok: false; violations: readonly Violation[] };

/**
 * What one that offers places did once a thing landed (see `PlaceOffers.after`): its
 * commands and, where it changed something worth naming in the step, a note such as
 * "out of Dining set 1"; or why the landing is refused.
 */
export type Kept =
  | { ok: true; commands: Command[]; note?: string }
  | { ok: false; violations: readonly Violation[] };

/** How the move is asked for: by a drag, which snaps into places near it, or not. */
export interface LandingAsk {
  /** Whether places near where it is asked to go draw it in, as slots do while dragging. */
  readonly snap?: boolean;
  /**
   * The rest of what is selected, moving with it as one thing (decided with the owner 17
   * Dec 2026, see the twelfth slice of "One move for everything"), such as the other
   * parts of a whole row. It lands only where a behaviour offers a landing that moves all
   * of it (`Landing.movesAll`); so far only a row's do, for a whole row.
   */
  readonly with?: readonly EntityId[];
  /**
   * How far to turn it as it moves (radians, anticlockwise seen from above), about its
   * origin as the authoring `turn` does: the turn and the move are made together and
   * judged once, so a turn that would meet something only before the move is not refused
   * (decided with the owner 17 Dec 2026, for `sm move --yaw`). It is kept only where the
   * thing keeps its facing: moved as asked, standing on a level surface, or as a set by
   * an article's place; a place that sets its facing, such as a line on a wall, or one a
   * behaviour carries out, such as a row's, is passed over (`not-turnable`).
   */
  readonly turn?: number;
  /**
   * Whether it was just made where it is asked to go, by the place intent: a landing
   * that leaves it where it is, mated there, is then taken rather than refused as
   * `in-place` (18 Dec 2026, see "The place intent" in the spec).
   */
  readonly made?: boolean;
  /**
   * The connector it is asked to mate with: where the landing offers places mating
   * with it, such as a row's seam beside a section, only those are tried (decided with
   * the owner 18 Dec 2026, so click to add can ask for a seam, see "Click to add" in
   * the spec); where it offers none, every place is.
   */
  readonly onto?: ConnectorRef;
  /**
   * The connector the pointer is on, by the place intent's ray: only a preference, unless
   * a behaviour of the thing says it stays where it is aimed (`LandingRules.staysWhereAimed`).
   */
  readonly aimed?: ConnectorRef;
  /**
   * Whether every place offered is listed, however far from where it is asked to go,
   * such as each free slot of every set (18 Dec 2026, for click to add's options, see
   * "Click to add" in the spec); a drag draws in only those near it.
   */
  readonly everywhere?: boolean;
}

/** True where a part standing on `target` can face any way: a level surface. */
function turnsOn(model: Model, target: ConnectorRef): boolean {
  const def = connectorDefinition(model, target);
  return def?.surface !== undefined && isLevel(def.surface);
}

/** `entity` and everything in it, with `others` and everything in them. */
function movingWith(
  model: Model,
  entity: EntityId,
  others: readonly EntityId[] = [],
): Set<EntityId> {
  const out = partsOf(model, entity);
  for (const other of others)
    for (const part of partsOf(model, other)) out.add(part);
  return out;
}

/**
 * What an entity in the model offers a moving thing besides its connectors (decided with
 * the owner 16 Dec 2026, see "One move for everything" in the spec): places to land, the
 * way a line or a top offers its connectors, such as a set offering its slots. Keyed by
 * a component the offering entity has, so nothing asks what the moving thing is.
 */
export interface PlaceOffers {
  /** The places `offerer` offers `entity`, moved by `by` in the world, as asked. */
  offers(
    model: Model,
    offerer: EntityId,
    entity: EntityId,
    by: Vec3,
    ask: LandingAsk,
  ): Landing[];
  /**
   * What `offerer` does once `entity` has landed anywhere, sent to `editor`, given the
   * model before the move (`before`), such as a set letting go of the article in a
   * mating slot that now stands on another part's top (decided with the owner 17 Dec
   * 2026). A refusal passes the landing over.
   */
  after?(
    editor: Editor,
    offerer: EntityId,
    entity: EntityId,
    before: Model,
  ): Kept;
}

/** The places every entity in the model offers `entity`, moved by `by` (see `PlaceOffers`). */
function offeredTo(
  model: Model,
  entity: EntityId,
  by: Vec3,
  ask: LandingAsk,
): Landing[] {
  const out: Landing[] = [];
  if (!offering(model)) return out;
  for (const id of model.entities.keys()) {
    if (id === entity) continue;
    for (const offers of offersOf(model, id))
      out.push(...offers.offers(model, id, entity, by, ask));
  }
  return out;
}

/**
 * What a behaviour adds to the landing (see "Principles for structuring the code" in the
 * spec): the landing runs the rules of every behaviour the moving thing carries, and
 * never asks what the thing is.
 */
export interface LandingRules {
  /**
   * Whether `part`, which carries the behaviour, may land at `landing` when moved by `by`:
   * asked of every place found for a connector of its own, also where it moves with
   * others, such as in its row, before any `landings`. So a wall cabinet on legs hangs
   * only where it is asked for high enough up (see "Furniture domain: legs" in the spec).
   */
  allows?(model: Model, part: EntityId, by: Vec3, landing: Landing): boolean;
  /**
   * Whether what carries the behaviour, aimed at a surface it can stand by, goes there or
   * nowhere: refused where it does not fit, rather than taken to another that has room,
   * as a kitchen section is. So a new window aimed at a door stays off the wall across
   * the room (see "Doors and windows" in the spec).
   */
  readonly staysWhereAimed?: boolean;
  /**
   * The landings of `entity`, moved by `by`, given those found for its connectors
   * (`found`, nearest first): the rules may keep, change, replace or add to them. With
   * `everywhere` they list every place, however far (see `LandingAsk.everywhere`).
   */
  landings?(
    model: Model,
    entity: EntityId,
    by: Vec3,
    found: readonly Landing[],
    moving: ReadonlySet<EntityId>,
    turn: number,
    everywhere?: boolean,
  ): Landing[];
  /**
   * Lets `entity` go of what the behaviour ties it to, before a landing that carries
   * nothing of its own lets go of its other mates, such as a section leaving its row,
   * which closes up behind it.
   */
  leave?(editor: Editor, entity: EntityId): Commands;
  /**
   * Where click to add ranks a place it offers (see `addOptions`), once `entity` has
   * landed there in `model`: compared number by number, lowest first, after whether the
   * place is by the selection and offered (decided with the owner 18 Dec 2026, see
   * "Click to add" in the spec), such as a row ranking a section joining a row before one
   * standing alone.
   */
  optionRank?(model: Model, entity: EntityId): readonly number[];
  /**
   * Why `entity` cannot be moved at all, such as a row turning two corners moved as a
   * whole (see "Seventh slice" under "Rows are entities" in the spec), with what moves
   * with it (`moving`, itself included): the move is refused with it before any landing
   * is tried. Undefined where it can be.
   */
  refusal?(
    model: Model,
    entity: EntityId,
    moving: ReadonlySet<EntityId>,
  ): Violation | undefined;
  /**
   * Why `entity` has nowhere to go, said in place of `nowhere-to-mate` where no landing
   * holds it, such as a row turning a corner that fits no other corner. Undefined to leave
   * the general reason.
   */
  nowhere?(model: Model, entity: EntityId): Violation | undefined;
}

/** An entity that offers places and has something to do once a thing has landed. */
interface Keeper {
  readonly id: EntityId;
  readonly offers: PlaceOffers;
}

/** The entities of `model` other than `entity` whose offers say what they do after. */
function keepersOf(model: Model, entity: EntityId): Keeper[] {
  const out: Keeper[] = [];
  if (!offering(model)) return out;
  for (const id of model.entities.keys()) {
    if (id === entity) continue;
    for (const offers of offersOf(model, id))
      if (offers.after !== undefined) out.push({ id, offers });
  }
  return out;
}

/**
 * What `keepers` do once `entity` has landed (see `PlaceOffers.after`), sent to
 * `editor`; the commands and their notes, or the first refusal.
 */
function afterLanding(
  editor: Editor,
  keepers: readonly Keeper[],
  entity: EntityId,
  before: Model,
):
  | { ok: true; commands: Command[]; notes: string[] }
  | { ok: false; violations: readonly Violation[] } {
  const commands: Command[] = [];
  const notes: string[] = [];
  for (const { id, offers } of keepers) {
    if (!offers.after || !editor.model.entities.has(id)) continue;
    const done = offers.after(editor, id, entity, before);
    if (!done.ok) return done;
    commands.push(...done.commands);
    if (done.note) notes.push(done.note);
  }
  return { ok: true, commands, notes };
}

/** `name`, the step's label, with `notes` after it, as "Move Vase, out of Set 1". */
function noted(name: string, notes: readonly string[]): string {
  return notes.length === 0 ? name : `${name}, ${notes.join(", ")}`;
}

/**
 * The yaw relative to `target`, a level surface, that keeps a part standing on it by its
 * connector `own` facing `world` (radians in the world): the core places the part so
 * that its connector's frame faces as the surface's frame turned by the mate's yaw.
 * Undefined for anything else, on which a part takes the facing of what it mates with
 * (the core lets a part turn only on a level surface), and for none.
 */
function yawKeeping(
  model: Model,
  target: ConnectorRef,
  own: ConnectorRef,
  world: number,
): number | undefined {
  const def = connectorDefinition(model, target);
  const at = placement(model, target.entity);
  if (!def?.surface || !isLevel(def.surface) || !at) return undefined;
  const turn = 2 * Math.PI;
  const ownYaw = connectorDefinition(model, own)?.frame.yaw ?? 0;
  const yaw = world - at.yaw - (def.frame.yaw ?? 0) + ownYaw;
  const r = (((yaw + Math.PI) % turn) + turn) % turn;
  const normal = r === 0 ? Math.PI : r - Math.PI;
  return Math.abs(normal) < 1e-12 ? undefined : normal;
}

/**
 * The landing rules of the behaviours `entity` carries, however it is given them (see
 * "Ninth slice, the one registry" under "Rows are entities" in the spec): each
 * behaviour's own intent hook, as registered (see `intentBehaviours`).
 */
function rulesOf(model: Model, entity: EntityId): LandingRules[] {
  return behavioursOn(model, entity).flatMap(({ behaviour }) =>
    behaviour.landing ? [behaviour.landing] : [],
  );
}

/**
 * Whether the behaviours `part` carries let it land at `landing`, moved by `by` (see
 * `LandingRules.allows`).
 */
export function allowedAt(
  model: Model,
  part: EntityId,
  by: Vec3,
  landing: Landing,
): boolean {
  return rulesOf(model, part).every(
    (r) => r.allows?.(model, part, by, landing) ?? true,
  );
}

/** The places the behaviours `id` carries offer (see `PlaceOffers`). */
function offersOf(model: Model, id: EntityId): PlaceOffers[] {
  return behavioursOn(model, id).flatMap(({ behaviour }) =>
    behaviour.offers ? [behaviour.offers] : [],
  );
}

/** Whether any behaviour the model's registry knows offers places at all. */
function offering(model: Model): boolean {
  for (const behaviour of model.behaviours?.values() ?? [])
    if (behaviour.offers) return true;
  return false;
}

/**
 * How the behaviours `entity` carries rank the place it stands at in `model` among click
 * to add's options (see `LandingRules.optionRank`): their ranks one after another.
 */
export function optionRankOf(model: Model, entity: EntityId): number[] {
  return rulesOf(model, entity).flatMap((r) => [
    ...(r.optionRank?.(model, entity) ?? []),
  ]);
}

/** Lowest first by distance, then by rank (see `Landing`). */
function nearestFirst(a: Landing, b: Landing): number {
  if (a.distance !== b.distance) return a.distance - b.distance;
  const ra = a.rank ?? [];
  const rb = b.rank ?? [];
  for (let i = 0; i < Math.max(ra.length, rb.length); i++) {
    const x = ra[i] ?? Number.NEGATIVE_INFINITY;
    const y = rb[i] ?? Number.NEGATIVE_INFINITY;
    if (x !== y) return x - y;
  }
  return 0;
}

/** A connector of a part of the moving thing that must be mated wherever it goes. */
export interface Needed {
  readonly part: EntityId;
  readonly def: ConnectorDef;
}

function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

/** A point in the world, in the axes of `at`. */
function toLocal(at: Frame, point: Vec3): Vec3 {
  return rotateY(sub(point, at.position), -at.yaw);
}

const gap = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * True when some entity other than those in `except` offers a connector of a kind that
 * `kind` mates with, with room for it (`hasRoom`, as the core's Incomplete list counts
 * it), what is in `except` leaving it: a stove with its hood offers none to another.
 */
function offeredElsewhere(
  model: Model,
  kind: string,
  except: ReadonlySet<EntityId>,
): boolean {
  const kinds = compatibleKinds(model, kind);
  for (const [id] of model.entities) {
    if (except.has(id)) continue;
    const mates = (model.entities.get(id)?.components.mates ?? []).filter(
      (m) => !except.has(m.other.entity),
    );
    if (
      connectorsOf(model, id).some(
        (c) => kinds.has(c.kind) && hasRoom(c, mates),
      )
    )
      return true;
  }
  return false;
}

/**
 * The point connectors of `entity` and everything in it (its members and children, such
 * as a shelf's pins) that must be mated wherever it goes, and are not mated within it:
 * `required: true`, or required when available while something outside it offers a kind
 * it mates with. A connector whose stand-in (`instead`) is mated is met already.
 */
export function neededBy(model: Model, entity: EntityId): Needed[] {
  return neededIn(model, partsOf(model, entity));
}

/** What the parts `inside`, moving as one, need (see `neededBy`). */
function neededIn(model: Model, inside: ReadonlySet<EntityId>): Needed[] {
  const out: Needed[] = [];
  for (const part of inside) {
    const defs = connectorsOf(model, part);
    const mates = model.entities.get(part)?.components.mates ?? [];
    for (const def of defs) {
      if (def.line || def.surface || def.grid || def.snap) continue;
      if (
        mates.some(
          (m) => m.connector === def.name && inside.has(m.other.entity),
        )
      )
        continue;
      const stoodInFor = defs.some(
        (d) =>
          d.instead === def.name && mates.some((m) => m.connector === d.name),
      );
      if (stoodInFor) continue;
      if (
        def.required === true ||
        (def.required === "when-available" &&
          offeredElsewhere(model, def.kind, inside))
      )
        out.push({ part, def });
    }
  }
  return out;
}

/**
 * What `entity` needs (see `neededBy`) that is not mated with anything outside it.
 */
export function openNeeds(model: Model, entity: EntityId): Needed[] {
  return openIn(model, partsOf(model, entity));
}

/** What the parts `inside`, moving as one, need and is not met (see `openNeeds`). */
function openIn(model: Model, inside: ReadonlySet<EntityId>): Needed[] {
  return neededIn(model, inside).filter(
    ({ part, def }) =>
      !(model.entities.get(part)?.components.mates ?? []).some(
        (m) => m.connector === def.name && !inside.has(m.other.entity),
      ),
  );
}

/**
 * The connectors of the parts in `own` that need nothing but stand on a surface outside
 * what moves (`inside`) when the move begins, such as an older accessory's bottom on a
 * table's top (decided with the owner 17 Dec 2026, see the thirteenth slice of "One move
 * for everything"): wherever it is moved, it mates with the closest surface it can stand
 * on, in any direction, at the place on it closest to where it is asked to go, so the
 * landing looks for places for them as for what is needed. A room's floor and the
 * world's are such surfaces too, with no check of what a mate is with: each reaches only
 * where it covers (`covers` in the core), the world's floor everywhere no room's floor
 * is, so the closest is the one under where it is asked to go (see "The landing without
 * `isGround`" in the spec).
 *
 * The part just `made` by the place intent stands on nothing yet: there, a connector of
 * its own also counts that mates with a surface something outside offers, so a new vase
 * stands on the closest top, as a moved one does (18 Dec 2026, see "The place intent").
 * The members of a new set are not asked: they stand as the set places them.
 */
function standingIn(
  model: Model,
  own: ReadonlySet<EntityId>,
  inside: ReadonlySet<EntityId>,
  needed: readonly Needed[],
  made?: EntityId,
): Needed[] {
  const out: Needed[] = [];
  for (const part of own) {
    const mates = model.entities.get(part)?.components.mates ?? [];
    for (const def of connectorsOf(model, part)) {
      if (def.line || def.surface || def.grid || def.snap) continue;
      if (needed.some((n) => n.part === part && n.def.name === def.name))
        continue;
      const stands = mates.some(
        (m) =>
          m.connector === def.name &&
          !inside.has(m.other.entity) &&
          connectorDefinition(model, m.other)?.surface !== undefined,
      );
      if (stands || (part === made && surfaceOffered(model, def.kind, inside)))
        out.push({ part, def });
    }
  }
  return out;
}

/** Whether something outside `except` offers a surface that `kind` mates with. */
function surfaceOffered(
  model: Model,
  kind: string,
  except: ReadonlySet<EntityId>,
): boolean {
  const kinds = compatibleKinds(model, kind);
  for (const [id] of model.entities) {
    if (except.has(id)) continue;
    if (connectorsOf(model, id).some((c) => c.surface && kinds.has(c.kind)))
      return true;
  }
  return false;
}

/** The connectors of `entity` itself among those it needs (see `neededBy`). */
export function requiredOf(model: Model, entity: EntityId): ConnectorDef[] {
  return neededBy(model, entity)
    .filter((n) => n.part === entity)
    .map((n) => n.def);
}

/** True when `ref` is mated only with parts in `inside`. */
function matedWithin(
  model: Model,
  ref: ConnectorRef,
  inside: ReadonlySet<EntityId>,
): boolean {
  return (model.entities.get(ref.entity)?.components.mates ?? [])
    .filter(
      (m) =>
        m.connector === ref.connector &&
        m.at?.[0] === ref.at?.[0] &&
        m.at?.[1] === ref.at?.[1],
    )
    .every((m) => inside.has(m.other.entity));
}

/**
 * How far across the floor a connector standing in for a needed one (`instead`) may be
 * from a line or point it could mate for the landing to offer it there: 30 cm, the reach
 * of "Parts held over another part", so a hood stays over its stove until it is taken
 * further aside (decided with the owner 17 Dec 2026, see "One move for everything").
 */
export const STAND_IN_REACH = 0.3;

/** A connector the landing looks for places for: one needed, or one of an either-or. */
interface Sought extends Needed {
  /** For a stand-in: how far across the floor from where it is asked it may mate. */
  readonly reach?: number;
}

/**
 * The either-or needs of `entity` and everything in it besides `needed` (decided with the
 * owner 17 Dec 2026): a needed connector that another stands in for (`instead`), such as
 * a hood's `back`, is met by either, so the landing looks for places for both. The one
 * stood in for, while its stand-in is mated with something that does not move with it
 * and so not in `needed`; and the stand-in, unless needed itself, within
 * `STAND_IN_REACH` only, or, one the part lines up by, such as a wall cabinet's feet on
 * its legs, anywhere, as the connector it stands in for is.
 */
function eitherOr(
  model: Model,
  inside: ReadonlySet<EntityId>,
  needed: readonly Needed[],
): Sought[] {
  const out: Sought[] = [];
  const has = (part: EntityId, name: string) =>
    needed.some((n) => n.part === part && n.def.name === name);
  for (const part of inside) {
    const defs = connectorsOf(model, part);
    const mates = model.entities.get(part)?.components.mates ?? [];
    for (const standIn of defs) {
      if (standIn.instead === undefined) continue;
      if (standIn.line || standIn.surface || standIn.grid || standIn.snap)
        continue;
      const def = defs.find((d) => d.name === standIn.instead);
      if (!def || def.line || def.surface || def.grid || def.snap) continue;
      const required =
        def.required === true ||
        (def.required === "when-available" &&
          offeredElsewhere(model, def.kind, inside));
      if (!required) continue;
      const matedInside = (name: string) =>
        mates.some((m) => m.connector === name && inside.has(m.other.entity));
      const matedOutside = (name: string) =>
        mates.some((m) => m.connector === name && !inside.has(m.other.entity));
      // Stood in for by a mate within what moves, such as a hood's hold on a stove in
      // its group, it is met there and needs no place.
      if (
        !has(part, def.name) &&
        !matedInside(def.name) &&
        matedOutside(standIn.name)
      )
        out.push({ part, def });
      if (!has(part, standIn.name) && !matedInside(standIn.name))
        out.push({
          part,
          def: standIn,
          ...(linesUpBy(model, part, standIn.name)
            ? {}
            : { reach: STAND_IN_REACH }),
        });
    }
  }
  return out;
}

/** Whether `connector` is the back `part` lines up by, one of the ways it does. */
function linesUpBy(model: Model, part: EntityId, connector: string): boolean {
  return waysOfPart(model, part).some((w) => w.back === connector);
}

/** How far apart `a` and `b` are across the floor, their heights left out. */
function aside(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

/**
 * Rounds `value` to whole `step`s counted from `from`, kept within `span`: at an end, as
 * where the move asks past it, or a whole step past one, it stops at the end, so a part
 * pulled off a top stays at its very edge.
 */
function stepped(
  value: number,
  from: number,
  step: number,
  span?: readonly [number, number],
): number {
  if (span && (value <= span[0] + 1e-9 || value >= span[1] - 1e-9))
    return value;
  const v = from + Math.round((value - from) / step) * step + 0;
  return span ? Math.min(Math.max(v, span[0]), span[1]) : v;
}

/**
 * The point a move is measured by, in the world: the middle of the thing's envelope, or,
 * with none (such as a model placed by reference), the middle of the connectors it needs.
 * A part dragged round a corner turns onto the wall its middle is nearer.
 */
function middleOf(
  model: Model,
  entity: EntityId,
  at: Frame,
  needed: readonly Vec3[],
): Vec3 {
  const type = model.entities.get(entity)?.components.instanceOf;
  const envelope = type ? model.types.get(type)?.envelope : undefined;
  if (envelope) {
    const min = envelope.min ?? [0, 0, 0];
    return worldOf(at, {
      position: [
        min[0] + envelope.size[0] / 2,
        min[1] + envelope.size[1] / 2,
        min[2] + envelope.size[2] / 2,
      ],
      yaw: 0,
    }).position;
  }
  if (needed.length === 0) return at.position;
  const mean = (i: 0 | 1 | 2) =>
    needed.reduce((total, p) => total + p[i], 0) / needed.length;
  return [mean(0), mean(1), mean(2)];
}

/**
 * Every place where one of the connectors `entity` needs (`neededBy`, or `connectors` of
 * its own when given) could mate once it is moved by `by` in the world, nearest first: on
 * each compatible line or surface of a placed part outside it, on a free compatible
 * point, or on each free point of a compatible lattice, such as a hole for a pin's peg.
 * Measured by its middle (`middleOf`): the nearest line or surface to where the move asks
 * its middle to be comes first, and on each, turned as it would stand there, the place
 * that puts its middle square to where it is asked, kept within the line's ends; on a
 * point it is moved there without turning, and ranked by where its middle would be. With
 * `step`, places along a line or surface go in whole steps: from where the connector is
 * now on the one it lies on, such as a section's back on its wall's junction, mated with
 * it or not; from the start on any other. Then the landing rules of the behaviours it
 * carries refine the places (see `LandingRules`), such as a row's offering its seams;
 * not when only some `connectors` are asked for. The places others offer it are listed
 * too (see `PlaceOffers`), such as the slots of a set, whether it needs anything or not;
 * `snap` says the move is a drag, which slots near it draw in. Whether all of what it
 * needs mates there too is for `landOn` to find out.
 */
export function landingsOf(
  model: Model,
  entity: EntityId,
  by: Vec3,
  options: {
    connectors?: readonly string[];
    step?: number;
    snap?: boolean;
    with?: readonly EntityId[];
    turn?: number;
    made?: boolean;
    everywhere?: boolean;
  } = {},
): Landing[] {
  const at = placement(model, entity);
  if (!at) return [];
  // Turned as asked, about its origin, before it is placed (see `LandingAsk.turn`).
  const turned: Frame = {
    position: at.position,
    yaw: at.yaw + (options.turn ?? 0),
  };
  const inside = movingWith(model, entity, options.with);
  // What it needs itself: the rest of what moves with it comes along where it lands.
  const own = partsOf(model, entity);
  const needed: Sought[] = options.connectors
    ? connectorsOf(model, entity)
        .filter((d) => options.connectors?.includes(d.name))
        .map((def) => ({ part: entity, def }))
    : neededIn(model, inside).filter((n) => own.has(n.part));
  if (!options.connectors) {
    needed.push(
      ...standingIn(
        model,
        own,
        inside,
        needed,
        options.made ? entity : undefined,
      ),
    );
    needed.push(...eitherOr(model, inside, needed));
  }
  // Each connector's frame in the world now, and in the moving thing's own axes.
  const frames = needed.flatMap((n) => {
    const partAt = placement(model, n.part);
    if (!partAt) return [];
    const now = worldOf(partAt, frameOf(n.def));
    const local: Frame = {
      position: toLocal(at, now.position),
      yaw: now.yaw - at.yaw,
    };
    const world = options.turn ? worldOf(turned, local) : now;
    return [{ ...n, world, local }];
  });
  const middleNow = middleOf(
    model,
    entity,
    at,
    frames.map((f) => f.world.position),
  );
  const anchor = toLocal(at, middleNow);
  const middle = (pose: Frame) =>
    worldOf(pose, { position: anchor, yaw: 0 }).position;
  const asked = add(middleNow, by);
  const out: Landing[] = [];
  for (const { part, def: own, world, local, reach } of frames) {
    // A stand-in mates only within its reach of where the move asks it to be, and counts
    // as where it is asked, so a hood taken a little aside stays over its stove.
    const standIn = add(world.position, by);
    const kinds = compatibleKinds(model, own.kind);
    const mine = { entity: part, connector: own.name };
    for (const [id] of model.entities) {
      if (inside.has(id) || !placement(model, id)) continue;
      for (const def of connectorsOf(model, id)) {
        if (!kinds.has(def.kind) || def.snap) continue;
        if (def.line || def.surface) {
          const target = { entity: id, connector: def.name };
          if (part !== entity && !options.connectors) {
            // A part in it, such as an article of a set: the whole of it keeps its facing
            // and goes so that part's connector comes to the place nearest where the move
            // takes it (see `landOn`), ranked by how far that is.
            const goesAlong = nearestAlong(
              model,
              { part: mine, line: target, along: 0 },
              standIn,
            );
            const goesUp = def.surface
              ? nearestUp(model, target, standIn)
              : undefined;
            if (
              goesAlong === undefined ||
              (def.surface && goesUp === undefined)
            )
              continue;
            const goes = frameOnLine(model, target, goesAlong, goesUp);
            if (!goes || !covers(model, target, goes.position)) continue;
            out.push({
              part,
              connector: own.name,
              target,
              along: goesAlong,
              ...(goesUp === undefined ? {} : { up: goesUp }),
              distance: gap(goes.position, standIn),
            });
            continue;
          }
          // Turned as it would stand on this line, where its connector must be for its
          // middle to be where the move asks.
          const start = frameOnLine(model, target, 0);
          if (!start) continue;
          const turned = partFor(start, local);
          const offset = sub(middle(turned), worldOf(turned, local).position);
          const aim = sub(asked, offset);
          let along = nearestAlong(
            model,
            { part: mine, line: target, along: 0 },
            aim,
          );
          let up = def.surface ? nearestUp(model, target, aim) : undefined;
          if (along === undefined || (def.surface && up === undefined))
            continue;
          if (options.step) {
            // Where the connector lies on it now, if it does.
            const nowAlong = nearestAlong(
              model,
              { part: mine, line: target, along: 0 },
              world.position,
            );
            const nowUp = def.surface
              ? nearestUp(model, target, world.position)
              : undefined;
            const there =
              nowAlong === undefined
                ? undefined
                : frameOnLine(model, target, nowAlong, nowUp);
            const lies =
              there !== undefined && gap(there.position, world.position) < 1e-6;
            const line = alongLine(def);
            along = stepped(
              along,
              lies ? (nowAlong ?? 0) : 0,
              options.step,
              line && lineSpan(line),
            );
            if (up !== undefined)
              up = stepped(
                up,
                lies ? (nowUp ?? 0) : 0,
                options.step,
                def.surface?.upEnds,
              );
          }
          // Only where it reaches, as a room's floor reaches its outline (see `covers`).
          const placed = frameOnLine(model, target, along, up);
          if (!placed || !covers(model, target, placed.position)) continue;
          // How near: from where the move asks its middle to be to the line or surface
          // itself, so it turns onto another wall once its middle is nearer that wall.
          const nearAlong = nearestAlong(
            model,
            { part: mine, line: target, along: 0 },
            asked,
          );
          const nearUp = def.surface
            ? nearestUp(model, target, asked)
            : undefined;
          const near =
            nearAlong === undefined
              ? undefined
              : frameOnLine(model, target, nearAlong, nearUp);
          if (!near) continue;
          if (reach !== undefined) {
            const reachAlong = nearestAlong(
              model,
              { part: mine, line: target, along: 0 },
              standIn,
            );
            const reached =
              reachAlong === undefined
                ? undefined
                : frameOnLine(
                    model,
                    target,
                    reachAlong,
                    def.surface ? nearestUp(model, target, standIn) : undefined,
                  );
            const d = reached && aside(reached.position, standIn);
            if (d === undefined || d > reach + 1e-9) continue;
            out.push({
              part,
              connector: own.name,
              target,
              along,
              ...(up === undefined ? {} : { up }),
              distance: 0,
              rank: [d],
            });
            continue;
          }
          out.push({
            part,
            connector: own.name,
            target,
            along,
            ...(up === undefined ? {} : { up }),
            distance: gap(near.position, asked),
          });
          continue;
        }
        // A point, or each point of a lattice: moved so its connector is on it.
        const there = placement(model, id);
        if (!there) continue;
        for (const point of addresses(def)) {
          const target: ConnectorRef =
            point === undefined
              ? { entity: id, connector: def.name }
              : { entity: id, connector: def.name, at: point };
          // Taken by something that stays, not by the moving thing itself.
          if (isMated(model, target) && !matedWithin(model, target, inside))
            continue;
          const p =
            point === undefined
              ? worldOf(there, frameOf(def)).position
              : connectorPosition(model, target);
          if (!p) continue;
          // On a point of its own, not a lattice's, it is turned to face as the point
          // does, as a corner section into a room's corner (see "Seventh slice" under
          // "Rows are entities" in the spec); on a lattice's it keeps its facing.
          const facing =
            point === undefined
              ? normalizeYaw(worldOf(there, frameOf(def)).yaw - world.yaw)
              : 0;
          const pose: Frame =
            Math.abs(facing) < 1e-12
              ? {
                  position: add(at.position, sub(p, world.position)),
                  yaw: at.yaw,
                }
              : {
                  position: sub(p, rotateY(local.position, at.yaw + facing)),
                  yaw: at.yaw + facing,
                };
          if (reach !== undefined) {
            const d = aside(p, standIn);
            if (d > reach + 1e-9) continue;
            out.push({
              part,
              connector: own.name,
              target,
              pose,
              distance: 0,
              rank: [d],
            });
            continue;
          }
          out.push({
            part,
            connector: own.name,
            target,
            pose,
            distance: gap(middle(pose), asked),
          });
        }
      }
    }
  }
  if (!options.connectors)
    out.push(
      ...offeredTo(model, entity, by, {
        snap: options.snap === true,
        ...(options.turn ? { turn: options.turn } : {}),
        ...(options.everywhere ? { everywhere: true } : {}),
      }),
    );
  out.sort(nearestFirst);
  // Several connectors landing on points put it in the same place: try each place once.
  const seen = new Set<string>();
  let found = out.filter((l) => {
    if (!l.pose) return true;
    const key = l.pose.position.map((v) => Math.round(v * 1e4)).join(",");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (options.connectors) return found;
  found = found.filter((l) => allowedAt(model, l.part, by, l));
  for (const rules of rulesOf(model, entity))
    found =
      rules.landings?.(
        model,
        entity,
        by,
        found,
        inside,
        options.turn ?? 0,
        options.everywhere === true,
      ) ?? found;
  return [...found].sort(nearestFirst);
}

function fail(code: string, message: string, entity: EntityId) {
  return {
    ok: false as const,
    violations: [{ code, message, entity }] as Violation[],
  };
}

/** `pose`, a frame in the world, as the transform `entity` stores: relative to its parent. */
function transformFor(model: Model, entity: EntityId, pose: Frame): Transform {
  const parent = model.entities.get(entity)?.components.parent;
  const p = parent === undefined ? undefined : placement(model, parent);
  if (!p) return { position: pose.position, yaw: pose.yaw };
  return { position: toLocal(p, pose.position), yaw: pose.yaw - p.yaw };
}

/**
 * Why `entity`, labelled `label`, with everything `inside` it, stays where it is when
 * moved by `by`. Held by a stand-in (`instead`) mated with something that does not move
 * with it, such as a hood over its stove: moved aside, that it comes off only when taken
 * further than `STAND_IN_REACH`; moved straight up or down, that it goes no further there.
 */
function stays(
  model: Model,
  entity: EntityId,
  label: string,
  inside: ReadonlySet<EntityId>,
  by: Vec3,
  standingOnly = false,
): string {
  const standIns = connectorsOf(model, entity).filter(
    (d) => d.instead !== undefined && !linesUpBy(model, entity, d.name),
  );
  const holder = (model.entities.get(entity)?.components.mates ?? []).find(
    (m) =>
      standIns.some((d) => d.name === m.connector) &&
      !inside.has(m.other.entity),
  )?.other.entity;
  if (holder !== undefined) {
    const host = model.entities.get(holder)?.components.label ?? holder;
    const sideways = Math.hypot(by[0], by[2]) > 0;
    if (sideways && by[1] === 0)
      return `${label} stays held by ${host}; it comes off only when taken more than ${Math.round(STAND_IN_REACH * 100)} cm aside`;
    if (!sideways && by[1] !== 0)
      return `${label} is as ${by[1] > 0 ? "high" : "low"} as it goes, held by ${host}`;
  }
  // What needs nothing, only stands on something, is told so (fixed after review, 17 Dec
  // 2026), as an older accessory at the edge of its top.
  return standingOnly
    ? `${label} stays where it is: there is nothing nearer to stand on`
    : `${label} stays where it is: nowhere nearer has what it needs`;
}

/**
 * Keeps in its place what stays but was placed only by a mate with what moved, now let
 * go, such as the bricks of a wall whose bottom brick is taken out from under it: each,
 * one at a time, is given the place it had in `before` as a transform of its own.
 */
function keepBehind(
  editor: Editor,
  sent: Command[],
  before: Model,
  moving: ReadonlySet<EntityId>,
): { ok: false; violations: readonly Violation[] } | undefined {
  const ids = [...before.entities.keys()].filter(
    (id) => !moving.has(id) && placement(before, id) !== undefined,
  );
  for (;;) {
    const lost = ids.find((id) => !placement(editor.model, id));
    if (lost === undefined) return undefined;
    const was = placement(before, lost);
    if (!was) return undefined;
    const command: Command = {
      type: "MoveEntity",
      entity: lost,
      transform: transformFor(editor.model, lost, was),
    };
    const r = editor.dispatch(command);
    if (!r.ok) return r;
    sent.push(command);
  }
}

/**
 * Moves `entity` and what comes along with it (`chunk`, from `whatMoves`) by `by` as
 * asked, as one: every mate between them and the rest is let go, except where something
 * hangs on a line or surface of theirs, which goes along; each of them placed by a
 * transform of its own, or by nothing once let go, is moved by `by`, and the rest follow
 * by their mates; then their open connectors are fitted where they meet something they
 * mate with (within 1 mm, see `fitOn`). Named "Move Brick 2 with Brick 3 and Brick 4".
 */
function moveTogether(
  editor: Editor,
  entity: EntityId,
  by: Vec3,
  chunk: ReadonlySet<EntityId>,
  label: string,
  before: Model,
): Carried {
  const holder = heldBy(before, entity);
  if (holder !== undefined)
    return fail(
      "held-by-template",
      `${label} moves only with ${before.entities.get(holder)?.components.label ?? holder}`,
      entity,
    );
  const sent: Command[] = [];
  const pinned = pinOn(editor, sent, entity);
  if (pinned) return pinned;
  const was = new Map<EntityId, Frame>();
  for (const id of chunk) {
    const p = placement(editor.model, id);
    if (p) was.set(id, p);
  }
  for (const part of chunk) {
    for (const m of editor.model.entities.get(part)?.components.mates ?? []) {
      if (chunk.has(m.other.entity)) continue;
      const mine = connectorDefinition(editor.model, {
        entity: part,
        connector: m.connector,
      });
      if (mine?.line || mine?.surface) continue;
      const command: Command = {
        type: "Disconnect",
        from: m.at
          ? { entity: part, connector: m.connector, at: m.at }
          : { entity: part, connector: m.connector },
        to: m.other,
      };
      const r = editor.dispatch(command);
      if (!r.ok) return r;
      sent.push(command);
    }
  }
  // Those placed by a transform of their own are moved, then, one at a time, what is
  // placed by nothing once let go, the thing moved first: the rest are placed by their
  // mates with them.
  const free = (id: EntityId) => {
    const c = editor.model.entities.get(id)?.components;
    return (
      c !== undefined &&
      was.has(id) &&
      !(c.parent !== undefined && chunk.has(c.parent))
    );
  };
  const moveBy = (
    id: EntityId,
  ): { ok: false; violations: readonly Violation[] } | undefined => {
    const from = was.get(id);
    if (!from) return undefined;
    const command: Command = {
      type: "MoveEntity",
      entity: id,
      transform: transformFor(editor.model, id, {
        position: add(from.position, by),
        yaw: from.yaw,
      }),
    };
    const r = editor.dispatch(command);
    if (!r.ok) return r;
    sent.push(command);
    return undefined;
  };
  const roots = [...chunk].filter(
    (id) =>
      free(id) &&
      editor.model.entities.get(id)?.components.transform !== undefined,
  );
  for (const id of roots) {
    const failed = moveBy(id);
    if (failed) return failed;
  }
  const order = [entity, ...[...chunk].filter((id) => id !== entity)];
  for (;;) {
    const loose = order.find(
      (id) => chunk.has(id) && free(id) && !placement(editor.model, id),
    );
    if (loose === undefined) break;
    const failed = moveBy(loose);
    if (failed) return failed;
    roots.push(loose);
  }
  const stayed = keepBehind(editor, sent, before, chunk);
  if (stayed) return stayed;
  for (const id of roots) {
    const grounded = regroundOn(editor, sent, id);
    if (grounded) return grounded;
  }
  for (const part of chunk) sent.push(...fitOn(editor, part, chunk));
  const kept = afterLanding(editor, keepersOf(before, entity), entity, before);
  if (!kept.ok) return kept;
  // Named by what came along with it, not by what is in it, such as its pins.
  const own = partsOf(before, entity);
  const names = [...chunk]
    .filter(
      (id) => !own.has(id) && before.entities.get(id)?.components.instanceOf,
    )
    .map((id) => before.entities.get(id)?.components.label ?? id);
  const others =
    names.length > 3
      ? `${names.length} more`
      : names.length === 1
        ? names[0]
        : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return {
    ok: true,
    commands: [...sent, ...kept.commands],
    label: noted(
      names.length === 0 ? `Move ${label}` : `Move ${label} with ${others}`,
      kept.notes,
    ),
  };
}

/**
 * Moves `entity` by `by`, with everything in it, to the nearest place where all it needs
 * mates (see `landingsOf`), dispatching on `editor`. A landing a behaviour carries out
 * (`carry`, such as a seam of a row) is carried out so, and fits nothing more. On a line
 * or surface the thing first leaves what its behaviours tie it to (`LandingRules`, such
 * as its row, which closes up), then every other mate it has with the rest is let go and
 * the landing is mated; on a point it is moved there by the move action, which takes its
 * mates apart and plugs its required connectors into what they land on, as a shelf's
 * pins into holes. Then the open connectors of its parts are fitted where they meet
 * something they mate with. A landing refused, or where something it
 * needs is left open is passed over for the next. A connector that needs nothing but
 * stands on a surface outside it, such as an older accessory's bottom on a top, is
 * looked for as if needed (`standingIn`): it lands only where it stands on one again.
 * With nothing it needs nor stands on, it goes to the places others offer it (see
 * `PlaceOffers`), such as a set's, and with none of those it is moved by `by` as asked,
 * by the authoring move. A landing where all it needs
 * there mates comes first; where none has it all, the nearest that leaves open only
 * what is required when available, such as a hood on the wall while every stove has its
 * hood, unless `strict`. Refused as `nowhere-to-mate` when no landing holds it (with
 * nothing it needs, as the first place offered was refused), and as `in-place` when it
 * would not move. `ask.snap` says the move is a drag (see `LandingAsk`).
 */
export function landOn(
  editor: Editor,
  entity: EntityId,
  by: Vec3,
  step?: number,
  strict = false,
  ask: LandingAsk = {},
): Carried {
  // A move never passes through a wall, but where it fits through a hole (the owner, 19
  // Dec 2026): it stops against the first one on its way, whether on the way it is asked
  // to go or on the way to where it lands, which can be elsewhere, such as onto a wall
  // nearer the pointer. A part being made comes from nowhere, so has no way to follow.
  const moving = [...movingWith(editor.model, entity, ask.with)];
  const land = (target: Editor, to: Vec3, at?: number): Carried => {
    if (ask.made) return landOnce(target, entity, to, at, strict, ask);
    const fork = target.fork();
    const landedThere = landOnce(fork, entity, to, at, strict, ask);
    if (!landedThere.ok) return landedThere;
    const blocked = wayTo(target.model, fork.model, moving);
    if (blocked) return { ok: false, violations: [blocked] };
    for (const command of landedThere.commands) {
      const sent = target.dispatch(command);
      if (!sent.ok) return { ok: false, violations: sent.violations };
    }
    return landedThere;
  };
  const tries = (to: Vec3) => land(editor.fork(), to).ok;
  if (!ask.made) {
    const blocked = obstacleOnTheWay(editor.model, moving, by);
    if (blocked) {
      // Where it meets the wall first, as a row's end stops it there exactly; else as
      // far short of it as it lands.
      const meets: Vec3 = [
        by[0] * blocked.fraction,
        by[1] * blocked.fraction,
        by[2] * blocked.fraction,
      ];
      const to = tries(meets)
        ? meets
        : stoppedShort(by, tries, blocked.fraction);
      if (to) return land(editor, to);
      return { ok: false, violations: [refusalFor(editor.model, blocked)] };
    }
  }
  const first = land(editor, by, step);
  if (first.ok) return first;
  // Covering a window it is kept out of, it is not pushed clear of the wall instead: that
  // would not take it off the window (see "Wall furniture leaves windows clear").
  if (first.violations.some((v) => v.code === COVERS_HOLE)) return first;
  // Refused where what moves would cross a wall, however the landing words it, or
  // where the place it landed on would, or the way there.
  if (
    !obstacleShift(editor.model, moving, by) &&
    !first.violations.some((v) => v.code === "crosses-obstacle")
  )
    return first;
  const at = placement(editor.model, entity)?.position;
  const asked: Vec3 | undefined = at && [
    at[0] + by[0],
    at[1] + by[1],
    at[2] + by[2],
  ];
  const to = ask.made
    ? pushedClear(editor.model, moving, by, asked, tries)
    : stoppedShort(by, tries);
  if (to) return land(editor, to);
  // It cannot move that way at all, such as into a wall it touches: say so.
  const refusal = obstacleRefusal(editor.model, moving, by);
  return refusal ? { ok: false, violations: [refusal] } : first;
}

/**
 * A move by `by` into a wall stops against it (decided with the owner 19 Dec 2026, see
 * "Walls keep furniture out" in the spec): the farthest place along the way it was moved
 * that it can land, short of `within` (a fraction of `by`, such as where the first wall
 * on its way is), found by halving, or undefined where it cannot move at all.
 */
function stoppedShort(
  by: Vec3,
  tries: (to: Vec3) => boolean,
  within = 1,
): Vec3 | undefined {
  const length = Math.hypot(...by);
  if (length < 1e-9) return undefined;
  const at = (k: number): Vec3 => [by[0] * k, by[1] * k, by[2] * k];
  let lo = 0;
  let hi = within;
  // To within 0.1 mm.
  while ((hi - lo) * length > 1e-4) {
    const mid = (lo + hi) / 2;
    if (tries(at(mid))) lo = mid;
    else hi = mid;
  }
  return lo * length > 1e-4 ? at(lo) : undefined;
}

/**
 * A new part asked where it would cross a wall goes to the nearest place that crosses
 * none, on the side of each wall its middle is asked to be on, touching it (decided with
 * the owner 19 Dec 2026): pushed clear of one wall at a time, as round a corner.
 */
function pushedClear(
  model: Model,
  parts: readonly EntityId[],
  by: Vec3,
  asked: Vec3 | undefined,
  tries: (to: Vec3) => boolean,
): Vec3 | undefined {
  let to = by;
  for (let i = 0; i < 8; i++) {
    const push = obstacleShift(model, parts, to, asked);
    if (!push) break;
    to = [to[0] + push[0], to[1] + push[1], to[2] + push[2]];
  }
  if (tries(to)) return to;
  // Landed, what moves may stand otherwise than it was pushed, such as a set's chairs
  // drawn into their slots: on the same way, a little further, then back to touching.
  const way: Vec3 = [to[0] - by[0], 0, to[2] - by[2]];
  const length = Math.hypot(...way);
  if (length < 1e-9) return undefined;
  const along = (d: number): Vec3 => [
    to[0] + (way[0] / length) * d,
    to[1],
    to[2] + (way[2] / length) * d,
  ];
  let lo = 0;
  let hi = 0.01;
  while (!tries(along(hi))) {
    lo = hi;
    hi *= 2;
    if (hi > 2) return undefined;
  }
  while (hi - lo > 1e-4) {
    const mid = (lo + hi) / 2;
    if (tries(along(mid))) hi = mid;
    else lo = mid;
  }
  return along(hi);
}

/** `landOn` once, as asked. */
function landOnce(
  editor: Editor,
  entity: EntityId,
  by: Vec3,
  step?: number,
  strict = false,
  ask: LandingAsk = {},
): Carried {
  const made = groundAhead(editor, entity, by, ask);
  if (made.length === 0) return landed(editor, entity, by, step, strict, ask);
  // Landed on a fork with the ground made, which is kept only where something then
  // stands on it; elsewhere, such as onto a nearer table's top, it lands without it.
  const fork = editor.fork();
  for (const command of made) fork.dispatch(command);
  const tried = landed(fork, entity, by, step, strict, ask);
  // Refused with it there, nothing was sent to `editor`: the refusal says why.
  if (!tried.ok) return tried;
  const ids = new Set(
    made.flatMap((c) => (c.type === "CreateEntity" ? [c.id] : [])),
  );
  const used = [...fork.model.entities.values()].some((e) =>
    (e.components.mates ?? []).some((m) => ids.has(m.other.entity)),
  );
  if (!used) return landed(editor, entity, by, step, strict, ask);
  const commands = [...made, ...tried.commands];
  for (const command of commands) {
    const r = editor.dispatch(command);
    if (!r.ok) return r;
  }
  return { ...tried, commands };
}

/**
 * The commands that make the ground where `entity` is asked to go when there is none
 * there yet, such as the world's floor in a model that has none (see `makeGroundAt` in
 * the core), so the landing can offer it: only where something it stands by would mate
 * with what is made (tried on a fork). Nothing is sent to `editor`.
 */
function groundAhead(
  editor: Editor,
  entity: EntityId,
  by: Vec3,
  ask: LandingAsk,
): Command[] {
  const model = editor.model;
  const at = placement(model, entity);
  if (!at) return [];
  const point = add(at.position, by);
  if (groundAt(model, point) !== undefined) return [];
  const made = makeGroundAt(model, point);
  if (made.length === 0) return [];
  const inside = movingWith(model, entity, ask.with);
  const standing = standingIn(
    model,
    partsOf(model, entity),
    inside,
    neededIn(model, inside),
    ask.made ? entity : undefined,
  );
  if (standing.length === 0) return [];
  const fork = editor.fork();
  for (const command of made) if (!fork.dispatch(command).ok) return [];
  const there = groundAt(fork.model, point);
  if (there === undefined) return [];
  const offered = new Set(connectorsOf(fork.model, there).map((d) => d.kind));
  const mates = standing.some(({ def }) =>
    [...compatibleKinds(model, def.kind)].some((k) => offered.has(k)),
  );
  return mates ? [...made] : [];
}

/** `landOn`, once the ground where it is asked to go is there. */
function landed(
  editor: Editor,
  entity: EntityId,
  by: Vec3,
  step: number | undefined,
  strict: boolean,
  ask: LandingAsk,
): Carried {
  const model = editor.model;
  const at = placement(model, entity);
  if (!at) return fail("not-placed", `${entity} is not placed`, entity);
  const label = model.entities.get(entity)?.components.label ?? entity;
  const inside = movingWith(model, entity, ask.with);
  const own = partsOf(model, entity);
  // The facing it is to have once moved (see `LandingAsk.turn`): a turn round to where
  // it faces, or within 1e-9 of it, is none (fixed after review, 17 Dec 2026).
  const asked = normalizeYaw(ask.turn ?? 0);
  const turn = Math.abs(asked) < 1e-9 ? 0 : asked;
  const facing = normalizeYaw(at.yaw + turn);
  const notTurnable = (): Carried =>
    fail(
      "not-turnable",
      `${label} cannot be turned where it goes: the place sets its facing`,
      entity,
    );
  // What stands on a surface, needing nothing, stands on the closest one wherever it goes.
  const standing = standingIn(
    model,
    own,
    inside,
    neededIn(model, inside),
    ask.made ? entity : undefined,
  );
  const needed = [...neededIn(model, inside), ...standing];
  const standingOnly = needed.length === standing.length && standing.length > 0;
  // What was open before the move is asked of the landing again only where it is the
  // thing's own need and something offers what it mates with, as a wall offers a free
  // section's back; not where it is a need of the rest of what moves with it, such as
  // another part of a whole row, nor where nothing could meet it.
  const key = (n: Needed) => `${n.part}\u0000${n.def.name}`;
  const before = openIn(model, inside);
  const openBefore = new Set(before.map(key));
  const askedAgain = new Set(
    before
      .filter(
        (n) => own.has(n.part) && offeredElsewhere(model, n.def.kind, inside),
      )
      .map(key),
  );
  const together = [...inside].some((part) => !own.has(part));
  const send = (e: Editor, command: Command, out: Command[]) => {
    const r = e.dispatch(command);
    if (r.ok) out.push(command);
    return r;
  };
  const fitAll = (e: Editor): Command[] =>
    [...inside].flatMap((part) => fitOn(e, part, inside));
  // What its behaviours say cannot be moved at all is refused first, saying why.
  for (const r of rulesOf(model, entity)) {
    const why = r.refusal?.(model, entity, inside);
    if (why) return { ok: false, violations: [why] };
  }
  const found = landingsOf(model, entity, by, {
    ...(step ? { step } : {}),
    snap: ask.snap === true,
    ...(ask.with ? { with: ask.with } : {}),
    ...(turn ? { turn } : {}),
    ...(ask.made ? { made: true } : {}),
  });
  // With more than the thing selected, only landings that move all of it will do.
  const all = together ? found.filter((l) => l.movesAll) : found;
  const rules = rulesOf(model, entity);
  // Asked onto a connector, the places mating with it, where there are any. What stays
  // where it is aimed goes there or nowhere.
  const aimedOnly =
    ask.onto === undefined &&
    ask.aimed !== undefined &&
    rules.some((r) => r.staysWhereAimed);
  const onto = aimedOnly ? ask.aimed : ask.onto;
  const ontoIt = onto
    ? all.filter(
        (l) =>
          l.target?.entity === onto.entity &&
          l.target.connector === onto.connector,
      )
    : [];
  const landings = ontoIt.length > 0 || aimedOnly ? ontoIt : all;
  if (together && landings.length === 0)
    return fail(
      "apart-from-selection",
      `${label} cannot be moved together with the rest of what is selected`,
      entity,
    );
  if (needed.length === 0 && landings.length === 0) {
    // What is held to it by a mate that releases only one way comes along, unless the
    // move pulls it off that way (see `whatMoves`), as a brick lifted from a wall takes
    // what is clamped on it.
    const moving = whatMoves(model, inside, by);
    if (!moving.ok) return fail(moving.code, moving.message, moving.entity);
    if (moving.inside.size > inside.size) {
      if (turn) return notTurnable();
      return moveTogether(editor, entity, by, moving.inside, label, model);
    }
    // Moved as asked, by the authoring move: off what it stood on, and onto the floor
    // where it comes, the set placed from it staying where it is.
    const sent: Command[] = [];
    const pinned = pinOn(editor, sent, entity);
    if (pinned) return pinned;
    const moved = moveOn(
      editor,
      entity,
      transformFor(editor.model, entity, {
        position: add(at.position, by),
        yaw: facing,
      }),
    );
    if (!moved.ok) return moved;
    sent.push(...moved.commands);
    const behind = keepBehind(editor, sent, model, inside);
    if (behind) return behind;
    const grounded = regroundOn(editor, sent, entity);
    if (grounded) return grounded;
    sent.push(...fitAll(editor));
    const kept = afterLanding(editor, keepersOf(model, entity), entity, model);
    if (!kept.ok) return kept;
    const commands = [...sent, ...kept.commands];
    return kept.notes.length === 0
      ? { ok: true, commands }
      : {
          ok: true,
          commands,
          label: noted(`${verbOf(by, ask)} ${label}`, kept.notes),
        };
  }
  const keepers = keepersOf(model, entity);
  let refused: Carried | undefined;
  const commit = (tried: Command[], landed: Model, name?: string): Carried => {
    const after = placement(landed, entity);
    if (
      !ask.made &&
      after &&
      gap(after.position, at.position) < 1e-9 &&
      Math.abs(after.yaw - at.yaw) < 1e-9
    ) {
      return fail(
        "in-place",
        stays(model, entity, label, inside, by, standingOnly),
        entity,
      );
    }
    for (const command of tried) {
      const r = editor.dispatch(command);
      if (!r.ok) return r;
    }
    return name === undefined
      ? { ok: true, commands: tried }
      : { ok: true, commands: tried, label: name };
  };
  let fallback:
    | { tried: Command[]; model: Model; named: string | undefined }
    | undefined;
  // Whether a landing is on the line or surface its part already mates by that connector.
  const holding = (landing: Landing) =>
    landing.target !== undefined &&
    (model.entities.get(landing.part)?.components.mates ?? []).some(
      (m) =>
        m.connector === landing.connector &&
        m.other.entity === landing.target?.entity &&
        m.other.connector === landing.target?.connector,
    );
  // Moving along what holds it, refused where it would cross a wall, it is not taken
  // off onto a place further off, such as the wall across the room: it stops against
  // the wall (see "Walls keep furniture out" in the spec; fixed after the owner found a
  // base section jump out of a sharp corner, 19 Dec 2026).
  // So too where what it holds has no room (see `Landing.ownLine`), and wherever it
  // would cover a window it is kept out of: refused there, it is not taken onto another
  // wall (see "Wall furniture leaves windows clear" in the spec).
  const stopsAt = (landing: Landing, violations: readonly Violation[]) =>
    !turn &&
    violations.some(
      (v) =>
        (v.code === "crosses-obstacle" && holding(landing)) ||
        (v.code === HELD_NO_ROOM && landing.ownLine === true) ||
        v.code === COVERS_HOLE,
    );
  // What it needs itself besides standing, such as a section's back on a wall.
  const needs = new Set(
    neededIn(model, inside)
      .filter((n) => own.has(n.part))
      .map(key),
  );
  const standsBy = (landing: Landing) =>
    landing.part === entity &&
    standing.some((n) => n.part === entity && n.def.name === landing.connector);
  // Tried in turn on a fork, so a landing passed over leaves nothing behind.
  const queue = [...landings];
  for (let next = queue.shift(); next; next = queue.shift()) {
    const landing = next;
    const fork = editor.fork();
    const tried: Command[] = [];
    let named: string | undefined;
    if (turn && (landing.carry || landing.pose) && !landing.turns) {
      refused ??= notTurnable();
      continue;
    }
    if (landing.carry) {
      // Carried out as a behaviour it carries, or what offers the place, says, which
      // mates all it needs to itself.
      const carried = landing.carry(fork);
      if (!carried.ok) {
        if (stopsAt(landing, carried.violations)) return carried;
        refused ??= carried;
        continue;
      }
      tried.push(...carried.commands);
      named = carried.label;
    } else if (landing.pose) {
      const moved = moveOn(
        fork,
        entity,
        transformFor(fork.model, entity, landing.pose),
      );
      if (!moved.ok) {
        refused ??= moved;
        continue;
      }
      tried.push(...moved.commands);
    } else if (landing.part !== entity) {
      // A part in it on a line or surface, such as a chair of a set on a floor: the whole
      // of it is moved so that part's connector comes to the place, keeping its facing,
      // and stands on what is under each of its parts, as moved as asked, so a set
      // stands by all its articles at once (decided with the owner 17 Dec 2026).
      let left = true;
      for (const r of rules) {
        const gone = r.leave?.(fork, entity);
        if (gone === undefined) continue;
        if (!gone.ok) {
          left = false;
          break;
        }
        tried.push(...gone.commands);
      }
      if (!left) continue;
      const def = connectorsOf(fork.model, landing.part).find(
        (d) => d.name === landing.connector,
      );
      const partAt = placement(fork.model, landing.part);
      const target = landing.target;
      if (!def || !partAt || !target) continue;
      // Where the move takes that connector, kept facing as it is (turned as asked about
      // its origin): the place on the line or surface nearest to that.
      const now = add(
        at.position,
        rotateY(sub(worldOf(partAt, frameOf(def)).position, at.position), turn),
      );
      const goes = add(now, by);
      const mine = { entity: landing.part, connector: def.name };
      const along = nearestAlong(
        fork.model,
        { part: mine, line: target, along: 0 },
        goes,
      );
      const up = nearestUp(fork.model, target, goes);
      const there =
        along === undefined
          ? undefined
          : frameOnLine(fork.model, target, along, up);
      if (!there || !covers(fork.model, target, there.position)) continue;
      const pose: Frame = {
        position: add(at.position, sub(there.position, now)),
        yaw: facing,
      };
      const pinned = pinOn(fork, tried, entity);
      if (pinned) {
        refused ??= pinned;
        continue;
      }
      const moved = moveOn(
        fork,
        entity,
        transformFor(fork.model, entity, pose),
      );
      if (!moved.ok) {
        refused ??= moved;
        continue;
      }
      tried.push(...moved.commands);
      const grounded = regroundOn(fork, tried, entity);
      if (grounded) {
        refused ??= grounded;
        continue;
      }
    } else {
      // On a line or surface, by a connector of the thing itself.
      if (landing.connector === undefined || landing.target === undefined)
        continue;
      if (turn && !turnsOn(fork.model, landing.target)) {
        refused ??= notTurnable();
        continue;
      }
      let ok = true;
      // What its behaviours tie it to first, such as its row, which closes up.
      for (const r of rules) {
        const left = r.leave?.(fork, entity);
        if (left === undefined) continue;
        if (!left.ok) {
          ok = false;
          break;
        }
        tried.push(...left.commands);
      }
      if (!ok) continue;
      // On the line or surface it already stands on by that connector, it slides there.
      const target = landing.target;
      const own = landing.connector;
      const sameRef = (r: ConnectorRef) =>
        r.entity === target.entity &&
        r.connector === target.connector &&
        r.at?.[0] === target.at?.[0] &&
        r.at?.[1] === target.at?.[1];
      // Turned too, it is taken off and put back facing the new way, judged once.
      const slides =
        !turn &&
        (fork.model.entities.get(entity)?.components.mates ?? []).some(
          (m) => m.connector === own && sameRef(m.other),
        );
      for (const m of fork.model.entities.get(entity)?.components.mates ?? []) {
        if (inside.has(m.other.entity)) continue;
        if (slides && m.connector === own && sameRef(m.other)) continue;
        // What stands on its own line or surface, such as a toaster on a table's top,
        // stays mated there and moves with it, as in `carry`.
        const mine = connectorDefinition(fork.model, {
          entity,
          connector: m.connector,
        });
        if (mine?.line || mine?.surface) continue;
        const r = send(
          fork,
          {
            type: "Disconnect",
            from: { entity, connector: m.connector },
            to: m.other,
          },
          tried,
        );
        if (!r.ok) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (fork.model.entities.get(entity)?.components.transform) {
        if (!send(fork, { type: "ClearTransform", entity }, tried).ok) continue;
      }
      // On a level surface, such as a table's top, it keeps its facing in the world.
      const yaw = slides
        ? undefined
        : yawKeeping(fork.model, target, { entity, connector: own }, facing);
      const place = {
        from: { entity, connector: own },
        to: target,
        along: landing.along ?? 0,
        ...(landing.up === undefined ? {} : { up: landing.up }),
        ...(yaw === undefined ? {} : { yaw }),
      };
      const connect: Command = slides
        ? { type: "Slide", ...place }
        : { type: "Connect", ...place };
      const sent = send(fork, connect, tried);
      if (!sent.ok) {
        // A stand-in (`instead`) moving along what holds it, such as a hood up over its
        // stove, is refused where that is refused, not taken off onto what it stands in
        // for, as a hood onto the wall beside the stove: within its reach it stays held,
        // as `moveHeld` kept it (fixed 17 Dec 2026, after review).
        if (
          slides &&
          connectorsOf(model, entity).some(
            (d) =>
              d.name === own &&
              d.instead !== undefined &&
              !linesUpBy(fork.model, entity, own),
          )
        )
          return { ok: false, violations: sent.violations };
        if (slides && stopsAt(landing, sent.violations))
          return { ok: false, violations: sent.violations };
        if (aimedOnly) refused ??= { ok: false, violations: sent.violations };
        continue;
      }
      // Onto another part with a label of its own, the step names it, as "Move Vase onto
      // Table 2"; onto a floor, which has none, it is "Move Chair 1" (the owner, 17 Dec
      // 2026).
      const was = model.entities
        .get(entity)
        ?.components.mates?.find((m) => m.connector === own)?.other.entity;
      const onto = fork.model.entities.get(target.entity)?.components.label;
      if (!slides && was !== target.entity && onto !== undefined)
        named = `${verbOf(by, ask)} ${label} onto ${onto}`;
      // A part whose parent is the one it stood on and has now left, as an accessory's
      // host was in models built before 15 Dec 2026, takes the parent the tree as
      // composition gives it: its set, or none (fixed after review, 17 Dec 2026, as
      // `moveOnTopTo` did; see "The tree is composition; mates give the place").
      if (
        was !== undefined &&
        was !== target.entity &&
        fork.model.entities.get(entity)?.components.parent === was
      ) {
        const sent: Command[] = [];
        const failed = parentOnTop(fork, sent, entity);
        if (failed) {
          refused ??= failed;
          continue;
        }
        tried.push(...sent);
      }
    }
    const fitted = landing.carry ? [] : fitAll(fork);
    tried.push(...fitted);
    // What offers places keeps up with where it landed, such as a set's mating slots.
    const kept = afterLanding(fork, keepers, entity, model);
    if (!kept.ok) {
      refused ??= kept;
      continue;
    }
    tried.push(...kept.commands);
    if (kept.notes.length > 0)
      named = noted(named ?? `${verbOf(by, ask)} ${label}`, kept.notes);
    // What it needs where it now is: a hood over a stove needs nothing on the wall.
    const open = [
      ...openIn(fork.model, inside).filter(
        (n) => !openBefore.has(key(n)) || askedAgain.has(key(n)),
      ),
      // A part that stands on a surface needs it only while nothing else outside what
      // moves holds it: a section taken onto a wall's junction hangs there and does not
      // also stand on the floor (see "Parts held by a wall stay on the wall").
      ...standing.filter(
        ({ part }) =>
          !(fork.model.entities.get(part)?.components.mates ?? []).some(
            (m) => !inside.has(m.other.entity),
          ),
      ),
    ];
    // Standing where what it needs mates as well, such as a section put on the floor with
    // its back exactly on a wall's junction, it goes where that need takes it instead, the
    // same line or surface first, so it hangs there and does not also stand on the floor
    // (see "Standing is needed only while nothing else holds it" in the spec; fixed
    // 21 Dec 2026). Kept as it is only where nowhere else will do.
    const held = standsBy(landing)
      ? fitted.flatMap((c) =>
          c.type === "Connect" &&
          needs.has(`${c.from.entity}\u0000${c.from.connector}`)
            ? [c.to]
            : [],
        )
      : [];
    if (held.length > 0) {
      const there = (l: Landing) =>
        held.some(
          (to) =>
            l.target?.entity === to.entity &&
            l.target.connector === to.connector,
        );
      const rest = queue.splice(0);
      queue.push(...rest.filter(there), ...rest.filter((l) => !there(l)));
      if (open.length === 0) fallback ??= { tried, model: fork.model, named };
      continue;
    }
    const full = open.length === 0;
    // Where only something required when available is left open, such as a hood's hold
    // on a stove while every stove has its hood, it is kept in case nowhere has it all.
    if (!full) {
      if (
        !strict &&
        fallback === undefined &&
        open.every(({ def }) => def.required === "when-available")
      )
        fallback = { tried, model: fork.model, named };
      continue;
    }
    return commit(tried, fork.model, named);
  }
  if (fallback) return commit(fallback.tried, fallback.model, fallback.named);
  // With nothing it needs, or needing only to stand, the first refusal says why, such as
  // what it would overlap.
  if ((needed.length === 0 || standingOnly) && refused) return refused;
  // So too where it goes only where it is aimed, such as over another opening there.
  if (aimedOnly && refused) return refused;
  // Where it has places unturned, the turn is why it has none: a place there sets its
  // facing, as a wall does a wall cabinet's.
  if (
    turn &&
    landingsOf(model, entity, by, {
      ...(step ? { step } : {}),
      snap: ask.snap === true,
      ...(ask.with ? { with: ask.with } : {}),
    }).length > 0
  )
    return notTurnable();
  for (const r of rules) {
    const why = r.nowhere?.(model, entity);
    if (why) return { ok: false, violations: [why] };
  }
  return fail(
    "nowhere-to-mate",
    standingOnly
      ? `${label} has nowhere to stand`
      : `${label} has nowhere to stand where all it needs is met`,
    entity,
  );
}

/** How a step that moves by `by` as `ask` says is named: "Turn" for a turn alone. */
function verbOf(by: Vec3, ask: LandingAsk): "Move" | "Turn" {
  return ask.turn && by.every((v) => v === 0) ? "Turn" : "Move";
}

/**
 * Moves `entity` by `by` as one step, "Move <label>" ("Turn <label>" for a turn alone), or as the place it lands names it,
 * such as "Move Chair 1 to Dining set 2" (see `landOn`).
 */
export function land(
  session: Session,
  entity: EntityId,
  by: Vec3,
  step?: number,
  strict = false,
  ask: LandingAsk = {},
): ActionResult {
  return act(session, (editor) => {
    const label = editor.model.entities.get(entity)?.components.label ?? entity;
    const result = landOn(editor, entity, by, step, strict, ask);
    if (!result.ok) return result;
    return {
      ok: true,
      commands: result.commands,
      label: result.label ?? `${verbOf(by, ask)} ${label}`,
      entity,
    };
  });
}
