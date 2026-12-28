// Doors and windows in walls: where an opening is on its wall, how big it is, and the
// rules every opening obeys whoever sends the command. See "Doors and windows" in the
// spec. Since 18 Dec 2026 a door or a window mates its wall, as a kitchen section does:
// a door its wall's junction with the floor, a window the wall above it, so it is
// placed, moved and deleted by the same three intents as any part. Pure.

import {
  type Behaviour,
  type Command,
  type ConnectorRef,
  connectorsOf,
  type DerivedConnector,
  type Entity,
  type EntityId,
  type Mate,
  type Model,
  type Transform,
  type TypeRef,
  type Vec3,
  type Violation,
} from "@space-model/core";
import catalogJson from "../catalogs/architecture.json" with { type: "json" };
import {
  edgeOf,
  JUNCTION,
  OPENING,
  type Opening,
  openingComponentOf,
  parseWindowGroup,
  planeOf,
  spaceOf,
  WALL,
  WALL_FLOOR_JUNCTION,
  WINDOW_GROUP,
  type WindowGroup,
  type WindowSize,
  windowGroupOf,
} from "./components.js";
import { cross, edgesOf, intersect, junctionEnds } from "./geometry.js";

/** The door type whose top windows line up with, for now (see the spec). */
export const DOOR_FOR_WINDOWS: TypeRef = "door@1";

const doorTop = (() => {
  const door = catalogJson.types.find((t) => t.id === DOOR_FOR_WINDOWS);
  const height = door?.envelope?.size[1];
  if (height === undefined)
    throw new Error(`No ${DOOR_FOR_WINDOWS} to size by`);
  return height;
})();

/** A window's bottom when first added: 70 cm above the floor. */
export const WINDOW_SILL = 0.7;

/**
 * A new window's size: from the top of the door down to 70 cm above the floor, and 2/3
 * as wide as it is high.
 */
export const DEFAULT_WINDOW: WindowSize = {
  width: ((doorTop - WINDOW_SILL) * 2) / 3,
  height: doorTop - WINDOW_SILL,
  sill: WINDOW_SILL,
};

/** A room's window group, `<space>-windows`. */
export const windowGroupIdOf = (space: EntityId): EntityId =>
  `${space}-windows`;

/**
 * The connector a door or a window mates its wall with: on its type, or, for one made
 * before openings mated their walls, derived (see `openingConnectorsOf`).
 */
export const OPENING_CONNECTOR = "wall";

/** Where a wall meets its floor, in its space's frame: what openings are measured on. */
export interface WallLine {
  readonly space: EntityId;
  /** The junction's start: where `along` is 0. */
  readonly point: Vec3;
  /** Left to right as you face the wall from inside. */
  readonly direction: Vec3;
  /** Up the wall, square to the junction. */
  readonly up: Vec3;
  /** Into the space, the wall's normal. */
  readonly normal: Vec3;
  /** Which way the wall faces, about the vertical. */
  readonly yaw: number;
  /** Where corners end it along `direction`, once they end it both ways. */
  readonly ends?: readonly [number, number];
}

/** A wall's line along its floor, as the wall–floor junction measures it. */
export function wallLine(model: Model, wall: EntityId): WallLine | undefined {
  const plane = planeOf(model, wall);
  if (plane?.role !== "wall") return undefined;
  const space = model.entities.get(wall)?.components.parent;
  if (space === undefined) return undefined;
  for (const [edgeId, edge] of edgesOf(model, space)) {
    if (!edge.planes.includes(wall)) continue;
    const otherId = edge.planes[0] === wall ? edge.planes[1] : edge.planes[0];
    const floor = planeOf(model, otherId);
    if (floor?.role !== "floor") continue;
    const line = intersect(floor, plane);
    if (!line) continue;
    const across = cross(line.direction, plane.normal);
    const up: Vec3 =
      across[1] < 0 ? [-across[0], -across[1], -across[2]] : across;
    const [nx, , nz] = plane.normal;
    const ends = junctionEnds(model, edgeId, line);
    return {
      space,
      point: line.point,
      direction: line.direction,
      up,
      normal: plane.normal,
      yaw: Math.hypot(nx, nz) < 1e-9 ? 0 : Math.atan2(nx, nz),
      ...(ends ? { ends } : {}),
    };
  }
  return undefined;
}

/** The window type `addOpening` makes a window of. */
export const WINDOW_TYPE: TypeRef = "window@2";

/** The wall–floor edge of a wall: what its openings mate, its junction or the wall above. */
export function wallEdgeOf(model: Model, wall: EntityId): EntityId | undefined {
  if (planeOf(model, wall)?.role !== "wall") return undefined;
  const space = model.entities.get(wall)?.components.parent;
  if (space === undefined) return undefined;
  for (const [edgeId, edge] of edgesOf(model, space)) {
    if (!edge.planes.includes(wall)) continue;
    const other = edge.planes[0] === wall ? edge.planes[1] : edge.planes[0];
    if (planeOf(model, other)?.role === "floor") return edgeId;
  }
  return undefined;
}

/**
 * How an opening is mated with its wall, or would be: its own connector, the edge's
 * junction (a door) or wall (a window), and where along and up it is. For one made before
 * openings mated their walls, where its own place says, so it can be mated there
 * (`mateAsItIs`).
 */
export interface WallHold {
  readonly mine: ConnectorRef;
  readonly theirs: ConnectorRef;
  readonly along: number;
  readonly up?: number;
  /** Whether it is mated so already. */
  readonly mated: boolean;
}

/** How opening `id` is held in its wall, or undefined while it is in none. */
export function wallHoldOf(model: Model, id: EntityId): WallHold | undefined {
  const mated = wallMateOf(model, id);
  const mine = { entity: id, connector: OPENING_CONNECTOR };
  if (mated) {
    return {
      mine: { entity: id, connector: mated.mate.connector },
      theirs: mated.mate.other,
      along: mated.along,
      ...(mated.up !== undefined ? { up: mated.up } : {}),
      mated: true,
    };
  }
  const at = openingOf(model, id);
  const edge = at && wallEdgeOf(model, at.plane);
  if (!at || edge === undefined) return undefined;
  const door = isDoor(model, id);
  return {
    mine,
    theirs: { entity: edge, connector: door ? JUNCTION : WALL },
    along: at.along,
    ...(door ? {} : { up: at.sill }),
    mated: false,
  };
}

/**
 * The commands that mate an opening made before openings mated their walls where it is,
 * so it is moved as any other; none for one mated already.
 */
export function mateAsItIs(model: Model, id: EntityId): Command[] {
  const hold = wallHoldOf(model, id);
  if (!hold || hold.mated) return [];
  return [
    {
      type: "Connect",
      from: hold.mine,
      to: hold.theirs,
      along: hold.along,
      ...(hold.up !== undefined ? { up: hold.up } : {}),
    },
  ];
}

/** An opening's place on its wall: across from `from` to `to`, up from `bottom` to `top`. */
export interface OpeningRect {
  readonly plane: EntityId;
  readonly from: number;
  readonly to: number;
  readonly bottom: number;
  readonly top: number;
}

/**
 * Whether an entity is a door or a window: its type gives it the opening behaviour
 * (`architecture/opening`), or it holds the opening component, as one made before
 * openings mated their walls does.
 */
export function isOpening(model: Model, id: EntityId): boolean {
  const c = model.entities.get(id)?.components;
  if (!c) return false;
  if (c.ext?.[OPENING] !== undefined) return true;
  return c.instanceOf !== undefined && opensAWall(model, c.instanceOf);
}

/** Whether a type makes its parts openings: it gives them the opening behaviour. */
export function opensAWall(model: Model, type: TypeRef): boolean {
  return (model.types.get(type)?.behaviours ?? []).some(
    (b) => b.type === OPENING,
  );
}

/** The mate that puts an opening in a wall: with a wall–floor edge's junction or wall. */
export interface WallMate {
  readonly plane: EntityId;
  readonly edge: EntityId;
  readonly mate: Mate;
  readonly along: number;
  /** Up the wall, for a window; a door on the junction has none. */
  readonly up?: number;
}

/** The mate that puts `id` in a wall, if it has one. */
export function wallMateOf(model: Model, id: EntityId): WallMate | undefined {
  for (const mate of model.entities.get(id)?.components.mates ?? []) {
    const { entity, connector } = mate.other;
    if (connector !== JUNCTION && connector !== WALL) continue;
    const edge = edgeOf(model, entity);
    const plane = edge?.planes.find((p) => planeOf(model, p)?.role === "wall");
    if (plane === undefined || mate.along === undefined) continue;
    return {
      plane,
      edge: entity,
      mate,
      along: mate.along,
      ...(mate.up !== undefined ? { up: mate.up } : {}),
    };
  }
  return undefined;
}

/** The window group `id` is in, if it is in one. */
function groupOf(
  model: Model,
  id: EntityId,
): { id: EntityId; group: WindowGroup } | undefined {
  const parent = model.entities.get(id)?.components.parent;
  const group = parent === undefined ? undefined : windowGroupOf(model, parent);
  return parent !== undefined && group ? { id: parent, group } : undefined;
}

/**
 * Whether an opening is a door: one that stands on its wall's junction with the floor,
 * its connector mating that line, rather than hanging on the wall above it.
 */
export function isDoor(model: Model, id: EntityId): boolean {
  if (!isOpening(model, id)) return false;
  return connectorsOf(model, id).some(
    (c) =>
      !c.line &&
      !c.surface &&
      (model.connectorKinds.get(c.kind)?.matesWith ?? []).includes(
        WALL_FLOOR_JUNCTION,
      ),
  );
}

/** Where an opening is in its wall, or undefined while it is in none. */
export function openingOf(model: Model, id: EntityId): Opening | undefined {
  if (!isOpening(model, id)) return undefined;
  const mated = wallMateOf(model, id);
  if (mated)
    return { plane: mated.plane, along: mated.along, sill: mated.up ?? 0 };
  // Made before openings mated their walls: its place is its own.
  const own = openingComponentOf(model, id);
  if (own?.plane === undefined || own.along === undefined) return undefined;
  return {
    plane: own.plane,
    along: own.along,
    sill: own.sill ?? groupOf(model, id)?.group.sill ?? 0,
  };
}

/**
 * An opening's size and sill: its own (a window outside a group), its window group's, or
 * its type's (a door, or a window not yet in a group); the sill where it is in its wall,
 * or, in none, its group's.
 */
export function openingSize(
  model: Model,
  id: EntityId,
): WindowSize | undefined {
  if (!isOpening(model, id)) return undefined;
  const own = openingComponentOf(model, id);
  const group = groupOf(model, id)?.group;
  const type = model.entities.get(id)?.components.instanceOf;
  const envelope =
    type === undefined ? undefined : model.types.get(type)?.envelope?.size;
  const size =
    own?.width !== undefined && own.height !== undefined
      ? { width: own.width, height: own.height }
      : group
        ? { width: group.width, height: group.height }
        : envelope
          ? { width: envelope[0], height: envelope[1] }
          : undefined;
  if (!size) return undefined;
  const sill = openingOf(model, id)?.sill ?? group?.sill ?? 0;
  return { ...size, sill };
}

/** Where an opening is on its wall, or undefined if it is in none or has no size. */
export function openingRect(
  model: Model,
  id: EntityId,
): OpeningRect | undefined {
  const at = openingOf(model, id);
  const size = openingSize(model, id);
  if (!at || !size) return undefined;
  return {
    plane: at.plane,
    from: at.along - size.width / 2,
    to: at.along + size.width / 2,
    bottom: at.sill,
    top: at.sill + size.height,
  };
}

/** The openings of a model, by id. */
export function openingsIn(model: Model): EntityId[] {
  return [...model.entities.keys()].filter((id) => isOpening(model, id));
}

/** The openings in a wall, in order along it. */
export function openingsOn(model: Model, wall: EntityId): EntityId[] {
  return openingsIn(model)
    .filter((id) => openingOf(model, id)?.plane === wall)
    .sort(
      (a, b) =>
        (openingOf(model, a)?.along ?? 0) - (openingOf(model, b)?.along ?? 0),
    );
}

/** The windows in a window group. */
export function windowsIn(model: Model, group: EntityId): EntityId[] {
  return openingsIn(model).filter(
    (id) => model.entities.get(id)?.components.parent === group,
  );
}

/**
 * Where an opening is, in its space's frame (planes and window groups are at its origin):
 * its bottom middle on the wall, facing into the room. For one with a parent, its window
 * group or its wall: where its mate puts it, so the two agree, or where one made before
 * openings mated their walls says it is.
 */
export function openingFrame(
  model: Model,
  id: EntityId,
): Transform | undefined {
  const opening = openingOf(model, id);
  if (!opening) return undefined;
  const line = wallLine(model, opening.plane);
  if (!line) return undefined;
  const position: Vec3 = [0, 1, 2].map(
    (i) =>
      (line.point[i] as number) +
      (line.direction[i] as number) * opening.along +
      (line.up[i] as number) * opening.sill,
  ) as unknown as Vec3;
  return { position, yaw: line.yaw };
}

/**
 * The connector an opening made before openings mated their walls is given, so it can
 * be mated when next moved: what its type would have, on the junction for a door (one of
 * a type) and on the wall above it for a window (one with none). Required, as on the
 * types since, so the landing mates it. Nothing for an opening whose type has it.
 */
export function openingConnectorsOf(
  model: Model,
  id: EntityId,
): DerivedConnector[] {
  const own = openingComponentOf(model, id);
  if (own === undefined) return [];
  const type = model.entities.get(id)?.components.instanceOf;
  const def = type === undefined ? undefined : model.types.get(type);
  if (def?.connectors?.some((c) => c.name === OPENING_CONNECTOR)) return [];
  return [
    {
      name: OPENING_CONNECTOR,
      kind: type === undefined ? "wall-surface-back" : "wall-floor-back",
      frame: { position: [0, 0, 0] },
      required: own.plane === undefined,
    },
  ];
}

// The rules.

function violation(code: string, message: string, entity: EntityId): Violation {
  return { code, message, entity };
}

const metres = (n: number) => `${Number(n.toFixed(3))} m`;

/** Whether two rectangles on a wall overlap; touching is not overlapping. */
const overlaps = (a: OpeningRect, b: OpeningRect) =>
  a.from < b.to - 1e-9 &&
  b.from < a.to - 1e-9 &&
  a.bottom < b.top - 1e-9 &&
  b.bottom < a.top - 1e-9;

/**
 * What is wrong with openings `ids` in `model`: each in a wall of its own room, within its
 * ends, overlapping no other opening on it (a door under a window set high enough does
 * not), and in its wall, its room's window group (a window) or nothing. One in no wall,
 * such as one just made and standing free, is not judged.
 */
function judge(model: Model, ids: Iterable<EntityId>): Violation[] {
  const found: Violation[] = [];
  for (const id of ids) {
    const at = openingOf(model, id);
    if (!at) continue;
    const { plane } = at;
    const line = wallLine(model, plane);
    if (!line) {
      found.push(
        violation(
          "opening-not-on-wall",
          `Opening ${id}: ${plane} is not a wall standing on a floor`,
          id,
        ),
      );
      continue;
    }
    const door = isDoor(model, id);
    const parent = model.entities.get(id)?.components.parent;
    const inGroup =
      parent !== undefined &&
      windowGroupOf(model, parent) !== undefined &&
      model.entities.get(parent)?.components.parent === line.space;
    if (parent !== undefined && parent !== plane && !(inGroup && !door)) {
      found.push(
        violation(
          "opening-parent",
          door
            ? `Door ${id} must be in ${plane}`
            : `Window ${id} must be in ${plane} or in the window group of its room`,
          id,
        ),
      );
      continue;
    }
    const rect = openingRect(model, id);
    if (!rect) {
      found.push(violation("opening-no-size", `Opening ${id} has no size`, id));
      continue;
    }
    if (
      line.ends &&
      (rect.from < line.ends[0] - 1e-9 || rect.to > line.ends[1] + 1e-9)
    ) {
      found.push(
        violation(
          "opening-off-wall",
          `Opening ${id} would reach past the end of ${plane}, which is ${metres(line.ends[1] - line.ends[0])} long`,
          id,
        ),
      );
      continue;
    }
    for (const other of openingsIn(model)) {
      if (other === id) continue;
      const r = openingRect(model, other);
      if (!r || r.plane !== rect.plane) continue;
      if (overlaps(rect, r)) {
        found.push(
          violation(
            "openings-overlap",
            `Opening ${id} would overlap ${other} in ${plane}`,
            id,
          ),
        );
        break;
      }
    }
  }
  return found;
}

/** The other side of a mate's command, if `id` is one side of it. */
function otherOf(
  command: Command,
  id: EntityId,
): { mine: ConnectorRef; theirs: ConnectorRef } | undefined {
  if (command.type !== "Connect") return undefined;
  if (command.from.entity === id)
    return { mine: command.from, theirs: command.to };
  if (command.to.entity === id)
    return { mine: command.to, theirs: command.from };
  return undefined;
}

/** Whether `command` makes or moves a mate of `id`'s: a `Connect` or a `Slide`. */
export function movesMate(command: Command, id: EntityId): boolean {
  return (
    otherOf(command, id) !== undefined ||
    (command.type === "Slide" &&
      [command, ...(command.with ?? [])].some(
        (s) => s.from.entity === id || s.to.entity === id,
      ))
  );
}

/**
 * A window that joins its room's window group when it comes onto a wall: one in no group
 * that holds no size of its own (decided with the owner 18 Dec 2026).
 */
function joins(model: Model, id: EntityId): boolean {
  if (isDoor(model, id) || groupOf(model, id)) return false;
  const own = openingComponentOf(model, id);
  return own?.width === undefined && own?.plane === undefined;
}

/**
 * The commands that keep an opening as the spec says once its mate with its wall is made
 * or moved (`model` is as it is then): one made before openings mated their walls holds
 * its place no longer, and its window group's size if it had it of its own; a window
 * comes into its room's window group, made with the first, at the group's sill (see
 * `adjust`), and a window in a group moved up or down leaves it, keeping the group's size
 * as its own, its wall its parent; an opening moved onto another wall of its room takes
 * that wall as its parent where its wall was.
 */
function keep(model: Model, id: EntityId): Command[] {
  const mated = wallMateOf(model, id);
  if (!mated) return [];
  const commands: Command[] = [];
  const own = openingComponentOf(model, id);
  const parent = model.entities.get(id)?.components.parent;
  if (own?.plane !== undefined) {
    const sized =
      own.width !== undefined && own.height !== undefined
        ? { width: own.width, height: own.height }
        : {};
    commands.push({
      type: "SetDomainComponent",
      entity: id,
      component: OPENING,
      value: sized,
    });
  }
  const space = model.entities.get(mated.plane)?.components.parent;
  const groupId = space === undefined ? undefined : windowGroupIdOf(space);
  const inGroup = groupOf(model, id);
  if (joins(model, id) && space !== undefined && groupId !== undefined) {
    if (!windowGroupOf(model, groupId)) {
      commands.push({
        type: "CreateEntity",
        id: groupId,
        parent: space,
        label: `Windows of ${space}`,
        // A click on a window selects its group first (see "Select a group first, then
        // drill down" in the spec).
        selectsFirst: true,
        ext: { [WINDOW_GROUP]: { ...DEFAULT_WINDOW, sill: mated.up ?? 0 } },
      });
    }
    commands.push({ type: "SetParent", entity: id, parent: groupId });
  } else if (
    inGroup &&
    (inGroup.id !== groupId ||
      Math.abs((mated.up ?? 0) - inGroup.group.sill) > 1e-6)
  ) {
    commands.push(
      {
        type: "SetDomainComponent",
        entity: id,
        component: OPENING,
        value: { width: inGroup.group.width, height: inGroup.group.height },
      },
      { type: "SetParent", entity: id, parent: mated.plane },
    );
  } else if (
    parent !== undefined &&
    parent !== mated.plane &&
    planeOf(model, parent) !== undefined
  ) {
    commands.push({ type: "SetParent", entity: id, parent: mated.plane });
  }
  return commands;
}

/**
 * Openings stay on a wall of their room, within its ends, apart from each other, judged
 * where they end up. A window coming onto a wall is put at its group's sill, and a mate
 * made or moved is followed by what keeps the opening as the spec says (`keep`). Aimed at
 * a wall where it does not fit, one is refused rather than put in another wall.
 */
export const openingRule: Behaviour<null> = {
  type: OPENING,
  parse: () => ({ ok: true, params: null }),
  landing: { staysWhereAimed: true },
  adjust(command: Command, entity: Entity, model: Model) {
    const sides = otherOf(command, entity.id);
    if (!sides || sides.theirs.connector !== WALL) return command;
    if (!edgeOf(model, sides.theirs.entity)) return command;
    if (!joins(model, entity.id)) return command;
    const space = model.entities.get(sides.theirs.entity)?.components.parent;
    const group =
      space === undefined
        ? undefined
        : windowGroupOf(model, windowGroupIdOf(space));
    const sill = group?.sill ?? DEFAULT_WINDOW.sill;
    return command.type === "Connect" && command.up !== sill
      ? { ...command, up: sill }
      : command;
  },
  react(command: Command, entity: Entity, model: Model) {
    return movesMate(command, entity.id) ? keep(model, entity.id) : [];
  },
  validate(
    _command: Command,
    entity: Entity,
    _model: Model,
    _params: null,
    after: Model,
  ) {
    return after.entities.has(entity.id) ? judge(after, [entity.id]) : [];
  },
};

/** A window group is in a space, and the size it gives its windows must fit. */
export const windowGroupRule: Behaviour<null> = {
  type: WINDOW_GROUP,
  parse: () => ({ ok: true, params: null }),
  validate(
    command: Command,
    entity: Entity,
    model: Model,
    _params: null,
    after: Model,
  ) {
    const id = entity.id;
    let value: unknown;
    let parent = entity.components.parent;
    if (command.type === "CreateEntity" && command.id === id) {
      value = command.ext?.[WINDOW_GROUP];
      parent = command.parent;
    } else if (
      command.type === "SetDomainComponent" &&
      command.entity === id &&
      command.component === WINDOW_GROUP
    ) {
      value = command.value;
    } else if (command.type === "DeleteEntity" && command.entity === id) {
      const held = windowsIn(model, id);
      return held.length > 0
        ? [
            violation(
              "window-group-has-windows",
              `Window group ${id} still holds ${held.join(", ")}`,
              id,
            ),
          ]
        : [];
    }
    if (value === undefined) return [];
    if (parent === undefined || !spaceOf(model, parent)) {
      return [
        violation(
          "window-group-not-in-space",
          `Window group ${id} must have a space as its parent`,
          id,
        ),
      ];
    }
    try {
      parseWindowGroup(value);
    } catch {
      return []; // The core refuses it as invalid-component.
    }
    // Its windows, judged with the group's new size.
    return judge(after, windowsIn(after, id));
  },
};

/** The openings in a plane. */
export function openingsNaming(model: Model, plane: EntityId): EntityId[] {
  return openingsIn(model).filter(
    (id) => openingOf(model, id)?.plane === plane,
  );
}
