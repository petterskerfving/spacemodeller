// The architecture domain's components: spaces, the planes that bound them, and the
// edges where two planes meet. See "Architecture domain: rooms and construction" in the
// spec. Each value is read by its parser, which throws on a bad value; what it returns is
// what is stored.

import type { EntityId, Json, Model, Vec3 } from "@space-model/core";

export const SPACE = "architecture/space";
export const PLANE = "architecture/plane";
export const EDGE = "architecture/edge";
export const OPENING = "architecture/opening";
export const WINDOW_GROUP = "architecture/window-group";
export const BUILDING = "architecture/building";
export const STOREY = "architecture/storey";
export const DOOR_MATCH = "architecture/door-match";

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

/** A window's size and how high above the floor its bottom is, in metres. */
export interface WindowSize {
  readonly width: number;
  readonly height: number;
  readonly sill: number;
}

/**
 * An opening in a wall: a door (an entity of a door type) or a window (an entity with no
 * type). It names its wall, and where its middle is along it, measured as on the wall's
 * junction with the floor. A window outside a group holds its own size and sill.
 */
export interface Opening extends Partial<WindowSize> {
  readonly plane: EntityId;
  readonly along: number;
}

/** A room's window group: the size and sill its windows share. */
export type WindowGroup = WindowSize;

/** A building: a set of storeys at any heights, not a stack. It holds nothing yet. */
export type Building = Record<string, never>;

/**
 * A storey: a group of rooms with a reasonably level floor, its height its own place in
 * its building. It holds nothing yet.
 */
export type Storey = Record<string, never>;

/**
 * Two doors, one in each of two rooms of a storey, matched as one door: `depth` apart,
 * the wall's thickness there, in metres.
 */
export interface DoorMatch {
  readonly doors: readonly [EntityId, EntityId];
  readonly depth: number;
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

function positive(value: unknown, what: string): number {
  const n = finite(value, what);
  if (!(n > 0)) throw new Error(`${what} must be more than 0`);
  return n;
}

function windowSize(rec: Record<string, unknown>, what: string): WindowSize {
  const sill = finite(rec.sill, `${what}'s sill`);
  if (sill < 0) throw new Error(`${what}'s sill must not be below the floor`);
  return {
    width: positive(rec.width, `${what}'s width`),
    height: positive(rec.height, `${what}'s height`),
    sill,
  };
}

export function parseOpening(value: unknown): Json {
  const rec = record(value, "An opening");
  only(rec, ["plane", "along", "width", "height", "sill"], "An opening");
  if (typeof rec.plane !== "string" || rec.plane === "") {
    throw new Error("An opening's plane must be a plane id");
  }
  const along = finite(rec.along, "An opening's along");
  const sized = ["width", "height", "sill"].filter((k) => rec[k] !== undefined);
  if (sized.length !== 0 && sized.length !== 3) {
    throw new Error("An opening has a width, a height and a sill, or none");
  }
  return sized.length === 3
    ? { plane: rec.plane, along, ...windowSize(rec, "An opening") }
    : { plane: rec.plane, along };
}

export function parseWindowGroup(value: unknown): Json {
  const rec = record(value, "A window group");
  only(rec, ["width", "height", "sill"], "A window group");
  return { ...windowSize(rec, "A window group") };
}

export function parseBuilding(value: unknown): Json {
  only(record(value, "A building"), [], "A building");
  return {};
}

export function parseStorey(value: unknown): Json {
  only(record(value, "A storey"), [], "A storey");
  return {};
}

export function parseDoorMatch(value: unknown): Json {
  const rec = record(value, "A door match");
  only(rec, ["doors", "depth"], "A door match");
  const doors = rec.doors;
  if (
    !Array.isArray(doors) ||
    doors.length !== 2 ||
    !doors.every((d) => typeof d === "string" && d !== "")
  ) {
    throw new Error("A door match's doors must be two door ids");
  }
  return {
    doors: [doors[0], doors[1]],
    depth: positive(rec.depth, "A door match's depth"),
  };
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

export function openingOf(model: Model, id: EntityId): Opening | undefined {
  return ext(model, id, OPENING) as Opening | undefined;
}

export function windowGroupOf(
  model: Model,
  id: EntityId,
): WindowGroup | undefined {
  return ext(model, id, WINDOW_GROUP) as WindowGroup | undefined;
}

export function buildingOf(model: Model, id: EntityId): Building | undefined {
  return ext(model, id, BUILDING) as Building | undefined;
}

export function storeyOf(model: Model, id: EntityId): Storey | undefined {
  return ext(model, id, STOREY) as Storey | undefined;
}

export function doorMatchOf(model: Model, id: EntityId): DoorMatch | undefined {
  return ext(model, id, DOOR_MATCH) as DoorMatch | undefined;
}
