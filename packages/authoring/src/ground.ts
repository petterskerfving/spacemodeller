// Parts standing on the floor (see "The tree is composition; mates give the place" in
// the spec, decided with the owner 15 Dec 2026). A part on the floor, such as a chair,
// mates with it: its point connector (a `bottom`) with a level surface the floor offers,
// and that mate alone places it, with no parent and no transform of its own, so it moves
// with its room. Outside every room a part stands on the world's floor in the same way,
// made in the step that first stands something there where a domain module makes one
// (`makeGroundAt`); in a model with no such module it keeps a transform and no mate. A part whose type has no connector for the floor, such as an older version,
// keeps a transform in the world. A group never mates and has no parent: its members
// are its children, with transforms relative to it, and mate with the floor; standing on
// a floor, the group has no transform of its own and is placed from its reference member
// (the anchor, else the first slot's article; see `referenceOf` in the core), so it too
// moves with its room, or with the world's floor outside every room. The authoring layer
// knows no rooms: it
// asks the core what stands under a point (`groundAt`) and what is a ground
// (`isGround`). Pure.

import {
  type Command,
  type ConnectorDef,
  connectorsOf,
  domainPlacement,
  type Editor,
  type EntityId,
  groundAt,
  isGround,
  isLevel,
  type Model,
  makeGroundAt,
  referenceMember,
  referenceOf,
  rowOfPart,
  type Transform,
  type Vec3,
  type Violation,
} from "@space-model/core";
import { compatibleKinds, placement } from "./connectors.js";
import {
  type Frame,
  frameOf,
  frameOnLine,
  normalizeYaw,
  rotateY,
  unit,
  worldOf,
} from "./hosts.js";

type Failure = { ok: false; violations: readonly Violation[] };

/**
 * Where the ray from `origin` along `direction` first meets the ground, such as an upper
 * storey's floor seen from above, or undefined where it meets none: a point on a level
 * surface where the ground (`groundAt`) is the part offering that surface, nearest the
 * origin. So a part is put where the pointer points, on the floor it sees there (17 Dec
 * 2026, following the owner's answer that a floor above a part never counts).
 */
export function groundAimedAt(
  model: Model,
  origin: Vec3,
  direction: Vec3,
): Vec3 | undefined {
  if (Math.abs(direction[1]) < 1e-12) return undefined;
  let best: { t: number; hit: Vec3 } | undefined;
  for (const [id] of model.entities) {
    for (const def of connectorsOf(model, id)) {
      if (!def.surface || !isLevel(def.surface)) continue;
      const at = frameOnLine(model, { entity: id, connector: def.name }, 0, 0);
      if (!at) continue;
      const t = (at.position[1] - origin[1]) / direction[1];
      if (t <= 0 || (best && t >= best.t)) continue;
      const hit: Vec3 = [
        origin[0] + t * direction[0],
        at.position[1],
        origin[2] + t * direction[2],
      ];
      if (groundAt(model, hit) === id) best = { t, hit };
    }
  }
  return best?.hit;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** `world` as the transform of a child of `frame`. */
function within(frame: Frame, world: Frame): Transform {
  return {
    position: rotateY(sub(world.position, frame.position), -frame.yaw),
    yaw: normalizeYaw(world.yaw - frame.yaw),
  };
}

function frameAt(model: Model, id: EntityId): Frame | undefined {
  const at = placement(model, id);
  return at && { position: at.position, yaw: at.yaw ?? 0 };
}

/**
 * What a part mating with a connector of `id` belongs to: for an entity a domain module
 * places within its parent, such as a room's floor or the edge a wall's junction runs
 * along, that parent (the room); otherwise `id` itself, such as a table whose top a
 * lamp stands on.
 */
export function ownerOf(model: Model, id: EntityId): EntityId {
  const parent = model.entities.get(id)?.components.parent;
  return parent !== undefined && domainPlacement(model, id) !== undefined
    ? parent
    : id;
}

/** True for an entity that owns a ground, such as a room with a floor. */
export function ownsGround(model: Model, id: EntityId): boolean {
  for (const e of model.entities.values())
    if (e.components.parent === id && isGround(model, e.id)) return true;
  return false;
}

/** True for a group: an entity with members and no type, such as a dining set. */
function isGroup(model: Model, id: EntityId): boolean {
  const c = model.entities.get(id)?.components;
  return c?.members !== undefined && c.instanceOf === undefined;
}

/**
 * True when `entity` stands free: a part or a group with a transform of its own, or a
 * part placed by its floor mate alone, whose parent is nothing, a ground or the owner of
 * a ground (as models made before the tree was composition have it, such as a room), or
 * a part of a row standing under one of those. A member of a set, a part on a top or a
 * part hanging on a wall does not.
 */
export function standsFree(model: Model, entity: EntityId): boolean {
  const c = model.entities.get(entity)?.components;
  if (!c) return false;
  if (!c.transform && !standsOnFloor(model, entity)) return false;
  // A part of a row stands on the floor itself, as its row has no place to stand of its
  // own: what counts is what its row stands under.
  const row = rowOfPart(model, entity);
  const parent =
    row === undefined ? c.parent : model.entities.get(row)?.components.parent;
  return (
    parent === undefined || isGround(model, parent) || ownsGround(model, parent)
  );
}

/**
 * What `entity`, standing free, stands on: the ground it is the child of (as built before
 * 15 Dec 2026) or mates with. Undefined in the world.
 */
export function groundOf(model: Model, entity: EntityId): EntityId | undefined {
  const parent = model.entities.get(entity)?.components.parent;
  if (parent !== undefined && isGround(model, parent)) return parent;
  return floorMatesOf(model, entity)[0]?.other.entity;
}

/** `entity`'s mates with a ground, such as a chair's with the floor. */
export function floorMatesOf(model: Model, entity: EntityId) {
  return (model.entities.get(entity)?.components.mates ?? []).filter((m) =>
    isGround(model, m.other.entity),
  );
}

/**
 * The part a group is placed from: its reference member, or with a set nested as its
 * reference member, that set's own, and so on (see `referenceOf` in the core). The
 * entity itself for a part.
 */
export function referencePart(
  model: Model,
  entity: EntityId,
): EntityId | undefined {
  let at: EntityId | undefined = entity;
  const seen = new Set<EntityId>();
  while (at !== undefined && isGroup(model, at) && !seen.has(at)) {
    seen.add(at);
    at = referenceMember(model, at);
  }
  return at;
}

/**
 * The outermost set `entity` is nested in through parents that are groups holding it as
 * a member, or `entity` itself when it is in none.
 */
function outermostGroup(model: Model, entity: EntityId): EntityId {
  let at = entity;
  for (;;) {
    const parent = model.entities.get(at)?.components.parent;
    if (
      parent === undefined ||
      !isGroup(model, parent) ||
      !(model.entities.get(parent)?.components.members ?? []).includes(at)
    )
      return at;
    at = parent;
  }
}

/**
 * True when the floor places `entity`: a part by its floor mate, or a group by its
 * reference part's.
 */
function standsOnFloor(model: Model, entity: EntityId): boolean {
  const reference = referencePart(model, entity);
  return reference !== undefined && floorMatesOf(model, reference).length > 0;
}

/** The level surface of `ground` that `entity` stands on, and the part's own connector. */
export function floorConnectorOf(
  model: Model,
  entity: EntityId,
  ground: EntityId,
): { own: ConnectorDef; floor: ConnectorDef } | undefined {
  const floors = connectorsOf(model, ground).filter(
    (d) => d.surface !== undefined && isLevel(d.surface),
  );
  if (floors.length === 0) return undefined;
  for (const own of connectorsOf(model, entity)) {
    if (own.line || own.surface || own.grid || own.snap) continue;
    const kinds = compatibleKinds(model, own.kind);
    const floor = floors.find((f) => kinds.has(f.kind));
    if (floor) return { own, floor };
  }
  return undefined;
}

/**
 * The `Connect` that mates `entity`, its own connector at `at` (its placement in the
 * world), with the floor `ground` under it. Undefined when its type has no connector for
 * the floor or the floor is not placed.
 */
function floorConnect(
  model: Model,
  entity: EntityId,
  ground: EntityId,
  at: Frame,
): Command | undefined {
  const fit = floorConnectorOf(model, entity, ground);
  const g = frameAt(model, ground);
  if (!fit || !g || !fit.floor.surface) return undefined;
  const floor = worldOf(g, frameOf(fit.floor));
  const own = worldOf(at, frameOf(fit.own));
  const local = rotateY(sub(own.position, floor.position), -floor.yaw);
  const yaw = normalizeYaw(own.yaw - floor.yaw);
  return {
    type: "Connect",
    from: { entity, connector: fit.own.name },
    to: { entity: ground, connector: fit.floor.name },
    along: dot(local, unit(fit.floor.surface.direction)),
    up: dot(local, unit(fit.floor.surface.up)),
    ...(Math.abs(yaw) > 1e-12 ? { yaw } : {}),
  };
}

/** The height of `ground`'s level surface, if it has one and is placed. */
function floorHeight(model: Model, ground: EntityId): number | undefined {
  const g = frameAt(model, ground);
  const def = connectorsOf(model, ground).find(
    (d) => d.surface !== undefined && isLevel(d.surface),
  );
  return g && def ? worldOf(g, frameOf(def)).position[1] : undefined;
}

/**
 * The parts that stand on the floor for `entity`, standing free: itself if it is a part,
 * or a group's members that are its children with a transform of their own, such as the
 * table and chairs of a dining set or a bookcase's side panels.
 */
function standersOf(model: Model, entity: EntityId): EntityId[] {
  if (!isGroup(model, entity)) return [entity];
  return (model.entities.get(entity)?.components.members ?? []).flatMap((m) => {
    const c = model.entities.get(m)?.components;
    if (c?.parent !== entity || c.transform === undefined) return [];
    // A set nested in it stands on the floor by its own members.
    return isGroup(model, m) ? standersOf(model, m) : [m];
  });
}

/**
 * The commands that stand the loose `entity` (a part or a group) on the floor it is over,
 * without moving it: a part's floor mate, which then places it alone; or, for a group,
 * the floor mates of its members, and no transform of its own once its reference member
 * is mated, so the floor places it too. A part standing on another ground, such as the
 * world's floor, lets go of it first. No parent is given. Empty over no floor. For what
 * stands loose in a room as it is shaped or connected.
 */
export function adoptCommands(model: Model, entity: EntityId): Command[] {
  const at = frameAt(model, entity);
  const ground = at && groundAt(model, at.position);
  if (!at || ground === undefined || !frameAt(model, ground)) return [];
  /** The part mated with the ground under it, letting go of any other first. */
  const adopt = (part: EntityId, p: Frame, under: EntityId) => {
    const mates = floorMatesOf(model, part);
    if (mates.some((m) => m.other.entity === under)) return undefined;
    const mate = floorConnect(model, part, under, p);
    if (!mate) return undefined;
    const off: Command[] = mates.map((m) => ({
      type: "Disconnect",
      from: { entity: part, connector: m.connector },
      to: m.other,
    }));
    return [...off, mate];
  };
  if (!isGroup(model, entity)) {
    const mate = adopt(entity, at, ground);
    if (!mate) return [];
    return model.entities.get(entity)?.components.transform
      ? [...mate, { type: "ClearTransform", entity }]
      : mate;
  }
  const out: Command[] = [];
  const mated = new Set<EntityId>();
  for (const part of standersOf(model, entity)) {
    const p = frameAt(model, part);
    const under = p && groundAt(model, p.position);
    if (!p || under === undefined) continue;
    if (floorMatesOf(model, part).some((m) => m.other.entity === under)) {
      mated.add(part);
      continue;
    }
    const mate = adopt(part, p, under);
    if (mate) {
      out.push(...mate);
      mated.add(part);
    }
  }
  const reference = referencePart(model, entity);
  const c = model.entities.get(entity)?.components;
  if (
    reference !== undefined &&
    mated.has(reference) &&
    c?.transform &&
    c.parent === undefined
  )
    out.push({ type: "ClearTransform", entity });
  return out;
}

function send(
  editor: Editor,
  commands: Command[],
  command: Command,
): Failure | undefined {
  const result = editor.dispatch(command);
  if (!result.ok) return result;
  commands.push(command);
  return undefined;
}

function refuse(code: string, message: string, entity: EntityId): Failure {
  return { ok: false, violations: [{ code, message, entity }] };
}

/**
 * Before `entity` moves: when the set it is in, perhaps through sets nested in each other,
 * is placed from `entity` or a part in it (see `referencePart`), gives that set its place
 * in the world as a transform of its own, so it and its other members stay placed while
 * `entity` is lifted. `lowerOn` takes it away again once the part stands on the floor.
 */
export function pinOn(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
): Failure | undefined {
  const model = editor.model;
  const outer = outermostGroup(model, entity);
  if (outer === entity || referenceOf(model, outer) === undefined)
    return undefined;
  // Whether the part the set is placed from is `entity` or in it.
  let at = referencePart(model, outer);
  while (at !== undefined && at !== entity)
    at = model.entities.get(at)?.components.parent;
  if (at === undefined) return undefined;
  const where = frameAt(model, outer);
  if (!where) return refuse("not-placed", `${outer} is not placed`, outer);
  return send(editor, commands, {
    type: "MoveEntity",
    entity: outer,
    transform: { position: where.position, yaw: where.yaw ?? 0 },
  });
}

/**
 * Takes apart the floor mates of `entity` and of what stands on the floor for it, before a
 * move. When `entity` is the member its set is placed from (see `referenceOf` in the
 * core), the set is first given its place in the world as a transform of its own, so it
 * and its other members stay placed while that member is lifted; `lowerOn` on the set
 * takes the transform away again once the member stands on the floor.
 */
export function liftOn(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
): Failure | undefined {
  const pinned = pinOn(editor, commands, entity);
  if (pinned) return pinned;
  for (const part of [entity, ...standersOf(editor.model, entity)]) {
    for (const mate of floorMatesOf(editor.model, part)) {
      const failed = send(editor, commands, {
        type: "Disconnect",
        from: { entity: part, connector: mate.connector },
        to: mate.other,
      });
      if (failed) return failed;
    }
  }
  return undefined;
}

/**
 * Mates what stands on the floor for `entity` (itself, or a group's members) with the
 * floor under each, where its type has a connector for it and it has no floor mate yet.
 * A member over another floor than its group mates with that one (decided with the
 * owner); one over no floor stands in the world. A group standing free whose parent is
 * not the owner of the floor under it, as one a room was drawn around, takes it first
 * (see `standFreeOn`).
 */
export function lowerOn(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
): Failure | undefined {
  // A group standing free that a room is the parent of, as models made before the tree
  // was composition have it, leaves it first (see `standFreeOn`).
  if (
    isGroup(editor.model, entity) &&
    standsFree(editor.model, entity) &&
    editor.model.entities.get(entity)?.components.parent !== undefined
  )
    return standFreeOn(editor, commands, entity);
  for (const part of standersOf(editor.model, entity)) {
    const model = editor.model;
    if (floorMatesOf(model, part).length > 0) continue;
    const at = frameAt(model, part);
    if (!at) continue;
    const ground = groundOn(editor, commands, part, at.position);
    if (typeof ground === "object") return ground;
    if (ground === undefined) continue;
    const mate = floorConnect(editor.model, part, ground, at);
    if (!mate) continue;
    const failed = send(editor, commands, mate);
    if (failed) return failed;
    const settled = settleOn(editor, commands, part);
    if (settled) return settled;
  }
  // The set placed from it, perhaps through sets nested in it, settles too.
  return isGroup(editor.model, entity)
    ? settleOn(editor, commands, outermostGroup(editor.model, entity))
    : undefined;
}

/**
 * Takes away the transform of `entity`, standing free with no parent and placed by the
 * floor (a part by its mate, a group by its reference member's), so that the floor alone
 * places it and it moves with its room.
 */
export function settleOn(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
): Failure | undefined {
  const c = editor.model.entities.get(entity)?.components;
  // A part of a row is placed by its mates as one with no parent is (see `standFreeOn`).
  if (
    !c?.transform ||
    (c.parent !== undefined && rowOfPart(editor.model, entity) === undefined)
  )
    return undefined;
  if (!standsOnFloor(editor.model, entity)) return undefined;
  return send(editor, commands, { type: "ClearTransform", entity });
}

/**
 * Stands `entity`, a part or a group standing free or about to, at `world` (or where it
 * is, without `world`) on the floor under it: at the height of the floor, with no
 * parent, its parts mated with the floor, which then places it with no transform of its
 * own. In the world outside every room it keeps a transform in the world and no mate.
 * Sends the commands to `editor` and adds them to `commands`; the editor is left
 * part-way on failure.
 */
export function standFreeOn(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
  world?: Transform,
): Failure | undefined {
  const here = frameAt(editor.model, entity);
  const at: Frame | undefined = world
    ? { position: world.position, yaw: normalizeYaw(world.yaw ?? 0) }
    : here;
  if (!at) return refuse("not-placed", `${entity} is not placed`, entity);
  const ground = groundOn(editor, commands, entity, at.position);
  if (typeof ground === "object") return ground;
  const model = editor.model;
  if (ground !== undefined && !frameAt(model, ground))
    return refuse("not-placed", "The floor there is not placed", entity);
  const lifted = liftOn(editor, commands, entity);
  if (lifted) return lifted;
  // On a floor, a part with a connector for it, or a group, stands at the floor's height:
  // a part by that connector, which may be lower than its origin, as at the foot of legs.
  const foot =
    ground === undefined || isGroup(model, entity)
      ? undefined
      : floorConnectorOf(model, entity, ground);
  const level =
    ground !== undefined && (isGroup(model, entity) || foot)
      ? floorHeight(model, ground)
      : undefined;
  const height =
    level === undefined
      ? undefined
      : level - (foot?.own.frame.position[1] ?? 0);
  const target: Frame =
    height === undefined
      ? at
      : { position: [at.position[0], height, at.position[2]], yaw: at.yaw };
  // Nothing takes the floor's owner as its parent: the floor places a part by its mate
  // and a group by its reference member's. Until then it is given its place in the world.
  const parent = model.entities.get(entity)?.components.parent;
  const transform = within({ position: [0, 0, 0], yaw: 0 }, target);
  const moves =
    world !== undefined ||
    !here ||
    !model.entities.get(entity)?.components.transform ||
    Math.abs(here.position[1] - target.position[1]) > 1e-9;
  // A part or group with a parent, such as a room in models made before, leaves it; a
  // part of a row stays in it, its place given within its row until the floor holds it
  // (see "Every part stands on the floor by its bottom" in the spec).
  const row = rowOfPart(model, entity);
  const rowAt = row === undefined ? undefined : frameAt(model, row);
  const command: Command | undefined =
    row !== undefined && rowAt
      ? { type: "MoveEntity", entity, transform: within(rowAt, target) }
      : parent !== undefined
        ? { type: "SetParent", entity, transform }
        : moves
          ? { type: "MoveEntity", entity, transform }
          : undefined;
  if (command) {
    const failed = send(editor, commands, command);
    if (failed) return failed;
  }
  return lowerOn(editor, commands, entity);
}

/**
 * The ground under `point` for `entity`, made first where the model has none there yet,
 * such as the world's floor (see `makeGroundAt` in the core), when what stands on the
 * floor for `entity` (itself, or a group's members) would stand on it: the commands that
 * make it are sent to `editor` and added to `commands`. Undefined where there is none.
 */
function groundOn(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
  point: Vec3,
): EntityId | undefined | Failure {
  const ground = groundAt(editor.model, point);
  if (ground !== undefined) return ground;
  const made = makeGroundAt(editor.model, point);
  if (made.length === 0) return undefined;
  // Tried on a fork first, so nothing is made that it would not stand on.
  const fork = editor.fork();
  for (const command of made) if (!fork.dispatch(command).ok) return undefined;
  const there = groundAt(fork.model, point);
  if (
    there === undefined ||
    !standersOf(fork.model, entity).some(
      (part) => floorConnectorOf(fork.model, part, there) !== undefined,
    )
  )
    return undefined;
  for (const command of made) {
    const failed = send(editor, commands, command);
    if (failed) return failed;
  }
  return there;
}

/**
 * Stands `entity`, if it stands free, on the floor it is over now (see `standFreeOn`):
 * after a move, onto the floor it has come to or off the one it left, and its parts
 * mated with the floor again. A member of a group mates with the floor where it now is.
 * Nothing for anything else.
 */
export function regroundOn(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
): Failure | undefined {
  const model = editor.model;
  if (standsFree(model, entity)) return standFreeOn(editor, commands, entity);
  // A member of a group standing free, or of a set nested in one, mates with the floor
  // where it now is.
  const c = model.entities.get(entity)?.components;
  const parent = c?.parent;
  return parent !== undefined &&
    isGroup(model, parent) &&
    c?.transform !== undefined &&
    (model.entities.get(parent)?.components.members ?? []).includes(entity)
    ? lowerOn(editor, commands, outermostGroup(model, entity))
    : undefined;
}

/**
 * Takes `entity` off the floor it stands on, keeping where it is, for a part about to be
 * held by something else, such as a wall or a neighbour in a row: its floor mates are
 * taken apart, and a floor as its parent (as models made before 15 Dec 2026 have it)
 * gives way to none. Its parent as a room stays.
 */
export function offGroundOn(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
): Failure | undefined {
  const lifted = liftOn(editor, commands, entity);
  if (lifted) return lifted;
  const parent = editor.model.entities.get(entity)?.components.parent;
  if (parent === undefined || !isGround(editor.model, parent)) return undefined;
  return send(editor, commands, { type: "SetParent", entity });
}

/**
 * What is in `owner`, such as a room (see "The tree is composition; mates give the
 * place" in the spec): the parts mated with what it owns (its floor, the junctions and
 * surfaces of its walls), and what stands on those in turn, such as a lamp on a chair
 * or a hood over a stove, with the groups any of them is a member of. Not the room's
 * own entities. Sorted by id. Pure.
 */
export function contentsOf(model: Model, owner: EntityId): EntityId[] {
  const own = new Set<EntityId>();
  for (const e of model.entities.values())
    if (e.id === owner || ownerOf(model, e.id) === owner) own.add(e.id);
  const found = new Set<EntityId>();
  const queue = [...own];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const mate of model.entities.get(next)?.components.mates ?? []) {
      const other = mate.other.entity;
      if (own.has(other) || found.has(other)) continue;
      // Another room's floor or wall, reached through a set across a doorway: not in it.
      if (ownerOf(model, other) !== other || ownsGround(model, other)) continue;
      found.add(other);
      queue.push(other);
    }
  }
  for (const e of model.entities.values())
    if (e.components.members?.some((m) => found.has(m))) found.add(e.id);
  return [...found].sort();
}
