// Actions that build rooms, as authoring steps: each compiles into core commands and is
// one undoable step. The caller gives ids, so actions stay pure; edges an action makes
// are named after their planes, `<plane>~<other plane>`.

import {
  type ActionResult,
  act,
  changeKeepingRuns,
  type Session,
} from "@space-model/authoring";
import type {
  Command,
  Editor,
  EntityId,
  TypeRef,
  Vec3,
  Violation,
} from "@space-model/core";
import {
  type Corner,
  EDGE,
  OPENING,
  openingOf,
  PLANE,
  planeOf,
  type Role,
  SPACE,
  spaceOf,
  WINDOW_GROUP,
  windowGroupOf,
} from "./components.js";
import { edgesOf, planesOf } from "./geometry.js";
import { edgesJoining } from "./module.js";
import {
  DEFAULT_WINDOW,
  isDoor,
  openingSize,
  openingsIn,
  openingsNaming,
  wallLine,
  windowGroupIdOf,
  windowsIn,
} from "./openings.js";

/** The floor `addSpace` makes, `<space>-floor`. */
export const floorIdOf = (space: EntityId): EntityId => `${space}-floor`;
/** The edge between two planes an action makes, `<a>~<b>`. */
export const edgeIdOf = (a: EntityId, b: EntityId): EntityId => `${a}~${b}`;

function step(
  session: Session,
  label: string,
  entity: EntityId,
  build: (editor: Editor) => Command[] | Violation,
): ActionResult {
  return act(session, (editor) => {
    const commands = build(editor);
    if (!Array.isArray(commands)) return { ok: false, violations: [commands] };
    // A wall that got shorter takes the rows along it with its end, and a part brought
    // out by its wall pushes the rows in its way along theirs (see "Runs along a line" in
    // the spec), in the same step.
    const sent = changeKeepingRuns(editor, commands);
    if (!sent.ok) return sent;
    const created = commands.flatMap((c) =>
      c.type === "CreateEntity" ? [c.id] : [],
    );
    return {
      ok: true,
      commands: [...sent.commands],
      label,
      entity,
      created,
    };
  });
}

const createPlane = (
  space: EntityId,
  id: EntityId,
  normal: Vec3,
  offset: number,
  role: Role,
): Command => ({
  type: "CreateEntity",
  id,
  parent: space,
  ext: { [PLANE]: { normal: [...normal], offset, role } },
});

const createEdge = (
  space: EntityId,
  id: EntityId,
  planes: readonly [EntityId, EntityId],
  corner: Corner,
): Command => ({
  type: "CreateEntity",
  id,
  parent: space,
  ext: { [EDGE]: { planes: [...planes], corner } },
});

/**
 * A new space at `at` (its origin, in the world), turned by `yaw`, with a level floor
 * through its origin: the plane y = 0, facing up.
 */
export function addSpace(
  session: Session,
  options: { id: EntityId; at?: Vec3; yaw?: number },
): ActionResult {
  const { id, at = [0, 0, 0], yaw } = options;
  return step(session, `Add space ${id}`, id, () => [
    {
      type: "CreateEntity",
      id,
      transform: yaw === undefined ? { position: at } : { position: at, yaw },
      ext: { [SPACE]: {} },
    },
    createPlane(id, floorIdOf(id), [0, 1, 0], 0, "floor"),
  ]);
}

/** A plane of a space, any way it faces: the points p with `normal · p = offset`. */
export function addPlane(
  session: Session,
  options: {
    space: EntityId;
    id: EntityId;
    normal: Vec3;
    offset: number;
    role: Role;
  },
): ActionResult {
  const { space, id, normal, offset, role } = options;
  return step(session, `Add ${role} ${id}`, id, () => [
    createPlane(space, id, normal, offset, role),
  ]);
}

/** Joins two planes of a space with an edge, saying which half of each is the surface. */
export function joinPlanes(
  session: Session,
  options: {
    space: EntityId;
    planes: readonly [EntityId, EntityId];
    corner: Corner;
    id?: EntityId;
  },
): ActionResult {
  const { space, planes, corner } = options;
  const id = options.id ?? edgeIdOf(planes[0], planes[1]);
  return step(session, `Join ${planes[0]} and ${planes[1]}`, id, () => [
    createEdge(space, id, planes, corner),
  ]);
}

/**
 * A vertical wall through a point on the floor, facing into the space (both given in
 * the space's x and z), joined to the space's floors, and to the wall it `meets` at the
 * `corner` given (convex unless said).
 */
export function addWall(
  session: Session,
  options: {
    space: EntityId;
    id: EntityId;
    through: readonly [x: number, z: number];
    facing: readonly [x: number, z: number];
    meets?: EntityId;
    corner?: Corner;
    /**
     * A second wall it meets, at its other end, as when the last wall drawn closes a
     * room on the first: joined in the same step.
     */
    closes?: EntityId;
    closingCorner?: Corner;
  },
): ActionResult {
  const {
    space,
    id,
    through,
    facing,
    meets,
    corner = "convex",
    closes,
    closingCorner = "convex",
  } = options;
  return step(session, `Add wall ${id}`, id, (editor) => {
    const model = editor.model;
    if (!spaceOf(model, space)) {
      return {
        code: "no-space",
        message: `${space} is not a space`,
        entity: space,
      };
    }
    const size = Math.hypot(facing[0], facing[1]);
    if (!(size > 1e-9) || !Number.isFinite(size)) {
      return {
        code: "no-facing",
        message: `Wall ${id} must face some way along the floor`,
        entity: id,
      };
    }
    const planes = planesOf(model, space);
    for (const other of [meets, closes]) {
      if (other !== undefined && planes.get(other)?.role !== "wall") {
        return {
          code: "no-wall",
          message: `${other} is not a wall of ${space}`,
          entity: other,
        };
      }
    }
    if (meets !== undefined && meets === closes) {
      return {
        code: "joined-twice",
        message: `Wall ${id} cannot meet ${meets} at both ends`,
        entity: id,
      };
    }
    const normal: Vec3 = [facing[0] / size, 0, facing[1] / size];
    const offset = normal[0] * through[0] + normal[2] * through[1];
    const commands: Command[] = [
      createPlane(space, id, normal, offset, "wall"),
    ];
    for (const [floor, plane] of planes) {
      if (plane.role === "floor") {
        commands.push(
          createEdge(space, edgeIdOf(id, floor), [id, floor], "convex"),
        );
      }
    }
    if (meets !== undefined) {
      commands.push(
        createEdge(space, edgeIdOf(id, meets), [id, meets], corner),
      );
    }
    if (closes !== undefined) {
      commands.push(
        createEdge(space, edgeIdOf(id, closes), [id, closes], closingCorner),
      );
    }
    return commands;
  });
}

/**
 * Moves a wall `by` metres along the way it faces (negative: back), keeping the edges
 * that join it, so its corners move and the walls it meets stretch. What is mated to its
 * junction moves with it.
 */
export function moveWall(
  session: Session,
  options: { wall: EntityId; by: number },
): ActionResult {
  const { wall, by } = options;
  return step(session, `Move wall ${wall}`, wall, (editor) => {
    const plane = planeOf(editor.model, wall);
    if (plane?.role !== "wall") {
      return {
        code: "no-wall",
        message: `${wall} is not a wall`,
        entity: wall,
      };
    }
    if (!Number.isFinite(by)) {
      return {
        code: "invalid-distance",
        message: `Wall ${wall} must move a finite distance`,
        entity: wall,
      };
    }
    return [
      {
        type: "SetDomainComponent",
        entity: wall,
        component: PLANE,
        value: { ...plane, offset: plane.offset + by },
      },
    ];
  });
}

/** Deletes a plane and, in the same step, the edges that join it. */
export function removePlane(session: Session, plane: EntityId): ActionResult {
  return step(session, `Remove ${plane}`, plane, (editor) => {
    const model = editor.model;
    if (!planeOf(model, plane)) {
      return {
        code: "no-plane",
        message: `${plane} is not a plane`,
        entity: plane,
      };
    }
    return [
      ...openingsNaming(model, plane).map(
        (opening): Command => ({ type: "DeleteEntity", entity: opening }),
      ),
      ...edgesJoining(model, plane).map(
        (edge): Command => ({ type: "DeleteEntity", entity: edge }),
      ),
      { type: "DeleteEntity", entity: plane },
    ];
  });
}

/** Deletes a space with its edges and planes, in one step. */
export function removeSpace(session: Session, space: EntityId): ActionResult {
  return step(session, `Remove ${space}`, space, (editor) => {
    const model = editor.model;
    if (!spaceOf(model, space)) {
      return {
        code: "no-space",
        message: `${space} is not a space`,
        entity: space,
      };
    }
    const remove = (id: EntityId): Command => ({
      type: "DeleteEntity",
      entity: id,
    });
    const planes = planesOf(model, space);
    const group = windowGroupIdOf(space);
    return [
      ...openingsIn(model)
        .filter((id) => planes.has(openingOf(model, id)?.plane ?? ""))
        .map(remove),
      ...(windowGroupOf(model, group) ? [remove(group)] : []),
      ...[...edgesOf(model, space).keys()].map(remove),
      ...[...planes.keys()].map(remove),
      remove(space),
    ];
  });
}

// Doors and windows (see "Doors and windows" in the spec).

/** What `addOpening` adds: a door of a door type, or a window. */
export type OpeningKind = { door: TypeRef } | { window: true };

/**
 * A door or a window in a wall, its middle `along` the wall as its junction with the
 * floor measures it. A window goes into its room's window group, made with the first
 * window, unless `alone`: then its parent is the wall and it holds the group's size, or
 * the default one, itself.
 */
export function addOpening(
  session: Session,
  options: {
    wall: EntityId;
    id: EntityId;
    along: number;
    kind: OpeningKind;
    alone?: boolean;
  },
): ActionResult {
  const { wall, id, along, kind, alone = false } = options;
  const what = "door" in kind ? "door" : "window";
  return step(session, `Add ${what} ${id}`, id, (editor) => {
    const model = editor.model;
    const line = wallLine(model, wall);
    if (!line) {
      return {
        code: "no-wall",
        message: `${wall} is not a wall standing on a floor`,
        entity: wall,
      };
    }
    if (!Number.isFinite(along)) {
      return {
        code: "invalid-distance",
        message: `Opening ${id} must be a finite distance along ${wall}`,
        entity: id,
      };
    }
    if ("door" in kind) {
      return [
        {
          type: "CreateEntity",
          id,
          parent: wall,
          instanceOf: kind.door,
          ext: { [OPENING]: { plane: wall, along } },
        },
      ];
    }
    const groupId = windowGroupIdOf(line.space);
    const group = windowGroupOf(model, groupId);
    if (alone) {
      return [
        {
          type: "CreateEntity",
          id,
          parent: wall,
          ext: {
            [OPENING]: { plane: wall, along, ...(group ?? DEFAULT_WINDOW) },
          },
        },
      ];
    }
    return [
      ...(group
        ? []
        : [
            {
              type: "CreateEntity",
              id: groupId,
              parent: line.space,
              label: `Windows of ${line.space}`,
              ext: { [WINDOW_GROUP]: { ...DEFAULT_WINDOW } },
            } as Command,
          ]),
      {
        type: "CreateEntity",
        id,
        parent: groupId,
        ext: { [OPENING]: { plane: wall, along } },
      },
    ];
  });
}

/**
 * Moves a door, a window or a room's window group, whichever `opening` names (decided
 * with the owner 15 Dec 2026, so clients need not tell them apart):
 * - a door or a window along its wall, to `along` or `by` a distance from where it is,
 *   and a window up or down to `sill`. A window in a group stays in it when moved along
 *   its wall; moved up or down it leaves the group first, keeping the group's size as
 *   its own (decided with the owner 14 Dec 2026).
 * - a window group up or down to `sill`, all its windows with it, and each of its windows
 *   `by` along its own wall. A group has no place along a wall, so `along` is refused.
 * Where `by` takes an opening is kept to 0.1 mm.
 */
export function moveOpening(
  session: Session,
  options: { opening: EntityId; along?: number; by?: number; sill?: number },
): ActionResult {
  const { opening: id, along, by, sill } = options;
  if (windowGroupOf(session.editor.model, id)) {
    if (along !== undefined) {
      return step(session, `Move ${id}`, id, () => ({
        code: "window-group-along",
        message: `${id} is a window group, which has no place along a wall: slide its windows by a distance instead`,
        entity: id,
      }));
    }
    return moveWindowGroup(session, id, { sill, by });
  }
  return step(session, `Move ${id}`, id, (editor) => {
    const model = editor.model;
    const opening = openingOf(model, id);
    if (!opening) {
      return {
        code: "no-opening",
        message: `${id} is not a door, a window or a window group`,
        entity: id,
      };
    }
    for (const n of [along, by, sill]) {
      if (n !== undefined && !Number.isFinite(n)) {
        return {
          code: "invalid-distance",
          message: `Opening ${id} must move a finite distance`,
          entity: id,
        };
      }
    }
    if (along !== undefined && by !== undefined) {
      return {
        code: "along-and-by",
        message: `Opening ${id} moves to a place along its wall or by a distance, not both`,
        entity: id,
      };
    }
    const commands: Command[] = [];
    let own = opening;
    if (sill !== undefined && sill !== openingSize(model, id)?.sill) {
      if (isDoor(model, id)) {
        return {
          code: "door-on-floor",
          message: `Door ${id} stands on the floor; only windows move up or down`,
          entity: id,
        };
      }
      // A window in a group leaves it, keeping the group's size as its own.
      const parent = model.entities.get(id)?.components.parent;
      const group =
        parent === undefined ? undefined : windowGroupOf(model, parent);
      own =
        group && opening.sill === undefined
          ? { ...own, ...group, sill }
          : { ...own, sill };
    }
    if (along !== undefined) own = { ...own, along };
    if (by !== undefined) own = { ...own, along: slid(opening.along, by) };
    if (own.along !== opening.along || own.sill !== opening.sill) {
      commands.push({
        type: "SetDomainComponent",
        entity: id,
        component: OPENING,
        value: { ...own },
      });
    }
    if (
      own.sill !== undefined &&
      model.entities.get(id)?.components.parent !== opening.plane
    ) {
      commands.push({ type: "SetParent", entity: id, parent: opening.plane });
    }
    if (commands.length === 0) {
      return {
        code: "in-place",
        message: `${id} is already there`,
        entity: id,
      };
    }
    return commands;
  });
}

/**
 * Takes a window out of its room's window group, to be sized and moved on its own: it
 * keeps its place and the group's size and sill as its own, and its wall becomes its
 * parent.
 */
export function leaveWindowGroup(
  session: Session,
  window: EntityId,
): ActionResult {
  return step(session, `Take ${window} out of its group`, window, (editor) => {
    const model = editor.model;
    const opening = openingOf(model, window);
    const parent = model.entities.get(window)?.components.parent;
    const group =
      parent === undefined ? undefined : windowGroupOf(model, parent);
    if (!opening || !group || isDoor(model, window)) {
      return {
        code: "not-in-group",
        message: `${window} is not a window in a window group`,
        entity: window,
      };
    }
    return [
      {
        type: "SetDomainComponent",
        entity: window,
        component: OPENING,
        value: { plane: opening.plane, along: opening.along, ...group },
      },
      { type: "SetParent", entity: window, parent: opening.plane },
    ];
  });
}

/** Where an opening at `along` is when slid `by`, to 0.1 mm. */
const slid = (along: number, by: number) =>
  Math.round((along + by) * 1e4) / 1e4 + 0;

/**
 * Moves window group `id` for `moveOpening`: up or down to `sill`, and each of its windows
 * `by` along its own wall, left or right as you face it, whichever wall it is in (decided
 * with the owner 15 Dec 2026), in one step.
 */
function moveWindowGroup(
  session: Session,
  id: EntityId,
  options: { sill?: number | undefined; by?: number | undefined },
): ActionResult {
  // Each command is checked as it goes, so a move both up or down and along could be
  // refused on the way, though not where it ends: a window above a door, lowered first
  // onto it before sliding clear, say. When the height first is refused, the slide goes
  // first.
  const first = moveWindowGroupIn(session, id, options, "sill-first");
  if (first.ok || options.sill === undefined || !options.by) return first;
  const second = moveWindowGroupIn(session, id, options, "slide-first");
  return second.ok ? second : first;
}

function moveWindowGroupIn(
  session: Session,
  id: EntityId,
  options: { sill?: number | undefined; by?: number | undefined },
  order: "sill-first" | "slide-first",
): ActionResult {
  const { sill, by } = options;
  return step(session, `Move ${id}`, id, (editor) => {
    const model = editor.model;
    const group = windowGroupOf(model, id);
    if (!group) {
      return {
        code: "no-window-group",
        message: `${id} is not a window group`,
        entity: id,
      };
    }
    for (const n of [sill, by]) {
      if (n !== undefined && !Number.isFinite(n)) {
        return {
          code: "invalid-distance",
          message: `Window group ${id} must move a finite distance`,
          entity: id,
        };
      }
    }
    const height: Command[] = [];
    if (sill !== undefined && sill !== group.sill) {
      height.push({
        type: "SetDomainComponent",
        entity: id,
        component: WINDOW_GROUP,
        value: { ...group, sill },
      });
    }
    const slide: Command[] = [];
    if (by !== undefined && by !== 0) {
      // The windows that lead the way move first, so none passes through where a
      // neighbour on its wall still is.
      const ahead = (w: EntityId) => (openingOf(model, w)?.along ?? 0) * by;
      const windows = windowsIn(model, id).sort((a, b) => ahead(b) - ahead(a));
      for (const window of windows) {
        const opening = openingOf(model, window);
        if (!opening) continue;
        const along = slid(opening.along, by);
        if (along === opening.along) continue;
        slide.push({
          type: "SetDomainComponent",
          entity: window,
          component: OPENING,
          value: { ...opening, along },
        });
      }
    }
    const commands =
      order === "sill-first" ? [...height, ...slide] : [...slide, ...height];
    if (commands.length === 0) {
      return {
        code: "in-place",
        message: `${id} is already there`,
        entity: id,
      };
    }
    return commands;
  });
}

/** Deletes a window group with all its windows, in one step. */
export function removeWindowGroup(
  session: Session,
  group: EntityId,
): ActionResult {
  return step(session, `Remove ${group}`, group, (editor) => {
    const model = editor.model;
    if (!windowGroupOf(model, group)) {
      return {
        code: "no-window-group",
        message: `${group} is not a window group`,
        entity: group,
      };
    }
    const remove = (id: EntityId): Command => ({
      type: "DeleteEntity",
      entity: id,
    });
    return [...windowsIn(model, group).map(remove), remove(group)];
  });
}

/** Deletes a door or a window. Its window group stays, empty or not. */
export function removeOpening(
  session: Session,
  opening: EntityId,
): ActionResult {
  return step(session, `Remove ${opening}`, opening, (editor) => {
    if (!openingOf(editor.model, opening)) {
      return {
        code: "no-opening",
        message: `${opening} is not a door or a window`,
        entity: opening,
      };
    }
    return [{ type: "DeleteEntity", entity: opening }];
  });
}
