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
  type Model,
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
  JUNCTION,
  OPENING,
  PLANE,
  type Role,
  SPACE,
  STOREY,
  spaceOf,
  WALL,
  WINDOW_GROUP,
  windowGroupOf,
} from "./components.js";
import { adoptLoose } from "./floors.js";
import { planesOf } from "./geometry.js";
import {
  DEFAULT_WINDOW,
  isDoor,
  isOpening,
  mateAsItIs,
  OPENING_CONNECTOR,
  openingOf,
  type WallHold,
  WINDOW_TYPE,
  wallEdgeOf,
  wallHoldOf,
  wallLine,
  windowGroupIdOf,
  windowsIn,
} from "./openings.js";
import {
  DEFAULT_DOOR_DEPTH,
  doorFrame,
  freeId,
  matchesOfRoom,
  matchOfDoor,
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

// Doors and windows (see "Doors and windows" in the spec). Clients place, move and delete
// them by the three intents, as any part (decided with the owner 18 Dec 2026); these
// actions remain for what the intents do not say, such as a window group's move, and for
// tests and the CLI to put an opening at a place along a wall.

/** What `addOpening` adds: a door of a door type, or a window. */
export type OpeningKind = { door: TypeRef } | { window: true };

/**
 * A door or a window in a wall, its middle `along` the wall as its junction with the
 * floor measures it, mated with the wall: a door with its junction, a window with the
 * wall above it, at its room's window group's sill, joining the group (made with the
 * first window) unless `alone`: then it holds the group's size, or the default one,
 * itself, and is at `sill` if given.
 */
export function addOpening(
  session: Session,
  options: {
    wall: EntityId;
    id: EntityId;
    along: number;
    kind: OpeningKind;
    alone?: boolean;
    sill?: number;
  },
): ActionResult {
  const { wall, id, along, kind, alone = false } = options;
  const what = "door" in kind ? "door" : "window";
  return step(session, `Add ${what} ${id}`, id, (editor) => {
    const model = editor.model;
    const line = wallLine(model, wall);
    const edge = wallEdgeOf(model, wall);
    if (!line || edge === undefined) {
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
    const mine = { entity: id, connector: OPENING_CONNECTOR };
    if ("door" in kind) {
      // A door type made before doors mated their walls has no connector to mate with:
      // the opening component gives it one (`openingConnectorsOf`).
      const connects = model.types
        .get(kind.door)
        ?.connectors?.some((c) => c.name === OPENING_CONNECTOR);
      return [
        {
          type: "CreateEntity",
          id,
          instanceOf: kind.door,
          ...(connects ? {} : { ext: { [OPENING]: {} } }),
        },
        {
          type: "Connect",
          from: mine,
          to: { entity: edge, connector: JUNCTION },
          along,
        },
      ];
    }
    const group = windowGroupOf(model, windowGroupIdOf(line.space));
    const size = group ?? DEFAULT_WINDOW;
    const sill = options.sill ?? size.sill;
    return [
      {
        type: "CreateEntity",
        id,
        instanceOf: WINDOW_TYPE,
        ...(alone
          ? {
              ext: { [OPENING]: { width: size.width, height: size.height } },
            }
          : {}),
      },
      {
        type: "Connect",
        from: mine,
        to: { entity: edge, connector: WALL },
        along,
        up: sill,
      },
    ];
  });
}

/**
 * Moves a door, a window or a room's window group, whichever `opening` names (decided
 * with the owner 15 Dec 2026, so clients need not tell them apart):
 * - a door or a window along its wall, to `along` or `by` a distance from where it is,
 *   and a window up or down to `sill`, by sliding its mate. A window in a group stays in
 *   it when moved along its wall; moved up or down it leaves the group, keeping the
 *   group's size as its own (decided with the owner 14 Dec 2026). One made before
 *   openings mated their walls is mated where it is first.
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
    const hold = isOpening(model, id) ? wallHoldOf(model, id) : undefined;
    if (!hold) {
      return {
        code: "no-opening",
        message: `${id} is not a door, a window or a window group in a wall`,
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
    const up = hold.up;
    if (sill !== undefined && sill !== (up ?? 0) && up === undefined) {
      return {
        code: "door-on-floor",
        message: `Door ${id} stands on the floor; only windows move up or down`,
        entity: id,
      };
    }
    const to =
      along !== undefined
        ? along
        : by !== undefined
          ? slid(hold.along, by)
          : hold.along;
    const height = sill !== undefined && up !== undefined ? sill : up;
    if (to === hold.along && height === up) {
      return {
        code: "in-place",
        message: `${id} is already there`,
        entity: id,
      };
    }
    const commands: Command[] = [
      ...mateAsItIs(model, id),
      {
        type: "Slide",
        from: hold.mine,
        to: hold.theirs,
        along: to,
        ...(height !== undefined ? { up: height } : {}),
      },
    ];
    // A matched door's other side slides with it along its own wall, so the two keep
    // facing each other: its rule's doing (`partnerFollows`), however it is moved.
    return commands;
  });
}

/**
 * Takes a window out of its room's window group, to be sized and moved on its own: it
 * keeps its place and the group's size as its own, and its wall becomes its parent.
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
      ...mateAsItIs(model, window),
      {
        type: "SetDomainComponent",
        entity: window,
        component: OPENING,
        value: { width: group.width, height: group.height },
      },
      { type: "SetParent", entity: window, parent: opening.plane },
    ];
  });
}

/**
 * The window groups in `model` not yet marked to be selected first: those made before
 * window groups were (18 Dec 2026, see "Select a group first, then drill down" in the
 * spec).
 */
export function unmarkedWindowGroups(model: Model): EntityId[] {
  return [...model.entities.values()]
    .filter(
      (e) =>
        e.components.ext?.[WINDOW_GROUP] !== undefined &&
        e.components.selectsFirst !== true,
    )
    .map((e) => e.id);
}

/**
 * Marks every window group made before window groups were marked to be selected first,
 * as one step, so a click on a window selects its room's windows first in older models
 * too (decided with the owner 18 Dec 2026). A client runs it once when it opens a model,
 * as it adds the catalogs the model lacks; refused as `nothing-to-mark` when there is none.
 */
export function markWindowGroups(session: Session): ActionResult {
  const groups = unmarkedWindowGroups(session.editor.model);
  if (groups.length === 0) {
    return {
      ok: false,
      violations: [
        {
          code: "nothing-to-mark",
          message: "Every window group is already selected first",
        },
      ],
    };
  }
  return act(session, (editor) => {
    const commands: Command[] = groups.map((entity) => ({
      type: "SetSelectsFirst",
      entity,
      selectsFirst: true,
    }));
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) return result;
    }
    return {
      ok: true,
      commands,
      label: `Mark window group${groups.length === 1 ? "" : "s"} to be selected first`,
      entity: groups[0] ?? "",
    };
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
    const windows = windowsIn(model, id).flatMap((w) => {
      const hold = wallHoldOf(model, w);
      return hold ? [{ id: w, hold }] : [];
    });
    // Those made before openings mated their walls are mated where they are first.
    const mating = windows.flatMap((w) => mateAsItIs(model, w.id));
    const height: Command[] = [];
    if (sill !== undefined && sill !== group.sill) {
      height.push({
        type: "SetDomainComponent",
        entity: id,
        component: WINDOW_GROUP,
        value: { ...group, sill },
      });
    }
    const moving = by !== undefined && by !== 0;
    // The windows that lead the way move first, so none passes through where a
    // neighbour on its wall still is.
    const ahead = (w: { hold: WallHold }) => w.hold.along * (by ?? 0);
    const ordered = [...windows].sort((a, b) => ahead(b) - ahead(a));
    const slideTo = (w: { hold: WallHold }, along: number, up?: number) =>
      ({
        type: "Slide",
        from: w.hold.mine,
        to: w.hold.theirs,
        along,
        ...(up !== undefined ? { up } : {}),
      }) as Command;
    const commands: Command[] = [...mating];
    if (order === "sill-first") {
      commands.push(...height);
      for (const w of ordered) {
        const along = moving ? slid(w.hold.along, by) : w.hold.along;
        const up = height.length > 0 ? sill : undefined;
        if (along === w.hold.along && up === undefined) continue;
        commands.push(slideTo(w, along, up));
      }
    } else {
      for (const w of ordered) {
        const along = moving ? slid(w.hold.along, by) : w.hold.along;
        if (along !== w.hold.along) commands.push(slideTo(w, along));
      }
      commands.push(...height);
      if (height.length > 0) {
        for (const w of ordered) {
          const along = moving ? slid(w.hold.along, by) : w.hold.along;
          commands.push(slideTo(w, along, sill));
        }
      }
    }
    if (commands.length === mating.length) {
      return {
        code: "in-place",
        message: `${id} is already there`,
        entity: id,
      };
    }
    return commands;
  });
}

const _dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The door matches of any of `doors`, each once. */
function _matchesOf(model: Editor["model"], doors: readonly EntityId[]) {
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
      // Mated with its wall again where it was. A door type made before doors mated
      // their walls has no connector to mate with, so the door is given the opening
      // component, which gives it one (`openingConnectorsOf`).
      const hold = wallHoldOf(model, b);
      const connects = model.types
        .get(typeA)
        ?.connectors?.some((c) => c.name === OPENING_CONNECTOR);
      const ext =
        hold?.mated && !connects
          ? {
              ...own.ext,
              [OPENING]: { ...(own.ext?.[OPENING] as object | undefined) },
            }
          : own.ext;
      commands.push(
        { type: "DeleteEntity", entity: b },
        {
          type: "CreateEntity",
          id: b,
          ...(own.label !== undefined ? { label: own.label } : {}),
          ...(own.transform !== undefined ? { transform: own.transform } : {}),
          ...(own.container !== undefined ? { container: own.container } : {}),
          ...(own.parent !== undefined ? { parent: own.parent } : {}),
          instanceOf: typeA,
          ...(ext !== undefined ? { ext } : {}),
        },
        ...(hold?.mated
          ? [
              {
                type: "Connect",
                from: { entity: b, connector: OPENING_CONNECTOR },
                to: hold.theirs,
                along: hold.along,
              } as Command,
            ]
          : []),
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
