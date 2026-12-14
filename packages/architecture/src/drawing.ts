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

/** How near (metres) a corner snaps into line with the first corner, to close square. */
export const LINE_UP_REACH = 0.2;

/**
 * Where a wall drawn from the last of `corners` towards `pointer` ends when corners are
 * square: the first wall runs along x or z, whichever is nearer the pointer; each later
 * wall turns 90° from the one before, ending where the pointer is along that way. Once two
 * walls are drawn, an end within LINE_UP_REACH of being in line with the first corner
 * snaps into line, so the wall that closes the room is square too. With no corner yet,
 * the pointer itself.
 */
export function squareEnd(
  corners: readonly FloorPoint[],
  pointer: FloorPoint,
): FloorPoint {
  const last = corners[corners.length - 1];
  if (!last) return pointer;
  const dx = pointer[0] - last[0];
  const dz = pointer[1] - last[1];
  const prev = corners[corners.length - 2];
  if (!prev) {
    return Math.abs(dx) >= Math.abs(dz)
      ? [pointer[0], last[1]]
      : [last[0], pointer[1]];
  }
  const ux = last[0] - prev[0];
  const uz = last[1] - prev[1];
  const length = Math.hypot(ux, uz);
  if (!(length > 0)) return pointer;
  // Square to the wall before: the way it faces, or back.
  const n: FloorPoint = [-uz / length, ux / length];
  let t = dx * n[0] + dz * n[1];
  const first = corners[0] as FloorPoint;
  if (corners.length >= 3) {
    const inLine = (first[0] - last[0]) * n[0] + (first[1] - last[1]) * n[1];
    if (
      Math.abs(inLine) >= SHORTEST_WALL &&
      Math.abs(t - inLine) < LINE_UP_REACH
    )
      t = inLine;
  }
  // `+ 0` turns -0 into 0.
  return [last[0] + n[0] * t + 0, last[1] + n[1] * t + 0];
}

/** How near (metres) to the first corner a click closes the room, once two walls exist. */
export const CLOSE_REACH = 0.2;

/** What a click while drawing does: end the next wall at `end`, closing the room or not. */
export interface DrawStep {
  /** Where the wall ends: the first corner when it closes the room. */
  readonly end: FloorPoint;
  readonly closes: boolean;
  /**
   * When closing: the last wall already runs straight at the first corner, so no new wall
   * is added; the last wall is joined to the first one there instead.
   */
  readonly joinsLast: boolean;
}

/**
 * What a click at `pointer` does while drawing a room through `corners`: the wall it
 * ends, square (see `squareEnd`) unless `free`, and whether it closes the room. It closes
 * once two walls exist and either the click or the wall's end is within CLOSE_REACH of
 * the first corner, so a square wall that lands by the first corner closes the room
 * rather than stopping short of it. With no corner yet, the click itself.
 */
export function drawStep(
  corners: readonly FloorPoint[],
  pointer: FloorPoint,
  free: boolean,
): DrawStep {
  const end = free ? pointer : squareEnd(corners, pointer);
  const first = corners[0];
  const near = (p: FloorPoint) =>
    first !== undefined &&
    Math.hypot(p[0] - first[0], p[1] - first[1]) < CLOSE_REACH;
  if (
    first !== undefined &&
    corners.length >= 3 &&
    (near(pointer) || near(end))
  ) {
    return { end: first, closes: true, joinsLast: headsAt(corners, first) };
  }
  return { end, closes: false, joinsLast: false };
}

/** Whether the last wall drawn through `corners` runs straight on towards `point`. */
function headsAt(corners: readonly FloorPoint[], point: FloorPoint): boolean {
  const last = corners[corners.length - 1];
  const prev = corners[corners.length - 2];
  if (!last || !prev) return false;
  const ux = last[0] - prev[0];
  const uz = last[1] - prev[1];
  const vx = point[0] - last[0];
  const vz = point[1] - last[1];
  const across = ux * vz - uz * vx;
  const along = ux * vx + uz * vz;
  const size = Math.hypot(ux, uz) * Math.hypot(vx, vz);
  return size > 0 && along > 0 && Math.abs(across) < 1e-6 * size;
}
