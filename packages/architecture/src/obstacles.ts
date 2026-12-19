// Walls as obstacles (see "Walls keep furniture out" in the spec, decided with the owner
// 19 Dec 2026): the architecture module answers the core's `obstacles` hook with each
// wall's stretch as the view draws it, its doors and windows as holes, and the parts it
// lets through, so the core's no-overlap keeps furniture from crossing it without
// knowing what a wall is. A rule on planes and openings judges a wall moved or reshaped
// against what stands in its way. Pure.

import {
  type Behaviour,
  type EntityId,
  type Model,
  type Obstacle,
  obstacleCrossings,
  type Vec3,
} from "@space-model/core";
import { edgeOf } from "./components.js";
import { spacesIn } from "./describe.js";
import { openingsIn } from "./openings.js";
import {
  floorLevel,
  insideOutline,
  outlinesOf,
  outlinesOverlap,
  type P2,
  spaceFrame,
} from "./storeys.js";
import { type Reach, spaceView } from "./view.js";

/**
 * How far the view draws planes that run on without end (metres), and so how far a wall
 * not yet ended by a corner blocks: past its last corner, and each way along a wall with
 * no corner at all.
 */
export const ROOM_REACH: Reach = { past: 2, lone: 3 };

const rotateY = (v: Vec3, yaw: number): Vec3 => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};

/**
 * For each wall, the parts it lets through: those mated with it or with an edge it
 * meets, such as a base section's back on its junction with the floor, a wall cabinet on
 * its face or a corner cabinet in its corner.
 */
function matedWithWalls(model: Model): Map<EntityId, Set<EntityId>> {
  const out = new Map<EntityId, Set<EntityId>>();
  const walls = (id: EntityId): EntityId[] => {
    const edge = edgeOf(model, id);
    return edge ? [...edge.planes] : [id];
  };
  for (const [id, e] of model.entities)
    for (const m of e.components.mates ?? [])
      for (const wall of walls(m.other.entity)) {
        const set = out.get(wall) ?? new Set<EntityId>();
        set.add(id);
        out.set(wall, set);
      }
  return out;
}

/** A room's level floor: its height in the world and its closed outlines from above. */
interface Floor {
  readonly space: EntityId;
  readonly level: number;
  readonly outlines: readonly (readonly P2[])[];
}

/**
 * How high a wall standing at `foot` in `space` blocks (decided with the owner 19 Dec
 * 2026): up to the lowest floor of another room above its own that overlaps it seen from
 * above, a split level or a mezzanine included; with none, without end. Where its room is
 * not closed, the floor above must lie over the wall's own stretch.
 */
function heightUnder(
  space: Floor | undefined,
  floors: readonly Floor[],
  foot: number,
  stretch: readonly P2[],
): number | undefined {
  let top: number | undefined;
  for (const f of floors) {
    if (f.space === space?.space || f.level <= foot + 1e-3) continue;
    const over = f.outlines.some((upper) =>
      space && space.outlines.length > 0
        ? space.outlines.some((own) => outlinesOverlap(own, upper))
        : stretch.some((p) => insideOutline(p, upper)),
    );
    if (over && (top === undefined || f.level < top)) top = f.level;
  }
  return top === undefined ? undefined : top - foot;
}

/** Every wall in the model as an obstacle, worked out once per model. */
const placed = new WeakMap<Model, readonly Obstacle[]>();

/**
 * The walls of every room as obstacles, in the world: each stretch along its floor
 * between its corners, and to its drawn end where nothing meets it yet (`ROOM_REACH`), up
 * from its floor to the floor above it or without end (`heightUnder`), with its doors and
 * windows as holes. It lets through the
 * parts mated with it or its edges, and every door and window.
 */
export function wallObstacles(model: Model): readonly Obstacle[] {
  let out = placed.get(model);
  if (out) return out;
  const mated = matedWithWalls(model);
  // Doors and windows are the building's, not furniture: a door matched between rooms
  // reaches into the wall beside its own (chosen while building).
  const openings = openingsIn(model);
  const list: Obstacle[] = [];
  const floors: Floor[] = [];
  for (const space of spacesIn(model)) {
    const level = floorLevel(model, space);
    if (level !== undefined)
      floors.push({ space, level, outlines: outlinesOf(model, space) });
  }
  for (const space of spacesIn(model)) {
    const at = spaceFrame(model, space);
    if (!at) continue;
    const world = (p: Vec3): Vec3 => {
      const r = rotateY(p, at.yaw);
      return [
        at.position[0] + r[0],
        at.position[1] + r[1],
        at.position[2] + r[2],
      ];
    };
    const own = floors.find((f) => f.space === space);
    for (const span of spaceView(model, space, ROOM_REACH).walls) {
      const from = world(span.from);
      const to = world(span.to);
      const height = heightUnder(own, floors, Math.min(from[1], to[1]), [
        [from[0], from[2]],
        [(from[0] + to[0]) / 2, (from[2] + to[2]) / 2],
        [to[0], to[2]],
      ]);
      list.push({
        entity: span.wall,
        from,
        to,
        ...(height !== undefined ? { height } : {}),
        holes: span.holes.map((h) => ({
          from: h.from,
          to: h.to,
          bottom: h.bottom,
          top: h.top,
        })),
        lets: [...new Set([...(mated.get(span.wall) ?? []), ...openings])],
      });
    }
  }
  out = list;
  placed.set(model, out);
  return out;
}

/**
 * Keeps a wall moved or reshaped, or a door or window moved or resized in it, from
 * crossing a part that stands in its way (decided with the owner 19 Dec 2026): what is
 * mated with the wall moves with it, so it is never in the way. A rule on planes and
 * openings.
 */
export const wallsClearRule: Behaviour<Record<string, never>> = {
  type: "architecture/walls-clear",
  parse: () => ({ ok: true, params: {} }),
  validate: (_command, _entity, model, _params, after) =>
    obstacleCrossings(model, after, { movedParts: false }),
};
