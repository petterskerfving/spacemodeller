import {
  type ActionResult,
  act,
  remove,
  type Session,
  startSession,
  transform,
  undo,
} from "@space-model/authoring";
import {
  type Catalog,
  type Command,
  type DispatchResult,
  type EntityId,
  type Vec3,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  addOpening,
  addSpace,
  addWall,
  architectureCatalog,
  architectureModule,
  connectDoors,
  DOOR_MATCH,
  doorMatchOf,
  insideOutline,
  leaveStorey,
  matchOfDoor,
  moveOpening,
  openingOf,
  type P2,
  planeFacing,
  reportStorey,
  roomsIn,
  STOREY,
  separateDoors,
  storeyOfRoom,
} from "../src/index.js";

/** Moves `wall` `by` metres the way it faces, by the transform intent. */
const pushWall = (s: Session, wall: string, by: number) => {
  const f = planeFacing(s.editor.model, wall) ?? [0, 0, 0];
  return transform(s, wall, { by: [f[0] * by, f[1] * by, f[2] * by] });
};

function session(): Session {
  return startSession(architectureCatalog, [], {
    actor: "test",
    modules: [architectureModule],
  });
}

function done(result: ActionResult): Session {
  if (!result.ok) {
    throw new Error(result.violations.map((v) => v.message).join("; "));
  }
  return result.session;
}

const codes = (result: ActionResult | DispatchResult) =>
  result.ok ? [] : result.violations.map((v) => v.code);

/**
 * A closed room `w` by `d` at `at`, turned by `yaw`, its walls facing in, in its own
 * frame: `<id>-w1` is x = 0 (`along` is -z), `<id>-w2` is z = 0 (`along` is x),
 * `<id>-w3` is x = w (`along` is z) and `<id>-w4` is z = d (`along` is -x). A junction
 * starts at the point of its line nearest the room's origin.
 */
function box(
  s: Session,
  id: EntityId,
  w: number,
  d: number,
  at: Vec3 = [0, 0, 0],
  yaw?: number,
): Session {
  s = done(addSpace(s, { id, at, ...(yaw === undefined ? {} : { yaw }) }));
  const wall = (n: number) => `${id}-w${n}`;
  s = done(
    addWall(s, { space: id, id: wall(1), through: [0, 0], facing: [1, 0] }),
  );
  s = done(
    addWall(s, {
      space: id,
      id: wall(2),
      through: [0, 0],
      facing: [0, 1],
      meets: wall(1),
    }),
  );
  s = done(
    addWall(s, {
      space: id,
      id: wall(3),
      through: [w, 0],
      facing: [-1, 0],
      meets: wall(2),
    }),
  );
  return done(
    addWall(s, {
      space: id,
      id: wall(4),
      through: [0, d],
      facing: [0, -1],
      meets: wall(3),
      closes: wall(1),
    }),
  );
}

/**
 * The living room, 4 m by 3 m at the origin, with door d1 in its far wall (z = 3); and a
 * hall, 2 m by 2 m, far off and turned, with a glass door d2 in its near wall (z = 0).
 */
function twoRooms(): Session {
  let s = box(session(), "living", 4, 3);
  s = box(s, "hall", 2, 2, [10, 0, 10], 0.7);
  s = done(
    addOpening(s, {
      wall: "living-w4",
      id: "d1",
      along: -2, // w4's junction runs along -x from x = 0: this is x = 2.
      kind: { door: "door@1" },
    }),
  );
  return done(
    addOpening(s, {
      wall: "hall-w2",
      id: "d2",
      along: 1,
      kind: { door: "door-glass@1" },
    }),
  );
}

const connected = () => done(connectDoors(twoRooms(), { doors: ["d1", "d2"] }));

const position = (s: Session, id: EntityId) =>
  worldTransform(s.editor.model, id)?.position as Vec3;
const yawOf = (s: Session, id: EntityId) =>
  worldTransform(s.editor.model, id)?.yaw ?? 0;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

describe("connecting rooms through doors", () => {
  it("turns and moves the second room so its door faces the first, 10 cm away", () => {
    const s = connected();
    const a = position(s, "d1");
    const b = position(s, "d2");
    expect(a[0]).toBeCloseTo(2);
    expect(a[2]).toBeCloseTo(3);
    expect(b[0]).toBeCloseTo(2);
    expect(b[1]).toBeCloseTo(0);
    expect(b[2]).toBeCloseTo(3.1);
    expect(wrap(yawOf(s, "d2") - yawOf(s, "d1") - Math.PI)).toBeCloseTo(0);
  });

  it("leaves the first room where it was", () => {
    const before = twoRooms();
    const s = connected();
    expect(position(s, "living")).toEqual(position(before, "living"));
    expect(position(s, "d1")[2]).toBeCloseTo(position(before, "d1")[2]);
  });

  it("matches the doors, the second taking the first's door type", () => {
    const m = connected().editor.model;
    expect(doorMatchOf(m, "d1~d2")).toEqual({
      doors: ["d1", "d2"],
      depth: 0.1,
    });
    expect(matchOfDoor(m, "d2")).toBe("d1~d2");
    expect(m.entities.get("d2")?.components.instanceOf).toBe("door@1");
    expect(openingOf(m, "d2")).toEqual({ plane: "hall-w2", along: 1, sill: 0 });
  });

  it("puts both rooms in a new storey of a new building", () => {
    const m = connected().editor.model;
    expect(storeyOfRoom(m, "living")).toBe("storey-1");
    expect(storeyOfRoom(m, "hall")).toBe("storey-1");
    expect(roomsIn(m, "storey-1").sort()).toEqual(["hall", "living"]);
    expect(m.entities.get("storey-1")?.components.parent).toBe("building-1");
    expect(m.entities.get("d1~d2")?.components.parent).toBe("storey-1");
  });

  it("takes a given depth, and ids for the match, storey and building", () => {
    const s = done(
      connectDoors(twoRooms(), {
        doors: ["d1", "d2"],
        depth: 0.25,
        id: "m",
        storey: "ground",
        building: "house",
      }),
    );
    const m = s.editor.model;
    expect(doorMatchOf(m, "m")?.depth).toBe(0.25);
    expect(storeyOfRoom(m, "hall")).toBe("ground");
    expect(m.entities.get("ground")?.components.parent).toBe("house");
    expect(position(s, "d2")[2]).toBeCloseTo(3.25);
  });

  it("adds a third room to the storey the first is in", () => {
    let s = connected();
    s = box(s, "study", 3, 3, [-20, 0, 0]);
    s = done(
      addOpening(s, {
        wall: "living-w1",
        id: "d3",
        along: -1.5,
        kind: { door: "door@1" },
      }),
    );
    s = done(
      addOpening(s, {
        wall: "study-w3",
        id: "d4",
        along: 1.5,
        kind: { door: "door@1" },
      }),
    );
    s = done(connectDoors(s, { doors: ["d3", "d4"] }));
    expect(storeyOfRoom(s.editor.model, "study")).toBe("storey-1");
    expect(position(s, "d4")[0]).toBeCloseTo(-0.1);
    expect(reportStorey(s.editor.model, "storey-1").overlaps).toEqual([]);
  });

  it("is one step, undone in one", () => {
    const before = twoRooms();
    expect(undo(connected()).editor.model).toEqual(before.editor.model);
  });

  it("refuses doors in one room, a door matched already, and a room that shares a door", () => {
    let s = twoRooms();
    s = done(
      addOpening(s, {
        wall: "living-w2",
        id: "d5",
        along: 1,
        kind: { door: "door@1" },
      }),
    );
    expect(codes(connectDoors(s, { doors: ["d1", "d5"] }))).toEqual([
      "door-match-same-room",
    ]);
    s = done(connectDoors(s, { doors: ["d1", "d2"] }));
    s = box(s, "study", 3, 3, [-20, 0, 0]);
    s = done(
      addOpening(s, {
        wall: "study-w2",
        id: "d6",
        along: 1,
        kind: { door: "door@1" },
      }),
    );
    expect(codes(connectDoors(s, { doors: ["d6", "d1"] }))).toEqual([
      "door-matched",
    ]);
    // Picked the other way round, the study moves to it.
    expect(connectDoors(s, { doors: ["d5", "d6"] }).ok).toBe(true);
    expect(codes(connectDoors(s, { doors: ["d1", "w"] }))).toEqual(["no-door"]);
    expect(codes(connectDoors(s, { doors: ["d5", "d6"], depth: 0 }))).toEqual([
      "invalid-depth",
    ]);
  });
});

describe("connecting to a room that shares a door already", () => {
  /** The connected living room and hall, and a study far off with door d6. */
  function withStudy(): Session {
    let s = connected();
    s = box(s, "study", 3, 3, [-20, 0, 0]);
    s = done(
      addOpening(s, {
        wall: "living-w2",
        id: "d5",
        along: 1,
        kind: { door: "door@1" },
      }),
    );
    return done(
      addOpening(s, {
        wall: "study-w2",
        id: "d6",
        along: 1,
        kind: { door: "door-glass@1" },
      }),
    );
  }

  it("moves the free room to the locked one, whichever door is picked first", () => {
    const s = withStudy();
    const livingBefore = worldTransform(s.editor.model, "living");
    // The living room shares a door, so the study moves, though its door came first.
    const after = done(connectDoors(s, { doors: ["d6", "d5"] }));
    const model = after.editor.model;
    expect(worldTransform(model, "living")).toEqual(livingBefore);
    expect(storeyOfRoom(model, "study")).toBe(storeyOfRoom(model, "living"));
    const match = matchOfDoor(model, "d6");
    expect(match).toBe("d6~d5");
    expect(doorMatchOf(model, match ?? "")?.doors).toEqual(["d5", "d6"]);
    // The study's door takes the type of the door it comes to; the living room's stays.
    expect(model.entities.get("d6")?.components.instanceOf).toBe("door@1");
    expect(model.entities.get("d5")?.components.instanceOf).toBe("door@1");
    expect(
      reportStorey(model, storeyOfRoom(model, "living") ?? "").drifts,
    ).toEqual([]);
  });

  it("refuses when both rooms share a door already", () => {
    let s = done(connectDoors(withStudy(), { doors: ["d5", "d6"] }));
    s = done(
      addOpening(s, {
        wall: "hall-w3",
        id: "d7",
        along: 1,
        kind: { door: "door@1" },
      }),
    );
    s = done(
      addOpening(s, {
        wall: "study-w4",
        id: "d8",
        along: -1.5,
        kind: { door: "door@1" },
      }),
    );
    expect(codes(connectDoors(s, { doors: ["d7", "d8"] }))).toEqual([
      "room-connected",
    ]);
  });
});

describe("a connected room", () => {
  it("is not moved by putting it in its storey again somewhere else", () => {
    const editor = connected().editor.fork();
    expect(
      codes(
        editor.dispatch({
          type: "SetParent",
          entity: "hall",
          parent: "storey-1",
          transform: { position: [5, 0, 5] },
        }),
      ),
    ).toEqual(["room-connected"]);
  });

  it("stays in place: moving or turning it on its own is refused", () => {
    const editor = connected().editor.fork();
    for (const room of ["hall", "living"]) {
      expect(
        codes(
          editor.dispatch({
            type: "MoveEntity",
            entity: room,
            transform: { position: [1, 0, 1] },
          }),
        ),
      ).toEqual(["room-connected"]);
      expect(
        codes(editor.dispatch({ type: "SetParent", entity: room })),
      ).toEqual(["room-connected"]);
    }
  });

  it("may only move to where its matched doors face their other sides", () => {
    const s = connected();
    const at = s.editor.model.entities.get("hall")?.components.transform;
    const editor = s.editor.fork();
    expect(
      editor.dispatch({
        type: "MoveEntity",
        entity: "hall",
        transform: at as { position: Vec3; yaw?: number },
      }).ok,
    ).toBe(true);
  });

  it("moves with its storey", () => {
    const s = connected();
    const editor = s.editor.fork();
    const before = position(s, "d2");
    const result = editor.dispatch({
      type: "MoveEntity",
      entity: "storey-1",
      transform: { position: [1, 0, 0] },
    });
    expect(result.ok).toBe(true);
    const after = worldTransform(editor.model, "d2")?.position as Vec3;
    expect(after[0] - before[0]).toBeCloseTo(1);
    expect(reportStorey(editor.model, "storey-1").drifts).toEqual([]);
  });

  it("is free to move once its match is taken apart, each room keeping its door", () => {
    const s = done(separateDoors(connected(), "d2"));
    const m = s.editor.model;
    expect(doorMatchOf(m, "d1~d2")).toBeUndefined();
    expect(openingOf(m, "d1")).toBeDefined();
    expect(openingOf(m, "d2")).toBeDefined();
    expect(storeyOfRoom(m, "hall")).toBe("storey-1");
    expect(
      s.editor.fork().dispatch({
        type: "MoveEntity",
        entity: "hall",
        transform: { position: [1, 0, 1] },
      }).ok,
    ).toBe(true);
    expect(codes(separateDoors(s, "d1"))).toEqual(["not-matched"]);
  });

  it("leaves its storey where it stands, its matches taken apart", () => {
    const before = connected();
    const s = done(leaveStorey(before, "hall"));
    const m = s.editor.model;
    expect(storeyOfRoom(m, "hall")).toBeUndefined();
    expect(doorMatchOf(m, "d1~d2")).toBeUndefined();
    const was = position(before, "hall");
    const is = position(s, "hall");
    for (const i of [0, 1, 2]) expect(is[i]).toBeCloseTo(was[i] as number);
    expect(codes(leaveStorey(s, "hall"))).toEqual(["not-in-storey"]);
  });

  it("is only ever in a storey", () => {
    const s = box(connected(), "study", 3, 3, [-20, 0, 0]);
    expect(
      codes(
        s.editor
          .fork()
          .dispatch({ type: "SetParent", entity: "study", parent: "living" }),
      ),
    ).toEqual(["room-not-in-storey"]);
  });
});

describe("a door taking the other side's type", () => {
  it("still holds what it held, where it held it", () => {
    const hang: Command = {
      type: "CreateEntity",
      id: "sign",
      parent: "d2",
      transform: { position: [0, 1.5, 0.05] },
    };
    let s = done(
      act(twoRooms(), (editor) => {
        const r = editor.dispatch(hang);
        return r.ok
          ? { ok: true, commands: [hang], label: "Hang a sign", entity: "sign" }
          : r;
      }),
    );
    s = done(connectDoors(s, { doors: ["d1", "d2"] }));
    const m = s.editor.model;
    expect(m.entities.get("d2")?.components.instanceOf).toBe("door@1");
    expect(m.entities.get("sign")?.components.parent).toBe("d2");
    // Held where it was on the door, which moved with its room.
    const d2 = worldTransform(m, "d2");
    const sign = worldTransform(m, "sign");
    expect(sign?.position[1]).toBeCloseTo(1.5);
    expect(
      Math.hypot(
        (sign?.position[0] ?? 0) - (d2?.position[0] ?? 0),
        (sign?.position[2] ?? 0) - (d2?.position[2] ?? 0),
      ),
    ).toBeCloseTo(0.05);
  });
});

describe("a matched door", () => {
  it("takes its other side along when moved by the transform intent", () => {
    const s = done(transform(connected(), "d1", { by: [-0.5, 0, 0] }));
    const a = position(s, "d1");
    const b = position(s, "d2");
    expect(a[0]).toBeCloseTo(1.5);
    expect(b[0]).toBeCloseTo(a[0]);
    expect(reportStorey(s.editor.model, "storey-1").drifts).toEqual([]);
  });

  it("slides both its sides along their walls", () => {
    const s = done(moveOpening(connected(), { opening: "d1", by: 0.5 }));
    expect(position(s, "d1")[0]).toBeCloseTo(2 - 0.5 * 1);
    const a = position(s, "d1");
    const b = position(s, "d2");
    expect(b[0]).toBeCloseTo(a[0]);
    expect(reportStorey(s.editor.model, "storey-1").drifts).toEqual([]);
    const back = done(moveOpening(s, { opening: "d2", along: 1 }));
    expect(position(back, "d1")[0]).toBeCloseTo(2);
  });

  it("does not slide where its other side would leave its wall", () => {
    // The hall's wall is 2 m: its side would go 1.2 m past the middle, off the wall.
    // Its middle leaves the line its door is mated with.
    const result = moveOpening(connected(), { opening: "d1", by: 1.2 });
    expect(codes(result)).toContain("off-the-line");
  });

  it("is deleted with both its sides and its match, the rooms staying", () => {
    const s = done(remove(connected(), "d2"));
    const m = s.editor.model;
    for (const id of ["d1", "d2", "d1~d2"]) {
      expect(m.entities.has(id)).toBe(false);
    }
    expect(roomsIn(m, "storey-1").sort()).toEqual(["hall", "living"]);
  });

  it("takes its match and its other side along when deleted with a bare DeleteEntity", () => {
    // Its `deleted` lifecycle function (17 Dec 2026): it used to be refused.
    const editor = connected().editor.fork();
    expect(editor.dispatch({ type: "DeleteEntity", entity: "d1" }).ok).toBe(
      true,
    );
    for (const id of ["d1", "d2", "d1~d2"])
      expect(editor.model.entities.has(id)).toBe(false);
  });

  it("goes with its match when its room is deleted", () => {
    const s = done(remove(connected(), "hall"));
    const m = s.editor.model;
    expect(m.entities.has("d1~d2")).toBe(false);
    expect(openingOf(m, "d1")).toBeDefined();
  });
});

describe("door match rules", () => {
  it("refuse a match outside a storey, of one door twice, or of doors in one room", () => {
    let s = connected();
    s = done(
      addOpening(s, {
        wall: "living-w2",
        id: "d5",
        along: 1,
        kind: { door: "door@1" },
      }),
    );
    const editor = s.editor.fork();
    const match = (id: EntityId, parent: EntityId, doors: [string, string]) =>
      codes(
        editor.dispatch({
          type: "CreateEntity",
          id,
          parent,
          ext: { [DOOR_MATCH]: { doors, depth: 0.1 } },
        }),
      );
    expect(match("x", "living", ["d1", "d5"])).toEqual([
      "door-match-not-in-storey",
    ]);
    expect(match("x", "storey-1", ["d5", "d5"])).toEqual([
      "door-match-same-door",
    ]);
    expect(match("x", "storey-1", ["d5", "living-w2"])).toEqual([
      "door-match-not-doors",
    ]);
    expect(match("x", "storey-1", ["d1", "d5"])).toEqual(["door-matched"]);
    expect(match("x", "storey-1", ["d5", "d5x"])).toEqual([
      "door-match-not-doors",
    ]);
  });

  it("refuse a storey outside a building, and deleting one that holds rooms", () => {
    const editor = connected().editor.fork();
    expect(
      codes(
        editor.dispatch({
          type: "CreateEntity",
          id: "loose",
          transform: { position: [0, 0, 0] },
          ext: { [STOREY]: {} },
        }),
      ),
    ).toEqual(["storey-not-in-building"]);
    expect(
      codes(editor.dispatch({ type: "DeleteEntity", entity: "storey-1" })),
    ).toEqual(["storey-has-rooms"]);
    expect(
      codes(editor.dispatch({ type: "DeleteEntity", entity: "building-1" })),
    ).toEqual(["building-has-storeys"]);
  });
});

describe("a storey's warnings", () => {
  it("has none once two rooms are connected", () => {
    const r = reportStorey(connected().editor.model, "storey-1");
    expect(r.drifts).toEqual([]);
    expect(r.overlaps).toEqual([]);
    expect(r.offLevel).toEqual([]);
    expect(r.matches).toEqual(["d1~d2"]);
  });

  it("tells a matched door whose sides drifted apart when a wall moved", () => {
    const s = done(pushWall(connected(), "living-w4", 0.05));
    const r = reportStorey(s.editor.model, "storey-1");
    expect(r.drifts).toHaveLength(1);
    expect(r.drifts[0]?.apart).toBeCloseTo(0.05);
    expect(r.overlaps).toEqual([]);
  });

  it("tells rooms whose walls cut into each other", () => {
    const s = done(pushWall(connected(), "living-w4", -0.3));
    const r = reportStorey(s.editor.model, "storey-1");
    expect(r.overlaps).toEqual([{ rooms: ["living", "hall"] }]);
  });

  /**
   * The connected rooms, and an open room `nook` in their storey at `at`: three walls,
   * so only the one between its two corners, `nook-w2` along x for `w` m, is known.
   */
  function withNook(at: [number, number, number], w: number) {
    let s = connected();
    s = done(addSpace(s, { id: "nook", at: [0, 0, -30] }));
    s = done(
      addWall(s, {
        space: "nook",
        id: "nook-w1",
        through: [0, 0],
        facing: [1, 0],
      }),
    );
    s = done(
      addWall(s, {
        space: "nook",
        id: "nook-w2",
        through: [0, 0],
        facing: [0, 1],
        meets: "nook-w1",
      }),
    );
    s = done(
      addWall(s, {
        space: "nook",
        id: "nook-w3",
        through: [w, 0],
        facing: [-1, 0],
        meets: "nook-w2",
      }),
    );
    const editor = s.editor.fork();
    expect(
      editor.dispatch({
        type: "SetParent",
        entity: "nook",
        parent: "storey-1",
        transform: { position: at },
      }).ok,
    ).toBe(true);
    return reportStorey(editor.model, "storey-1");
  }

  it("tells an open room whose known wall crosses another room's wall", () => {
    // The nook's wall runs from x = 3 to 5 at z = 1.5, through the living room's x = 4.
    expect(withNook([3, 0, 1.5], 2).overlaps).toEqual([
      { rooms: ["living", "nook"] },
    ]);
  });

  it("tells an open room whose known wall lies inside another room", () => {
    expect(withNook([1, 0, 1], 1).overlaps).toEqual([
      { rooms: ["living", "nook"] },
    ]);
  });

  it("does not judge an open room's loose ends, or one well clear", () => {
    // Its known wall runs from x = -1 to 0.5 at z = -0.5, clear of the living room, but
    // nook-w3, at x = 0.5 and open towards +z, would cut through it if drawn on.
    expect(withNook([-1, 0, -0.5], 1.5).overlaps).toEqual([]);
  });

  it("tells a room whose floor is more than 20 cm off its storey's height", () => {
    let s = connected();
    s = box(s, "loft", 2, 2, [0, 0, -10]);
    const editor = s.editor.fork();
    expect(
      editor.dispatch({
        type: "SetParent",
        entity: "loft",
        parent: "storey-1",
        transform: { position: [0, 0.5, -10] },
      }).ok,
    ).toBe(true);
    const r = reportStorey(editor.model, "storey-1");
    expect(r.offLevel).toEqual([{ room: "loft", height: 0.5 }]);
  });
});

describe("a point inside a room's outline", () => {
  // An L: its inner corner at (2, 2), so the lines of two edges run on through the room.
  const ell: P2[] = [
    [0, 0],
    [4, 0],
    [4, 2],
    [2, 2],
    [2, 4],
    [0, 4],
  ];

  it("is inside where it lines up with an edge that ends before it", () => {
    expect(insideOutline([1, 2], ell)).toBe(true);
    expect(insideOutline([2, 1], ell)).toBe(true);
  });

  it("is not inside on an edge, nor outside the room", () => {
    expect(insideOutline([3, 2], ell)).toBe(false);
    expect(insideOutline([0, 1], ell)).toBe(false);
    expect(insideOutline([3, 3], ell)).toBe(false);
  });
});

describe("a room drawn around furniture", () => {
  const chairs: Catalog = {
    name: "chairs",
    connectorKinds: {},
    types: [
      {
        id: "chair@1",
        connectors: [
          {
            name: "bottom",
            kind: "floor-surface-bottom",
            frame: { position: [0, 0, 0] },
          },
        ],
      },
    ],
  };

  /** A session with loose chairs at `spots`, `c1`, `c2`, …, standing in the world. */
  function withChairs(...spots: Vec3[]): Session {
    const s = session();
    expect(s.editor.install(chairs).ok).toBe(true);
    spots.forEach((position, i) => {
      expect(
        s.editor.dispatch({
          type: "CreateEntity",
          id: `c${i + 1}`,
          instanceOf: "chair@1",
          transform: { position },
        }).ok,
      ).toBe(true);
    });
    return s;
  }

  const parentOf = (s: Session, id: EntityId) =>
    s.editor.model.entities.get(id)?.components.parent;
  const floorMate = (s: Session, id: EntityId) =>
    s.editor.model.entities.get(id)?.components.mates?.[0];

  it("mates what stands on its floor once closed, where it stands, in the closing step", () => {
    const s = box(withChairs([1, 0, 1], [10, 0, 10]), "living", 4, 3);
    // The floor mate alone places it: no parent and no transform of its own.
    expect(parentOf(s, "c1")).toBeUndefined();
    expect(
      s.editor.model.entities.get("c1")?.components.transform,
    ).toBeUndefined();
    expect(floorMate(s, "c1")?.other).toEqual({
      entity: "living-floor",
      connector: "floor",
    });
    expect(worldTransform(s.editor.model, "c1").position).toEqual([1, 0, 1]);
    expect(parentOf(s, "c2")).toBeUndefined();
    expect(floorMate(s, "c2")).toBeUndefined();
    const before = undo(s);
    expect(floorMate(before, "c1")).toBeUndefined();
  });

  it("mates what a wall moved out brings onto its floor", () => {
    let s = box(withChairs([4.5, 0, 1]), "living", 4, 3);
    expect(floorMate(s, "c1")).toBeUndefined();
    s = done(pushWall(s, "living-w3", -1));
    expect(parentOf(s, "c1")).toBeUndefined();
    expect(floorMate(s, "c1")).toBeDefined();
  });
});
