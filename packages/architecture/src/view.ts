// What a client draws for a space: each wall's stretch along the floor, with which ends
// are open, and each floor's outline. In the space's frame. Unbounded planes run on
// without end in the model; here they are cut a reach past what is known, and the ends
// so cut are marked open, for a client to fade. Pure.

import type { EntityId, Model, Vec3 } from "@space-model/core";
import type { Plane } from "./components.js";
import {
  cross,
  dot,
  EPSILON,
  edgeBetween,
  edgesOf,
  intersect,
  meet,
  planesOf,
} from "./geometry.js";
import { isDoor, openingRect, openingsOn, wallLine } from "./openings.js";

/** How far drawings reach where the model runs on without end, in metres. */
export interface Reach {
  /** Past the last known corner. */
  readonly past: number;
  /** Each way along a wall with no corner at all, and around a floor with no walls. */
  readonly lone: number;
}

/**
 * A hole in a wall's stretch, for a door or a window: across from `from` to `to`, in
 * metres along the stretch from its `from` end, and up from `bottom` to `top`.
 */
export interface WallHole {
  readonly opening: EntityId;
  readonly from: number;
  readonly to: number;
  readonly bottom: number;
  readonly top: number;
  /** A window, which has no model: drawn with a pane to pick it by. */
  readonly window: boolean;
}

/** A wall's stretch along a floor: from left to right as you face it from inside. */
export interface WallSpan {
  readonly wall: EntityId;
  readonly floor: EntityId;
  readonly from: Vec3;
  readonly to: Vec3;
  /** Whether the stretch was cut at that end rather than ended by a corner. */
  readonly openFrom: boolean;
  readonly openTo: boolean;
  /** Into the space, the wall's normal. */
  readonly normal: Vec3;
  /** Up the wall, a unit vector in its plane, across the stretch. */
  readonly up: Vec3;
  /** Its doors and windows, in order along it. */
  readonly holes: readonly WallHole[];
}

/** A floor's outline, in order, counter-clockwise seen from its side that faces up. */
export interface FloorOutline {
  readonly floor: EntityId;
  readonly points: readonly Vec3[];
  /** Whether part of the outline is a cut, not walls all round. */
  readonly open: boolean;
  /** Up from the floor, its normal. */
  readonly normal: Vec3;
}

export interface SpaceView {
  readonly space: EntityId;
  readonly walls: readonly WallSpan[];
  readonly floors: readonly FloorOutline[];
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: Vec3): Vec3 => scale(a, 1 / Math.hypot(a[0], a[1], a[2]));
const near = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6;

/** The direction along the floor, away from the wall, into the space. */
function inward(floor: Plane, wall: Plane): Vec3 {
  const n = wall.normal;
  const f = floor.normal;
  const along = add(n, scale(f, -dot(n, f)));
  return unit(along);
}

/** A wall's stretch along a floor, from the corners its edges make. */
function spanOf(
  wallId: EntityId,
  wall: Plane,
  floorId: EntityId,
  floor: Plane,
  planes: ReadonlyMap<EntityId, Plane>,
  edges: ReturnType<typeof edgesOf>,
  reach: Reach,
): WallSpan | undefined {
  const line = intersect(floor, wall);
  if (!line) return undefined;
  const d = line.direction;
  // The wall's surface lies on one side of each corner: past it, along +d or -d.
  let lo = Number.NEGATIVE_INFINITY;
  let hi = Number.POSITIVE_INFINITY;
  const all: number[] = [];
  for (const [otherId, other] of planes) {
    if (otherId === wallId || otherId === floorId) continue;
    const edgeId = edgeBetween(edges, wallId, otherId);
    if (edgeId === undefined || !edgeBetween(edges, floorId, otherId)) continue;
    const corner = meet(wall, floor, other);
    if (!corner) continue;
    const t = dot(add(corner, scale(line.point, -1)), d);
    all.push(t);
    const facing = dot(other.normal, d);
    if (Math.abs(facing) < EPSILON) continue;
    const convex = edges.get(edgeId)?.corner === "convex";
    const side = facing > 0 === convex ? 1 : -1;
    if (side > 0) lo = Math.max(lo, t);
    else hi = Math.min(hi, t);
  }
  if (lo > hi) {
    // Corner flags that disagree: draw between the outermost corners.
    lo = Math.min(...all);
    hi = Math.max(...all);
  }
  const openFrom = lo === Number.NEGATIVE_INFINITY;
  const openTo = hi === Number.POSITIVE_INFINITY;
  if (openFrom && openTo) {
    lo = -reach.lone;
    hi = reach.lone;
  } else if (openFrom) lo = hi - reach.past;
  else if (openTo) hi = lo + reach.past;
  let up = unit(cross(wall.normal, d));
  if (dot(up, floor.normal) < 0) up = scale(up, -1);
  return {
    wall: wallId,
    floor: floorId,
    from: add(line.point, scale(d, lo)),
    to: add(line.point, scale(d, hi)),
    openFrom,
    openTo,
    normal: wall.normal,
    up,
    holes: [],
  };
}

/** A wall's doors and windows, measured along its stretch from the stretch's start. */
function holesIn(model: Model, span: WallSpan): WallHole[] {
  const line = wallLine(model, span.wall);
  if (!line) return [];
  const start = dot(add(span.from, scale(line.point, -1)), line.direction);
  const holes: WallHole[] = [];
  for (const id of openingsOn(model, span.wall)) {
    const rect = openingRect(model, id);
    if (!rect) continue;
    holes.push({
      opening: id,
      from: rect.from - start,
      to: rect.to - start,
      bottom: rect.bottom,
      top: rect.top,
      window: !isDoor(model, id),
    });
  }
  return holes;
}

/** Chains spans end to start: closed loops first found, then open runs. */
function chains(
  spans: readonly WallSpan[],
): { run: WallSpan[]; closed: boolean }[] {
  const next = (s: WallSpan) =>
    s.openTo
      ? undefined
      : spans.find((o) => !o.openFrom && o !== s && near(o.from, s.to));
  const hasPrev = (s: WallSpan) =>
    !s.openFrom &&
    spans.some((o) => !o.openTo && o !== s && near(o.to, s.from));
  const used = new Set<WallSpan>();
  const out: { run: WallSpan[]; closed: boolean }[] = [];
  const walk = (start: WallSpan) => {
    const run: WallSpan[] = [];
    let at: WallSpan | undefined = start;
    while (at && !used.has(at)) {
      used.add(at);
      run.push(at);
      at = next(at);
    }
    return { run, closed: at === start };
  };
  for (const s of spans) if (!used.has(s) && !hasPrev(s)) out.push(walk(s));
  for (const s of spans) if (!used.has(s)) out.push(walk(s));
  return out;
}

/**
 * Whether a closed outline crosses or touches itself, seen from where `up` points: any two
 * edges that are not neighbours share a point.
 */
export function crosses(points: readonly Vec3[], up: Vec3): boolean {
  const a = unit(cross(up, Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]));
  const b = cross(up, a);
  const flat = points.map((p): [number, number] => [dot(p, a), dot(p, b)]);
  const side = (
    p: [number, number],
    q: [number, number],
    r: [number, number],
  ) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  // Whether segments pq and rs share a point: crossing, touching or overlapping.
  const meets = (
    p: [number, number],
    q: [number, number],
    r: [number, number],
    s: [number, number],
  ) => {
    const d1 = side(p, q, r);
    const d2 = side(p, q, s);
    const d3 = side(r, s, p);
    const d4 = side(r, s, q);
    const flat = (v: number) => Math.abs(v) < EPSILON;
    if (flat(d1) && flat(d2)) {
      // On one line: they meet where their extents along it overlap.
      const k = Math.abs(q[0] - p[0]) >= Math.abs(q[1] - p[1]) ? 0 : 1;
      const [a0, a1] = [Math.min(p[k], q[k]), Math.max(p[k], q[k])];
      const [b0, b1] = [Math.min(r[k], s[k]), Math.max(r[k], s[k])];
      return a0 <= b1 + EPSILON && b0 <= a1 + EPSILON;
    }
    return d1 * d2 <= EPSILON && d3 * d4 <= EPSILON;
  };
  const n = flat.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // Neighbours through the closing edge.
      const [p, q] = [flat[i], flat[(i + 1) % n]] as [
        [number, number],
        [number, number],
      ];
      const [r, s] = [flat[j], flat[(j + 1) % n]] as [
        [number, number],
        [number, number],
      ];
      if (meets(p, q, r, s)) return true;
    }
  }
  return false;
}

/** Points in order counter-clockwise seen from where `up` points. */
function counterClockwise(points: Vec3[], up: Vec3): Vec3[] {
  let area: Vec3 = [0, 0, 0];
  points.forEach((p, i) => {
    area = add(area, cross(p, points[(i + 1) % points.length] as Vec3));
  });
  return dot(area, up) < 0 ? points.reverse() : points;
}

/** What to draw for a space, with unbounded planes cut `reach` past what is known. */
export function spaceView(
  model: Model,
  space: EntityId,
  reach: Reach,
): SpaceView {
  const planes = planesOf(model, space);
  const edges = edgesOf(model, space);
  const walls: WallSpan[] = [];
  const floors: FloorOutline[] = [];
  for (const [floorId, floor] of planes) {
    if (floor.role !== "floor") continue;
    const spans: WallSpan[] = [];
    for (const [wallId, wall] of planes) {
      if (wall.role !== "wall" || !edgeBetween(edges, wallId, floorId))
        continue;
      const span = spanOf(wallId, wall, floorId, floor, planes, edges, reach);
      if (span) spans.push({ ...span, holes: holesIn(model, span) });
    }
    walls.push(...spans);
    const origin = scale(floor.normal, floor.offset);
    if (spans.length === 0) {
      // A floor alone: a square around the point of it nearest the space's origin.
      const a = unit(
        cross(
          floor.normal,
          Math.abs(floor.normal[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1],
        ),
      );
      const b = cross(floor.normal, a);
      const r = reach.lone;
      const corner = (i: number, j: number) =>
        add(origin, add(scale(a, i * r), scale(b, j * r)));
      floors.push({
        floor: floorId,
        points: counterClockwise(
          [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)],
          floor.normal,
        ),
        open: true,
        normal: floor.normal,
      });
      continue;
    }
    // A floor with walls all round is drawn from those loops only: other runs of walls on
    // it (a partition, say) are still drawn as walls, but add no floor over the room's.
    const found = chains(spans);
    const runs = found.some((c) => c.closed)
      ? found.filter((c) => c.closed)
      : found;
    for (const { run, closed } of runs) {
      const first = run[0] as WallSpan;
      const last = run.at(-1) as WallSpan;
      const points = closed
        ? run.map((s) => s.from)
        : [first.from, ...run.map((s) => s.to)];
      if (!closed) {
        // Closed by stepping in from the open ends as far as the walls reach past their
        // corners; where those steps would make the outline cross itself, as in a narrow
        // U, straight across between the open ends instead.
        const deep = reach.past;
        const back = add(
          last.to,
          scale(inward(floor, planes.get(last.wall) as Plane), deep),
        );
        const front = add(
          first.from,
          scale(inward(floor, planes.get(first.wall) as Plane), deep),
        );
        const stepped = [
          ...points,
          back,
          ...(near(back, front) ? [] : [front]),
        ];
        if (!crosses(stepped, floor.normal))
          points.splice(0, points.length, ...stepped);
      }
      floors.push({
        floor: floorId,
        points: counterClockwise(points, floor.normal),
        open: !closed,
        normal: floor.normal,
      });
    }
  }
  return { space, walls, floors };
}
