// The architecture domain module: what it hands the core. Its components, the rules
// every space, plane and edge obeys whoever sends the command, the wall–floor junction
// each such edge offers as a linear connector, and where planes and edges are (at their
// space's origin, so their geometry is in the space's frame).

import type {
  Behaviour,
  Command,
  DerivedConnector,
  DomainModule,
  Entity,
  EntityId,
  Model,
  Violation,
} from "@space-model/core";
import {
  BUILDING,
  DOOR_MATCH,
  EDGE,
  type Edge,
  edgeOf,
  OPENING,
  openingOf,
  PLANE,
  type Plane,
  parseBuilding,
  parseDoorMatch,
  parseEdge,
  parseOpening,
  parsePlane,
  parseSpace,
  parseStorey,
  parseWindowGroup,
  planeOf,
  SPACE,
  STOREY,
  spaceOf,
  WINDOW_GROUP,
  windowGroupOf,
} from "./components.js";
import { floorCovers, floorUnder, isFloor } from "./floors.js";
import {
  cross,
  edgesOf,
  intersect,
  junctionEnds,
  parallel,
  planesOf,
} from "./geometry.js";
import {
  openingFrame,
  openingRule,
  openingsIn,
  openingsNaming,
  windowGroupIdOf,
  windowGroupRule,
  windowsIn,
} from "./openings.js";
import {
  buildingRule,
  doorDeleteViolations,
  doorMatchRule,
  matchedTogether,
  matchesOfRoom,
  matchOfDoor,
  otherSide,
  roomViolations,
  storeyRule,
} from "./storeys.js";
import { makeWorld, parseWorld, WORLD, worldConnectorsOf } from "./world.js";

/** The kind of the line where a wall meets a floor; storage mates with it by name. */
export const WALL_FLOOR_JUNCTION = "wall-floor-junction";
/** The name of that line connector on its edge. */
export const JUNCTION = "junction";
/**
 * The kind of the wall above a wall–floor junction, a surface connector; wall cabinets
 * hang on it by name.
 */
export const WALL_SURFACE = "wall-surface";
/** The name of that surface connector on its edge, beside the junction. */
export const WALL = "wall";
/**
 * The kind of a level floor, a surface connector; parts standing on the floor mate with
 * it by name (see "Parts mate, groups never do" in the spec).
 */
export const FLOOR_SURFACE = "floor-surface";
/** The name of that surface connector on its floor plane. */
export const FLOOR = "floor";

function violation(code: string, message: string, entity: EntityId): Violation {
  return { code, message, entity };
}

/** The value a command gives `component` on `entity`, and the entity's parent then. */
function given(
  command: Command,
  entity: Entity,
  component: string,
): { value: unknown; parent: EntityId | undefined } | undefined {
  if (command.type === "CreateEntity" && command.id === entity.id) {
    const value = command.ext?.[component];
    return value === undefined ? undefined : { value, parent: command.parent };
  }
  if (
    command.type === "SetDomainComponent" &&
    command.entity === entity.id &&
    command.component === component &&
    command.value !== undefined
  ) {
    return { value: command.value, parent: entity.components.parent };
  }
  return undefined;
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

function inSpace(model: Model, parent: EntityId | undefined): boolean {
  return parent !== undefined && spaceOf(model, parent) !== undefined;
}

/** The edges that join a plane, by id. */
export function edgesJoining(model: Model, plane: EntityId): EntityId[] {
  const found: EntityId[] = [];
  for (const [id] of model.entities) {
    if (edgeOf(model, id)?.planes.includes(plane)) found.push(id);
  }
  return found;
}

/**
 * An edge joins two different planes of its own space, which are not parallel, and no
 * other edge joins them.
 */
const edgeRule: Behaviour<null> = {
  type: "architecture/edge",
  parse: () => ({ ok: true, params: null }),
  validate(command, entity, model) {
    const change = given(command, entity, EDGE);
    if (!change) return [];
    const edge = read<Edge>(parseEdge, change.value);
    if (!edge) return [];
    const id = entity.id;
    if (!inSpace(model, change.parent)) {
      return [
        violation(
          "edge-not-in-space",
          `Edge ${id} must have a space as its parent`,
          id,
        ),
      ];
    }
    const [a, b] = edge.planes;
    if (a === b) {
      return [
        violation("edge-same-plane", `Edge ${id} joins ${a} with itself`, id),
      ];
    }
    const planes: Plane[] = [];
    for (const p of [a, b]) {
      const plane = planeOf(model, p);
      if (!plane) {
        return [
          violation(
            "edge-plane-missing",
            `Edge ${id}: ${p} is not a plane`,
            id,
          ),
        ];
      }
      if (model.entities.get(p)?.components.parent !== change.parent) {
        return [
          violation(
            "edge-other-space",
            `Edge ${id}: ${p} is not in ${change.parent}`,
            id,
          ),
        ];
      }
      planes.push(plane);
    }
    if (parallel(planes[0] as Plane, planes[1] as Plane)) {
      return [
        violation(
          "edge-parallel",
          `Edge ${id}: ${a} and ${b} are parallel, so they never meet`,
          id,
        ),
      ];
    }
    for (const other of edgesJoining(model, a)) {
      if (other !== id && edgeOf(model, other)?.planes.includes(b)) {
        return [
          violation(
            "edge-exists",
            `${a} and ${b} are already joined by ${other}`,
            id,
          ),
        ];
      }
    }
    return [];
  },
};

/**
 * A plane belongs to a space. It cannot be deleted, or lose its plane component, while
 * edges join it, and cannot turn parallel to a plane it is joined to.
 */
const planeRule: Behaviour<null> = {
  type: "architecture/plane",
  parse: () => ({ ok: true, params: null }),
  deleted: (entity, model) => planeDeleted(model, entity.id),
  validate(command, entity, model) {
    const id = entity.id;
    const change = given(command, entity, PLANE);
    if (change) {
      if (!inSpace(model, change.parent)) {
        return [
          violation(
            "plane-not-in-space",
            `Plane ${id} must have a space as its parent`,
            id,
          ),
        ];
      }
      const plane = read<Plane>(parsePlane, change.value);
      if (!plane) return [];
      for (const edgeId of edgesJoining(model, id)) {
        const edge = edgeOf(model, edgeId) as Edge;
        const otherId = edge.planes[0] === id ? edge.planes[1] : edge.planes[0];
        const other = planeOf(model, otherId);
        if (other && parallel(plane, other)) {
          return [
            violation(
              "edge-parallel",
              `Plane ${id} would be parallel to ${otherId}, which edge ${edgeId} joins it to`,
              id,
            ),
          ];
        }
      }
      return [];
    }
    const removing =
      (command.type === "DeleteEntity" && command.entity === id) ||
      (command.type === "SetDomainComponent" &&
        command.entity === id &&
        command.component === PLANE &&
        command.value === undefined);
    if (!removing) return [];
    const joined = edgesJoining(model, id);
    if (joined.length > 0) {
      return [
        violation(
          "plane-has-edges",
          `Plane ${id} is joined by ${joined.join(", ")}; remove those first`,
          id,
        ),
      ];
    }
    const openings = openingsNaming(model, id);
    return openings.length > 0
      ? [
          violation(
            "plane-has-openings",
            `Plane ${id} has the openings ${openings.join(", ")}; remove those first`,
            id,
          ),
        ]
      : [];
  },
};

/** A space holding planes or edges cannot be deleted while they remain. */
const spaceRule: Behaviour<null> = {
  type: "architecture/space",
  parse: () => ({ ok: true, params: null }),
  deleted: (entity, model) => spaceDeleted(model, entity.id),
  validate(command, entity, model) {
    if (command.type !== "DeleteEntity" || command.entity !== entity.id)
      return [];
    const held = [...model.entities.values()].filter(
      (e) =>
        e.components.parent === entity.id &&
        (e.components.ext?.[PLANE] !== undefined ||
          e.components.ext?.[EDGE] !== undefined ||
          e.components.ext?.[WINDOW_GROUP] !== undefined),
    );
    return held.length > 0
      ? [
          violation(
            "space-has-planes",
            `Space ${entity.id} still holds ${held.map((e) => e.id).join(", ")}`,
            entity.id,
          ),
        ]
      : [];
  },
};

/** A room is in a storey or in nothing, and stays in place once it shares a door. */
const roomRule: Behaviour<null> = {
  type: "architecture/room-in-storey",
  parse: () => ({ ok: true, params: null }),
  validate: roomViolations,
};

/** A matched door goes only with its match. */
const matchedDoorRule: Behaviour<null> = {
  type: "architecture/matched-door",
  parse: () => ({ ok: true, params: null }),
  validate: doorDeleteViolations,
  deleted: (entity, model) => doorDeleted(model, entity.id),
};

// What goes with a deleted room's parts (their `deleted` lifecycle function, decided with
// the owner 17 Dec 2026; see "Components with lifecycle functions" in the spec): called
// for the entity being deleted, before it goes, so that every client's delete takes the
// same things along and none of them asks what it is deleting.

const deleteOf = (entity: EntityId): Command => ({
  type: "DeleteEntity",
  entity,
});

/** The door matches of any of `doors`, each once. */
function matchesOf(model: Model, doors: readonly EntityId[]): EntityId[] {
  return [
    ...new Set(
      doors.flatMap((d) => {
        const m = matchOfDoor(model, d);
        return m === undefined ? [] : [m];
      }),
    ),
  ];
}

/**
 * A wall or floor goes with its openings, their matches with doors in other rooms
 * (whose doors stay), and the edges that join it.
 */
export function planeDeleted(model: Model, plane: EntityId): Command[] {
  const openings = openingsNaming(model, plane);
  return [
    ...matchesOf(model, openings),
    ...openings,
    ...edgesJoining(model, plane),
  ].map(deleteOf);
}

/**
 * A room goes with its door matches, the openings in its planes, its window group, its
 * edges and its planes, in that order, so that each of them, called in turn, finds
 * nothing left to take along.
 */
export function spaceDeleted(model: Model, space: EntityId): Command[] {
  const planes = planesOf(model, space);
  const group = windowGroupIdOf(space);
  return [
    ...matchesOfRoom(model, space),
    ...openingsIn(model).filter((id) =>
      planes.has(openingOf(model, id)?.plane ?? ""),
    ),
    ...(windowGroupOf(model, group) ? [group] : []),
    ...edgesOf(model, space).keys(),
    ...planes.keys(),
  ].map(deleteOf);
}

/** A window group goes with its windows. */
export function windowGroupDeleted(model: Model, group: EntityId): Command[] {
  return windowsIn(model, group).map(deleteOf);
}

/**
 * A matched door is one door seen from two rooms: its match and its other side go with
 * it, and both walls close (see "Connecting rooms through doors" in the spec).
 */
export function doorDeleted(model: Model, door: EntityId): Command[] {
  const match = matchOfDoor(model, door);
  const partner = otherSide(model, door);
  return match !== undefined && partner !== undefined
    ? [deleteOf(match), deleteOf(partner)]
    : [];
}

/**
 * What a wall–floor edge offers: its junction, a line running left to right as you face
 * the wall, and the wall above it, a surface sharing the junction's start, direction and
 * ends, rising up the wall from the floor without end (see "Surface connectors" in the
 * spec). So a part's place along the wall is measured the same on both.
 */
function wallConnectorsOf(model: Model, id: EntityId): DerivedConnector[] {
  const edge = edgeOf(model, id);
  if (!edge) return [];
  const planes = edge.planes.map((p) => planeOf(model, p));
  const wall = planes.find((p) => p?.role === "wall");
  const floor = planes.find((p) => p?.role === "floor");
  if (!wall || !floor) return [];
  const line = intersect(floor, wall);
  if (!line) return [];
  const [nx, , nz] = wall.normal;
  const facing = Math.hypot(nx, nz) < 1e-9 ? 0 : Math.atan2(nx, nz);
  const ends = junctionEnds(model, id, line);
  const frame = { position: line.point, yaw: facing };
  // Up the wall, square to the junction: straight up for an upright wall.
  const across = cross(line.direction, wall.normal);
  const up: typeof across =
    across[1] < 0 ? [-across[0], -across[1], -across[2]] : across;
  return [
    {
      name: JUNCTION,
      kind: WALL_FLOOR_JUNCTION,
      frame,
      line: { direction: line.direction, ...(ends ? { ends } : {}) },
    },
    {
      name: WALL,
      kind: WALL_SURFACE,
      frame,
      surface: {
        direction: line.direction,
        up,
        ...(ends ? { ends } : {}),
        upEnds: [0, Number.POSITIVE_INFINITY],
      },
    },
  ];
}

/**
 * What a level floor plane offers: a level surface named `floor` of kind `floor-surface`,
 * without bounds, whose `along` and `up` follow the space's x and z axes from the point
 * of the floor under the space's origin. Whether a point is on the floor is the room
 * outline's check (`floorUnder`), not the surface's bounds, since an outline can be any
 * polygon. A sloping floor offers none for now.
 */
function floorConnectorsOf(model: Model, id: EntityId): DerivedConnector[] {
  const plane = planeOf(model, id);
  if (plane?.role !== "floor") return [];
  const [nx, ny, nz] = plane.normal;
  const length = Math.hypot(nx, ny, nz);
  if (length < 1e-12 || Math.hypot(nx, nz) > 1e-9 * length) return [];
  return [
    {
      name: FLOOR,
      kind: FLOOR_SURFACE,
      frame: { position: [0, (plane.offset * ny) / (length * length), 0] },
      surface: { direction: [1, 0, 0], up: [0, 0, 1] },
    },
  ];
}

export const architectureModule: DomainModule = {
  name: "architecture",
  components: {
    [SPACE]: parseSpace,
    [PLANE]: parsePlane,
    [EDGE]: parseEdge,
    [OPENING]: parseOpening,
    [WINDOW_GROUP]: parseWindowGroup,
    [BUILDING]: parseBuilding,
    [STOREY]: parseStorey,
    [DOOR_MATCH]: parseDoorMatch,
    [WORLD]: parseWorld,
  },
  behaviours: [
    spaceRule,
    roomRule,
    planeRule,
    edgeRule,
    openingRule,
    matchedDoorRule,
    {
      ...windowGroupRule,
      deleted: (entity, model) => windowGroupDeleted(model, entity.id),
    },
    buildingRule,
    storeyRule,
    doorMatchRule,
  ],
  rules: {
    [SPACE]: [
      { type: "architecture/space" },
      { type: "architecture/room-in-storey" },
    ],
    [PLANE]: [{ type: "architecture/plane" }],
    [EDGE]: [{ type: "architecture/edge" }],
    [OPENING]: [{ type: OPENING }, { type: "architecture/matched-door" }],
    [WINDOW_GROUP]: [{ type: WINDOW_GROUP }],
    [BUILDING]: [{ type: BUILDING }],
    [STOREY]: [{ type: STOREY }],
    [DOOR_MATCH]: [{ type: DOOR_MATCH }],
  },
  connectors(model, id) {
    return [
      ...wallConnectorsOf(model, id),
      ...floorConnectorsOf(model, id),
      ...worldConnectorsOf(model, id, FLOOR_SURFACE, FLOOR),
    ];
  },
  together: matchedTogether,
  ground: floorUnder,
  isGround: isFloor,
  makeGround: makeWorld,
  covers: floorCovers,
  place(model, id) {
    const ext = model.entities.get(id)?.components.ext;
    if (ext?.[OPENING] !== undefined) return openingFrame(model, id);
    return ext?.[PLANE] !== undefined ||
      ext?.[EDGE] !== undefined ||
      ext?.[WINDOW_GROUP] !== undefined ||
      ext?.[DOOR_MATCH] !== undefined
      ? { position: [0, 0, 0] }
      : undefined;
  },
};
