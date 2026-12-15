// Parts mate with the floor; groups never do (see "Parts mate, groups never do" in the
// spec). A test domain module stands in for rooms: a room is an entity with a transform,
// its floor a child the module places at the room's origin, a ground over the rectangle
// 0 ≤ x ≤ 4, 0 ≤ z ≤ 3 of the room, offering a level surface `floor`.

import {
  type Catalog,
  type DomainModule,
  type EntityId,
  type Model,
  type Vec3,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  adoptCommands,
  breakTemplate,
  lineMatesOf,
  move,
  moveMember,
  ownerOf,
  placeArticle,
  placeTemplate,
  type Session,
  startSession,
  topOf,
  turn,
} from "../src/index.js";

const FLOOR = "test/floor";

const rooms: DomainModule = {
  name: "test",
  components: { [FLOOR]: () => true },
  place: (model, id) =>
    model.entities.get(id)?.components.ext?.[FLOOR] === undefined
      ? undefined
      : { position: [0, 0, 0] },
  connectors: (model, id) =>
    model.entities.get(id)?.components.ext?.[FLOOR] === undefined
      ? []
      : [
          {
            name: "floor",
            kind: "floor-surface",
            frame: { position: [0, 0, 0] },
            surface: { direction: [1, 0, 0], up: [0, 0, 1] },
          },
        ],
  ground(model: Model, point: Vec3) {
    for (const e of model.entities.values()) {
      if (e.components.ext?.[FLOOR] === undefined) continue;
      const room = e.components.parent;
      const at = room === undefined ? undefined : worldTransform(model, room);
      if (!at) continue;
      const yaw = at.yaw ?? 0;
      const dx = point[0] - at.position[0];
      const dz = point[2] - at.position[2];
      const x = dx * Math.cos(yaw) - dz * Math.sin(yaw);
      const z = dx * Math.sin(yaw) + dz * Math.cos(yaw);
      if (x >= 0 && x <= 4 && z >= 0 && z <= 3) return e.id;
    }
    return undefined;
  },
  isGround: (model, id) =>
    model.entities.get(id)?.components.ext?.[FLOOR] !== undefined,
};

const centred = (w: number, h: number, d: number) => ({
  size: [w, h, d] as [number, number, number],
  min: [-w / 2, 0, -d / 2] as [number, number, number],
});
const bottom = {
  name: "bottom",
  kind: "floor-surface-bottom",
  frame: { position: [0, 0, 0] as Vec3 },
};

const catalog: Catalog = {
  name: "test",
  connectorKinds: {
    "floor-surface": { matesWith: ["floor-surface-bottom"] },
    "floor-surface-bottom": { matesWith: ["floor-surface"] },
  },
  types: [
    {
      id: "chair@1",
      label: "Chair",
      categories: ["seat"],
      envelope: centred(0.4, 0.8, 0.4),
    },
    {
      id: "chair@2",
      label: "Chair",
      categories: ["seat"],
      envelope: centred(0.4, 0.8, 0.4),
      connectors: [bottom],
    },
    {
      id: "table@2",
      label: "Table",
      categories: ["table"],
      envelope: centred(1.6, 0.7, 0.8),
      connectors: [bottom],
    },
  ],
  templates: [
    {
      id: "set@1",
      label: "Set",
      anchor: "table",
      joinDistance: 1,
      slots: [
        {
          id: "table",
          categories: ["table"],
          fill: "table@2",
          transform: { position: [0, 0, 0] },
        },
        {
          id: "front",
          categories: ["seat"],
          fill: "chair@2",
          transform: { position: [0, 0, 0.7], yaw: Math.PI },
        },
        {
          id: "back",
          categories: ["seat"],
          fill: "chair@2",
          transform: { position: [0, 0, -0.7] },
        },
      ],
    },
  ],
};

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** A session with the room `room` at `at`, turned by `yaw`, its floor `room-floor`. */
function withRoom(at: Vec3 = [10, 0, 5], yaw = 0): Session {
  const s = startSession(catalog, [], { actor: "test", modules: [rooms] });
  for (const command of [
    {
      type: "CreateEntity" as const,
      id: "room",
      transform: { position: at, yaw },
    },
    {
      type: "CreateEntity" as const,
      id: "room-floor",
      parent: "room",
      ext: { [FLOOR]: true },
    },
  ])
    expect(s.editor.dispatch(command).ok).toBe(true);
  return s;
}

const parentOf = (s: Session, id: EntityId) =>
  s.editor.model.entities.get(id)?.components.parent;
const floorMate = (s: Session, id: EntityId) =>
  s.editor.model.entities
    .get(id)
    ?.components.mates?.find((m) => m.connector === "bottom");
const at = (s: Session, id: EntityId) => worldTransform(s.editor.model, id);

function near(a: readonly number[] | undefined, b: readonly number[]) {
  for (let i = 0; i < b.length; i++)
    expect(a?.[i]).toBeCloseTo(b[i] as number, 9);
}

function placed(s: Session, type: string, position: Vec3, yaw = 0) {
  const result = placeArticle(s, type, { position, yaw });
  return { s: done(result), id: result.ok ? result.step.entity : "" };
}

describe("a part on the floor", () => {
  it("is the room's child and mates with its floor where it stands", () => {
    const { s, id } = placed(withRoom(), "chair@2", [11, 0, 7], 0.5);
    expect(parentOf(s, id)).toBe("room");
    const mate = floorMate(s, id);
    expect(mate?.other).toEqual({ entity: "room-floor", connector: "floor" });
    expect(mate?.along).toBeCloseTo(1, 9);
    expect(mate?.up).toBeCloseTo(2, 9);
    expect(mate?.yaw).toBeCloseTo(0.5, 9);
    // Its transform is relative to the room, and the mate agrees with it.
    near(
      s.editor.model.entities.get(id)?.components.transform?.position ?? [],
      [1, 0, 2],
    );
  });

  it("stands at the floor's height", () => {
    const { s, id } = placed(withRoom([10, 0.5, 5]), "chair@2", [11, 0, 7]);
    near(at(s, id)?.position ?? [], [11, 0.5, 7]);
    expect(floorMate(s, id)).toBeDefined();
  });

  it("is the room's child without a mate when its type has no connector for the floor", () => {
    const { s, id } = placed(withRoom(), "chair@1", [11, 0, 7]);
    expect(parentOf(s, id)).toBe("room");
    expect(floorMate(s, id)).toBeUndefined();
    near(at(s, id)?.position ?? [], [11, 0, 7]);
  });

  it("stands in the world outside every room, with no mate", () => {
    const { s, id } = placed(withRoom(), "chair@2", [0, 0, 0]);
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorMate(s, id)).toBeUndefined();
  });

  it("moves with its room, the mate keeping it on the floor", () => {
    const { s, id } = placed(withRoom(), "chair@2", [11, 0, 7]);
    expect(
      s.editor.dispatch({
        type: "MoveEntity",
        entity: "room",
        transform: { position: [20, 0, 5], yaw: Math.PI / 2 },
      }).ok,
    ).toBe(true);
    near(at(s, id)?.position ?? [], [22, 0, 4]);
  });

  it("comes off the floor when moved out of the room, and onto it again when moved back", () => {
    let { s, id } = placed(withRoom(), "chair@2", [11, 0, 7]);
    // A move is relative to its parent, the room at (10, 0, 5); then to the world.
    s = done(move(s, id, { position: [-20, 0, -20] }));
    expect(parentOf(s, id)).toBeUndefined();
    near(at(s, id)?.position ?? [], [-10, 0, -15]);
    expect(floorMate(s, id)).toBeUndefined();
    s = done(move(s, id, { position: [12, 0, 6], yaw: 1 }));
    expect(parentOf(s, id)).toBe("room");
    expect(floorMate(s, id)?.along).toBeCloseTo(2, 9);
    expect(floorMate(s, id)?.up).toBeCloseTo(1, 9);
    expect(floorMate(s, id)?.yaw).toBeCloseTo(1, 9);
    near(at(s, id)?.position ?? [], [12, 0, 6]);
  });

  it("is mated again where it is moved to on the same floor", () => {
    let { s, id } = placed(withRoom(), "chair@2", [11, 0, 7]);
    // A move relative to its parent, the room.
    s = done(move(s, id, { position: [3, 0, 1] }));
    expect(parentOf(s, id)).toBe("room");
    expect(floorMate(s, id)?.along).toBeCloseTo(3, 9);
    expect(floorMate(s, id)?.up).toBeCloseTo(1, 9);
  });

  it("leaves a floor as its parent, as built before, for the room when moved", () => {
    let { s, id } = placed(withRoom(), "chair@1", [11, 0, 7]);
    expect(
      s.editor.dispatch({ type: "SetParent", entity: id, parent: "room-floor" })
        .ok,
    ).toBe(true);
    s = done(moveMember(s, id, { position: [12, 0, 7] }));
    expect(parentOf(s, id)).toBe("room");
    near(at(s, id)?.position ?? [], [12, 0, 7]);
  });

  it("is no top and hangs on no line", () => {
    const { s, id } = placed(withRoom(), "chair@2", [11, 0, 7]);
    expect(topOf(s.editor.model, id)).toBeUndefined();
    expect(lineMatesOf(s.editor.model, id)).toEqual([]);
  });

  it("belongs to the room the floor is in", () => {
    const s = withRoom();
    expect(ownerOf(s.editor.model, "room-floor")).toBe("room");
    expect(ownerOf(s.editor.model, "room")).toBe("room");
  });
});

describe("a group on the floor", () => {
  function withSet(position: Vec3 = [12, 0, 6.5]) {
    const result = placeTemplate(withRoom(), "set@1", { position });
    const s = done(result);
    const set = result.ok ? result.step.entity : "";
    const members = s.editor.model.entities.get(set)?.components.members ?? [];
    return { s, set, members };
  }

  it("never mates, is the room's child, and its members mate with the floor", () => {
    const { s, set, members } = withSet();
    expect(parentOf(s, set)).toBe("room");
    expect(s.editor.model.entities.get(set)?.components.mates).toBeUndefined();
    expect(members).toHaveLength(3);
    for (const m of members) {
      expect(parentOf(s, m)).toBe(set);
      expect(floorMate(s, m)?.other.entity).toBe("room-floor");
    }
  });

  it("is moved by its position, its members mated with the floor where they land", () => {
    let { s, set, members } = withSet();
    s = done(move(s, set, { position: [2, 0, 2] }));
    expect(parentOf(s, set)).toBe("room");
    for (const m of members)
      expect(floorMate(s, m)?.other.entity).toBe("room-floor");
    s = done(turn(s, set, Math.PI / 2));
    for (const m of members) {
      const p = at(s, m)?.position ?? [0, 0, 0];
      const mate = floorMate(s, m);
      expect(mate?.along).toBeCloseTo(p[0] - 10, 9);
      expect(mate?.up).toBeCloseTo(p[2] - 5, 9);
    }
  });

  it("stands in the world outside every room, its members mating with nothing", () => {
    let { s, set, members } = withSet();
    s = done(move(s, set, { position: [-20, 0, -20] }));
    expect(parentOf(s, set)).toBeUndefined();
    for (const m of members) expect(floorMate(s, m)).toBeUndefined();
  });

  it("takes the room under its position as its parent when members stand outside it", () => {
    // The room ends at x = 14: the set is inside, its table's end past the wall.
    const { s, set, members } = withSet([13.5, 0, 6.5]);
    expect(parentOf(s, set)).toBe("room");
    for (const m of members) {
      const x = at(s, m)?.position[0] ?? 0;
      if (x <= 14) expect(floorMate(s, m)).toBeDefined();
    }
  });

  it("leaves its members on the floor when broken up", () => {
    let { s, set, members } = withSet();
    s = done(breakTemplate(s, set));
    for (const m of members) {
      expect(parentOf(s, m)).toBe("room");
      expect(floorMate(s, m)?.other.entity).toBe("room-floor");
    }
  });

  it("mates a member moved within the group where it goes", () => {
    let { s, members } = withSet();
    const chair = members[1] as EntityId;
    const was = at(s, chair)?.position ?? [0, 0, 0];
    s = done(moveMember(s, chair, { position: [was[0] + 0.2, 0, was[2]] }));
    expect(floorMate(s, chair)?.along).toBeCloseTo(was[0] + 0.2 - 10, 9);
  });

  it("takes the room made around it when a member is moved", () => {
    // Placed before the room is made, as a set a room is drawn around: in the world.
    let s = startSession(catalog, [], { actor: "test", modules: [rooms] });
    const result = placeTemplate(s, "set@1", { position: [12, 0, 6.5] });
    s = done(result);
    const set = result.ok ? result.step.entity : "";
    for (const command of [
      {
        type: "CreateEntity" as const,
        id: "room",
        transform: { position: [10, 0, 5] as Vec3 },
      },
      {
        type: "CreateEntity" as const,
        id: "room-floor",
        parent: "room",
        ext: { [FLOOR]: true },
      },
    ])
      expect(s.editor.dispatch(command).ok).toBe(true);
    expect(parentOf(s, set)).toBeUndefined();
    const members = s.editor.model.entities.get(set)?.components.members ?? [];
    const chair = members[1] as EntityId;
    const was = at(s, chair)?.position ?? [0, 0, 0];
    s = done(moveMember(s, chair, { position: [was[0] + 0.2, 0, was[2]] }));
    expect(parentOf(s, set)).toBe("room");
    near(at(s, set)?.position, [12, 0, 6.5]);
    for (const m of members)
      expect(floorMate(s, m)?.other.entity).toBe("room-floor");
    // Moved again, it stays the room's.
    s = done(move(s, set, { position: [2.2, 0, 1.5] }));
    expect(parentOf(s, set)).toBe("room");
  });
});

describe("adopting what stands loose", () => {
  it("makes the room the parent and mates the part, without moving it", () => {
    const s = withRoom();
    expect(
      s.editor.dispatch({
        type: "CreateEntity",
        id: "loose",
        instanceOf: "chair@2",
        transform: { position: [11, 0, 7], yaw: 0.25 },
      }).ok,
    ).toBe(true);
    const commands = adoptCommands(s.editor.model, "loose");
    expect(commands.map((c) => c.type)).toEqual(["SetParent", "Connect"]);
    for (const command of commands)
      expect(s.editor.dispatch(command).ok).toBe(true);
    expect(parentOf(s, "loose")).toBe("room");
    near(at(s, "loose")?.position ?? [], [11, 0, 7]);
    expect(floorMate(s, "loose")?.yaw).toBeCloseTo(0.25, 9);
  });

  it("adopts nothing outside every room", () => {
    const s = withRoom();
    s.editor.dispatch({
      type: "CreateEntity",
      id: "loose",
      instanceOf: "chair@2",
      transform: { position: [0, 0, 0] },
    });
    expect(adoptCommands(s.editor.model, "loose")).toEqual([]);
  });
});
