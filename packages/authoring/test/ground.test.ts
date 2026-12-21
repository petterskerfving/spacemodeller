// Parts mate with the floor and the mate alone places them; groups never mate and are
// placed from their reference member (see "The tree is composition; mates give the
// place" in the spec). A test domain module stands in for rooms: a room is an entity with a transform,
// its floor a child the module places at the room's origin, a ground over the rectangle
// 0 ≤ x ≤ 4, 0 ≤ z ≤ 3 of the room, offering a level surface `floor`.

import {
  type Catalog,
  type DomainModule,
  type EntityId,
  type Model,
  referenceOf,
  type Vec3,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  adoptCommands,
  breakTemplate,
  contentsOf,
  lineMatesOf,
  move,
  moveMember,
  ownerOf,
  pushSlotType,
  remove,
  type Session,
  slotTypeMembers,
  startSession,
  topOf,
  transform,
  turnSlotType,
  undo,
} from "../src/index.js";
import { arrangements } from "./arrangements.js";
import { placeAt } from "./placing.js";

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
  // A room's floor reaches only within its 4 by 3 m outline, as `ground` says.
  covers(model, ref, point) {
    if (model.entities.get(ref.entity)?.components.ext?.[FLOOR] === undefined)
      return undefined;
    return rooms.ground?.(model, point) === ref.entity;
  },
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
    {
      // As set@1, its two chairs of one slot type, moved together.
      id: "set@2",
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
          slotType: "chairs",
          categories: ["seat"],
          fill: "chair@2",
          transform: { position: [0, 0, 0.7], yaw: Math.PI },
        },
        {
          id: "back",
          slotType: "chairs",
          categories: ["seat"],
          fill: "chair@2",
          transform: { position: [0, 0, -0.7] },
        },
      ],
      slotTypes: { chairs: { arrangement: "around-anchor" } },
    },
    {
      // As set@2, naming no arrangement: its chairs move rigidly.
      id: "set@3",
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
          slotType: "chairs",
          categories: ["seat"],
          fill: "chair@2",
          transform: { position: [0, 0, 0.7], yaw: Math.PI },
        },
        {
          id: "back",
          slotType: "chairs",
          categories: ["seat"],
          fill: "chair@2",
          transform: { position: [0, 0, -0.7] },
        },
      ],
    },
    {
      // No anchor: placed from its first slot's chair, which moves alone.
      id: "pair@1",
      label: "Pair",
      slots: [
        {
          id: "left",
          categories: ["seat"],
          fill: "chair@2",
          transform: { position: [-0.5, 0, 0] },
        },
        {
          id: "right",
          categories: ["seat"],
          fill: "chair@2",
          transform: { position: [0.5, 0, 0] },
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
  const s = startSession(catalog, [], {
    actor: "test",
    modules: [rooms, arrangements],
  });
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
  const result = placeAt(s, type, { position, yaw });
  return { s: done(result), id: result.ok ? result.step.entity : "" };
}

describe("a part on the floor", () => {
  it("has no parent and is placed by its floor mate alone where it stands", () => {
    const { s, id } = placed(withRoom(), "chair@2", [11, 0, 7], 0.5);
    expect(parentOf(s, id)).toBeUndefined();
    const mate = floorMate(s, id);
    expect(mate?.other).toEqual({ entity: "room-floor", connector: "floor" });
    expect(mate?.along).toBeCloseTo(1, 9);
    expect(mate?.up).toBeCloseTo(2, 9);
    expect(mate?.yaw).toBeCloseTo(0.5, 9);
    // It has no transform of its own: the mate places it.
    expect(
      s.editor.model.entities.get(id)?.components.transform,
    ).toBeUndefined();
    near(at(s, id)?.position ?? [], [11, 0, 7]);
  });

  it("stands at the floor's height", () => {
    const { s, id } = placed(withRoom([10, 0.5, 5]), "chair@2", [11, 0, 7]);
    near(at(s, id)?.position ?? [], [11, 0.5, 7]);
    expect(floorMate(s, id)).toBeDefined();
  });

  it("stands in the world without a mate when its type has no connector for the floor", () => {
    const { s, id } = placed(withRoom(), "chair@1", [11, 0, 7]);
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorMate(s, id)).toBeUndefined();
    near(at(s, id)?.position ?? [], [11, 0, 7]);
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
    // With no parent, a move is in the world.
    s = done(move(s, id, { position: [-10, 0, -15] }));
    expect(parentOf(s, id)).toBeUndefined();
    near(at(s, id)?.position ?? [], [-10, 0, -15]);
    expect(floorMate(s, id)).toBeUndefined();
    s = done(move(s, id, { position: [12, 0, 6], yaw: 1 }));
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorMate(s, id)?.along).toBeCloseTo(2, 9);
    expect(floorMate(s, id)?.up).toBeCloseTo(1, 9);
    expect(floorMate(s, id)?.yaw).toBeCloseTo(1, 9);
    near(at(s, id)?.position ?? [], [12, 0, 6]);
  });

  it("is mated again where it is moved to on the same floor", () => {
    let { s, id } = placed(withRoom(), "chair@2", [11, 0, 7]);
    s = done(move(s, id, { position: [13, 0, 6] }));
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorMate(s, id)?.along).toBeCloseTo(3, 9);
    expect(floorMate(s, id)?.up).toBeCloseTo(1, 9);
  });

  it("leaves a floor as its parent, as built before, when moved", () => {
    let { s, id } = placed(withRoom(), "chair@1", [11, 0, 7]);
    expect(
      s.editor.dispatch({ type: "SetParent", entity: id, parent: "room-floor" })
        .ok,
    ).toBe(true);
    s = done(moveMember(s, id, { position: [12, 0, 7] }));
    expect(parentOf(s, id)).toBeUndefined();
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
    const result = placeAt(withRoom(), "set@1", { position });
    const s = done(result);
    const set = result.ok ? result.step.entity : "";
    const members = s.editor.model.entities.get(set)?.components.members ?? [];
    return { s, set, members };
  }

  it("never mates, has no parent or transform, and its members mate with the floor", () => {
    const { s, set, members } = withSet();
    expect(parentOf(s, set)).toBeUndefined();
    // Placed from its reference member, the table, which stands by its floor mate.
    expect(
      s.editor.model.entities.get(set)?.components.transform,
    ).toBeUndefined();
    expect(referenceOf(s.editor.model, set)).toBe(members[0]);
    near(at(s, set)?.position ?? [], [12, 0, 6.5]);
    expect(s.editor.model.entities.get(set)?.components.mates).toBeUndefined();
    expect(members).toHaveLength(3);
    for (const m of members) {
      expect(parentOf(s, m)).toBe(set);
      expect(floorMate(s, m)?.other.entity).toBe("room-floor");
    }
  });

  it("is moved by its position, its members mated with the floor where they land", () => {
    let { s, set, members } = withSet();
    s = done(move(s, set, { position: [12, 0, 7] }));
    expect(parentOf(s, set)).toBeUndefined();
    expect(
      s.editor.model.entities.get(set)?.components.transform,
    ).toBeUndefined();
    for (const m of members)
      expect(floorMate(s, m)?.other.entity).toBe("room-floor");
    s = done(transform(s, set, { turn: Math.PI / 2 }));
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

  it("stands across the room's edge, each member on the floor under it", () => {
    // The room ends at x = 14: the set is inside, its table's end past the wall.
    const { s, set, members } = withSet([13.5, 0, 6.5]);
    expect(parentOf(s, set)).toBeUndefined();
    for (const m of members) {
      const x = at(s, m)?.position[0] ?? 0;
      if (x <= 14) expect(floorMate(s, m)).toBeDefined();
    }
  });

  it("leaves its members on the floor when broken up", () => {
    let { s, set, members } = withSet();
    s = done(breakTemplate(s, set));
    for (const m of members) {
      expect(parentOf(s, m)).toBeUndefined();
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

  it("stands on the floor of a room made around it once a member is moved", () => {
    // Placed before the room is made, as a set a room is drawn around: in the world.
    let s = startSession(catalog, [], { actor: "test", modules: [rooms] });
    const result = placeAt(s, "set@1", { position: [12, 0, 6.5] });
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
    expect(parentOf(s, set)).toBeUndefined();
    near(at(s, set)?.position, [12, 0, 6.5]);
    for (const m of members)
      expect(floorMate(s, m)?.other.entity).toBe("room-floor");
    expect(
      s.editor.model.entities.get(set)?.components.transform,
    ).toBeUndefined();
  });

  it("moves with its room, its members with it", () => {
    const { s, set, members } = withSet();
    const before = members.map((m) => at(s, m)?.position ?? [0, 0, 0]);
    expect(
      s.editor.dispatch({
        type: "MoveEntity",
        entity: "room",
        transform: { position: [11, 0, 5] },
      }).ok,
    ).toBe(true);
    near(at(s, set)?.position ?? [], [13, 0, 6.5]);
    members.forEach((m, i) => {
      const was = before[i] ?? [0, 0, 0];
      near(at(s, m)?.position ?? [], [was[0] + 1, was[1], was[2]]);
    });
  });
});

describe("adopting what stands loose", () => {
  it("mates the part with the floor, which then places it alone, without moving it", () => {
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
    expect(commands.map((c) => c.type)).toEqual(["Connect", "ClearTransform"]);
    for (const command of commands)
      expect(s.editor.dispatch(command).ok).toBe(true);
    expect(parentOf(s, "loose")).toBeUndefined();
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

describe("what is in a room", () => {
  it("is what stands on its floor, with the sets they are in, and nothing outside", () => {
    let s = withRoom();
    const set = placeAt(s, "set@1", { position: [12, 0, 6.5] });
    s = done(set);
    const setId = set.ok ? set.step.entity : "";
    const inside = placed(s, "chair@2", [10.2, 0, 7.8]);
    s = inside.s;
    // This catalog has no world's floor: what stands outside every room has no floor
    // connector.
    const outside = placed(s, "chair@1", [0, 0, 0]);
    s = outside.s;
    const members =
      s.editor.model.entities.get(setId)?.components.members ?? [];
    expect(members).not.toContain(inside.id);
    expect(contentsOf(s.editor.model, "room")).toEqual(
      [setId, ...members, inside.id].sort(),
    );
  });
});

describe("the article a set is placed from", () => {
  /** A pair of chairs on the room's floor, placed from its left chair. */
  function withPair() {
    const placedPair = placeAt(withRoom(), "pair@1", {
      position: [12, 0, 6.5],
    });
    const s = done(placedPair);
    const set = placedPair.ok ? placedPair.step.entity : "";
    const chair = referenceOf(s.editor.model, set) as EntityId;
    expect(chair).toBe(
      s.editor.model.entities.get(set)?.components.slots?.left,
    );
    return { s, set, chair };
  }

  it("keeps the set placed when moved within it, and the set where it was", () => {
    const { s, set, chair } = withPair();
    const was = at(s, set);
    const from = at(s, chair);
    const to: Vec3 = [from.position[0] - 0.2, 0, from.position[2] + 0.1];
    const moved = done(moveMember(s, chair, { position: to, yaw: from.yaw }));
    expect(parentOf(moved, chair)).toBe(set);
    near(at(moved, set).position, was.position);
    near(at(moved, chair).position, to);
    expect(floorMate(moved, chair)).toBeDefined();
    expect(moved.editor.model.entities.get(set)?.components.transform).toBe(
      undefined,
    );
  });

  it("keeps the set placed when turned where it stands", () => {
    const { s, set, chair } = withPair();
    const was = at(s, set);
    const from = at(s, chair);
    const turned = done(transform(s, chair, { turn: Math.PI / 2 }));
    near(at(turned, set).position, was.position);
    near(at(turned, chair).position, from.position);
    expect(floorMate(turned, chair)).toBeDefined();
    expect(turned.editor.model.entities.get(set)?.components.transform).toBe(
      undefined,
    );
  });
});

describe("a whole slot type on the floor", () => {
  function withChairs() {
    const result = placeAt(withRoom(), "set@2", { position: [12, 0, 6.5] });
    const s = done(result);
    const set = result.ok ? result.step.entity : "";
    const chairs = slotTypeMembers(s.editor.model, set, "chairs");
    expect(chairs).toHaveLength(2);
    for (const c of chairs)
      expect(floorMate(s, c)?.other.entity).toBe("room-floor");
    return { s, set, chairs };
  }

  it("is pulled back, each chair mated with the floor where it goes", () => {
    const { s, set, chairs } = withChairs();
    const was = chairs.map((c) => at(s, c).position);
    const moved = done(pushSlotType(s, set, "chairs", -0.1));
    // The front chair faces -z, so it goes to +z; the back one the other way.
    near(at(moved, chairs[0] as EntityId).position, [12, 0, 7.3]);
    near(at(moved, chairs[1] as EntityId).position, [12, 0, 5.7]);
    chairs.forEach((c, i) => {
      expect(parentOf(moved, c)).toBe(parentOf(s, c));
      expect(floorMate(moved, c)?.up).toBeCloseTo(
        (was[i]?.[2] ?? 0) + (i === 0 ? 0.1 : -0.1) - 5,
        9,
      );
    });
    expect(moved.editor.model.entities.get(set)?.components.transform).toBe(
      undefined,
    );
  });

  it("is turned where it stands, each chair mated with the floor turned", () => {
    const { s, set, chairs } = withChairs();
    const turned = done(turnSlotType(s, set, "chairs", Math.PI / 12));
    const back = chairs[1] as EntityId;
    near(at(turned, back).position, at(s, back).position);
    expect(at(turned, back).yaw).toBeCloseTo(Math.PI / 12, 9);
    expect(floorMate(turned, back)?.yaw).toBeCloseTo(Math.PI / 12, 9);
  });

  it("with no arrangement, turns rigidly about the set and moves no way forward", () => {
    const result = placeAt(withRoom(), "set@3", { position: [12, 0, 6.5] });
    const s = done(result);
    const set = result.ok ? result.step.entity : "";
    const chairs = slotTypeMembers(s.editor.model, set, "chairs");
    const pushed = pushSlotType(s, set, "chairs", 0.1);
    expect(pushed.ok || pushed.violations.map((v) => v.code)).toEqual([
      "no-forward",
    ]);
    // A quarter turn about the set's origin: the front chair at +0.7 z goes to +0.7 x.
    const turned = done(turnSlotType(s, set, "chairs", Math.PI / 2));
    const front = chairs[0] as EntityId;
    near(at(turned, front).position, [12.7, 0, 6.5]);
    expect(at(turned, front).yaw).toBeCloseTo(-Math.PI / 2, 9);
    expect(floorMate(turned, front)?.along).toBeCloseTo(2.7, 9);
    expect(floorMate(turned, front)?.up).toBeCloseTo(1.5, 9);
  });

  it("is refused for a slot type alone in its slot, which has no slot group", () => {
    const placedPair = placeAt(withRoom(), "pair@1", {
      position: [12, 0, 6.5],
    });
    const s = done(placedPair);
    const set = placedPair.ok ? placedPair.step.entity : "";
    const result = pushSlotType(s, set, "left", 0.1);
    expect(result.ok || result.violations.map((v) => v.code)).toEqual([
      "no-slot-group",
    ]);
  });
});

describe("deleting a set", () => {
  it("takes all its articles with it in one step, and undo brings them back", () => {
    const placedSet = placeAt(withRoom(), "set@1", {
      position: [12, 0, 6.5],
    });
    const s = done(placedSet);
    const set = placedSet.ok ? placedSet.step.entity : "";
    const members = s.editor.model.entities.get(set)?.components.members ?? [];
    expect(members.length).toBeGreaterThan(1);
    const was = members.map((m) => at(s, m).position);
    const removed = remove(s, set);
    if (!removed.ok) throw new Error("not removed");
    const left = removed.session.editor.model.entities;
    for (const id of [set, ...members]) expect(left.has(id), id).toBe(false);
    expect(removed.session.steps.length).toBe(s.steps.length + 1);
    const back = undo(removed.session);
    members.forEach((m, i) => {
      near(at(back, m).position, was[i] ?? []);
    });
  });

  it("leaves the members of a group placed from no template where they were", () => {
    const placed = placeAt(withRoom(), "set@1", { position: [12, 0, 6.5] });
    const s = done(placed);
    const set = placed.ok ? placed.step.entity : "";
    const [member = ""] =
      s.editor.model.entities.get(set)?.components.members ?? [];
    const editor = s.editor.fork();
    for (const command of [
      { type: "CreateEntity", id: "bunch", transform: { position: [0, 0, 0] } },
      { type: "AddToGroup", group: "bunch", member },
    ] as const)
      expect(editor.dispatch(command).ok).toBe(true);
    const was = at(s, member).position;
    const removed = remove({ ...s, editor }, "bunch");
    if (!removed.ok) throw new Error("not removed");
    expect(removed.session.editor.model.entities.has("bunch")).toBe(false);
    near(at(removed.session, member).position, was);
  });
});
