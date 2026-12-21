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
  Reaction,
  TransformAsk,
  Vec3,
  Violation,
} from "@space-model/core";
import { worldTransform } from "@space-model/core";
import {
  BUILDING,
  CORNER,
  CORNER_EDGE,
  DOOR_MATCH,
  EDGE,
  type Edge,
  edgeOf,
  FLOOR,
  FLOOR_SURFACE,
  JUNCTION,
  OPENING,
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
  WALL,
  WALL_FLOOR_JUNCTION,
  WALL_SURFACE,
  WINDOW_GROUP,
  wallCornerEdgeKind,
  wallCornerKind,
  windowGroupOf,
} from "./components.js";
import {
  adoptLoose,
  floorCovers,
  floorMiddle,
  floorUnder,
  isFloor,
} from "./floors.js";
import {
  cross,
  dot,
  edgeBetween,
  edgesOf,
  intersect,
  junctionEnds,
  meet,
  parallel,
  planesOf,
} from "./geometry.js";
import { wallObstacles, wallsClearRule } from "./obstacles.js";
import {
  movesMate,
  openingConnectorsOf,
  openingFrame,
  openingOf,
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
  partnerFollows,
  roomViolations,
  storeyRule,
} from "./storeys.js";
import { makeWorld, parseWorld, WORLD, worldConnectorsOf } from "./world.js";

export {
  FLOOR,
  FLOOR_SURFACE,
  JUNCTION,
  WALL,
  WALL_FLOOR_JUNCTION,
  WALL_SURFACE,
} from "./components.js";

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
  moved: (entity, model, _params, ask) => planeMoved(model, entity.id, ask),
  // Moved, what now stands loose over its room's floor, as furniture a wall moved out
  // brings in, becomes the room's (see "Parts mate, groups never do" in the spec).
  react(command, entity, model) {
    if (
      command.type !== "SetDomainComponent" ||
      command.entity !== entity.id ||
      command.component !== PLANE
    )
      return [];
    const space = entity.components.parent;
    return space === undefined ? [] : adoptLoose(model, space);
  },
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

/**
 * Which way a plane faces in the world: its normal turned by its space's yaw.
 */
export function planeFacing(model: Model, id: EntityId): Vec3 | undefined {
  const plane = planeOf(model, id);
  const space = model.entities.get(id)?.components.parent;
  if (!plane || space === undefined || !model.entities.has(space))
    return undefined;
  const yaw = worldTransform(model, space).yaw;
  const [x, y, z] = plane.normal;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [c * x + s * z, y, -s * x + c * z];
}

/**
 * How a plane moves in a transform (decided with the owner 18 Dec 2026): along the way it
 * faces, by the part of `by` that way, keeping the edges that join it, so its corners
 * move and the planes it meets stretch, as a wall dragged does; a part across it is left
 * out, since its corners give its ends. It does not turn (`not-turnable`), and a move
 * with no part along its facing is no move (`in-place`).
 */
function planeMoved(
  model: Model,
  id: EntityId,
  ask: TransformAsk,
): Reaction | undefined {
  const plane = planeOf(model, id);
  const facing = planeFacing(model, id);
  if (!plane || !facing) return undefined;
  const refuse = (code: string, message: string): Reaction => ({
    refuse: [{ code, message, entity: id }],
  });
  if (ask.turn)
    return refuse(
      "not-turnable",
      `${id} does not turn: it moves only along the way it faces`,
    );
  if (!ask.by.every(Number.isFinite))
    return refuse("invalid-distance", `${id} must move a finite distance`);
  const along =
    Math.round(
      (ask.by[0] * facing[0] + ask.by[1] * facing[1] + ask.by[2] * facing[2]) *
        1e9,
    ) /
      1e9 +
    0;
  if (along === 0)
    return refuse(
      "in-place",
      `${id} moves only along the way it faces, and this move has no part that way`,
    );
  return [
    {
      type: "SetDomainComponent",
      entity: id,
      component: PLANE,
      value: { ...plane, offset: plane.offset + along },
    },
  ];
}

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
  // Its other side slides along its own wall to face it wherever its mate with its wall
  // is made or moved, however it was moved (see "Connecting rooms through doors" in the
  // spec).
  react: (command, entity, model) =>
    movesMate(command, entity.id) ? partnerFollows(model, entity.id) : [],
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
 * What an edge between two walls at a convex corner offers, where a floor meets both:
 * the corner, a point where the three meet named `corner`, and the line up the edge from
 * there named `corner-edge`, each of a kind naming the angle inside the room in whole
 * degrees and facing into the room, halfway between the walls (see "Seventh slice" under
 * "Rows are entities" in the spec). A concave edge, such as the inside corner of an
 * L-shaped room, offers none, as no corner section fits there.
 */
function cornerConnectorsOf(model: Model, id: EntityId): DerivedConnector[] {
  const edge = edgeOf(model, id);
  if (edge?.corner !== "convex") return [];
  const space = model.entities.get(id)?.components.parent;
  if (space === undefined) return [];
  const planes = planesOf(model, space);
  const [a, b] = edge.planes;
  const wa = planes.get(a);
  const wb = planes.get(b);
  if (wa?.role !== "wall" || wb?.role !== "wall") return [];
  const edges = edgesOf(model, space);
  const floor = [...planes].find(
    ([p, plane]) =>
      plane.role === "floor" &&
      edgeBetween(edges, a, p) !== undefined &&
      edgeBetween(edges, b, p) !== undefined,
  )?.[1];
  if (!floor) return [];
  const point = meet(wa, wb, floor);
  const line = intersect(wa, wb);
  if (!point || !line) return [];
  const na = unit(wa.normal);
  const nb = unit(wb.normal);
  // The walls face into the room, so the angle inside it is the half turn less the angle
  // between them, and halfway between them faces into the room.
  const degrees = Math.round(
    180 - (Math.acos(Math.max(-1, Math.min(1, dot(na, nb)))) * 180) / Math.PI,
  );
  const into: Vec3 = [na[0] + nb[0], 0, na[2] + nb[2]];
  const frame = { position: point, yaw: Math.atan2(into[0], into[2]) };
  const up: Vec3 =
    line.direction[1] < 0
      ? [-line.direction[0], -line.direction[1], -line.direction[2]]
      : line.direction;
  return [
    { name: CORNER, kind: wallCornerKind(degrees), frame },
    {
      name: CORNER_EDGE,
      kind: wallCornerEdgeKind(degrees),
      frame,
      line: { direction: up, ends: [0, Number.POSITIVE_INFINITY] },
    },
  ];
}

const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n < 1e-12 ? v : [v[0] / n, v[1] / n, v[2] / n];
};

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
    wallsClearRule,
  ],
  rules: {
    [SPACE]: [
      { type: "architecture/space" },
      { type: "architecture/room-in-storey" },
    ],
    [PLANE]: [
      { type: "architecture/plane" },
      { type: "architecture/walls-clear" },
    ],
    [EDGE]: [{ type: "architecture/edge" }],
    [OPENING]: [
      { type: OPENING },
      { type: "architecture/matched-door" },
      { type: "architecture/walls-clear" },
    ],
    [WINDOW_GROUP]: [{ type: WINDOW_GROUP }],
    [BUILDING]: [{ type: BUILDING }],
    [STOREY]: [{ type: STOREY }],
    [DOOR_MATCH]: [{ type: DOOR_MATCH }],
  },
  connectors(model, id) {
    return [
      ...wallConnectorsOf(model, id),
      ...cornerConnectorsOf(model, id),
      ...floorConnectorsOf(model, id),
      ...worldConnectorsOf(model, id, FLOOR_SURFACE, FLOOR),
      ...openingConnectorsOf(model, id),
    ];
  },
  together: matchedTogether,
  obstacles: wallObstacles,
  ground: floorUnder,
  isGround: isFloor,
  makeGround: makeWorld,
  covers: floorCovers,
  middle: floorMiddle,
  // What is on a wall mates with its edge to the floor, or in a corner with the edge to
  // the wall beside it; what is on a floor mates with the floor itself.
  carriers: (model, id) =>
    planeOf(model, id)?.role === "wall" ? edgesJoining(model, id) : [],
  place(model, id) {
    const ext = model.entities.get(id)?.components.ext;
    const opening = openingFrame(model, id);
    if (opening) return opening;
    return ext?.[PLANE] !== undefined ||
      ext?.[EDGE] !== undefined ||
      ext?.[WINDOW_GROUP] !== undefined ||
      ext?.[DOOR_MATCH] !== undefined
      ? { position: [0, 0, 0] }
      : undefined;
  },
};
