// What the planes and edges of a space say about it, derived and never stored: edge
// lines and their ends, corner points, wall lengths, widths, whether the space is closed,
// and corner flags the outline disagrees with. Everything is in the space's frame. Pure.

import {
  children,
  type EntityId,
  type Model,
  type Vec3,
} from "@space-model/core";
import {
  type Corner,
  type Edge,
  edgeOf,
  type Plane,
  planeOf,
} from "./components.js";

/** Below this, lengths are zero and directions parallel. */
export const EPSILON = 1e-9;

export const dot = (a: Vec3, b: Vec3): number =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const size = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** Whether two planes' normals are parallel, so they never meet in a line. */
export function parallel(a: Plane, b: Plane): boolean {
  return size(cross(a.normal, b.normal)) < 1e-9;
}

/** A line: a point on it and a unit direction. */
export interface Line {
  readonly point: Vec3;
  readonly direction: Vec3;
}

/**
 * Where two planes meet: the line along `a.normal × b.normal`, through the point on it
 * nearest the origin. Undefined when they are parallel.
 */
export function intersect(a: Plane, b: Plane): Line | undefined {
  const u = cross(a.normal, b.normal);
  const uu = dot(u, u);
  if (Math.sqrt(uu) < 1e-9) return undefined;
  const point = scale(
    add(
      scale(cross(b.normal, u), a.offset),
      scale(cross(u, a.normal), b.offset),
    ),
    1 / uu,
  );
  return { point, direction: scale(u, 1 / Math.sqrt(uu)) };
}

/** Where three planes meet, if in one point. */
export function meet(a: Plane, b: Plane, c: Plane): Vec3 | undefined {
  const bc = cross(b.normal, c.normal);
  const det = dot(a.normal, bc);
  if (Math.abs(det) < 1e-9) return undefined;
  return scale(
    add(
      add(scale(bc, a.offset), scale(cross(c.normal, a.normal), b.offset)),
      scale(cross(a.normal, b.normal), c.offset),
    ),
    1 / det,
  );
}

/** The planes of a space, by id. */
export function planesOf(model: Model, space: EntityId): Map<EntityId, Plane> {
  const planes = new Map<EntityId, Plane>();
  for (const id of children(model, space)) {
    const plane = planeOf(model, id);
    if (plane) planes.set(id, plane);
  }
  return planes;
}

/** The edges of a space, by id. */
export function edgesOf(model: Model, space: EntityId): Map<EntityId, Edge> {
  const edges = new Map<EntityId, Edge>();
  for (const id of children(model, space)) {
    const edge = edgeOf(model, id);
    if (edge) edges.set(id, edge);
  }
  return edges;
}

/** The edge joining two planes, if any (in either order). */
export function edgeBetween(
  edges: ReadonlyMap<EntityId, Edge>,
  a: EntityId,
  b: EntityId,
): EntityId | undefined {
  for (const [id, edge] of edges) {
    const [p, q] = edge.planes;
    if ((p === a && q === b) || (p === b && q === a)) return id;
  }
  return undefined;
}

/** An edge's line, with where other edges end it, as distances along the line. */
export interface EdgeGeometry {
  readonly line: Line;
  /** Distances along `line` of its corner points, in order; at most the two outermost. */
  readonly ends: readonly number[];
  /** Its length, when it ends both ways. */
  readonly length?: number;
}

/**
 * An edge's line and ends. A corner point of edge A–B is where a third plane C meets
 * both through edges (A–C and B–C), so all three planes meet pairwise there.
 */
export function edgeGeometry(
  model: Model,
  space: EntityId,
  edgeId: EntityId,
): EdgeGeometry | undefined {
  const planes = planesOf(model, space);
  const edges = edgesOf(model, space);
  const edge = edges.get(edgeId);
  if (!edge) return undefined;
  const [a, b] = edge.planes;
  const pa = planes.get(a);
  const pb = planes.get(b);
  if (!pa || !pb) return undefined;
  const line = intersect(pa, pb);
  if (!line) return undefined;
  const ends: number[] = [];
  for (const [c, pc] of planes) {
    if (c === a || c === b) continue;
    if (!edgeBetween(edges, a, c) || !edgeBetween(edges, b, c)) continue;
    const point = meet(pa, pb, pc);
    if (point === undefined) continue;
    const t = dot(add(point, scale(line.point, -1)), line.direction);
    if (!ends.some((e) => Math.abs(e - t) < 1e-9)) ends.push(t);
  }
  ends.sort((x, y) => x - y);
  const outer =
    ends.length > 2 ? [ends[0] as number, ends.at(-1) as number] : ends;
  return outer.length === 2
    ? {
        line,
        ends: outer,
        length: (outer[1] as number) - (outer[0] as number),
      }
    : { line, ends: outer };
}

/** A wall of a space, with its junction with the floor. */
export interface WallReport {
  readonly wall: EntityId;
  /** Its edge with the floor, if it has one. */
  readonly junction?: EntityId;
  /** The junction's length, once a corner ends it both ways. */
  readonly length?: number;
}

/** The distance between two walls facing each other. */
export interface Width {
  readonly walls: readonly [EntityId, EntityId];
  readonly width: number;
}

/** An edge whose corner flag the planes around it disagree with. */
export interface CornerMismatch {
  readonly edge: EntityId;
  readonly stored: Corner;
  readonly outline: Corner;
}

export interface SpaceReport {
  readonly space: EntityId;
  readonly walls: readonly WallReport[];
  readonly widths: readonly Width[];
  /** Closed once it has walls and every wall's junction ends both ways. */
  readonly status: "open" | "closed";
  readonly mismatches: readonly CornerMismatch[];
}

/** What a space's planes and edges say about it. A computed status, never an error. */
export function reportSpace(model: Model, space: EntityId): SpaceReport {
  const planes = planesOf(model, space);
  const edges = edgesOf(model, space);
  const floors = [...planes].filter(([, p]) => p.role === "floor");
  const walls = [...planes].filter(([, p]) => p.role === "wall");

  const junctions = new Map<EntityId, { id: EntityId; geo?: EdgeGeometry }>();
  const reports: WallReport[] = walls.map(([wall]) => {
    for (const [floor] of floors) {
      const id = edgeBetween(edges, wall, floor);
      if (id === undefined) continue;
      const geo = edgeGeometry(model, space, id);
      junctions.set(wall, geo ? { id, geo } : { id });
      return geo?.length === undefined
        ? { wall, junction: id }
        : { wall, junction: id, length: geo.length };
    }
    return { wall };
  });

  const widths: Width[] = [];
  walls.forEach(([a, pa], i) => {
    for (const [b, pb] of walls.slice(i + 1)) {
      if (dot(pa.normal, pb.normal) > -1 + 1e-9) continue;
      const width = -(pa.offset + pb.offset);
      if (width > EPSILON) widths.push({ walls: [a, b], width });
    }
  });

  // At a convex corner each wall's surface lies on the inner side of the other wall;
  // at a concave one, on the outer side. A bounded junction shows which.
  const mismatches: CornerMismatch[] = [];
  for (const [id, edge] of edges) {
    const [a, b] = edge.planes;
    const pa = planes.get(a);
    const pb = planes.get(b);
    if (pa?.role !== "wall" || pb?.role !== "wall") continue;
    const side = (wall: EntityId, other: Plane): number | undefined => {
      const geo = junctions.get(wall)?.geo;
      if (geo?.length === undefined) return undefined;
      const [s, e] = geo.ends as [number, number];
      const middle = add(
        geo.line.point,
        scale(geo.line.direction, (s + e) / 2),
      );
      return dot(other.normal, middle) - other.offset;
    };
    const inner = side(a, pb) ?? side(b, pa);
    if (inner === undefined || Math.abs(inner) < EPSILON) continue;
    const outline: Corner = inner > 0 ? "convex" : "concave";
    if (outline !== edge.corner) {
      mismatches.push({ edge: id, stored: edge.corner, outline });
    }
  }

  const closed =
    reports.length > 0 && reports.every((w) => w.length !== undefined);
  return {
    space,
    walls: reports,
    widths,
    status: closed ? "closed" : "open",
    mismatches,
  };
}

/**
 * Where a junction ends at the corners of its space, in metres along `line` from its
 * point: undefined until corners end it both ways (decided with the owner 14 Dec 2026, so
 * that rows along a wall stop at its ends). The line's start stays where it is, so what is
 * mated with it does not move when a corner is added.
 */
export function junctionEnds(
  model: Model,
  id: EntityId,
  line: Line,
): readonly [number, number] | undefined {
  const space = model.entities.get(id)?.components.parent;
  if (space === undefined) return undefined;
  const geo = edgeGeometry(model, space, id);
  if (!geo || geo.ends.length < 2) return undefined;
  const along = geo.ends.map((t) => {
    let s = 0;
    for (let i = 0; i < 3; i++) {
      const corner =
        (geo.line.point[i] as number) + (geo.line.direction[i] as number) * t;
      s += (corner - (line.point[i] as number)) * (line.direction[i] as number);
    }
    return s;
  });
  const [a, b] = along as [number, number];
  return a < b ? [a, b] : [b, a];
}
