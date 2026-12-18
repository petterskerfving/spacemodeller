import {
  type ActionResult,
  act,
  remove,
  type Session,
  startSession,
  undo,
} from "@space-model/authoring";
import { type DispatchResult, worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  addOpening,
  addSpace,
  addWall,
  architectureCatalog,
  architectureModule,
  DEFAULT_WINDOW,
  leaveWindowGroup,
  markWindowGroups,
  moveOpening,
  OPENING,
  openingOf,
  openingRect,
  openingSize,
  openingsOn,
  unmarkedWindowGroups,
  windowGroupOf,
  windowsIn,
} from "../src/index.js";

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
 * A closed room 4 m by 3 m: w1 is x = 0, w2 is z = 0 (its junction runs along +x from the
 * origin, so `along` is x), w3 is x = 4 and w4 is z = 3, all facing in.
 */
function room(): Session {
  let s = done(addSpace(session(), { id: "living" }));
  s = done(
    addWall(s, { space: "living", id: "w1", through: [0, 0], facing: [1, 0] }),
  );
  s = done(
    addWall(s, {
      space: "living",
      id: "w2",
      through: [0, 0],
      facing: [0, 1],
      meets: "w1",
    }),
  );
  s = done(
    addWall(s, {
      space: "living",
      id: "w3",
      through: [4, 0],
      facing: [-1, 0],
      meets: "w2",
    }),
  );
  return done(
    addWall(s, {
      space: "living",
      id: "w4",
      through: [0, 3],
      facing: [0, -1],
      meets: "w3",
      closes: "w1",
    }),
  );
}

const door = { door: "door@2" };
const window = { window: true } as const;

describe("doors", () => {
  it("stand on the floor in their wall, their middle along it, facing into the room", () => {
    const s = done(
      addOpening(room(), { wall: "w2", id: "d1", along: 1, kind: door }),
    );
    const m = s.editor.model;
    // Mated with its wall's junction with the floor, as a kitchen section is.
    expect(m.entities.get("d1")?.components.parent).toBeUndefined();
    expect(m.entities.get("d1")?.components.mates).toEqual([
      {
        connector: "wall",
        other: { entity: "w2~living-floor", connector: "junction" },
        along: 1,
      },
    ]);
    expect(m.entities.get("d1")?.components.instanceOf).toBe("door@2");
    const at = worldTransform(m, "d1");
    expect(at?.position[0]).toBeCloseTo(1);
    expect(at?.position[1]).toBeCloseTo(0);
    expect(at?.position[2]).toBeCloseTo(0);
    expect(at?.yaw ?? 0).toBeCloseTo(0);
    // Its size is its type's: the hole the door frame needs.
    expect(openingSize(m, "d1")).toEqual({
      width: 0.972,
      height: 2.0191,
      sill: 0,
    });
  });

  it("move with their wall's space", () => {
    let s = done(addSpace(session(), { id: "hall", at: [10, 0, 5] }));
    s = done(
      addWall(s, { space: "hall", id: "h1", through: [0, 0], facing: [0, 1] }),
    );
    s = done(addOpening(s, { wall: "h1", id: "d1", along: 2, kind: door }));
    const at = worldTransform(s.editor.model, "d1");
    expect(at?.position[0]).toBeCloseTo(12);
    expect(at?.position[2]).toBeCloseTo(5);
  });

  it("are refused past a wall's end and over another opening", () => {
    const s = done(
      addOpening(room(), { wall: "w2", id: "d1", along: 1, kind: door }),
    );
    expect(
      codes(addOpening(s, { wall: "w2", id: "d2", along: 3.8, kind: door })),
    ).toEqual(["opening-off-wall"]);
    // Doors also stand apart as parts (no-overlap).
    expect(
      codes(addOpening(s, { wall: "w2", id: "d2", along: 1.5, kind: door })),
    ).toEqual(expect.arrayContaining(["openings-overlap", "parts-overlap"]));
    // Touching is not overlapping.
    expect(
      addOpening(s, { wall: "w2", id: "d2", along: 1.972, kind: door }).ok,
    ).toBe(true);
    // Another wall is free.
    expect(
      addOpening(s, { wall: "w4", id: "d2", along: -1, kind: door }).ok,
    ).toBe(true);
  });

  it("are only in walls", () => {
    expect(
      codes(
        addOpening(room(), {
          wall: "living-floor",
          id: "d1",
          along: 1,
          kind: door,
        }),
      ),
    ).toEqual(["no-wall"]);
    // A command sent without the action is judged by the module's rules too.
    const s = room();
    expect(
      codes(
        s.editor.dispatch({
          type: "CreateEntity",
          id: "d1",
          parent: "living",
          instanceOf: "door@1",
          ext: { [OPENING]: { plane: "w2", along: 1 } },
        }),
      ),
    ).toEqual(["opening-parent"]);
  });

  it("move along their wall but not up", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "d1", along: 1, kind: door }),
    );
    s = done(moveOpening(s, { opening: "d1", along: 2.5 }));
    expect(worldTransform(s.editor.model, "d1")?.position[0]).toBeCloseTo(2.5);
    expect(codes(moveOpening(s, { opening: "d1", sill: 0.5 }))).toEqual([
      "door-on-floor",
    ]);
    expect(codes(moveOpening(s, { opening: "d1", along: 3.8 }))).toEqual([
      "opening-off-wall",
    ]);
  });
});

describe("windows", () => {
  it("go into the room's window group, made with the first one, at the default size", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "win1", along: 1, kind: window }),
    );
    s = done(
      addOpening(s, { wall: "w4", id: "win2", along: -2, kind: window }),
    );
    const m = s.editor.model;
    expect(windowGroupOf(m, "living-windows")).toEqual(DEFAULT_WINDOW);
    expect(m.entities.get("living-windows")?.components.parent).toBe("living");
    expect(m.entities.get("living-windows")?.components.selectsFirst).toBe(
      true,
    );
    expect(windowsIn(m, "living-windows").sort()).toEqual(["win1", "win2"]);
    // From the top of the door down to 70 cm above the floor, 2/3 as wide as high.
    expect(DEFAULT_WINDOW.sill).toBe(0.7);
    expect(DEFAULT_WINDOW.height).toBeCloseTo(1.3191);
    expect(DEFAULT_WINDOW.width).toBeCloseTo((1.3191 * 2) / 3);
    const at = worldTransform(m, "win1");
    expect(at?.position[0]).toBeCloseTo(1);
    expect(at?.position[1]).toBeCloseTo(0.7);
    expect(at?.position[2]).toBeCloseTo(0);
    // w4 faces -z, its junction runs along -x from (0, 0, 3).
    const at2 = worldTransform(m, "win2");
    expect(at2?.position[0]).toBeCloseTo(2);
    expect(at2?.position[2]).toBeCloseTo(3);
  });

  it("move up and down as a group, and along their wall one by one", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "win1", along: 1, kind: window }),
    );
    s = done(addOpening(s, { wall: "w2", id: "win2", along: 3, kind: window }));
    s = done(moveOpening(s, { opening: "living-windows", sill: 0.9 }));
    const m = s.editor.model;
    expect(windowGroupOf(m, "living-windows")?.sill).toBe(0.9);
    expect(worldTransform(m, "win1")?.position[1]).toBeCloseTo(0.9);
    expect(worldTransform(m, "win2")?.position[1]).toBeCloseTo(0.9);
    // Along its wall, one stays in the group.
    s = done(moveOpening(s, { opening: "win2", along: 2.5 }));
    expect(worldTransform(s.editor.model, "win2")?.position[0]).toBeCloseTo(
      2.5,
    );
    expect(worldTransform(s.editor.model, "win1")?.position[0]).toBeCloseTo(1);
    expect(s.editor.model.entities.get("win2")?.components.parent).toBe(
      "living-windows",
    );
  });

  it("slide along their walls as a group, each along its own, in one step", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "win1", along: 1, kind: window }),
    );
    s = done(
      addOpening(s, { wall: "w2", id: "win2", along: 2.5, kind: window }),
    );
    // w4's junction runs along -x from (0, 0, 3): along -2 is x = 2.
    s = done(
      addOpening(s, { wall: "w4", id: "win3", along: -2, kind: window }),
    );
    const before = s;
    s = done(moveOpening(s, { opening: "living-windows", by: 0.3, sill: 0.8 }));
    const m = s.editor.model;
    expect(openingOf(m, "win1")?.along).toBe(1.3);
    expect(openingOf(m, "win2")?.along).toBe(2.8);
    expect(openingOf(m, "win3")?.along).toBe(-1.7);
    expect(worldTransform(m, "win3")?.position[0]).toBeCloseTo(1.7);
    expect(worldTransform(m, "win1")?.position[1]).toBeCloseTo(0.8);
    expect(windowsIn(m, "living-windows")).toHaveLength(3);
    // One step: undone together.
    expect(undo(s).editor.model).toEqual(before.editor.model);
  });

  it("slide side by side on a wall either way, without one meeting the next", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "win1", along: 1, kind: window }),
    );
    // 1 m apart, so 0.12 m between them: a slide of 0.3 would meet the next one if the
    // windows moved one by one in the wrong order.
    s = done(addOpening(s, { wall: "w2", id: "win2", along: 2, kind: window }));
    const right = done(moveOpening(s, { opening: "living-windows", by: 0.3 }));
    expect(openingOf(right.editor.model, "win1")?.along).toBe(1.3);
    expect(openingOf(right.editor.model, "win2")?.along).toBe(2.3);
    const left = done(moveOpening(s, { opening: "living-windows", by: -0.3 }));
    expect(openingOf(left.editor.model, "win1")?.along).toBe(0.7);
    expect(openingOf(left.editor.model, "win2")?.along).toBe(1.7);
  });

  it("move up or down and along at once where it ends clear, whichever way it goes", () => {
    // A door from 0.51 m to 1.49 m along w2, 2.02 m high.
    let s = done(
      addOpening(room(), { wall: "w2", id: "d1", along: 1, kind: door }),
    );
    s = done(addOpening(s, { wall: "w2", id: "win1", along: 3, kind: window }));
    s = done(moveOpening(s, { opening: "living-windows", sill: 2.05 }));
    s = done(moveOpening(s, { opening: "living-windows", by: -2 }));
    // Above the door: down first would meet it, so the slide goes first.
    const down = done(
      moveOpening(s, { opening: "living-windows", sill: 0.7, by: 2 }),
    );
    expect(openingOf(down.editor.model, "win1")?.along).toBe(3);
    expect(windowGroupOf(down.editor.model, "living-windows")?.sill).toBe(0.7);
    // Beside the door: back over it and up at once goes up first, as before.
    const up = done(
      moveOpening(down, { opening: "living-windows", sill: 2.05, by: -2 }),
    );
    expect(openingOf(up.editor.model, "win1")?.along).toBe(1);
    // Ending over the door is refused either way.
    expect(
      codes(moveOpening(down, { opening: "living-windows", sill: 1, by: -2 })),
    ).toEqual(["openings-overlap"]);
  });

  it("are moved by one action, whether a door, a window or the group", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "d1", along: 1, kind: door }),
    );
    s = done(addOpening(s, { wall: "w2", id: "win1", along: 3, kind: window }));
    // By a distance, a door or a window on its own as a group's windows.
    s = done(moveOpening(s, { opening: "d1", by: 0.25 }));
    expect(openingOf(s.editor.model, "d1")?.along).toBe(1.25);
    s = done(moveOpening(s, { opening: "win1", by: -0.1 }));
    expect(openingOf(s.editor.model, "win1")?.along).toBe(2.9);
    expect(s.editor.model.entities.get("win1")?.components.parent).toBe(
      "living-windows",
    );
    // A group has no place along a wall.
    expect(
      codes(moveOpening(s, { opening: "living-windows", along: 2 })),
    ).toEqual(["window-group-along"]);
    expect(codes(moveOpening(s, { opening: "d1", along: 2, by: 1 }))).toEqual([
      "along-and-by",
    ]);
    expect(codes(moveOpening(s, { opening: "nothing", by: 1 }))).toEqual([
      "no-opening",
    ]);
  });

  it("refuse a group slide that takes one past its wall's end", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "win1", along: 1, kind: window }),
    );
    s = done(addOpening(s, { wall: "w2", id: "win2", along: 3, kind: window }));
    expect(
      codes(moveOpening(s, { opening: "living-windows", by: 0.8 })),
    ).toEqual(["opening-off-wall"]);
    expect(codes(moveOpening(s, { opening: "living-windows", by: 0 }))).toEqual(
      ["in-place"],
    );
    expect(
      codes(moveOpening(s, { opening: "living-windows", by: Number.NaN })),
    ).toEqual(["invalid-distance"]);
  });

  it("refuse a group move that would put one over a door", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "d1", along: 1, kind: door }),
    );
    // Above the door: from 2.05 m up, clear of its top at 2.02 m.
    s = done(
      addOpening(s, {
        wall: "w4",
        id: "win1",
        along: -2,
        kind: window,
      }),
    );
    s = done(moveOpening(s, { opening: "living-windows", sill: 2.05 }));
    s = done(addOpening(s, { wall: "w2", id: "win2", along: 1, kind: window }));
    expect(
      codes(moveOpening(s, { opening: "living-windows", sill: 1.5 })),
    ).toEqual(["openings-overlap"]);
  });

  it("can leave the group, keeping their size, and then move on their own", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "win1", along: 1, kind: window }),
    );
    s = done(addOpening(s, { wall: "w2", id: "win2", along: 3, kind: window }));
    s = done(leaveWindowGroup(s, "win1"));
    let m = s.editor.model;
    expect(m.entities.get("win1")?.components.parent).toBe("w2");
    expect(openingSize(m, "win1")).toEqual(DEFAULT_WINDOW);
    expect(worldTransform(m, "win1")?.position[1]).toBeCloseTo(0.7);
    s = done(moveOpening(s, { opening: "win1", sill: 1 }));
    m = s.editor.model;
    expect(openingSize(m, "win1")?.sill).toBe(1);
    expect(windowGroupOf(m, "living-windows")?.sill).toBe(0.7);
    expect(worldTransform(m, "win2")?.position[1]).toBeCloseTo(0.7);
    expect(codes(leaveWindowGroup(s, "win1"))).toEqual(["not-in-group"]);
  });

  it("are added alone when asked, holding the group's size", () => {
    const s = done(
      addOpening(room(), {
        wall: "w2",
        id: "win1",
        along: 1,
        kind: window,
        alone: true,
      }),
    );
    const m = s.editor.model;
    expect(m.entities.get("win1")?.components.parent).toBeUndefined();
    expect(openingSize(m, "win1")).toEqual(DEFAULT_WINDOW);
    expect(windowGroupOf(m, "living-windows")).toBeUndefined();
    expect(openingRect(m, "win1")).toMatchObject({
      bottom: 0.7,
      top: DEFAULT_WINDOW.sill + DEFAULT_WINDOW.height,
    });
  });
});

describe("one window moved up or down", () => {
  it("leaves its group, keeping the group's size, and moves alone", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "win1", along: 1, kind: window }),
    );
    s = done(addOpening(s, { wall: "w2", id: "win2", along: 3, kind: window }));
    s = done(moveOpening(s, { opening: "win1", sill: 1, along: 1.2 }));
    const m = s.editor.model;
    expect(m.entities.get("win1")?.components.parent).toBe("w2");
    expect(openingSize(m, "win1")).toEqual({ ...DEFAULT_WINDOW, sill: 1 });
    expect(worldTransform(m, "win1")?.position).toEqual([1.2, 1, 0]);
    expect(windowGroupOf(m, "living-windows")?.sill).toBe(0.7);
    expect(worldTransform(m, "win2")?.position[1]).toBeCloseTo(0.7);
    expect(windowsIn(m, "living-windows")).toEqual(["win2"]);
    // Undone as one step.
    s = undo(s);
    expect(s.editor.model.entities.get("win1")?.components.parent).toBe(
      "living-windows",
    );
  });
});

describe("removing", () => {
  it("a window group deletes all its windows, in one step", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "win1", along: 1, kind: window }),
    );
    s = done(
      addOpening(s, { wall: "w4", id: "win2", along: -2, kind: window }),
    );
    const before = s;
    // The same action as for a door or a window.
    s = done(remove(s, "living-windows"));
    const m = s.editor.model;
    expect(
      ["win1", "win2", "living-windows"].some((id) => m.entities.has(id)),
    ).toBe(false);
    expect(undo(s).editor.model).toEqual(before.editor.model);
    expect(codes(remove(s, "living-windows"))).toEqual(["unknown-entity"]);
  });

  it("an opening deletes it, its group staying", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "win1", along: 1, kind: window }),
    );
    s = done(remove(s, "win1"));
    expect(s.editor.model.entities.has("win1")).toBe(false);
    expect(windowGroupOf(s.editor.model, "living-windows")).toBeDefined();
  });

  it("a wall deletes its openings in the same step, undone as one", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "d1", along: 1, kind: door }),
    );
    s = done(addOpening(s, { wall: "w2", id: "win1", along: 3, kind: window }));
    s = done(remove(s, "w2"));
    expect(openingsOn(s.editor.model, "w2")).toEqual([]);
    s = undo(s);
    expect(openingsOn(s.editor.model, "w2")).toEqual(["d1", "win1"]);
  });

  it("a space deletes its openings and window group", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "win1", along: 1, kind: window }),
    );
    s = done(remove(s, "living"));
    expect(s.editor.model.entities.size).toBe(0);
  });

  it("deletes a selection of a wall and its door, the door taken along by the wall", () => {
    const s = done(
      addOpening(room(), { wall: "w1", id: "d1", along: -1.5, kind: door }),
    );
    const after = done(remove(s, ["w1", "d1"]));
    const m = after.editor.model;
    expect(m.entities.has("w1")).toBe(false);
    expect(m.entities.has("d1")).toBe(false);
    expect(after.steps.at(-1)?.label).toBe("Delete w1 and door d1");
  });

  it("a window group deleted with a bare DeleteEntity takes its windows along", () => {
    let s = done(
      addOpening(room(), { wall: "w2", id: "win1", along: 1, kind: window }),
    );
    s = done(
      addOpening(s, { wall: "w4", id: "win2", along: -2, kind: window }),
    );
    const editor = s.editor;
    expect(
      editor.dispatch({ type: "DeleteEntity", entity: "living-windows" }).ok,
    ).toBe(true);
    for (const id of ["living-windows", "win1", "win2"])
      expect(editor.model.entities.has(id)).toBe(false);
    expect(editor.model.entities.has("w2")).toBe(true);
  });

  it("a wall deleted with a bare DeleteEntity takes its openings along", () => {
    // Its `deleted` lifecycle function (17 Dec 2026): it used to be refused.
    const s = done(
      addOpening(room(), { wall: "w1", id: "d1", along: -1.5, kind: door }),
    );
    const editor = s.editor;
    expect(editor.dispatch({ type: "DeleteEntity", entity: "w1" }).ok).toBe(
      true,
    );
    expect(editor.model.entities.has("d1")).toBe(false);
    expect(
      [...editor.model.entities.keys()].some(
        (id) => id.startsWith("w1~") || id.endsWith("~w1"),
      ),
    ).toBe(false);
  });
});

describe("describing a space", () => {
  it("lists each wall's openings", async () => {
    const { describeSpace } = await import("../src/index.js");
    let s = done(
      addOpening(room(), { wall: "w2", id: "d1", along: 1, kind: door }),
    );
    s = done(addOpening(s, { wall: "w2", id: "win1", along: 3, kind: window }));
    const text = describeSpace(s.editor.model, "living");
    expect(text).toContain(
      "    door door@2 d1 at 1 m: 0.972 m by 2.019 m, 0 m up",
    );
    expect(text).toContain(
      "    window win1 at 3 m: 0.879 m by 1.319 m, 0.7 m up",
    );
  });
});

describe("window groups made before they were selected first", () => {
  /** The room with a window group as one made before 18 Dec 2026: without the mark. */
  function older(): Session {
    const s = done(
      addOpening(room(), {
        wall: "w2",
        id: "win1",
        along: 1,
        kind: { window: true },
      }),
    );
    return done(
      act(s, (editor) => {
        const commands = [
          { type: "SetSelectsFirst" as const, entity: "living-windows" },
        ];
        const result = editor.dispatch(commands[0] as (typeof commands)[0]);
        return result.ok
          ? { ok: true, commands, label: "Unmark", entity: "living-windows" }
          : result;
      }),
    );
  }

  it("are marked in one step, which an older model gets once", () => {
    const s = older();
    expect(unmarkedWindowGroups(s.editor.model)).toEqual(["living-windows"]);
    const marked = markWindowGroups(s);
    const after = done(marked);
    expect(
      after.editor.model.entities.get("living-windows")?.components
        .selectsFirst,
    ).toBe(true);
    expect(after.steps.at(-1)?.label).toBe(
      "Mark window group to be selected first",
    );
    expect(unmarkedWindowGroups(after.editor.model)).toEqual([]);
    expect(codes(markWindowGroups(after))).toEqual(["nothing-to-mark"]);
  });

  it("leaves a model with none to mark as it is", () => {
    expect(codes(markWindowGroups(room()))).toEqual(["nothing-to-mark"]);
  });
});
