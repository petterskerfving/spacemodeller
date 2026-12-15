// Actions that build rooms, as authoring steps: each compiles into core commands and is
// one undoable step. The caller gives ids, so actions stay pure; edges an action makes
// are named after their planes, `<plane>~<other plane>`.

import {
  type ActionResult,
  act,
  changeKeepingRuns,
  type Session,
} from "@space-model/authoring";
import {
  type Command,
  type Editor,
  type EntityId,
  type TypeRef,
  type Vec3,
  type Violation,
  worldTransform,
} from "@space-model/core";
import {
  BUILDING,
  type Corner,
  DOOR_MATCH,
  doorMatchOf,
  EDGE,
  OPENING,
  openingOf,
  PLANE,
  planeOf,
  type Role,
  SPACE,
  STOREY,
  spaceOf,
  WINDOW_GROUP,
  windowGroupOf,
} from "./components.js";
import { adoptLoose } from "./floors.js";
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
import {
  DEFAULT_DOOR_DEPTH,
  doorDirection,
  doorFrame,
  freeId,
  matchesOfRoom,
  matchOfDoor,
  otherSide,
  roomFacing,
  roomOfDoor,
  storeyOfRoom,
} from "./storeys.js";

/** The floor `addSpace` makes, `<space>-floor`. */
export const floorIdOf = (space: EntityId): EntityId => `${space}-floor`;
/** The edge between two planes an action makes, `<a>~<b>`. */
export const edgeIdOf = (a: EntityId, b: EntityId): EntityId => `${a}~${b}`;

function step(
  session: Session,
  label: string,
  entity: EntityId,
  build: (editor: Editor) => Command[] | Violation,
  room?: EntityId,
): ActionResult {
  return act(session, (editor) => {
    const commands = build(editor);
    if (!Array.isArray(commands)) return { ok: false, violations: [commands] };
    // A wall that got shorter takes the rows along it with its end, and a part brought
    // out by its wall pushes the rows in its way along theirs (see "Runs along a line" in
    // the spec), in the same step.
    const sent = changeKeepingRuns(editor, commands);
    if (!sent.ok) return sent;
    // What stands loose over `room`'s floor once the step has shaped it, as furniture a
    // room was drawn around, becomes the room's and mates with its floor (see "Parts
    // mate, groups never do" in the spec).
    const adopted: Command[] = [];
    if (room !== undefined) {
      for (const command of adoptLoose(editor.model, room)) {
        const result = editor.dispatch(command);
        if (!result.ok) return result;
        adopted.push(command);
      }
    }
    const created = commands.flatMap((c) =>
      c.type === "CreateEntity" ? [c.id] : [],
    );
    return {
      ok: true,
      commands: [...sent.commands, ...adopted],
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
  return step(
    session,
    `Add ${role} ${id}`,
    id,
    () => [createPlane(space, id, normal, offset, role)],
    space,
  );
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
  return step(
    session,
    `Join ${planes[0]} and ${planes[1]}`,
    id,
    () => [createEdge(space, id, planes, corner)],
    space,
  );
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
  return step(
    session,
    `Add wall ${id}`,
    id,
    (editor) => {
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
    },
    space,
  );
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
  const room = session.editor.model.entities.get(wall)?.components.parent;
  return step(
    session,
    `Move wall ${wall}`,
    wall,
    (editor) => {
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
    },
    room,
  );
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
    const openings = openingsNaming(model, plane);
    return [
      ...matchesOf(model, openings).map(
        (match): Command => ({ type: "DeleteEntity", entity: match }),
      ),
      ...openings.map(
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
      ...matchesOfRoom(model, space).map(remove),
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
    // A matched door's other side slides with it along its own wall, so the two keep
    // facing each other (see "Connecting rooms through doors" in the spec).
    const partner = otherSide(model, id);
    const theirs =
      partner === undefined ? undefined : openingOf(model, partner);
    if (partner !== undefined && theirs && own.along !== opening.along) {
      const mine = doorDirection(model, id);
      const other = doorDirection(model, partner);
      const turn = mine && other ? dot3(mine, other) : -1;
      const along = slid(theirs.along, (own.along - opening.along) * turn);
      if (along !== theirs.along) {
        commands.push({
          type: "SetDomainComponent",
          entity: partner,
          component: OPENING,
          value: { ...theirs, along },
        });
      }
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

/**
 * Deletes a door, a window or a room's window group, whichever `opening` names (decided
 * with the owner 15 Dec 2026, so clients need not tell them apart). A door or a window
 * goes alone, and its window group stays, empty or not; a window group goes with all its
 * windows, in one step.
 */
export function removeOpening(
  session: Session,
  opening: EntityId,
): ActionResult {
  return step(session, `Remove ${opening}`, opening, (editor) => {
    const model = editor.model;
    const remove = (id: EntityId): Command => ({
      type: "DeleteEntity",
      entity: id,
    });
    if (windowGroupOf(model, opening)) {
      return [...windowsIn(model, opening).map(remove), remove(opening)];
    }
    if (!openingOf(model, opening)) {
      return {
        code: "no-opening",
        message: `${opening} is not a door, a window or a window group`,
        entity: opening,
      };
    }
    // A matched door is one door seen from two rooms: both sides go, with the match,
    // and both walls close (see "Connecting rooms through doors" in the spec).
    const match = matchOfDoor(model, opening);
    const partner = otherSide(model, opening);
    if (match !== undefined && partner !== undefined) {
      return [remove(match), remove(opening), remove(partner)];
    }
    return [remove(opening)];
  });
}

const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The door matches of any of `doors`, each once. */
function matchesOf(model: Editor["model"], doors: readonly EntityId[]) {
  return [
    ...new Set(
      doors.flatMap((d) => {
        const m = matchOfDoor(model, d);
        return m === undefined ? [] : [m];
      }),
    ),
  ];
}

// Connecting rooms through doors (see "Connecting rooms through doors" in the spec).

/** The match `connectDoors` makes unless given an id: `<door a>~<door b>`. */
export const doorMatchIdOf = (a: EntityId, b: EntityId): EntityId =>
  `${a}~${b}`;

/**
 * Connects two rooms through a door in each: room B, with the second door, turns and
 * moves so its door faces the first `depth` away (10 cm unless said), and the two doors
 * are matched as one, B's taking A's door type. Both rooms go into A's storey, made with
 * a building where A has none (named `building` and `storey`, or the first `building-n`
 * and `storey-n` free). A room that already shares a door stays in place: when the
 * second door's room does and the first's does not, the first room moves to face the
 * second door instead, its door taking that door's type. With both rooms sharing a door
 * already, connecting is refused (`room-connected`).
 */
export function connectDoors(
  session: Session,
  options: {
    doors: readonly [EntityId, EntityId];
    depth?: number;
    id?: EntityId;
    storey?: EntityId;
    building?: EntityId;
  },
): ActionResult {
  const [first, second] = options.doors;
  const depth = options.depth ?? DEFAULT_DOOR_DEPTH;
  const id = options.id ?? doorMatchIdOf(first, second);
  return step(session, `Connect ${first} and ${second}`, id, (editor) => {
    const model = editor.model;
    // A is the door whose room stays, B the one whose room moves to face it: the second
    // door's room, unless it already shares a door and the first's does not.
    let a = first;
    let b = second;
    for (const door of [a, b]) {
      if (!isDoor(model, door)) {
        return {
          code: "no-door",
          message: `${door} is not a door`,
          entity: door,
        };
      }
    }
    if (!(depth > 0) || !Number.isFinite(depth)) {
      return {
        code: "invalid-depth",
        message: `A door match's depth must be a finite distance above 0`,
        entity: id,
      };
    }
    let roomA = roomOfDoor(model, a);
    let roomB = roomOfDoor(model, b);
    if (roomA === undefined || roomB === undefined) {
      return {
        code: "no-door",
        message: `${roomA === undefined ? a : b} is not a door in a room`,
        entity: roomA === undefined ? a : b,
      };
    }
    if (roomA === roomB) {
      return {
        code: "door-match-same-room",
        message: `${a} and ${b} are both in ${roomA}: pick a door in another room`,
        entity: b,
      };
    }
    for (const door of [a, b]) {
      const match = matchOfDoor(model, door);
      if (match !== undefined) {
        return {
          code: "door-matched",
          message: `Door ${door} is already matched by ${match}`,
          entity: door,
        };
      }
    }
    if (matchesOfRoom(model, roomB).length > 0) {
      if (matchesOfRoom(model, roomA).length > 0) {
        return {
          code: "room-connected",
          message: `${roomA} and ${roomB} both share a door already, so neither can move to face the other`,
          entity: roomB,
        };
      }
      // The second room is locked in its storey: the first moves instead, and its door
      // takes the type of the door it comes to (decided with the owner 15 Dec 2026).
      [a, b] = [b, a];
      [roomA, roomB] = [roomB, roomA];
    }
    const facing = doorFrame(model, a);
    const atA = facing && frameOf(editor, roomA);
    if (!facing || !atA) {
      return {
        code: "not-placed",
        message: `${roomA} is not placed`,
        entity: roomA,
      };
    }
    const target = roomFacing(model, b, facing, depth);
    if (!target) {
      return {
        code: "not-placed",
        message: `${b} is not on a wall standing on a floor`,
        entity: b,
      };
    }
    const commands: Command[] = [];

    // What stands loose in either room stands on its floor first, so it moves with its
    // room: B's furniture goes along when B moves to face A's door (see "Standing on a
    // room's floor" in the spec).
    // A part stands on one floor only (`looseIn`), so no part is adopted twice.
    for (const room of [roomA, roomB])
      commands.push(...adoptLoose(model, room));

    // B's door takes A's door type: the same door, seen from both sides.
    const typeA = model.entities.get(a)?.components.instanceOf;
    const doorB = model.entities.get(b);
    if (doorB && typeA !== undefined && doorB.components.instanceOf !== typeA) {
      // Made again with the new type, keeping all else the door had that an entity is
      // made with, and what it held held again.
      const own = doorB.components;
      const held = [...model.entities.values()]
        .filter((e) => e.components.parent === b)
        .map((e) => e.id);
      commands.push(
        { type: "DeleteEntity", entity: b },
        {
          type: "CreateEntity",
          id: b,
          ...(own.label !== undefined ? { label: own.label } : {}),
          ...(own.transform !== undefined ? { transform: own.transform } : {}),
          ...(own.container !== undefined ? { container: own.container } : {}),
          parent: own.parent as EntityId,
          instanceOf: typeA,
          ext: { ...own.ext, [OPENING]: { ...openingOf(model, b) } },
        },
        ...held.map(
          (entity): Command => ({ type: "SetParent", entity, parent: b }),
        ),
      );
    }

    // A's storey, or a new one in a new building standing where A stands.
    let storey = storeyOfRoom(model, roomA);
    if (storey === undefined) {
      const building = options.building ?? freeId(model, "building");
      storey = options.storey ?? freeId(model, "storey");
      commands.push(
        {
          type: "CreateEntity",
          id: building,
          transform: { position: atA.position, yaw: atA.yaw },
          ext: { [BUILDING]: {} },
        },
        {
          type: "CreateEntity",
          id: storey,
          parent: building,
          transform: { position: [0, 0, 0] },
          ext: { [STOREY]: {} },
        },
        { type: "SetParent", entity: roomA, parent: storey },
      );
    }

    // B joins the storey where it stands, the doors are matched, and B then moves to
    // where its door faces A's: the one move a connected room may make, and the match
    // tells no-overlap the two sides are one door.
    // A new storey stands where A does; an existing one where it is.
    const atStorey =
      storeyOfRoom(model, roomA) === undefined ? atA : frameOf(editor, storey);
    if (!atStorey) {
      return {
        code: "not-placed",
        message: `${storey} is not placed`,
        entity: storey,
      };
    }
    if (model.entities.get(roomB)?.components.parent !== storey) {
      if (model.entities.get(roomB)?.components.parent !== undefined) {
        commands.push({ type: "SetParent", entity: roomB });
      }
      commands.push({ type: "SetParent", entity: roomB, parent: storey });
    }
    const local = rotateY(
      [
        target.position[0] - atStorey.position[0],
        target.position[1] - atStorey.position[1],
        target.position[2] - atStorey.position[2],
      ],
      -atStorey.yaw,
    );
    commands.push(
      {
        type: "CreateEntity",
        id,
        parent: storey,
        ext: { [DOOR_MATCH]: { doors: [a, b], depth } },
      },
      {
        type: "MoveEntity",
        entity: roomB,
        transform: { position: local, yaw: target.yaw - atStorey.yaw },
      },
    );
    return commands;
  });
}

const rotateY = (v: Vec3, yaw: number): Vec3 => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};

function frameOf(editor: Editor, space: EntityId) {
  try {
    const at = worldTransform(editor.model, space);
    return at ? { position: at.position, yaw: at.yaw ?? 0 } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Takes a door match apart, given the match or either of its doors: each room keeps its
 * own door, and both rooms stay where they are in their storey.
 */
export function separateDoors(
  session: Session,
  matchOrDoor: EntityId,
): ActionResult {
  return step(session, `Take ${matchOrDoor} apart`, matchOrDoor, (editor) => {
    const model = editor.model;
    const match = doorMatchOf(model, matchOrDoor)
      ? matchOrDoor
      : matchOfDoor(model, matchOrDoor);
    if (match === undefined) {
      return {
        code: "not-matched",
        message: `${matchOrDoor} is not a door match or a matched door`,
        entity: matchOrDoor,
      };
    }
    return [{ type: "DeleteEntity", entity: match }];
  });
}

/**
 * Takes a room out of its storey, to stand on its own in the world where it is; the
 * door matches it is in are taken apart in the same step.
 */
export function leaveStorey(session: Session, space: EntityId): ActionResult {
  return step(session, `Take ${space} out of its storey`, space, (editor) => {
    const model = editor.model;
    if (storeyOfRoom(model, space) === undefined) {
      return {
        code: "not-in-storey",
        message: `${space} is not a room in a storey`,
        entity: space,
      };
    }
    return [
      ...matchesOfRoom(model, space).map(
        (match): Command => ({ type: "DeleteEntity", entity: match }),
      ),
      { type: "SetParent", entity: space },
    ];
  });
}
