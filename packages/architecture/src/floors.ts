// What stands on a room's floor (see "Standing on a room's floor" and "Parts mate, groups
// never do" in the spec, decided with the owner 15 Dec 2026). A part standing free in a
// closed room is the room's child, with a transform relative to it, and mates with the
// floor's surface, so it moves wherever the room moves. The architecture module answers
// the core's `ground` hook with these. Pure.

import { adoptCommands, groundOf, referencePart } from "@space-model/authoring";
import {
  type Command,
  type ConnectorRef,
  type EntityId,
  groundAt,
  type Model,
  type Vec3,
  worldTransform,
} from "@space-model/core";
import { planeOf } from "./components.js";
import { spacesIn } from "./describe.js";
import { insideOutline, type P2, spaceFrame } from "./storeys.js";
import { spaceView } from "./view.js";
import { isWorld, worldFloorOf } from "./world.js";

const rotateY = (v: Vec3, yaw: number): Vec3 => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};

/** A closed floor of a room, in the world: its outline seen from above and its height. */
interface PlacedFloor {
  readonly floor: EntityId;
  readonly outline: readonly P2[];
  readonly height: number;
}

/** The closed floors of `space` in the world. An open floor's drawn outline is not its extent. */
function floorsOf(model: Model, space: EntityId): PlacedFloor[] {
  const at = spaceFrame(model, space);
  if (!at) return [];
  const out: PlacedFloor[] = [];
  for (const f of spaceView(model, space, { past: 0, lone: 0 }).floors) {
    if (f.open || f.points.length < 3) continue;
    const world = f.points.map((p) => {
      const r = rotateY(p, at.yaw);
      return [
        at.position[0] + r[0],
        at.position[1] + r[1],
        at.position[2] + r[2],
      ] as Vec3;
    });
    out.push({
      floor: f.floor,
      outline: world.map((p) => [p[0], p[2]] as P2),
      height: world.reduce((sum, p) => sum + p[1], 0) / world.length,
    });
  }
  return out;
}

/**
 * The floor a part standing free at `point` (in the world) stands on: the closed floor
 * whose outline holds it seen from above, the one nearest in height where floors lie
 * over each other, the lower id on a tie. Outside every closed room, the world's floor
 * (see `world.ts`), or undefined in a model that has none yet.
 */
export function floorUnder(model: Model, point: Vec3): EntityId | undefined {
  let best: { floor: EntityId; off: number } | undefined;
  for (const space of spacesIn(model)) {
    for (const f of floorsOf(model, space)) {
      if (!insideOutline([point[0], point[2]], f.outline)) continue;
      const off = Math.abs(f.height - point[1]);
      if (
        !best ||
        off < best.off - 1e-9 ||
        (Math.abs(off - best.off) <= 1e-9 && f.floor < best.floor)
      ) {
        best = { floor: f.floor, off };
      }
    }
  }
  return best?.floor ?? worldFloorOf(model);
}

/** True for a floor plane, which parts standing free in its room mate with, or the world's floor. */
export function isFloor(model: Model, id: EntityId): boolean {
  return planeOf(model, id)?.role === "floor" || isWorld(model, id);
}

/**
 * The parts standing free but not on the floor under them, whose place is over a floor
 * of `space`, with that floor: entities with no parent that are not part of the
 * architecture, with a transform of their own in the world or standing on another
 * ground, such as the world's floor, by their own mates or, for a group, its reference
 * member's: a chair, a dining set or the first part of a free row.
 */
export function looseIn(
  model: Model,
  space: EntityId,
): { entity: EntityId; floor: EntityId }[] {
  const floors = new Set(floorsOf(model, space).map((f) => f.floor));
  const out: { entity: EntityId; floor: EntityId }[] = [];
  for (const e of model.entities.values()) {
    const c = e.components;
    if (c.parent !== undefined) continue;
    if (Object.keys(c.ext ?? {}).some((k) => k.startsWith("architecture/")))
      continue;
    const on = groundOf(model, referencePart(model, e.id) ?? e.id);
    if (c.transform === undefined && on === undefined) continue;
    let at: Vec3 | undefined;
    try {
      at = worldTransform(model, e.id)?.position;
    } catch {
      at = undefined;
    }
    const floor = at ? groundAt(model, at) : undefined;
    if (floor !== undefined && floor !== on && floors.has(floor))
      out.push({ entity: e.id, floor });
  }
  return out.sort((a, b) => (a.entity < b.entity ? -1 : 1));
}

/**
 * The commands that stand the loose parts over `space`'s floors on them, each keeping
 * where it is in the world (see `looseIn`): a part mated with the floor, which then
 * places it alone, or a group's members mated with the floor, which then places the
 * group from its reference member (see `adoptCommands`). Nothing takes the room as its
 * parent.
 */
export function adoptLoose(model: Model, space: EntityId): Command[] {
  return looseIn(model, space).flatMap(({ entity }) =>
    adoptCommands(model, entity),
  );
}

/**
 * Whether a floor's surface, or the world's floor's, reaches `point`: where the floor is
 * the one under it (`floorUnder`), so a room's floor ends at its outline and the world's
 * floor begins there. Undefined for any other connector.
 */
export function floorCovers(
  model: Model,
  ref: ConnectorRef,
  point: Vec3,
): boolean | undefined {
  if (!isFloor(model, ref.entity)) return undefined;
  return floorUnder(model, point) === ref.entity;
}
