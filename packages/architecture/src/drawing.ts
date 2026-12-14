// Drawing a room as a line of corners on the floor, seen from above: pure helpers a client
// turns clicks into walls with.

import type { Corner } from "./components.js";

/** A point on the floor, in the space's frame: x and z. */
export type FloorPoint = readonly [x: number, z: number];

/** Below this length (metres) a wall drawn between two points has no direction. */
export const SHORTEST_WALL = 0.01;

/**
 * The way a wall drawn from `from` to `to` faces: to the left of the drawing direction
 * seen from above (y up, so x to the right and z towards the bottom of a plan), so a
 * room drawn counter-clockwise faces its walls inwards.
 * Undefined when the points are too close to give a direction.
 */
export function facingOf(
  from: FloorPoint,
  to: FloorPoint,
): FloorPoint | undefined {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const length = Math.hypot(dx, dz);
  if (!(length >= SHORTEST_WALL)) return undefined;
  // `+ 0` turns -0 into 0.
  return [dz / length + 0, -dx / length + 0];
}

/**
 * The corner where a line drawn from `a` through `b` turns towards `c`: convex where it
 * turns towards the way its walls face, concave where it turns away. Undefined where it
 * goes straight on or back, as two parallel walls never meet.
 */
export function cornerOf(
  a: FloorPoint,
  b: FloorPoint,
  c: FloorPoint,
): Corner | undefined {
  const into = facingOf(a, b);
  const out = facingOf(b, c);
  if (!into || !out) return undefined;
  // The sine of the turn, the same for the facings as for the directions; negative is a
  // turn to the left seen from above, towards the way the walls face.
  const turn = into[0] * out[1] - into[1] * out[0];
  if (Math.abs(turn) < 1e-6) return undefined;
  return turn < 0 ? "convex" : "concave";
}
