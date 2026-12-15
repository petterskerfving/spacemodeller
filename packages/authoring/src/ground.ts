// Parts standing free on the floor (see "Standing on a room's floor" in the spec,
// decided with the owner 15 Dec 2026). A part standing free, such as a chair, a dining
// set or the first part of a free row, is the child of what a domain module says it
// stands on where it is, such as the floor of the room around it, with a transform
// relative to it; outside every room it stands in the world. The authoring layer knows
// no rooms: it asks the core (`groundAt`, `isGround`). Pure.

import {
  type Command,
  type EntityId,
  groundAt,
  isGround,
  type Model,
  type Transform,
  type Vec3,
} from "@space-model/core";
import { placement } from "./connectors.js";
import { normalizeYaw } from "./hosts.js";

interface Frame {
  readonly position: Vec3;
  readonly yaw: number;
}

const rotateY = (v: Vec3, yaw: number): Vec3 => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};

/** `world` as the transform of a child of `frame`. */
function within(frame: Frame, world: Transform): Transform {
  const d: Vec3 = [
    world.position[0] - frame.position[0],
    world.position[1] - frame.position[1],
    world.position[2] - frame.position[2],
  ];
  return {
    position: rotateY(d, -frame.yaw),
    yaw: normalizeYaw((world.yaw ?? 0) - frame.yaw),
  };
}

/** True when `entity` stands free: no parent, or a parent it stands on (a floor). */
export function standsFree(model: Model, entity: EntityId): boolean {
  const parent = model.entities.get(entity)?.components.parent;
  return parent === undefined || isGround(model, parent);
}

/** What `entity` stands on, if it stands free on something rather than in the world. */
export function groundOf(model: Model, entity: EntityId): EntityId | undefined {
  const parent = model.entities.get(entity)?.components.parent;
  return parent !== undefined && isGround(model, parent) ? parent : undefined;
}

/**
 * The command that puts `entity`, standing free or about to, at `world`: on what it
 * stands on there (see `groundAt`), with a transform relative to it. A `MoveEntity`
 * where that is already its parent, else a `SetParent` onto it, or off every ground into
 * the world. Undefined when the ground under `world` is not placed.
 */
export function standFree(
  model: Model,
  entity: EntityId,
  world: Transform,
): Command | undefined {
  const at: Transform = {
    position: world.position,
    yaw: normalizeYaw(world.yaw ?? 0),
  };
  const ground = groundAt(model, at.position);
  const placed = ground === undefined ? undefined : placement(model, ground);
  const frame = placed && { position: placed.position, yaw: placed.yaw ?? 0 };
  if (ground !== undefined && !frame) return undefined;
  const transform = frame ? within(frame, at) : at;
  const parent = model.entities.get(entity)?.components.parent;
  if (parent === ground) return { type: "MoveEntity", entity, transform };
  if (ground === undefined) return { type: "SetParent", entity, transform };
  return { type: "SetParent", entity, parent: ground, transform };
}

/**
 * The command that puts `entity`, standing free, on what it stands on where it now is:
 * onto the floor it has come to, or off a floor it has left. Undefined when it stands on
 * the right one already, is not placed, or does not stand free.
 */
export function reground(model: Model, entity: EntityId): Command | undefined {
  if (!standsFree(model, entity)) return undefined;
  const at = placement(model, entity);
  if (!at) return undefined;
  if (groundAt(model, at.position) === groundOf(model, entity))
    return undefined;
  return standFree(model, entity, at);
}

/**
 * The command that takes `entity` off the floor it stands on, keeping where it is, for a
 * part about to be held by something else, such as a wall or a neighbour in a row.
 * Undefined when it stands on no floor.
 */
export function offGround(model: Model, entity: EntityId): Command | undefined {
  return groundOf(model, entity) === undefined
    ? undefined
    : { type: "SetParent", entity };
}
