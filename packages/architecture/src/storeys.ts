// Buildings, storeys and rooms connected through doors: where the rooms of a storey are,
// which doors are matched as one, the rules every storey and match obeys whoever sends
// the command, and the warnings a storey shows. See "Buildings and storeys" and
// "Connecting rooms through doors" in the spec. Pure.
//
// Built for rooms becoming models of their own (see the spec): nothing in a room refers
// to anything outside it; what ties rooms together, where they stand and which doors are
// matched, is the storey's.

import {
  type Behaviour,
  type Command,
  type Entity,
  type EntityId,
  type Frame,
  type Model,
  previewCommand,
  type Vec3,
  type Violation,
  worldTransform,
} from "@space-model/core";
import {
  BUILDING,
  buildingOf,
  DOOR_MATCH,
  type DoorMatch,
  doorMatchOf,
  parseDoorMatch,
  STOREY,
  spaceOf,
  storeyOf,
} from "./components.js";
import { planesOf } from "./geometry.js";
import {
  isDoor,
  mateAsItIs,
  openingOf,
  wallHoldOf,
  wallLine,
} from "./openings.js";
import { spaceView } from "./view.js";

/** The depth of a door match unless said: the wall's thickness at the door, 10 cm. */
export const DEFAULT_DOOR_DEPTH = 0.1;
/** How far a room's floor may be from its storey's height before the storey warns. */
export const LEVEL_TOLERANCE = 0.2;
/** How far a matched door's two sides may drift before the storey warns: 1 mm. */
export const MATCH_TOLERANCE = 1e-3;
/** How far a matched door's two sides may turn from facing before the storey warns. */
export const TURN_TOLERANCE = 1e-3;

/** The first of `<prefix>-1`, `<prefix>-2`, … not taken in the model. */
export function freeId(model: Model, prefix: string): EntityId {
  for (let n = 1; ; n++) {
    if (!model.entities.has(`${prefix}-${n}`)) return `${prefix}-${n}`;
  }
}

const parentOf = (model: Model, id: EntityId): EntityId | undefined =>
  model.entities.get(id)?.components.parent;

/** The space a door is in: its wall's parent. */
export function roomOfDoor(model: Model, door: EntityId): EntityId | undefined {
  const plane = openingOf(model, door)?.plane;
  if (plane === undefined) return undefined;
  const space = parentOf(model, plane);
  return space !== undefined && spaceOf(model, space) ? space : undefined;
}

/** The storey a room is in, if any. */
export function storeyOfRoom(
  model: Model,
  space: EntityId,
): EntityId | undefined {
  const parent = parentOf(model, space);
  return parent !== undefined && storeyOf(model, parent) ? parent : undefined;
}

/** The rooms of a storey, by id. */
export function roomsIn(model: Model, storey: EntityId): EntityId[] {
  return [...model.entities.keys()].filter(
    (id) => spaceOf(model, id) && parentOf(model, id) === storey,
  );
}

/** The storeys in a model, by id. */
export function storeysIn(model: Model): EntityId[] {
  return [...model.entities.keys()].filter((id) => storeyOf(model, id));
}

/** The door matches of a model, by id. */
export function doorMatchesIn(model: Model): EntityId[] {
  return [...model.entities.keys()].filter((id) => doorMatchOf(model, id));
}

/** The match a door is in, if any. */
export function matchOfDoor(
  model: Model,
  door: EntityId,
): EntityId | undefined {
  return doorMatchesIn(model).find((id) =>
    doorMatchOf(model, id)?.doors.includes(door),
  );
}

/** The other side of a matched door. */
export function otherSide(model: Model, door: EntityId): EntityId | undefined {
  const match = matchOfDoor(model, door);
  const doors =
    match === undefined ? undefined : doorMatchOf(model, match)?.doors;
  if (!doors) return undefined;
  return doors[0] === door ? doors[1] : doors[0];
}

/** The door matches with a door in a room. */
export function matchesOfRoom(model: Model, space: EntityId): EntityId[] {
  return doorMatchesIn(model).filter((id) =>
    doorMatchOf(model, id)?.doors.some((d) => roomOfDoor(model, d) === space),
  );
}

const rotateY = (v: Vec3, yaw: number): Vec3 => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

/** An angle brought into (-π, π]. */
const wrap = (a: number): number => {
  const r = Math.atan2(Math.sin(a), Math.cos(a));
  return r <= -Math.PI + 1e-12 ? Math.PI : r;
};

/** Which way an upright frame faces, in the world: its local +z turned by its yaw. */
export const yawFacing = (yaw: number): Vec3 => rotateY([0, 0, 1], yaw);

/**
 * Where a door is in the world: its bottom middle on its wall's face, facing into its
 * room, or undefined while its room is not placed.
 */
export function doorFrame(model: Model, door: EntityId): Frame | undefined {
  try {
    const at = worldTransform(model, door);
    return at ? { position: at.position, yaw: at.yaw ?? 0 } : undefined;
  } catch {
    return undefined;
  }
}

/** A door's wall direction in the world, left to right as you face it from its room. */
export function doorDirection(model: Model, door: EntityId): Vec3 | undefined {
  const plane = openingOf(model, door)?.plane;
  const space = roomOfDoor(model, door);
  if (plane === undefined || space === undefined) return undefined;
  const line = wallLine(model, plane);
  const at = spaceFrame(model, space);
  return line && at ? rotateY(line.direction, at.yaw) : undefined;
}

export function spaceFrame(model: Model, space: EntityId): Frame | undefined {
  try {
    const at = worldTransform(model, space);
    return at ? { position: at.position, yaw: at.yaw ?? 0 } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Where a door's room must stand, in the world, for `door` to face the door framed
 * `facing` (in the world) from `depth` away: the frame the room's own transform would
 * have with no parent.
 */
export function roomFacing(
  model: Model,
  door: EntityId,
  facing: Frame,
  depth: number,
): Frame | undefined {
  const opening = openingOf(model, door);
  if (!opening) return undefined;
  // The door's frame in its room's own frame: planes are at the room's origin.
  let local: Frame | undefined;
  try {
    const plane = opening.plane;
    const line = wallLine(model, plane);
    if (!line) return undefined;
    local = {
      position: add(line.point, scale(line.direction, opening.along)),
      yaw: line.yaw,
    };
  } catch {
    return undefined;
  }
  const yaw = wrap(facing.yaw + Math.PI - local.yaw);
  const target = sub(facing.position, scale(yawFacing(facing.yaw), depth));
  return { position: sub(target, rotateY(local.position, yaw)), yaw };
}

// Warnings: what a storey shows, never refuses (see the spec).

/** A matched door whose two sides no longer face each other at the match's depth. */
export interface MatchDrift {
  readonly match: EntityId;
  /** How far the second side is from where it should be, in metres. */
  readonly apart: number;
  /** How far it is turned from facing the first, in radians. */
  readonly turned: number;
}

/** Two rooms of a storey whose floors overlap: a wall of one cuts into the other. */
export interface RoomsOverlap {
  readonly rooms: readonly [EntityId, EntityId];
}

/** A room whose floor is far from its storey's height. */
export interface OffLevel {
  readonly room: EntityId;
  /** Its floor's height above the storey's, in metres (below: negative). */
  readonly height: number;
}

export interface StoreyReport {
  readonly storey: EntityId;
  readonly rooms: readonly EntityId[];
  readonly matches: readonly EntityId[];
  readonly drifts: readonly MatchDrift[];
  readonly overlaps: readonly RoomsOverlap[];
  readonly offLevel: readonly OffLevel[];
}

/** Where a matched door's sides are against each other, or undefined if not placed. */
export function matchDrift(
  model: Model,
  match: EntityId,
): MatchDrift | undefined {
  const m = doorMatchOf(model, match);
  if (!m) return undefined;
  const a = doorFrame(model, m.doors[0]);
  const b = doorFrame(model, m.doors[1]);
  if (!a || !b) return undefined;
  const expected = sub(a.position, scale(yawFacing(a.yaw), m.depth));
  const d = sub(b.position, expected);
  return {
    match,
    apart: Math.hypot(d[0], d[1], d[2]),
    turned: Math.abs(wrap(b.yaw - (a.yaw + Math.PI))),
  };
}

/** A room's closed floor outlines in the world, seen from above as [x, z] points. */
export function outlinesOf(
  model: Model,
  space: EntityId,
): [number, number][][] {
  const at = spaceFrame(model, space);
  if (!at) return [];
  const view = spaceView(model, space, { past: 0, lone: 0 });
  return view.floors
    .filter((f) => !f.open && f.points.length >= 3)
    .map((f) =>
      f.points.map((p) => {
        const w = add(at.position, rotateY(p, at.yaw));
        return [w[0], w[2]] as [number, number];
      }),
    );
}

/**
 * A room's walls in the world, seen from above as [x, z] segments: only the stretch of
 * each wall that is known, between its corners. An open wall's loose end is not its real
 * extent, so it is left out, and a wall with no corner at all gives nothing.
 */
function wallsOf(model: Model, space: EntityId): [P2, P2][] {
  const at = spaceFrame(model, space);
  if (!at) return [];
  const flat = (p: Vec3): P2 => {
    const w = add(at.position, rotateY(p, at.yaw));
    return [w[0], w[2]];
  };
  return spaceView(model, space, { past: 0, lone: 0 })
    .walls.map((w): [P2, P2] => [flat(w.from), flat(w.to)])
    .filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-6);
}

export type P2 = readonly [number, number];
const cross2 = (o: P2, a: P2, b: P2) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Whether two segments cross each other properly, not merely touching. */
function segmentsCross(a: P2, b: P2, c: P2, d: P2): boolean {
  const e = 1e-6;
  const d1 = cross2(c, d, a);
  const d2 = cross2(c, d, b);
  const d3 = cross2(a, b, c);
  const d4 = cross2(a, b, d);
  return (
    ((d1 > e && d2 < -e) || (d1 < -e && d2 > e)) &&
    ((d3 > e && d4 < -e) || (d3 < -e && d4 > e))
  );
}

/** Whether a point is within a hair of the segment from `a` to `b`, not only its line. */
function nearSegment(p: P2, a: P2, b: P2): boolean {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length2 = dx * dx + dz * dz;
  const t =
    length2 > 0
      ? Math.max(
          0,
          Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / length2),
        )
      : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz) < 1e-6;
}

/** Whether a point is inside a polygon, by more than a hair. */
export function insideOutline(p: P2, poly: readonly P2[]): boolean {
  let within = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as P2;
    const b = poly[j] as P2;
    if (nearSegment(p, a, b)) return false;
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    ) {
      within = !within;
    }
  }
  return within;
}

/** Whether two outlines overlap: their edges cross, or one lies inside the other. */
export function outlinesOverlap(a: readonly P2[], b: readonly P2[]): boolean {
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i] as P2;
    const a2 = a[(i + 1) % a.length] as P2;
    for (let j = 0; j < b.length; j++) {
      if (segmentsCross(a1, a2, b[j] as P2, b[(j + 1) % b.length] as P2)) {
        return true;
      }
    }
  }
  const middle = (poly: readonly P2[]): P2 => {
    // A point just inside the first corner, along its bisector, to test containment.
    const p = poly[0] as P2;
    const q = poly[1] as P2;
    const r = poly[poly.length - 1] as P2;
    const m: P2 = [(p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3];
    return m;
  };
  return (
    a.some((p) => insideOutline(p, b)) ||
    b.some((p) => insideOutline(p, a)) ||
    insideOutline(middle(a), b) ||
    insideOutline(middle(b), a)
  );
}

/**
 * Whether a known stretch of wall in `mine` crosses one in `theirs`, or ends inside one of
 * the closed `outlines` of the other room (decided with the owner 15 Dec 2026: the walls
 * of any two rooms, open or closed, count).
 */
function wallsCross(
  mine: readonly [P2, P2][],
  theirs: readonly [P2, P2][],
  outlines: readonly (readonly P2[])[] = [],
): boolean {
  return mine.some(
    ([a, b]) =>
      theirs.some(([c, d]) => segmentsCross(a, b, c, d)) ||
      outlines.some((poly) => insideOutline(a, poly) || insideOutline(b, poly)),
  );
}

/** A room's floor height above its storey's, for a level floor, or undefined. */
function floorHeight(
  model: Model,
  space: EntityId,
  storey: EntityId,
): number | undefined {
  const room = spaceFrame(model, space);
  const level = spaceFrame(model, storey);
  if (!room || !level) return undefined;
  for (const [, plane] of planesOf(model, space)) {
    if (plane.role !== "floor") continue;
    const [nx, ny, nz] = plane.normal;
    if (Math.abs(ny - 1) > 1e-9 || Math.hypot(nx, nz) > 1e-9) continue;
    return room.position[1] + plane.offset - level.position[1];
  }
  return undefined;
}

/** The height of a room's level floor in the world, or undefined where it has none. */
export function floorLevel(model: Model, space: EntityId): number | undefined {
  const room = spaceFrame(model, space);
  if (!room) return undefined;
  for (const [, plane] of planesOf(model, space)) {
    if (plane.role !== "floor") continue;
    const [nx, ny, nz] = plane.normal;
    if (Math.abs(ny - 1) > 1e-9 || Math.hypot(nx, nz) > 1e-9) continue;
    return room.position[1] + plane.offset;
  }
  return undefined;
}

/** What a storey holds, and its warnings: matched doors drifted, rooms overlapping, floors off level. */
export function reportStorey(model: Model, storey: EntityId): StoreyReport {
  const rooms = roomsIn(model, storey);
  const matches = doorMatchesIn(model).filter(
    (id) => parentOf(model, id) === storey,
  );
  const drifts: MatchDrift[] = [];
  for (const id of matches) {
    const drift = matchDrift(model, id);
    if (
      drift &&
      (drift.apart > MATCH_TOLERANCE || drift.turned > TURN_TOLERANCE)
    ) {
      drifts.push(drift);
    }
  }
  const outlines = new Map(rooms.map((r) => [r, outlinesOf(model, r)]));
  const walls = new Map(rooms.map((r) => [r, wallsOf(model, r)]));
  const overlaps: RoomsOverlap[] = [];
  rooms.forEach((a, i) => {
    for (const b of rooms.slice(i + 1)) {
      const hit =
        (outlines.get(a) ?? []).some((pa) =>
          (outlines.get(b) ?? []).some((pb) => outlinesOverlap(pa, pb)),
        ) ||
        wallsCross(walls.get(a) ?? [], walls.get(b) ?? [], outlines.get(b)) ||
        wallsCross(walls.get(b) ?? [], walls.get(a) ?? [], outlines.get(a));
      if (hit) overlaps.push({ rooms: [a, b] });
    }
  });
  const offLevel: OffLevel[] = [];
  for (const room of rooms) {
    const height = floorHeight(model, room, storey);
    if (height !== undefined && Math.abs(height) > LEVEL_TOLERANCE + 1e-9) {
      offLevel.push({ room, height });
    }
  }
  return { storey, rooms, matches, drifts, overlaps, offLevel };
}

// The rules.

function violation(code: string, message: string, entity: EntityId): Violation {
  return { code, message, entity };
}

function read<T>(
  parse: (v: unknown) => unknown,
  value: unknown,
): T | undefined {
  try {
    return parse(value) as T;
  } catch {
    return undefined; // The core refuses it as invalid-component.
  }
}

/** A building stands on its own, and cannot be deleted while it holds storeys. */
export const buildingRule: Behaviour<null> = {
  type: BUILDING,
  parse: () => ({ ok: true, params: null }),
  validate(command: Command, entity: Entity, model: Model) {
    const id = entity.id;
    if (command.type === "DeleteEntity" && command.entity === id) {
      const held = storeysIn(model).filter((s) => parentOf(model, s) === id);
      return held.length > 0
        ? [
            violation(
              "building-has-storeys",
              `Building ${id} still holds ${held.join(", ")}`,
              id,
            ),
          ]
        : [];
    }
    return [];
  },
};

/** A storey is in a building, and cannot be deleted while it holds rooms or matches. */
export const storeyRule: Behaviour<null> = {
  type: STOREY,
  parse: () => ({ ok: true, params: null }),
  validate(command: Command, entity: Entity, model: Model) {
    const id = entity.id;
    let parent: EntityId | undefined;
    if (command.type === "CreateEntity" && command.id === id) {
      parent = command.parent;
    } else if (command.type === "SetParent" && command.entity === id) {
      parent = command.parent;
    } else if (command.type === "DeleteEntity" && command.entity === id) {
      const held = [...roomsIn(model, id), ...doorMatchesIn(model)].filter(
        (e) => parentOf(model, e) === id,
      );
      return held.length > 0
        ? [
            violation(
              "storey-has-rooms",
              `Storey ${id} still holds ${held.join(", ")}`,
              id,
            ),
          ]
        : [];
    } else {
      return [];
    }
    return parent !== undefined && buildingOf(model, parent)
      ? []
      : [
          violation(
            "storey-not-in-building",
            `Storey ${id} must have a building as its parent`,
            id,
          ),
        ];
  },
};

/**
 * Two doors matched as one: different doors, in different rooms of the match's own
 * storey, neither matched already.
 */
export const doorMatchRule: Behaviour<null> = {
  type: DOOR_MATCH,
  parse: () => ({ ok: true, params: null }),
  validate(command: Command, entity: Entity, model: Model) {
    const id = entity.id;
    let value: unknown;
    let parent = entity.components.parent;
    if (command.type === "CreateEntity" && command.id === id) {
      value = command.ext?.[DOOR_MATCH];
      parent = command.parent;
    } else if (
      command.type === "SetDomainComponent" &&
      command.entity === id &&
      command.component === DOOR_MATCH
    ) {
      value = command.value;
    } else if (command.type === "SetParent" && command.entity === id) {
      return [
        violation(
          "door-match-parent",
          `Door match ${id} stays in its storey`,
          id,
        ),
      ];
    }
    if (value === undefined) return [];
    const match = read<DoorMatch>(parseDoorMatch, value);
    if (!match) return [];
    if (parent === undefined || !storeyOf(model, parent)) {
      return [
        violation(
          "door-match-not-in-storey",
          `Door match ${id} must have a storey as its parent`,
          id,
        ),
      ];
    }
    const [a, b] = match.doors;
    if (a === b) {
      return [
        violation(
          "door-match-same-door",
          `Door match ${id} names ${a} twice`,
          id,
        ),
      ];
    }
    const rooms: EntityId[] = [];
    for (const door of [a, b]) {
      if (!isDoor(model, door)) {
        return [
          violation(
            "door-match-not-doors",
            `Door match ${id}: ${door} is not a door`,
            id,
          ),
        ];
      }
      const room = roomOfDoor(model, door);
      if (room === undefined || storeyOfRoom(model, room) !== parent) {
        return [
          violation(
            "door-match-other-storey",
            `Door match ${id}: ${door} is not in a room of ${parent}`,
            id,
          ),
        ];
      }
      const other = matchOfDoor(model, door);
      if (other !== undefined && other !== id) {
        return [
          violation(
            "door-matched",
            `Door ${door} is already matched by ${other}`,
            id,
          ),
        ];
      }
      rooms.push(room);
    }
    if (rooms[0] === rooms[1]) {
      return [
        violation(
          "door-match-same-room",
          `Door match ${id}: ${a} and ${b} are in the same room`,
          id,
        ),
      ];
    }
    return [];
  },
};

/**
 * What a room's own rule adds for storeys: a room is in a storey or in nothing; once it
 * shares a door with another room it is locked in place, so moving, turning or taking it
 * out of its storey on its own is refused (`room-connected`), unless the move takes it
 * to where all its matched doors face their other sides. Its storey still moves.
 */
export function roomViolations(
  command: Command,
  entity: Entity,
  model: Model,
): Violation[] {
  const id = entity.id;
  let parent: EntityId | undefined;
  if (command.type === "CreateEntity" && command.id === id) {
    if (command.parent === undefined) return [];
    parent = command.parent;
  } else if (command.type === "SetParent" && command.entity === id) {
    parent = command.parent;
    const matches = matchesOfRoom(model, id);
    if (matches.length > 0 && parent !== parentOf(model, id)) {
      return [connected(model, id, matches)];
    }
    // Put in its own storey again with a transform, it moves: the same lock holds.
    if (
      matches.length > 0 &&
      command.transform !== undefined &&
      !facingAfter(model, command, matches)
    ) {
      return [connected(model, id, matches)];
    }
    if (parent === undefined) return [];
  } else if (
    (command.type === "MoveEntity" || command.type === "ClearTransform") &&
    command.entity === id
  ) {
    // Locked in place: the one move let through is to where every matched door of the
    // room faces its other side, which is how connecting puts a room in place.
    const matches = matchesOfRoom(model, id);
    if (matches.length === 0) return [];
    return facingAfter(model, command, matches)
      ? []
      : [connected(model, id, matches)];
  } else {
    return [];
  }
  return storeyOf(model, parent)
    ? []
    : [
        violation(
          "room-not-in-storey",
          `Room ${id} can only be in a storey`,
          id,
        ),
      ];
}

/** Whether every one of `matches` still has its doors facing once `command` is done. */
function facingAfter(
  model: Model,
  command: Command,
  matches: readonly EntityId[],
): boolean {
  const after = previewCommand(model, command);
  return (
    after !== undefined &&
    matches.every((m) => {
      const drift = matchDrift(after, m);
      return (
        drift !== undefined &&
        drift.apart <= MATCH_TOLERANCE &&
        drift.turned <= TURN_TOLERANCE
      );
    })
  );
}

function connected(model: Model, id: EntityId, matches: EntityId[]): Violation {
  const doors = matches
    .flatMap((m) => doorMatchOf(model, m)?.doors ?? [])
    .filter((d) => roomOfDoor(model, d) !== id);
  return violation(
    "room-connected",
    `Room ${id} shares a door with ${doors.map((d) => roomOfDoor(model, d) ?? d).join(", ")}, so it stays in place: edit its walls, or take the door match apart first`,
    id,
  );
}

/** A matched door cannot be deleted on its own: delete or take apart its match first. */
export function doorDeleteViolations(
  command: Command,
  entity: Entity,
  model: Model,
): Violation[] {
  if (command.type !== "DeleteEntity" || command.entity !== entity.id)
    return [];
  const match = matchOfDoor(model, entity.id);
  return match === undefined
    ? []
    : [
        violation(
          "door-matched",
          `Door ${entity.id} is matched by ${match}; delete or take apart the match first`,
          entity.id,
        ),
      ];
}

/**
 * What brings a matched door's other side to face it again: a slide along the other
 * side's own wall to where it faces the door, to 0.1 mm, mating it first if it was made
 * before doors mated their walls; none where it does already.
 */
export function partnerFollows(model: Model, door: EntityId): Command[] {
  const partner = otherSide(model, door);
  if (partner === undefined) return [];
  const hold = wallHoldOf(model, partner);
  const plane = openingOf(model, partner)?.plane;
  const line = plane === undefined ? undefined : wallLine(model, plane);
  const at = line && spaceFrame(model, line.space);
  const mine = doorFrame(model, door);
  if (!hold || !line || !at || !mine) return [];
  const local = rotateY(sub(mine.position, at.position), -at.yaw);
  const along =
    Math.round(
      (local[0] - line.point[0]) * line.direction[0] * 1e4 +
        (local[1] - line.point[1]) * line.direction[1] * 1e4 +
        (local[2] - line.point[2]) * line.direction[2] * 1e4,
    ) /
      1e4 +
    0;
  if (Math.abs(along - hold.along) < 1e-4) return [];
  return [
    ...mateAsItIs(model, partner),
    { type: "Slide", from: hold.mine, to: hold.theirs, along },
  ];
}

/** Whether two parts are the two sides of one matched door, for the core's no-overlap. */
export function matchedTogether(
  model: Model,
  a: EntityId,
  b: EntityId,
): boolean {
  return otherSide(model, a) === b;
}
