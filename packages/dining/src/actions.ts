// The dining domain's actions (see "Furniture domain: dining" in the spec): placing a
// dining set as a whole, moving a chair within its set, out of it and into another, and
// which entity a drag moves. Pure: the same model and inputs give the same commands.

import {
  type ActionResult,
  act,
  placement,
  type Session,
} from "@space-model/authoring";
import type {
  Command,
  EntityId,
  Model,
  Transform,
  TypeRef,
  Vec3,
  Violation,
} from "@space-model/core";
import { type DiningData, diningData } from "./index.js";

/** A chair dropped further than this (metres) from its table's footprint leaves the set. */
export const LEAVE_DISTANCE = 1;

function refuse(code: string, message: string, entity?: EntityId) {
  const violation: Violation =
    entity === undefined ? { code, message } : { code, message, entity };
  return { ok: false as const, violations: [violation] };
}

/** Rotates about the vertical axis; positive yaw turns +z towards +x, as in the core. */
function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/** `world` seen from `frame`: the transform a child of `frame` needs to be at `world`. */
export function relativeTo(frame: Transform, world: Transform): Transform {
  const yaw = frame.yaw ?? 0;
  const d: Vec3 = [
    world.position[0] - frame.position[0],
    world.position[1] - frame.position[1],
    world.position[2] - frame.position[2],
  ];
  return {
    position: rotateY(d, -yaw),
    yaw: normaliseYaw((world.yaw ?? 0) - yaw),
  };
}

function normaliseYaw(yaw: number): number {
  const turn = 2 * Math.PI;
  const r = (((yaw + Math.PI) % turn) + turn) % turn;
  return r === 0 ? Math.PI : r - Math.PI;
}

const typeOf = (model: Model, id: EntityId) =>
  model.entities.get(id)?.components.instanceOf;

/** True for a table type of a dining set. */
export function isTable(
  type: TypeRef | undefined,
  data: DiningData = diningData,
): boolean {
  return type !== undefined && data.chairSpots.has(type);
}

/** True for the chair type of a dining set. */
export function isChair(
  type: TypeRef | undefined,
  data: DiningData = diningData,
): boolean {
  return type !== undefined && data.sets.some((s) => s.chair === type);
}

/** The dining set `entity` is in: its parent, if that group holds it and a table. */
export function setOf(
  model: Model,
  entity: EntityId,
  data: DiningData = diningData,
): EntityId | undefined {
  const parent = model.entities.get(entity)?.components.parent;
  const members = parent
    ? model.entities.get(parent)?.components.members
    : undefined;
  if (!parent || !members?.includes(entity)) return undefined;
  return tableOf(model, parent, data) === undefined ? undefined : parent;
}

/** The table in the dining set `set`, if it has one. */
export function tableOf(
  model: Model,
  set: EntityId,
  data: DiningData = diningData,
): EntityId | undefined {
  return model.entities
    .get(set)
    ?.components.members?.find((m) => isTable(typeOf(model, m), data));
}

/**
 * How far `point` is from `table`'s footprint on the floor (metres): zero over the table,
 * else the distance to the nearest point of its envelope seen from above.
 */
export function footprintDistance(
  model: Model,
  table: EntityId,
  point: Vec3,
): number {
  const at = placement(model, table);
  const envelope = model.types.get(typeOf(model, table) ?? "")?.envelope;
  if (!at || !envelope) return Number.POSITIVE_INFINITY;
  const local = relativeTo(at, { position: point }).position;
  const min = envelope.min ?? [0, 0, 0];
  const outside = (k: 0 | 2) =>
    Math.max(min[k] - local[k], 0, local[k] - (min[k] + envelope.size[k]));
  return Math.hypot(outside(0), outside(2));
}

/**
 * The entity a drag on `entity` moves: a table in a dining set anchors it, so dragging
 * the table moves the whole set; anything else moves itself.
 */
export function dragTarget(
  model: Model,
  entity: EntityId,
  data: DiningData = diningData,
): EntityId {
  if (!isTable(typeOf(model, entity), data)) return entity;
  return setOf(model, entity, data) ?? entity;
}

/**
 * Places the dining set `setId` at `transform` on the floor, as one step: a group, the
 * table at its origin and a chair at each of the table's suggested spots, all children
 * and members of the group. The core rejects it if anything overlaps.
 */
export function placeDiningSet(
  session: Session,
  setId: string,
  transform: Transform,
  data: DiningData = diningData,
): ActionResult {
  const set = data.sets.find((s) => s.id === setId);
  if (!set) return refuse("unknown-set", `There is no dining set ${setId}`);
  const spots = data.chairSpots.get(set.table) ?? [];
  return act(session, (editor, make) => {
    const group = make.group(setId.split("@")[0] ?? setId, set.label, {
      transform,
    });
    const table = make.part(set.table, {
      parent: group.id,
      transform: { position: [0, 0, 0], yaw: 0 },
    });
    const chairs = spots.map((spot) =>
      make.part(set.chair, {
        parent: group.id,
        transform: { position: spot.position, yaw: spot.yaw },
      }),
    );
    const parts = [table, ...chairs];
    const commands: Command[] = [
      group,
      ...parts.flatMap((part): Command[] => [
        part,
        { type: "AddToGroup", group: group.id, member: part.id },
      ]),
    ];
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) return result;
    }
    return {
      ok: true,
      commands,
      label: `Add ${group.label ?? set.label}`,
      entity: group.id,
      created: [group.id, ...parts.map((p) => p.id)],
    };
  });
}

/**
 * The set a chair dropped at `point` belongs to: its own if it is within the leave
 * distance of that set's table, else the set whose table is nearest within it (the
 * lower id on a tie), else none, standing free.
 */
export function setForChairAt(
  model: Model,
  chair: EntityId,
  point: Vec3,
  data: DiningData = diningData,
): EntityId | undefined {
  const own = setOf(model, chair, data);
  const ownTable = own ? tableOf(model, own, data) : undefined;
  if (
    own &&
    ownTable &&
    footprintDistance(model, ownTable, point) <= LEAVE_DISTANCE
  )
    return own;
  let best: { set: EntityId; d: number } | undefined;
  for (const [id, entity] of model.entities) {
    if (!isTable(entity.components.instanceOf, data)) continue;
    const set = setOf(model, id, data);
    if (!set || set === own) continue;
    const d = footprintDistance(model, id, point);
    if (d > LEAVE_DISTANCE) continue;
    if (!best || d < best.d || (d === best.d && set < best.set))
      best = { set, d };
  }
  return best?.set;
}

/**
 * Moves `chair` to `transform` in the world, as one step. Within the leave distance of
 * its set's table it stays in the set, at its new place relative to the set. Further
 * away it leaves the set, standing free where it was dropped, or joins the set of a
 * table it was dropped near (see `setForChairAt`).
 */
export function moveChair(
  session: Session,
  chair: EntityId,
  transform: Transform,
  data: DiningData = diningData,
): ActionResult {
  const model = session.editor.model;
  if (!model.entities.has(chair))
    return refuse("unknown-entity", `Entity ${chair} does not exist`, chair);
  if (!isChair(typeOf(model, chair), data))
    return refuse("not-a-chair", `${chair} is not a chair`, chair);
  const name = (id: EntityId) => model.entities.get(id)?.components.label ?? id;
  const from = setOf(model, chair, data);
  const to = setForChairAt(model, chair, transform.position, data);
  const world: Transform = {
    position: transform.position,
    yaw: normaliseYaw(transform.yaw ?? 0),
  };

  const commands: Command[] = [];
  let label = `Move ${name(chair)}`;
  if (to !== undefined && to === from) {
    const frame = placement(model, to);
    if (!frame) return refuse("not-placed", `${name(to)} is not placed`, to);
    commands.push({
      type: "MoveEntity",
      entity: chair,
      transform: relativeTo(frame, world),
    });
  } else {
    if (from !== undefined) {
      commands.push({ type: "RemoveFromGroup", group: from, member: chair });
    }
    if (to !== undefined) {
      const frame = placement(model, to);
      if (!frame) return refuse("not-placed", `${name(to)} is not placed`, to);
      commands.push(
        { type: "AddToGroup", group: to, member: chair },
        {
          type: "SetParent",
          entity: chair,
          parent: to,
          transform: relativeTo(frame, world),
        },
      );
      label = `Move ${name(chair)} to ${name(to)}`;
    } else if (from !== undefined) {
      commands.push({ type: "SetParent", entity: chair, transform: world });
      label = `Move ${name(chair)} out of ${name(from)}`;
    } else {
      commands.push({ type: "MoveEntity", entity: chair, transform: world });
    }
  }

  return act(session, (editor) => {
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) return result;
    }
    return { ok: true, commands, label, entity: chair };
  });
}
