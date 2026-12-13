// The architecture domain's components: spaces, the planes that bound them, and the
// edges where two planes meet. See "Architecture domain: rooms and construction" in the
// spec. Each value is read by its parser, which throws on a bad value; what it returns is
// what is stored.

import type { EntityId, Json, Model, Vec3 } from "@space-model/core";

export const SPACE = "architecture/space";
export const PLANE = "architecture/plane";
export const EDGE = "architecture/edge";

/** A space: a room, open or closed, in its own frame. It holds nothing yet. */
export type Space = Record<string, never>;

export type Role = "floor" | "wall" | "ceiling";
const ROLES: readonly Role[] = ["floor", "wall", "ceiling"];

/**
 * A plane of its space: the points p with `normal · p = offset`, in the space's frame.
 * The normal is a unit vector pointing into the space.
 */
export interface Plane {
  readonly normal: Vec3;
  readonly offset: number;
  readonly role: Role;
}

export type Corner = "convex" | "concave";

/** Where two planes of a space meet, and which half of each is the surface. */
export interface Edge {
  readonly planes: readonly [EntityId, EntityId];
  readonly corner: Corner;
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

function only(rec: Record<string, unknown>, keys: string[], what: string) {
  for (const key of Object.keys(rec)) {
    if (!keys.includes(key))
      throw new Error(`${what} has unknown field ${key}`);
  }
}

function finite(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${what} must be a finite number`);
  }
  return value;
}

export function parseSpace(value: unknown): Json {
  only(record(value, "A space"), [], "A space");
  return {};
}

export function parsePlane(value: unknown): Json {
  const rec = record(value, "A plane");
  only(rec, ["normal", "offset", "role"], "A plane");
  if (!Array.isArray(rec.normal) || rec.normal.length !== 3) {
    throw new Error("A plane's normal must be [x, y, z]");
  }
  const [x, y, z] = rec.normal.map((n, i) => finite(n, `normal[${i}]`)) as [
    number,
    number,
    number,
  ];
  const size = Math.hypot(x, y, z);
  if (!(size > 1e-9)) throw new Error("A plane's normal must not be zero");
  const offset = finite(rec.offset, "A plane's offset");
  if (!ROLES.includes(rec.role as Role)) {
    throw new Error(`A plane's role must be one of ${ROLES.join(", ")}`);
  }
  // Stored as a unit normal, so the offset is the plane's distance from the origin.
  return {
    normal: [x / size, y / size, z / size],
    offset: offset / size,
    role: rec.role as Role,
  };
}

export function parseEdge(value: unknown): Json {
  const rec = record(value, "An edge");
  only(rec, ["planes", "corner"], "An edge");
  const planes = rec.planes;
  if (
    !Array.isArray(planes) ||
    planes.length !== 2 ||
    !planes.every((p) => typeof p === "string" && p !== "")
  ) {
    throw new Error("An edge's planes must be two plane ids");
  }
  if (rec.corner !== "convex" && rec.corner !== "concave") {
    throw new Error("An edge's corner must be convex or concave");
  }
  return { planes: [planes[0], planes[1]], corner: rec.corner };
}

function ext(model: Model, id: EntityId, component: string): unknown {
  return model.entities.get(id)?.components.ext?.[component];
}

export function spaceOf(model: Model, id: EntityId): Space | undefined {
  return ext(model, id, SPACE) as Space | undefined;
}

export function planeOf(model: Model, id: EntityId): Plane | undefined {
  return ext(model, id, PLANE) as Plane | undefined;
}

export function edgeOf(model: Model, id: EntityId): Edge | undefined {
  return ext(model, id, EDGE) as Edge | undefined;
}
