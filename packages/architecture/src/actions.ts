// Actions that build rooms, as authoring steps: each compiles into core commands and is
// one undoable step. The caller gives ids, so actions stay pure; edges an action makes
// are named after their planes, `<plane>~<other plane>`.

import {
  type ActionResult,
  act,
  keepRunsWithinLines,
  type Session,
} from "@space-model/authoring";
import type {
  Command,
  Editor,
  EntityId,
  Vec3,
  Violation,
} from "@space-model/core";
import {
  type Corner,
  EDGE,
  PLANE,
  planeOf,
  type Role,
  SPACE,
  spaceOf,
} from "./components.js";
import { edgesOf, planesOf } from "./geometry.js";
import { edgesJoining } from "./module.js";

/** The floor `addSpace` makes, `<space>-floor`. */
export const floorIdOf = (space: EntityId): EntityId => `${space}-floor`;
/** The edge between two planes an action makes, `<a>~<b>`. */
export const edgeIdOf = (a: EntityId, b: EntityId): EntityId => `${a}~${b}`;

type Run =
  | { ok: true; commands: Command[] }
  | { ok: false; violations: readonly Violation[] };

/** Dispatches the commands in order on a forked editor, stopping at the first refusal. */
function send(editor: Editor, commands: readonly Command[]): Run {
  for (const command of commands) {
    const result = editor.dispatch(command);
    if (!result.ok) return result;
  }
  return { ok: true, commands: [...commands] };
}

function step(
  session: Session,
  label: string,
  entity: EntityId,
  build: (editor: Editor) => Command[] | Violation,
): ActionResult {
  return act(session, (editor) => {
    const commands = build(editor);
    if (!Array.isArray(commands)) return { ok: false, violations: [commands] };
    const sent = send(editor, commands);
    if (!sent.ok) return sent;
    // A wall that got shorter takes the rows along it with its end (see "Runs along a
    // line" in the spec), in the same step.
    const kept = keepRunsWithinLines(editor);
    if (!kept.ok) return kept;
    const created = commands.flatMap((c) =>
      c.type === "CreateEntity" ? [c.id] : [],
    );
    return {
      ok: true,
      commands: [...sent.commands, ...kept.commands],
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
    return [
      ...[...edgesOf(model, space).keys()].map(remove),
      ...[...planesOf(model, space).keys()].map(remove),
      remove(space),
    ];
  });
}
