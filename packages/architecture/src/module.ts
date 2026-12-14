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
  EDGE,
  type Edge,
  edgeOf,
  PLANE,
  type Plane,
  parseEdge,
  parsePlane,
  parseSpace,
  planeOf,
  SPACE,
  spaceOf,
} from "./components.js";
import {
  cross,
  edgeGeometry,
  intersect,
  type Line,
  parallel,
} from "./geometry.js";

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
    const joined = removing ? edgesJoining(model, id) : [];
    return joined.length > 0
      ? [
          violation(
            "plane-has-edges",
            `Plane ${id} is joined by ${joined.join(", ")}; remove those first`,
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
  validate(command, entity, model) {
    if (command.type !== "DeleteEntity" || command.entity !== entity.id)
      return [];
    const held = [...model.entities.values()].filter(
      (e) =>
        e.components.parent === entity.id &&
        (e.components.ext?.[PLANE] !== undefined ||
          e.components.ext?.[EDGE] !== undefined),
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
 * Where a junction ends at the corners of its space, in metres along `line` from its
 * point: undefined until corners end it both ways (decided with the owner 14 Dec 2026, so
 * that rows along a wall stop at its ends). The line's start stays where it is, so what is
 * mated with it does not move when a corner is added.
 */
function junctionEnds(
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

export const architectureModule: DomainModule = {
  name: "architecture",
  components: { [SPACE]: parseSpace, [PLANE]: parsePlane, [EDGE]: parseEdge },
  behaviours: [spaceRule, planeRule, edgeRule],
  rules: {
    [SPACE]: [{ type: "architecture/space" }],
    [PLANE]: [{ type: "architecture/plane" }],
    [EDGE]: [{ type: "architecture/edge" }],
  },
  connectors(model, id) {
    return wallConnectorsOf(model, id);
  },
  place(model, id) {
    const ext = model.entities.get(id)?.components.ext;
    return ext?.[PLANE] !== undefined || ext?.[EDGE] !== undefined
      ? { position: [0, 0, 0] }
      : undefined;
  },
};
