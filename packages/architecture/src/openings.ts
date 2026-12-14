// Doors and windows in walls: where an opening is on its wall, how big it is, and the
// rules every opening obeys whoever sends the command. See "Doors and windows" in the
// spec. Pure.

import {
  type Behaviour,
  type Command,
  type Entity,
  type EntityId,
  type Model,
  type Transform,
  type TypeRef,
  type Vec3,
  type Violation,
  worldTransform,
} from "@space-model/core";
import catalogJson from "../catalogs/architecture.json" with { type: "json" };
import {
  OPENING,
  type Opening,
  openingOf,
  parseOpening,
  parseWindowGroup,
  planeOf,
  spaceOf,
  WINDOW_GROUP,
  type WindowGroup,
  type WindowSize,
  windowGroupOf,
} from "./components.js";
import {
  cross,
  dot,
  edgesOf,
  intersect,
  junctionEnds,
  planesOf,
} from "./geometry.js";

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

/** An opening's place on its wall: across from `from` to `to`, up from `bottom` to `top`. */
export interface OpeningRect {
  readonly plane: EntityId;
  readonly from: number;
  readonly to: number;
  readonly bottom: number;
  readonly top: number;
}

/** What an entity would be, for judging a command before it applies. */
interface Would {
  readonly opening: Opening;
  readonly parent: EntityId | undefined;
  readonly type: TypeRef | undefined;
}

function sizeOf(model: Model, would: Would): WindowSize | undefined {
  if (would.type !== undefined) {
    const size = model.types.get(would.type)?.envelope?.size;
    return size ? { width: size[0], height: size[1], sill: 0 } : undefined;
  }
  const { width, height, sill } = would.opening;
  if (width !== undefined && height !== undefined && sill !== undefined) {
    return { width, height, sill };
  }
  return would.parent === undefined
    ? undefined
    : windowGroupOf(model, would.parent);
}

function rectOf(model: Model, would: Would): OpeningRect | undefined {
  const size = sizeOf(model, would);
  if (!size) return undefined;
  const { along, plane } = would.opening;
  return {
    plane,
    from: along - size.width / 2,
    to: along + size.width / 2,
    bottom: size.sill,
    top: size.sill + size.height,
  };
}

function current(model: Model, id: EntityId): Would | undefined {
  const opening = openingOf(model, id);
  const c = model.entities.get(id)?.components;
  return opening
    ? { opening, parent: c?.parent, type: c?.instanceOf }
    : undefined;
}

/** Where an opening is on its wall, or undefined if it has no size. */
export function openingRect(
  model: Model,
  id: EntityId,
): OpeningRect | undefined {
  const would = current(model, id);
  return would ? rectOf(model, would) : undefined;
}

/** An opening's size and sill: its door type's, its own, or its window group's. */
export function openingSize(
  model: Model,
  id: EntityId,
): WindowSize | undefined {
  const would = current(model, id);
  return would ? sizeOf(model, would) : undefined;
}

/** Whether an opening is a door, an entity of a door type. */
export function isDoor(model: Model, id: EntityId): boolean {
  return (
    openingOf(model, id) !== undefined &&
    model.entities.get(id)?.components.instanceOf !== undefined
  );
}

/** The openings of a model, by id. */
export function openingsIn(model: Model): EntityId[] {
  return [...model.entities.keys()].filter((id) => openingOf(model, id));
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
 * Where an opening is, in its space's frame (planes and window groups are at its
 * origin): its bottom middle on the wall, facing into the room.
 */
export function openingFrame(
  model: Model,
  id: EntityId,
): Transform | undefined {
  const opening = openingOf(model, id);
  const size = openingSize(model, id);
  if (!opening || !size) return undefined;
  const line = wallLine(model, opening.plane);
  if (!line) return undefined;
  const position: Vec3 = [0, 1, 2].map(
    (i) =>
      (line.point[i] as number) +
      (line.direction[i] as number) * opening.along +
      (line.up[i] as number) * size.sill,
  ) as unknown as Vec3;
  return { position, yaw: line.yaw };
}

/** Where a ray meets a wall from inside its room. */
export interface WallAim {
  readonly wall: EntityId;
  /** Along the wall as its junction measures it, and up it from the floor. */
  readonly along: number;
  readonly up: number;
  /** How far along the ray. */
  readonly distance: number;
}

const rotateY = (v: Vec3, yaw: number): Vec3 => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};

/**
 * The nearest wall a ray from `origin` along `direction` (in the world) meets from inside
 * its room, between its ends and from the floor up to `height`: where a door or window
 * placed with the pointer goes.
 */
export function wallAimedAt(
  model: Model,
  origin: Vec3,
  direction: Vec3,
  height: number,
): WallAim | undefined {
  let best: WallAim | undefined;
  for (const [space] of model.entities) {
    if (!spaceOf(model, space)) continue;
    const at = worldTransform(model, space);
    if (!at) continue;
    const yaw = at.yaw ?? 0;
    const o = rotateY(
      [
        origin[0] - at.position[0],
        origin[1] - at.position[1],
        origin[2] - at.position[2],
      ],
      -yaw,
    );
    const d = rotateY(direction, -yaw);
    for (const [wall, plane] of planesOf(model, space)) {
      if (plane.role !== "wall") continue;
      const facing = dot(plane.normal, d);
      if (facing > -1e-9) continue; // Seen from behind, or edge on.
      const t = (plane.offset - dot(plane.normal, o)) / facing;
      if (!(t > 0) || (best && best.distance <= t)) continue;
      const line = wallLine(model, wall);
      if (!line) continue;
      const hit: Vec3 = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
      const rel: Vec3 = [
        hit[0] - line.point[0],
        hit[1] - line.point[1],
        hit[2] - line.point[2],
      ];
      const along = dot(rel, line.direction);
      const up = dot(rel, line.up);
      if (up < 0 || up > height) continue;
      if (line.ends && (along < line.ends[0] || along > line.ends[1])) continue;
      best = { wall, along, up, distance: t };
    }
  }
  return best;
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
 * What is wrong with openings that would be as `changed` says: each on a wall, within its
 * ends, overlapping no other opening on it.
 */
function judge(
  model: Model,
  changed: ReadonlyMap<EntityId, Would>,
): Violation[] {
  const rects = new Map<EntityId, OpeningRect>();
  for (const id of openingsIn(model)) {
    const would = changed.get(id) ?? current(model, id);
    const rect = would && rectOf(model, would);
    if (rect) rects.set(id, rect);
  }
  for (const [id, would] of changed) {
    if (rects.has(id)) continue;
    const rect = rectOf(model, would);
    if (rect) rects.set(id, rect);
  }
  const found: Violation[] = [];
  for (const [id, would] of changed) {
    const { plane } = would.opening;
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
    const parent = would.parent;
    const inGroup =
      parent !== undefined &&
      windowGroupOf(model, parent) !== undefined &&
      model.entities.get(parent)?.components.parent === line.space;
    if (parent !== plane && !(inGroup && would.type === undefined)) {
      found.push(
        violation(
          "opening-parent",
          would.type === undefined
            ? `Window ${id} must be in ${plane} or in the window group of its room`
            : `Door ${id} must be in ${plane}`,
          id,
        ),
      );
      continue;
    }
    const rect = rects.get(id);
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
    for (const [other, r] of rects) {
      if (other === id || r.plane !== rect.plane) continue;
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

/** Openings stay on a wall of their room, within its ends, apart from each other. */
export const openingRule: Behaviour<null> = {
  type: OPENING,
  parse: () => ({ ok: true, params: null }),
  validate(command: Command, entity: Entity, model: Model) {
    const id = entity.id;
    let would: Would | undefined;
    if (command.type === "CreateEntity" && command.id === id) {
      const opening = read<Opening>(parseOpening, command.ext?.[OPENING]);
      if (opening) {
        would = {
          opening,
          parent: command.parent,
          type: command.instanceOf,
        };
      }
    } else if (
      command.type === "SetDomainComponent" &&
      command.entity === id &&
      command.component === OPENING &&
      command.value !== undefined
    ) {
      const opening = read<Opening>(parseOpening, command.value);
      const now = current(model, id);
      if (opening) {
        would = {
          opening,
          parent: entity.components.parent,
          type: now?.type ?? entity.components.instanceOf,
        };
      }
    } else if (command.type === "SetParent" && command.entity === id) {
      const now = current(model, id);
      if (now) would = { ...now, parent: command.parent };
    }
    return would ? judge(model, new Map([[id, would]])) : [];
  },
};

/** A window group is in a space, and the size it gives its windows must fit. */
export const windowGroupRule: Behaviour<null> = {
  type: WINDOW_GROUP,
  parse: () => ({ ok: true, params: null }),
  validate(command: Command, entity: Entity, model: Model) {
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
    const group = read<WindowGroup>(parseWindowGroup, value);
    if (!group) return [];
    // Its windows, judged with the group's new size: a model with the group changed.
    const entities = new Map(model.entities);
    const old = entities.get(id);
    if (old) {
      entities.set(id, {
        ...old,
        components: {
          ...old.components,
          ext: { ...old.components.ext, [WINDOW_GROUP]: { ...group } },
        },
      });
    }
    const after: Model = { ...model, entities };
    const changed = new Map<EntityId, Would>();
    for (const w of windowsIn(model, id)) {
      const now = current(after, w);
      if (now) changed.set(w, now);
    }
    return judge(after, changed);
  },
};

/** The openings that name a plane. */
export function openingsNaming(model: Model, plane: EntityId): EntityId[] {
  return openingsIn(model).filter(
    (id) => openingOf(model, id)?.plane === plane,
  );
}
