// Furniture standing on its room's floor (see "Standing on a room's floor" and "Parts
// mate, groups never do" in the spec): what stands free in a closed room is the room's
// child and mates with its floor, so it moves with the room; a group never mates, its
// members do.

import {
  type ActionResult,
  articlesOf,
  breakTemplate,
  deleteSlotType,
  exchange,
  isChildOf,
  isFreeRun,
  land,
  move,
  moveMember,
  placement,
  remove,
  runOf,
  runRootOf,
  type Session,
  transform,
  undo,
} from "@space-model/authoring";
import { placeAt, placeOnTopAt } from "@space-model/authoring/testing";
import {
  connectorsOf,
  covers,
  type EntityId,
  type Model,
  type Vec3,
  worldTransform,
} from "@space-model/core";
import {
  addOpening,
  addSpace,
  addWall,
  connectDoors,
  floorUnder,
  isFloor,
  looseIn,
  WORLD,
  worldFloorOf,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import {
  bookcaseSeed,
  dragAxis,
  nudge,
  placeOnFloorAt,
  rotate,
  shift,
  startDemoSession,
} from "../src/session.js";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** The installed version of a type or template, such as `chair@1`. */
function installed(model: Model, name: string): string {
  const ids = [...model.types.keys(), ...model.templates.keys()].filter((id) =>
    id.startsWith(`${name}@`),
  );
  const id = ids.sort().at(-1);
  if (!id) throw new Error(`${name} is not installed`);
  return id;
}

/** A closed room `w` by `d` with its corner at `at`, turned by `yaw`. */
function box(
  s: Session,
  id: string,
  w: number,
  d: number,
  at: Vec3,
  yaw = 0,
): Session {
  s = done(addSpace(s, { id, at, yaw }));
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

const parentOf = (s: Session, id: EntityId) =>
  s.editor.model.entities.get(id)?.components.parent;

/** What `id` mates with by its `bottom`: the floor it stands on, or nothing. */
const floorOf = (s: Session, id: EntityId) =>
  s.editor.model.entities
    .get(id)
    ?.components.mates?.find((m) => m.connector === "bottom")?.other.entity;

function at(s: Session, id: EntityId): Vec3 {
  const w = worldTransform(s.editor.model, id);
  if (!w) throw new Error(`${id} is not placed`);
  return w.position;
}

function near(a: Vec3, b: Vec3) {
  for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i] as number, 6);
}

/** Two closed rooms: living, 4 by 3 at the origin, and hall, 3 by 3 at x = 6. */
/** A doorway in the living room's wall at x = 4 and in the hall's at x = 6, both at z = 1. */
function withDoorways(s: Session): Session {
  const doorway = installed(s.editor.model, "doorway");
  const t = done(
    addOpening(s, {
      wall: "living-w3",
      id: "living-door",
      along: 1,
      kind: { door: doorway },
    }),
  );
  return done(
    addOpening(t, {
      wall: "hall-w1",
      id: "hall-door",
      along: -1,
      kind: { door: doorway },
    }),
  );
}

function twoRooms(): Session {
  let s = startDemoSession({ seed: [] });
  s = box(s, "living", 4, 3, [0, 0, 0]);
  return box(s, "hall", 3, 3, [6, 0, 0]);
}

describe("the world's floor", () => {
  const worlds = (s: Session) =>
    [...s.editor.model.entities.values()].filter(
      (e) => e.components.ext?.[WORLD] !== undefined,
    );

  it("is made in the step that first stands something in it, once, and goes with it on undo", () => {
    let s = twoRooms();
    expect(worldFloorOf(s.editor.model)).toBeUndefined();
    const chair = installed(s.editor.model, "chair");
    s = done(placeAt(s, chair, { position: [5, 0, 1] }));
    expect(worldFloorOf(s.editor.model)).toBe("world");
    const first = s.steps.at(-1);
    expect(
      first?.commands.filter((c) => c.type === "CreateEntity").map((c) => c.id),
    ).toContain("world");
    s = done(placeAt(s, chair, { position: [5, 0, 2] }));
    expect(worlds(s)).toHaveLength(1);
    s = undo(undo(s));
    expect(worldFloorOf(s.editor.model)).toBeUndefined();
  });

  it("offers a level surface at height 0, of the kind a floor offers", () => {
    let s = twoRooms();
    s = done(
      placeAt(s, installed(s.editor.model, "chair"), {
        position: [5, 0, 1],
      }),
    );
    const [surface] = connectorsOf(s.editor.model, "world");
    const [floor] = connectorsOf(s.editor.model, "living-floor");
    expect(surface?.kind).toBe(floor?.kind);
    expect(surface?.surface).toBeDefined();
    expect(surface?.frame.position).toEqual([0, 0, 0]);
    expect(isFloor(s.editor.model, "world")).toBe(true);
  });

  it("is under a point only where no room's floor is", () => {
    let s = twoRooms();
    s = done(
      placeAt(s, installed(s.editor.model, "chair"), {
        position: [5, 0, 1],
      }),
    );
    const model = s.editor.model;
    expect(floorUnder(model, [1, 0, 1])).toBe("living-floor");
    expect(floorUnder(model, [7, 0, 1])).toBe("hall-floor");
    expect(floorUnder(model, [5, 0, 1])).toBe("world");
    expect(floorUnder(model, [-20, 0, 40])).toBe("world");
  });

  it("is not made for what does not stand on a floor", () => {
    const s = startDemoSession({ seed: bookcaseSeed });
    expect(worldFloorOf(s.editor.model)).toBeUndefined();
    const moved = done(shift(s, "unit", [0.5, 0, 0], true));
    expect(worldFloorOf(moved.editor.model)).toBeUndefined();
  });

  it("takes only an empty world component", () => {
    const s = twoRooms();
    expect(
      s.editor.dispatch({
        type: "CreateEntity",
        id: "world",
        transform: { position: [0, 0, 0] },
        ext: { [WORLD]: { size: 1 } },
      }).ok,
    ).toBe(false);
  });
});

describe("the landing on floors, with no check of what a mate is with", () => {
  it("takes a turn round to where it faces as no turn", () => {
    let s = startDemoSession({ seed: [] });
    const placed = placeAt(s, installed(s.editor.model, "chair"), {
      position: [10, 0, 0],
    });
    s = done(placed);
    const id = placed.ok ? placed.step.entity : "";
    s = done(land(s, id, [0.2, 0, 0], undefined, false, { turn: 2 * Math.PI }));
    // It slides, as with no turn, in one command.
    expect(s.steps.at(-1)?.commands.map((c) => c.type)).toEqual(["Slide"]);
    near(at(s, id), [10.2, 0, 0]);
  });

  it("turns and moves a thing as one, judged once (sm move --yaw)", () => {
    // Two tables end to end across their width, 5 cm apart, on the world's floor: turned
    // a quarter where it stands, the second would reach into the first; turned and moved
    // half a metre away, it does not (the owner, 17 Dec 2026).
    let s = startDemoSession({ seed: [] });
    const table = installed(s.editor.model, "table");
    const a = placeAt(s, table, { position: [10, 0, 0] });
    s = done(a);
    const b = placeAt(s, table, { position: [10, 0, 1.057] });
    s = done(b);
    const id = b.ok ? b.step.entity : "";
    const quarter = Math.PI / 2;
    const inPlace = land(s, id, [0, 0, 0], undefined, false, { turn: quarter });
    expect(inPlace.ok).toBe(false);
    s = done(land(s, id, [0, 0, 0.5], undefined, false, { turn: quarter }));
    near(at(s, id), [10, 0, 1.557]);
    expect(placement(s.editor.model, id)?.yaw).toBeCloseTo(quarter, 9);
    expect(floorOf(s, id)).toBe("world");
  });

  const chairIn = (s: Session, x: number) => {
    const placed = placeAt(s, installed(s.editor.model, "chair"), {
      position: [x, 0, 1],
    });
    return { s: done(placed), id: placed.ok ? placed.step.entity : "" };
  };

  it("reaches a room's floor only within its outline, and the world's floor only outside every room", () => {
    let s = twoRooms();
    s = chairIn(s, 5).s;
    const model = s.editor.model;
    const living = { entity: "living-floor", connector: "floor" };
    const world = { entity: "world", connector: "floor" };
    expect(covers(model, living, [1, 0, 1])).toBe(true);
    expect(covers(model, living, [5, 0, 1])).toBe(false);
    expect(covers(model, world, [5, 0, 1])).toBe(true);
    expect(covers(model, world, [1, 0, 1])).toBe(false);
  });

  it("is met by the pointer only where it reaches, placing on the floor under the pointer rather than a storey's beside it", () => {
    // A room 3 m up, at x = 6: the pointer, looking down at the living room beside it,
    // first meets the upper floor's plane, where that floor is not.
    let s = box(twoRooms(), "upper", 3, 3, [6, 3, 4]);
    const chair = installed(s.editor.model, "chair");
    const ray = {
      origin: [2, 6, -0.5] as Vec3,
      direction: [0, -1, 0.5] as Vec3,
    };
    s = done(placeOnFloorAt(s, chair, undefined, 0, ray));
    const id = s.steps.at(-1)?.entity as EntityId;
    expect(floorOf(s, id)).toBe("living-floor");
    near(at(s, id), [2, 0, 2.5]);
  });

  it("slides a chair along its room's floor, takes it out onto the world's floor, made in that step, and back", () => {
    // Through a doorway in each room's wall at z = 1, the chair's way: a move never
    // passes through a wall (see "Walls keep furniture out").
    let { s, id } = chairIn(withDoorways(twoRooms()), 3);
    expect(floorOf(s, id)).toBe("living-floor");
    s = done(shift(s, id, [0.1, 0, 0]));
    expect(s.steps.at(-1)?.commands.map((c) => c.type)).toEqual(["Slide"]);
    near(at(s, id), [3.1, 0, 1]);
    expect(worldFloorOf(s.editor.model)).toBeUndefined();
    s = done(shift(s, id, [1.9, 0, 0]));
    expect(floorOf(s, id)).toBe("world");
    // Onto a floor, which has no label, the step is named as any move.
    expect(s.steps.at(-1)?.label).toBe(
      `Move ${s.editor.model.entities.get(id)?.components.label ?? id}`,
    );
    near(at(s, id), [5, 0, 1]);
    expect(
      s.steps
        .at(-1)
        ?.commands.filter((c) => c.type === "CreateEntity")
        .map((c) => c.id),
    ).toEqual(["world"]);
    s = done(shift(s, id, [2, 0, 0]));
    expect(floorOf(s, id)).toBe("hall-floor");
    near(at(s, id), [7, 0, 1]);
    s = done(shift(s, id, [-4, 0, 0]));
    expect(floorOf(s, id)).toBe("living-floor");
    near(at(s, id), [3, 0, 1]);
  });

  it("makes the world's floor ahead only where something then stands on it", () => {
    // Two tables standing in the world as models made before the world's floor had them,
    // with a toaster on the first: moved onto the second table's top, nothing stands on
    // the world's floor, so none is made.
    let s = startDemoSession({ seed: [] });
    const table = installed(s.editor.model, "table");
    for (const command of [
      {
        type: "CreateEntity" as const,
        id: "t1",
        instanceOf: table,
        transform: { position: [10, 0, 0] as Vec3, yaw: 0 },
      },
      {
        type: "CreateEntity" as const,
        id: "t2",
        instanceOf: table,
        transform: { position: [12, 0, 0] as Vec3, yaw: 0 },
      },
      {
        type: "CreateEntity" as const,
        id: "toaster",
        instanceOf: "toaster@1",
      },
      {
        type: "Connect" as const,
        from: { entity: "toaster", connector: "bottom" },
        to: { entity: "t1", connector: "top" },
        along: 0,
        up: 0,
      },
    ])
      expect(s.editor.dispatch(command).ok).toBe(true);
    s = done(land(s, "toaster", [2, 0, 0]));
    expect(floorOf(s, "toaster")).toBe("t2");
    expect(worldFloorOf(s.editor.model)).toBeUndefined();
    expect(
      s.steps.at(-1)?.commands.some((c) => c.type === "CreateEntity"),
    ).toBe(false);
  });

  it("moves the table a set is placed from alone, the set staying where it is", () => {
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "dining-set"), {
      position: [2, 0, 1.5],
    });
    s = done(placed);
    const set = placed.ok ? placed.step.entity : "";
    s = done(deleteSlotType(s, set, "chair"));
    const table = articlesOf(s.editor.model, set).find((m) =>
      m.startsWith("table"),
    ) as EntityId;
    s = done(land(s, table, [0.3, 0, 0], 0.01));
    near(at(s, table), [2.3, 0, 1.5]);
    expect(floorOf(s, table)).toBe("living-floor");
    expect(articlesOf(s.editor.model, set)).toContain(table);
    // Into another article, the refusal says what it would overlap.
    let full = twoRooms();
    const again = placeAt(full, installed(full.editor.model, "dining-set"), {
      position: [2, 0, 1.5],
    });
    full = done(again);
    const other = articlesOf(
      full.editor.model,
      again.ok ? again.step.entity : "",
    ).find((m) => m.startsWith("table")) as EntityId;
    const into = land(full, other, [0.3, 0, 0], 0.01);
    expect(into.ok).toBe(false);
    if (!into.ok) expect(into.violations[0]?.message).toMatch(/overlaps/);
  });

  it("moves a set by all its articles at once, each onto the floor under it", () => {
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "dining-set"), {
      position: [2, 0, 1.5],
    });
    s = done(placed);
    const set = placed.ok ? placed.step.entity : "";
    const table = articlesOf(s.editor.model, set).find((m) =>
      m.startsWith("table"),
    ) as EntityId;
    // Moved on into the living room's wall, it stops against it, never passing through
    // (see "Walls keep furniture out"): every article still on the living room's floor.
    const stopped = done(shift(s, set, [5.5, 0, 0]));
    expect(floorOf(stopped, table)).toBe("living-floor");
    expect(at(stopped, set)[0]).toBeGreaterThan(2);
    expect(at(stopped, set)[0]).toBeLessThan(3);
    // Placed in the hall, it moves there by all its articles at once.
    const inHall = placeAt(s, installed(s.editor.model, "dining-set"), {
      position: [7.5, 0, 1.5],
    });
    s = done(inHall);
    const second = inHall.ok ? inHall.step.entity : "";
    s = done(shift(s, second, [0.1, 0, 0]));
    const secondTable = articlesOf(s.editor.model, second).find((m) =>
      m.startsWith("table"),
    ) as EntityId;
    expect(floorOf(s, secondTable)).toBe("hall-floor");
    // Moved into the hall's wall, it stops against it: every article still on the
    // hall's floor, the nearest touching the wall at x = 6.
    s = done(shift(s, second, [-1.4, 0, 0]));
    expect(at(s, second)[0]).toBeGreaterThan(6.2);
    // What stands on the table, such as its plant, stays on it.
    const floors = new Set(
      articlesOf(s.editor.model, second)
        .filter(
          (m) => floorOf(s, m) !== undefined && floorOf(s, m) !== secondTable,
        )
        .map((m) => floorOf(s, m)),
    );
    expect(floors).toEqual(new Set(["hall-floor"]));
    expect(s.editor.model.entities.get(second)?.components.transform).toBe(
      undefined,
    );
  });
});

describe("which floor is under a point", () => {
  it("puts a part from the palette on the floor the pointer's ray meets", () => {
    let s = startDemoSession({ seed: [] });
    s = box(s, "upper", 4, 3, [10, 2.7, 0]);
    const chair = installed(s.editor.model, "chair");
    const down: Vec3 = [0, -1, 0];
    // Seen from above, onto the upper room's floor, at its height.
    const placed = placeOnFloorAt(s, chair, [11, 0, 1], 0, {
      origin: [11, 10, 1],
      direction: down,
    });
    s = done(placed);
    const id = placed.ok ? placed.step.entity : "";
    expect(floorOf(s, id)).toBe("upper-floor");
    expect(at(s, id)[1]).toBeCloseTo(2.7, 6);
    // Over open ground, on the world's floor.
    const beside = placeOnFloorAt(s, chair, [20, 0, 1], 0, {
      origin: [20, 10, 1],
      direction: down,
    });
    s = done(beside);
    expect(floorOf(s, beside.ok ? beside.step.entity : "")).toBe("world");
  });

  it("is never a floor above the point, so open ground under an upper room is not its", () => {
    // A room 2.7 m up, with open ground under it (decided with the owner 17 Dec 2026).
    let s = startDemoSession({ seed: [] });
    s = box(s, "upper", 4, 3, [10, 2.7, 0]);
    const model = s.editor.model;
    expect(floorUnder(model, [11, 2.7, 1])).toBe("upper-floor");
    expect(floorUnder(model, [11, 3.5, 1])).toBe("upper-floor");
    expect(floorUnder(model, [11, 0, 1])).toBeUndefined();
    s = done(placeAt(s, installed(model, "chair"), { position: [11, 0, 1] }));
    expect(floorUnder(s.editor.model, [11, 0, 1])).toBe("world");
  });

  it("is the closed room's floor whose outline holds it", () => {
    const model = twoRooms().editor.model;
    expect(floorUnder(model, [1, 0, 1])).toBe("living-floor");
    expect(floorUnder(model, [7, 0, 1])).toBe("hall-floor");
    expect(floorUnder(model, [5, 0, 1])).toBeUndefined();
    expect(isFloor(model, "living-floor")).toBe(true);
    expect(isFloor(model, "living-w1")).toBe(false);
  });

  it("is none in a room not closed yet", () => {
    let s = startDemoSession({ seed: [] });
    s = done(addSpace(s, { id: "open", at: [0, 0, 0] }));
    s = done(
      addWall(s, {
        space: "open",
        id: "open-w1",
        through: [0, 0],
        facing: [1, 0],
      }),
    );
    expect(floorUnder(s.editor.model, [1, 0, 1])).toBeUndefined();
  });
});

describe("dragging what the floor places", () => {
  it("drags a chair and a set on the floor, though neither has a transform of its own", () => {
    let s = twoRooms();
    const chair = placeAt(s, installed(s.editor.model, "chair"), {
      position: [1, 0, 1],
    });
    s = done(chair);
    const set = placeAt(s, installed(s.editor.model, "dining-set"), {
      position: [2.5, 0, 2],
    });
    s = done(set);
    for (const result of [chair, set]) {
      const id = result.ok ? result.step.entity : "";
      expect(s.editor.model.entities.get(id)?.components.transform).toBe(
        undefined,
      );
      expect(dragAxis(s.editor.model, id)?.along).toBe("floor");
    }
  });
});

describe("a part standing free in a room", () => {
  it("stands on the floor when placed, keeping where it was put", () => {
    let s = twoRooms();
    const chair = installed(s.editor.model, "chair");
    const placed = placeAt(s, chair, { position: [1, 0, 1], yaw: 0.5 });
    s = done(placed);
    const id = placed.ok ? placed.step.entity : "";
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorOf(s, id)).toBe("living-floor");
    near(at(s, id), [1, 0, 1]);
    expect(worldTransform(s.editor.model, id)?.yaw).toBeCloseTo(0.5, 9);
  });

  it("mates with the floor where it stands, turned as it is", () => {
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "chair"), {
      position: [1, 0, 2],
      yaw: 0.5,
    });
    s = done(placed);
    const id = placed.ok ? placed.step.entity : "";
    const mate = s.editor.model.entities
      .get(id)
      ?.components.mates?.find((m) => m.connector === "bottom");
    expect(mate?.other).toEqual({ entity: "living-floor", connector: "floor" });
    expect(mate?.along).toBeCloseTo(1, 9);
    expect(mate?.up).toBeCloseTo(2, 9);
    expect(mate?.yaw).toBeCloseTo(0.5, 9);
  });

  it("stands on the room's floor without a mate when its type has no bottom", () => {
    // An older version, placed before its type had one, until it is exchanged.
    let s = twoRooms();
    const placed = placeAt(s, "chair@1", { position: [1, 0, 1] });
    s = done(placed);
    const id = placed.ok ? placed.step.entity : "";
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorOf(s, id)).toBeUndefined();
  });

  it("mates with the floor when exchanged, for an older version or another chair", () => {
    let s = twoRooms();
    const placed = placeAt(s, "chair@1", { position: [1, 0, 1] });
    s = done(placed);
    const old = placed.ok ? placed.step.entity : "";
    const swapped = exchange(s, [old], installed(s.editor.model, "chair"));
    s = done(swapped);
    const id = swapped.ok ? swapped.step.entity : "";
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorOf(s, id)).toBe("living-floor");
    near(at(s, id), [1, 0, 1]);
    const again = exchange(s, [id], installed(s.editor.model, "chair-modern"));
    s = done(again);
    const modern = again.ok ? again.step.entity : "";
    expect(floorOf(s, modern)).toBe("living-floor");
  });

  it("mates with the floor in a set when exchanged", () => {
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "dining-set"), {
      position: [2, 0, 1.5],
    });
    s = done(placed);
    const set = placed.ok ? placed.step.entity : "";
    const chair = s.editor.model.entities.get(set)?.components.slots?.[
      "chair-1"
    ] as EntityId;
    const swapped = exchange(
      s,
      [chair],
      installed(s.editor.model, "chair-modern"),
    );
    s = done(swapped);
    const id = swapped.ok ? swapped.step.entity : "";
    expect(parentOf(s, id)).toBe(set);
    expect(floorOf(s, id)).toBe("living-floor");
  });

  it("leaves the floor as its parent, as built before, once moved", () => {
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "chair"), {
      position: [1, 0, 1],
    });
    s = done(placed);
    const id = placed.ok ? placed.step.entity : "";
    // As a model made before 15 Dec 2026 has it: the floor's child, with no mate.
    for (const command of [
      {
        type: "Disconnect" as const,
        from: { entity: id, connector: "bottom" },
        to: { entity: "living-floor", connector: "floor" },
      },
      {
        type: "MoveEntity" as const,
        entity: id,
        transform: { position: [1, 0, 1] as Vec3, yaw: 0 },
      },
      { type: "SetParent" as const, entity: id, parent: "living-floor" },
    ])
      expect(s.editor.dispatch(command).ok).toBe(true);
    s = done(moveMember(s, id, { position: [2, 0, 1] }));
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorOf(s, id)).toBe("living-floor");
    near(at(s, id), [2, 0, 1]);
  });

  it("stands in the world outside every room", () => {
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "chair"), {
      position: [5, 0, 1],
    });
    s = done(placed);
    expect(parentOf(s, placed.ok ? placed.step.entity : "")).toBeUndefined();
    expect(floorOf(s, placed.ok ? placed.step.entity : "")).toBe("world");
  });

  it("goes onto the floor of the room it is moved into, and off it outside", () => {
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "chair"), {
      position: [1, 0, 1],
    });
    s = done(placed);
    const id = placed.ok ? placed.step.entity : "";
    s = done(moveMember(s, id, { position: [7, 0, 2], yaw: 1 }));
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorOf(s, id)).toBe("hall-floor");
    near(at(s, id), [7, 0, 2]);
    s = done(moveMember(s, id, { position: [7.5, 0, 2.5], yaw: 1 }));
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorOf(s, id)).toBe("hall-floor");
    near(at(s, id), [7.5, 0, 2.5]);
    s = done(moveMember(s, id, { position: [5, 0, 1] }));
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorOf(s, id)).toBe("world");
    near(at(s, id), [5, 0, 1]);
  });

  it("moves where it is put in a turned room", () => {
    let s = startDemoSession({ seed: [] });
    s = box(s, "turned", 4, 4, [10, 0, 0], 0.6);
    // A point given in the room's own axes, in the world.
    const inRoom = (x: number, z: number): Vec3 => [
      10 + x * Math.cos(0.6) + z * Math.sin(0.6),
      0,
      -x * Math.sin(0.6) + z * Math.cos(0.6),
    ];
    const placed = placeAt(s, installed(s.editor.model, "chair"), {
      position: inRoom(1, 1),
    });
    s = done(placed);
    const id = placed.ok ? placed.step.entity : "";
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorOf(s, id)).toBe("turned-floor");
    near(at(s, id), inRoom(1, 1));
    s = done(moveMember(s, id, { position: inRoom(2, 2.5), yaw: 0.2 }));
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorOf(s, id)).toBe("turned-floor");
    near(at(s, id), inRoom(2, 2.5));
    expect(worldTransform(s.editor.model, id)?.yaw).toBeCloseTo(0.2, 9);
  });
});

describe("a set standing in a room", () => {
  function withSet() {
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "dining-set"), {
      position: [2, 0, 1.5],
    });
    s = done(placed);
    return { s, set: placed.ok ? placed.step.entity : "" };
  }

  /** The set's articles that stand on the floor: its children with a transform. */
  const standing = (s: Session, set: EntityId) =>
    articlesOf(s.editor.model, set).filter(
      (m) =>
        isChildOf(s.editor.model, m, set) &&
        s.editor.model.entities.get(m)?.components.transform !== undefined,
    );

  it("stands on the floor, its articles under it", () => {
    const { s, set } = withSet();
    expect(parentOf(s, set)).toBeUndefined();
    // The group mates with nothing; its articles on the floor mate with it.
    expect(s.editor.model.entities.get(set)?.components.mates).toBeUndefined();
    for (const m of standing(s, set))
      expect(floorOf(s, m)).toBe("living-floor");
    const members = articlesOf(s.editor.model, set);
    expect(members.length).toBeGreaterThan(0);
    // Each is under the set, the chairs through its slot group, a plant on the table
    // too, which its mate with the table's top places.
    for (const m of members)
      expect(isChildOf(s.editor.model, m, set)).toBe(true);
  });

  it("moves onto another room's floor, and turns where it stands", () => {
    let { s, set } = withSet();
    const t = s.editor.model.entities.get(set)?.components.transform;
    // A move is relative to the set's parent, the living room's floor at the origin.
    s = done(move(s, set, { position: [7.5, 0, 1.5], yaw: t?.yaw ?? 0 }));
    expect(parentOf(s, set)).toBeUndefined();
    near(at(s, set), [7.5, 0, 1.5]);
    for (const m of standing(s, set)) expect(floorOf(s, m)).toBe("hall-floor");
    s = done(transform(s, set, { turn: Math.PI / 2 }));
    expect(parentOf(s, set)).toBeUndefined();
    near(at(s, set), [7.5, 0, 1.5]);
    for (const m of standing(s, set)) expect(floorOf(s, m)).toBe("hall-floor");
  });

  it("leaves its articles on the floor when broken up", () => {
    let { s, set } = withSet();
    const members = standing(s, set);
    const where = members.map((m) => at(s, m));
    s = done(breakTemplate(s, set));
    members.forEach((m, i) => {
      expect(parentOf(s, m)).toBeUndefined();
      expect(floorOf(s, m)).toBe("living-floor");
      near(at(s, m), where[i] as Vec3);
    });
  });

  it("moves an article within the set, mating it with the floor where it goes", () => {
    let { s, set } = withSet();
    const chair = standing(s, set).find(
      (m) => m !== s.editor.model.entities.get(set)?.components.slots?.table,
    ) as EntityId;
    const was = at(s, chair);
    s = done(moveMember(s, chair, { position: [was[0], 0, was[2] + 0.1] }));
    expect(isChildOf(s.editor.model, chair, set)).toBe(true);
    expect(floorOf(s, chair)).toBe("living-floor");
    near(at(s, chair), [was[0], 0, was[2] + 0.1]);
  });

  it("placed across its room's wall, goes wholly in on the side its middle is asked to be", () => {
    // The living room ends at x = 4: asked with its middle inside and some chairs not,
    // it is pushed in until it touches the wall (see "Walls keep furniture out").
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "dining-set"), {
      position: [3.7, 0, 1.5],
    });
    s = done(placed);
    const set = placed.ok ? placed.step.entity : "";
    expect(parentOf(s, set)).toBeUndefined();
    expect(at(s, set)[0]).toBeLessThan(3.7);
    for (const m of standing(s, set)) {
      expect(floorOf(s, m)).toBe("living-floor");
      expect(at(s, m)[0]).toBeLessThan(4);
    }
  });
});

describe("a room drawn around furniture", () => {
  it("mates the set and the chair standing on its floor, which then move as in any room", () => {
    let s = startDemoSession({ seed: [] });
    const set = placeAt(s, installed(s.editor.model, "dining-set"), {
      position: [2, 0, 1.5],
    });
    s = done(set);
    const setId = set.ok ? set.step.entity : "";
    const chair = placeAt(s, installed(s.editor.model, "chair"), {
      position: [6, 0, 4],
    });
    s = done(chair);
    const chairId = chair.ok ? chair.step.entity : "";
    s = box(s, "living", 7, 5, [0, 0, 0]);
    expect(parentOf(s, setId)).toBeUndefined();
    expect(parentOf(s, chairId)).toBeUndefined();
    expect(floorOf(s, chairId)).toBe("living-floor");
    const members = articlesOf(s.editor.model, setId);
    const table = members.find((m) => m.startsWith("table")) as EntityId;
    const seat = members.find((m) => m.startsWith("chair")) as EntityId;
    expect(floorOf(s, table)).toBe("living-floor");
    near(at(s, setId), [2, 0, 1.5]);
    s = done(shift(s, chairId, [0.1, 0, 0]));
    s = done(rotate(s, chairId, 0.3));
    s = done(shift(s, seat, [0.1, 0, 0]));
    s = done(shift(s, setId, [0.1, 0, 0]));
    s = done(rotate(s, setId, 0.3));
    expect(parentOf(s, setId)).toBeUndefined();
    expect(floorOf(s, seat)).toBe("living-floor");
    expect(floorOf(s, chairId)).toBe("living-floor");
  });

  it("keeps what stands on a table's top on it when the table is moved and turned", () => {
    // Reported by the owner 19 Dec 2026: a toaster on a table, a room drawn around them,
    // the table moved within the room, and the toaster lost its mate and its place.
    let s = startDemoSession({ seed: [] });
    const placed = placeAt(s, installed(s.editor.model, "table"), {
      position: [2, 0, 1.5],
    });
    s = done(placed);
    const table = placed.ok ? placed.step.entity : "";
    const put = placeOnTopAt(s, installed(s.editor.model, "toaster"), {
      top: { entity: table, connector: "top" },
      along: 0,
      up: 0,
    });
    s = done(put);
    const toaster = put.ok ? put.step.entity : "";
    expect(floorOf(s, toaster)).toBe(table);
    s = box(s, "living", 5, 4, [0, 0, 0]);
    expect(floorOf(s, table)).toBe("living-floor");
    const before = at(s, toaster);
    s = done(shift(s, table, [0.5, 0, 0]));
    expect(floorOf(s, toaster)).toBe(table);
    near(at(s, toaster), [before[0] + 0.5, before[1], before[2]]);
    s = done(rotate(s, table, 0.3));
    expect(floorOf(s, toaster)).toBe(table);
    expect(at(s, toaster)[1]).toBeCloseTo(before[1], 6);
  });
});

describe("a table standing in the world", () => {
  it("takes what stands on its top along when moved", () => {
    let s = startDemoSession({ seed: [] });
    const placed = placeAt(s, installed(s.editor.model, "table"), {
      position: [2, 0, 1.5],
    });
    s = done(placed);
    const table = placed.ok ? placed.step.entity : "";
    const put = placeOnTopAt(s, installed(s.editor.model, "toaster"), {
      top: { entity: table, connector: "top" },
      along: 0,
      up: 0,
    });
    s = done(put);
    const toaster = put.ok ? put.step.entity : "";
    const before = at(s, toaster);
    s = done(shift(s, table, [0, 0, 1]));
    expect(floorOf(s, toaster)).toBe(table);
    near(at(s, toaster), [before[0], before[1], before[2] + 1]);
    s = undo(s);
    near(at(s, toaster), before);
  });
});

describe("a bookcase standing in a room", () => {
  it("stands by its side panels, which mate with the floor", () => {
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "bookcase"), {
      position: [1, 0, 1],
    });
    s = done(placed);
    const bookcase = placed.ok ? placed.step.entity : "";
    expect(parentOf(s, bookcase)).toBeUndefined();
    const slots = s.editor.model.entities.get(bookcase)?.components.slots ?? {};
    for (const panel of [slots.left, slots.right] as EntityId[])
      expect(floorOf(s, panel)).toBe("living-floor");
    s = done(move(s, bookcase, { position: [7, 0, 1] }));
    expect(parentOf(s, bookcase)).toBeUndefined();
    for (const panel of [slots.left, slots.right] as EntityId[])
      expect(floorOf(s, panel)).toBe("hall-floor");
  });
});

describe("a free row of kitchen sections", () => {
  it("goes onto the nearest wall of a room drawn around it, as one", () => {
    // Built before the room is drawn, it stands in the world. Moved as a whole row once
    // the room is drawn around it, it goes onto the room's nearest wall however far
    // (decided with the owner 17 Dec 2026), its parts keeping together.
    let s = startDemoSession({ seed: [] });
    const type = installed(s.editor.model, "base-cabinet");
    const first = placeAt(s, type, { position: [1.5, 0, 1.5] });
    s = done(first);
    const a = first.ok ? first.step.entity : "";
    const second = placeAt(s, type, { position: [2.2, 0, 1.5] });
    s = done(second);
    const b = second.ok ? second.step.entity : "";
    expect(floorOf(s, a)).toBe("world");
    s = box(s, "kitchen", 4, 4, [0, 0, 0]);
    s = done(shift(s, a, [0.1, 0, 0], true));
    // On the junction of the wall along z = 0 and the floor, moved 10 cm along it.
    expect(runRootOf(s.editor.model, a)?.line.entity).toBe(
      "kitchen-w2~kitchen-floor",
    );
    expect(runOf(s.editor.model, a)).toEqual([a, b]);
    const at = (id: string) =>
      worldTransform(s.editor.model, id).position.map(
        (v) => Math.round(v * 1e6) / 1e6 + 0,
      );
    expect(at(a)).toEqual([1.6, 0, 0.45]);
    expect(at(b)).toEqual([2.46, 0, 0.45]);
  });

  it("stands on the floor, every part by its bottom, where no wall has room for it", () => {
    // Five sections, 4.3 m, fit no wall of a 4 m room turned a quarter of a right angle
    // round them, which they fit in only across its middle: moved as a whole row in the
    // room drawn around it, it stays on the floor (the owner, 17 Dec 2026), on the room's
    // floor, every part by its bottom (the owner, 20 Dec 2026), in its row.
    let s = startDemoSession({ seed: [] });
    const type = installed(s.editor.model, "base-cabinet");
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const placed = placeAt(s, type, { position: [0.2 + i * 0.86, 0, 1.5] });
      s = done(placed);
      ids.push(placed.ok ? placed.step.entity : "");
    }
    const [a, b] = ids as [string, string];
    expect(runOf(s.editor.model, a)).toEqual(ids);
    s = box(s, "kitchen", 4, 4, [-0.91, 0, 1.5], Math.PI / 4);
    s = done(shift(s, a, [0.1, 0, 0], true));
    expect(isFreeRun(s.editor.model, a)).toBe(true);
    const row = parentOf(s, a);
    expect(row).toBeDefined();
    expect(parentOf(s, b)).toBe(row);
    expect(floorOf(s, a)).toBe("kitchen-floor");
    expect(floorOf(s, b)).toBe("kitchen-floor");
    expect(
      s.editor.model.entities.get(b)?.components.transform,
    ).toBeUndefined();
    // Moved on towards the room's walls, it stops against them, never passing through
    // (see "Walls keep furniture out"), still on the room's floor.
    s = done(shift(s, a, [6, 0, 0], true));
    expect(isFreeRun(s.editor.model, a)).toBe(true);
    expect(floorOf(s, a)).toBe("kitchen-floor");
    expect(parentOf(s, a)).toBe(row);
  });
});

describe("connecting rooms", () => {
  function withDoors(s: Session): Session {
    s = done(
      addOpening(s, {
        wall: "living-w4",
        id: "d1",
        along: -2,
        kind: { door: "door@1" },
      }),
    );
    return done(
      addOpening(s, {
        wall: "hall-w2",
        id: "d2",
        along: 1.5,
        kind: { door: "door@1" },
      }),
    );
  }

  it("takes room B's furniture along, wherever it stood before it was drawn", () => {
    let s = startDemoSession({ seed: [] });
    s = box(s, "living", 4, 3, [0, 0, 0]);
    // The hall starts far off and turned; its chair stood there before it was drawn.
    const chair = placeAt(s, installed(s.editor.model, "chair"), {
      position: [22.1, 0, 10.2],
      yaw: 0.3,
    });
    s = done(chair);
    const id = chair.ok ? chair.step.entity : "";
    // Drawing the hall around it took it (see "a room drawn around furniture").
    s = box(s, "hall", 3, 3, [20, 0, 10], 0.7);
    expect(parentOf(s, id)).toBeUndefined();
    expect(looseIn(s.editor.model, "hall")).toEqual([]);
    const before = worldTransform(s.editor.model, id);
    const hallBefore = worldTransform(s.editor.model, "hall");
    s = withDoors(s);
    s = done(connectDoors(s, { doors: ["d1", "d2"] }));
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorOf(s, id)).toBe("hall-floor");
    // It moved with the hall: the same place relative to the room as before.
    const hall = worldTransform(s.editor.model, "hall");
    const after = worldTransform(s.editor.model, id);
    const rel = (room: typeof hall, p: typeof after) => {
      const d = [
        (p?.position[0] ?? 0) - (room?.position[0] ?? 0),
        (p?.position[2] ?? 0) - (room?.position[2] ?? 0),
      ] as const;
      const yaw = room?.yaw ?? 0;
      return [
        d[0] * Math.cos(yaw) - d[1] * Math.sin(yaw),
        d[0] * Math.sin(yaw) + d[1] * Math.cos(yaw),
      ];
    };
    const r0 = rel(hallBefore, before);
    const r1 = rel(hall, after);
    expect(r1[0]).toBeCloseTo(r0[0] as number, 6);
    expect(r1[1]).toBeCloseTo(r0[1] as number, 6);
    expect(
      (after?.yaw ?? 0) - (hall?.yaw ?? 0) - ((before?.yaw ?? 0) - 0.7),
    ).toBeCloseTo(0, 6);
  });
});

describe("taking a room away", () => {
  it("leaves its furniture standing where it was, in the world", () => {
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "chair"), {
      position: [1, 0, 1],
    });
    s = done(placed);
    const id = placed.ok ? placed.step.entity : "";
    s = done(remove(s, "living"));
    expect(parentOf(s, id)).toBeUndefined();
    expect(floorOf(s, id)).toBeUndefined();
    near(at(s, id), [1, 0, 1]);
  });
});

describe("a set nudged in its room", () => {
  it("stays on the floor, placed from its table, and undoes back to it", () => {
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "dining-set"), {
      position: [2, 0, 1.5],
    });
    s = done(placed);
    const set = placed.ok ? placed.step.entity : "";
    const table = (
      s.editor.model.entities.get(set)?.components.members ?? []
    ).find((m) => m.startsWith("table")) as EntityId;
    const check = () => {
      expect(s.editor.model.entities.get(set)?.components.transform).toBe(
        undefined,
      );
      expect(floorOf(s, table)).toBe("living-floor");
    };
    check();
    s = done(nudge(s, set, [-0.1, 0, 0]));
    check();
    near(at(s, set), [1.9, 0, 1.5]);
    s = undo(s);
    check();
    near(at(s, set), [2, 0, 1.5]);
  });

  it("stands on the world once moved wholly out past the wall, and on the floor again once back", () => {
    let s = twoRooms();
    const placed = placeAt(s, installed(s.editor.model, "dining-set"), {
      position: [2, 0, 1.5],
    });
    s = done(placed);
    const set = placed.ok ? placed.step.entity : "";
    const table = (
      s.editor.model.entities.get(set)?.components.members ?? []
    ).find((m) => m.startsWith("table")) as EntityId;
    expect(floorOf(s, table)).toBe("living-floor");
    s = done(nudge(s, set, [-4, 0, 0]));
    // On the world's floor, which places it as a room's floor does.
    expect(floorOf(s, table)).toBe("world");
    expect(s.editor.model.entities.get(set)?.components.transform).toBe(
      undefined,
    );
    near(at(s, set), [-2, 0, 1.5]);
    s = done(nudge(s, set, [4, 0, 0]));
    expect(floorOf(s, table)).toBe("living-floor");
    expect(s.editor.model.entities.get(set)?.components.transform).toBe(
      undefined,
    );
    near(at(s, set), [2, 0, 1.5]);
  });
});

describe("a set nested in a set, standing in a room", () => {
  function withBoth() {
    let s = startDemoSession({ seed: [] });
    s = box(s, "big", 9, 5, [0, 0, 0]);
    const placed = placeAt(s, "living-dining@1", {
      position: [2, 0, 2.5],
    });
    s = done(placed);
    const outer = placed.ok ? placed.step.entity : "";
    const slots = s.editor.model.entities.get(outer)?.components.slots ?? {};
    const lounge = slots.lounge as EntityId;
    const dining = slots.dining as EntityId;
    const slot = (set: EntityId, id: string) =>
      s.editor.model.entities.get(set)?.components.slots?.[id] as EntityId;
    return { s, outer, lounge, dining, slot };
  }

  /** Every part in `set`, through the sets nested in it. */
  const partsIn = (s: Session, set: EntityId): EntityId[] =>
    articlesOf(s.editor.model, set).flatMap((m) =>
      s.editor.model.entities.get(m)?.components.template ? partsIn(s, m) : [m],
    );

  it("stands on the floor by the parts of both sets, the outer set with no transform", () => {
    const { s, outer, lounge, dining, slot } = withBoth();
    const c = s.editor.model.entities.get(outer)?.components;
    expect(c?.parent).toBeUndefined();
    expect(c?.transform).toBeUndefined();
    expect(parentOf(s, lounge)).toBe(outer);
    expect(parentOf(s, dining)).toBe(outer);
    near(at(s, outer), [2, 0, 2.5]);
    near(at(s, dining), [6.3, 0, 1.9]);
    const table = slot(dining, "table");
    near(at(s, table), [6.3, 0, 1.9]);
    expect(floorOf(s, table)).toBe("big-floor");
    expect(floorOf(s, slot(lounge, "sofa"))).toBe("big-floor");
    expect(partsIn(s, outer).length).toBeGreaterThan(10);
  });

  it("nudges the inner set within the outer one, which stays where it is", () => {
    let { s, outer, dining, lounge, slot } = withBoth();
    const table = slot(dining, "table");
    const sofa = slot(lounge, "sofa");
    const sofaWas = at(s, sofa);
    s = done(nudge(s, dining, [0.3, 0, 0]));
    near(at(s, table), [6.6, 0, 1.9]);
    near(at(s, outer), [2, 0, 2.5]);
    near(at(s, sofa), sofaWas);
    expect(floorOf(s, table)).toBe("big-floor");
    expect(s.editor.model.entities.get(outer)?.components.transform).toBe(
      undefined,
    );
    s = undo(s);
    near(at(s, table), [6.3, 0, 1.9]);
  });

  it("nudges the inner set the outer one is placed from, keeping the outer one placed", () => {
    let { s, outer, lounge, dining, slot } = withBoth();
    const table = slot(dining, "table");
    s = done(nudge(s, lounge, [0, 0, 0.2]));
    near(at(s, lounge), [2, 0, 2.7]);
    near(at(s, outer), [2, 0, 2.5]);
    near(at(s, table), [6.3, 0, 1.9]);
    expect(floorOf(s, slot(lounge, "table"))).toBe("big-floor");
    expect(s.editor.model.entities.get(outer)?.components.transform).toBe(
      undefined,
    );
  });

  it("moves everything with the outer set", () => {
    let { s, outer, dining, slot } = withBoth();
    s = done(nudge(s, outer, [0.5, 0, 0]));
    near(at(s, outer), [2.5, 0, 2.5]);
    near(at(s, slot(dining, "table")), [6.8, 0, 1.9]);
    expect(floorOf(s, slot(dining, "table"))).toBe("big-floor");
  });
});
