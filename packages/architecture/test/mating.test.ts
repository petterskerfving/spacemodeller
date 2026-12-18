// Doors and windows mate their walls (decided with the owner 18 Dec 2026): placed,
// moved and deleted by the three intents, as any part. See "Doors and windows" in the
// spec.

import {
  type ActionResult,
  place,
  remove,
  type Session,
  startSession,
  transform,
} from "@space-model/authoring";
import { incomplete, worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  addOpening,
  addSpace,
  addWall,
  architectureCatalog,
  architectureModule,
  DEFAULT_WINDOW,
  moveOpening,
  OPENING,
  openingComponentOf,
  openingOf,
  openingSize,
  windowGroupOf,
  windowsIn,
} from "../src/index.js";

function done(result: ActionResult): Session {
  if (!result.ok) {
    throw new Error(result.violations.map((v) => v.message).join("; "));
  }
  return result.session;
}

const codes = (result: ActionResult) =>
  result.ok ? [] : result.violations.map((v) => v.code);

/**
 * A closed room 4 m by 3 m: w1 is x = 0, w2 is z = 0 (its junction runs along +x from the
 * origin, so `along` is x), w3 is x = 4 and w4 is z = 3, all facing in.
 */
function room(): Session {
  let n = 0;
  let s = startSession(architectureCatalog, [], {
    actor: "test",
    modules: [architectureModule],
    newId: () => `e${++n}`,
  });
  s = done(addSpace(s, { id: "living" }));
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

/** The pointer's ray from inside the room at height 1.5 m towards w2 (z = 0), at x. */
const atW2 = (x: number, y = 1.5) => ({
  origin: [x, y, 2] as [number, number, number],
  direction: [0, 0, -1] as [number, number, number],
});

describe("placing a door or a window", () => {
  it("places a door aimed at its wall above the floor, onto the wall's foot", () => {
    // The ray meets w2 (z = 0) 1.5 m up and 2 m along; the door's bottom mates the line
    // along the floor, so it goes to the foot of the wall below, its middle 2 m along.
    const r = place(room(), "door@2", {
      aim: { origin: [2, 1.5, 1.5], direction: [0, 0, -1] },
      step: 0.01,
    });
    expect(r.ok).toBe(true);
    const m = r.ok ? r.session.editor.model : room().editor.model;
    const id = r.ok ? r.step.entity : "";
    expect(openingOf(m, id)).toMatchObject({ plane: "w2", sill: 0 });
    expect(openingOf(m, id)?.along).toBeCloseTo(2, 9);
    expect(worldTransform(m, id).position[1]).toBeCloseTo(0, 9);
  });

  it("puts a door on the wall nearest where it is asked, on the floor, mated with the junction", () => {
    const s = done(place(room(), "door@2", { at: [1.5, 0, 0.4] }));
    const m = s.editor.model;
    const door = "e1";
    expect(openingOf(m, door)).toEqual({ plane: "w2", along: 1.5, sill: 0 });
    expect(m.entities.get(door)?.components.mates?.[0]?.other).toEqual({
      entity: "w2~living-floor",
      connector: "junction",
    });
    const at = worldTransform(m, door);
    expect(at?.position[0]).toBeCloseTo(1.5);
    expect(at?.position[1]).toBeCloseTo(0);
    expect(at?.position[2]).toBeCloseTo(0);
    expect(incomplete(m).filter((g) => g.entity === door)).toEqual([]);
  });

  it("puts a window where the pointer meets the wall, at its group's sill, in the group made with it", () => {
    const s = done(place(room(), "window@1", { aim: atW2(2) }));
    const m = s.editor.model;
    expect(openingOf(m, "e1")).toEqual({
      plane: "w2",
      along: 2,
      sill: DEFAULT_WINDOW.sill,
    });
    expect(windowGroupOf(m, "living-windows")).toEqual(DEFAULT_WINDOW);
    expect(windowsIn(m, "living-windows")).toEqual(["e1"]);
    expect(openingSize(m, "e1")).toEqual(DEFAULT_WINDOW);
    // Whatever the pointer's height: the second joins the same group at its sill.
    const t = done(place(s, "window@1", { aim: atW2(0.6, 2.4) }));
    expect(openingOf(t.editor.model, "e2")?.sill).toBe(DEFAULT_WINDOW.sill);
    expect(windowsIn(t.editor.model, "living-windows")).toEqual(["e1", "e2"]);
  });

  it("is one step, undone as one", () => {
    const s = done(place(room(), "window@1", { aim: atW2(2) }));
    expect(s.steps.at(-1)?.label).toMatch(/^Add Window/);
  });
});

describe("moving a door or a window", () => {
  it("slides a door along its wall by the transform intent", () => {
    const s = done(
      addOpening(room(), {
        wall: "w2",
        id: "d1",
        along: 1,
        kind: { door: "door@2" },
      }),
    );
    const t = done(transform(s, "d1", { by: [1.2, 0, 0] }));
    expect(openingOf(t.editor.model, "d1")).toEqual({
      plane: "w2",
      along: 2.2,
      sill: 0,
    });
  });

  it("slides a door past under a window set high enough, but not through a low one", () => {
    let s = done(
      addOpening(room(), {
        wall: "w2",
        id: "d1",
        along: 0.6,
        kind: { door: "door@2" },
      }),
    );
    s = done(
      addOpening(s, {
        wall: "w2",
        id: "high",
        along: 2,
        kind: { window: true },
        alone: true,
        sill: 2.1,
      }),
    );
    const past = done(moveOpening(s, { opening: "d1", along: 2 }));
    expect(openingOf(past.editor.model, "d1")?.along).toBe(2);
    const low = done(moveOpening(s, { opening: "high", sill: 1.5 }));
    expect(codes(moveOpening(low, { opening: "d1", along: 2 }))).toContain(
      "openings-overlap",
    );
  });

  it("takes a window moved up or down out of its group, keeping the group's size, its wall its parent", () => {
    const s = done(place(room(), "window@1", { aim: atW2(2) }));
    const t = done(transform(s, "e1", { by: [0, 0.3, 0] }));
    const m = t.editor.model;
    expect(openingOf(m, "e1")?.sill).toBeCloseTo(DEFAULT_WINDOW.sill + 0.3);
    expect(m.entities.get("e1")?.components.parent).toBe("w2");
    expect(openingComponentOf(m, "e1")).toEqual({
      width: DEFAULT_WINDOW.width,
      height: DEFAULT_WINDOW.height,
    });
    expect(windowsIn(m, "living-windows")).toEqual([]);
  });

  it("keeps a window slid along its wall in its group", () => {
    const s = done(place(room(), "window@1", { aim: atW2(2) }));
    const t = done(transform(s, "e1", { by: [-0.5, 0, 0] }));
    expect(openingOf(t.editor.model, "e1")?.along).toBeCloseTo(1.5);
    expect(windowsIn(t.editor.model, "living-windows")).toEqual(["e1"]);
  });

  it("moves a window group up, its windows' mates with it", () => {
    let s = done(place(room(), "window@1", { aim: atW2(1) }));
    s = done(place(s, "window@1", { aim: atW2(3) }));
    const t = done(
      moveOpening(s, { opening: "living-windows", sill: 1, by: 0.2 }),
    );
    const m = t.editor.model;
    expect(windowGroupOf(m, "living-windows")?.sill).toBe(1);
    expect(openingOf(m, "e1")).toMatchObject({ along: 1.2, sill: 1 });
    expect(openingOf(m, "e2")).toMatchObject({ along: 3.2, sill: 1 });
    expect(windowsIn(m, "living-windows")).toEqual(["e1", "e2"]);
  });
});

describe("deleting a door or a window", () => {
  it("takes it out of its wall by the delete intent", () => {
    const s = done(
      addOpening(room(), {
        wall: "w2",
        id: "d1",
        along: 1,
        kind: { door: "door@2" },
      }),
    );
    const result = remove(s, "d1");
    if (!result.ok) throw new Error("not removed");
    const m = result.session.editor.model;
    expect(m.entities.has("d1")).toBe(false);
    expect(m.entities.get("w2~living-floor")?.components.mates ?? []).toEqual(
      [],
    );
  });
});

describe("an opening made before openings mated their walls", () => {
  /** A door and a window as models made before 18 Dec 2026 hold them: by their own place. */
  function old(): Session {
    const s = room();
    for (const command of [
      {
        type: "CreateEntity" as const,
        id: "d1",
        parent: "w2",
        instanceOf: "door@1",
        ext: { [OPENING]: { plane: "w2", along: 1 } },
      },
      {
        type: "CreateEntity" as const,
        id: "win1",
        parent: "w3",
        ext: {
          [OPENING]: { plane: "w3", along: 1.5, ...DEFAULT_WINDOW, sill: 1 },
        },
      },
    ]) {
      const r = s.editor.dispatch(command);
      if (!r.ok) throw new Error(r.violations.map((v) => v.message).join("; "));
    }
    return s;
  }

  it("is where its own place says", () => {
    const m = old().editor.model;
    expect(openingOf(m, "d1")).toEqual({ plane: "w2", along: 1, sill: 0 });
    expect(worldTransform(m, "d1")?.position[0]).toBeCloseTo(1);
    expect(openingOf(m, "win1")).toEqual({ plane: "w3", along: 1.5, sill: 1 });
    // Not incomplete: it is where it always was.
    expect(incomplete(m)).toEqual([]);
  });

  it("is mated where it is when next moved, holding its place no longer", () => {
    const s = done(transform(old(), "d1", { by: [0.5, 0, 0] }));
    const m = s.editor.model;
    expect(openingOf(m, "d1")).toEqual({ plane: "w2", along: 1.5, sill: 0 });
    expect(openingComponentOf(m, "d1")).toEqual({});
    expect(m.entities.get("d1")?.components.mates?.[0]?.other.connector).toBe(
      "junction",
    );
    expect(incomplete(m)).toEqual([]);
    const t = done(moveOpening(s, { opening: "win1", by: -0.5 }));
    expect(openingOf(t.editor.model, "win1")).toEqual({
      plane: "w3",
      along: 1,
      sill: 1,
    });
    expect(openingComponentOf(t.editor.model, "win1")).toEqual({
      width: DEFAULT_WINDOW.width,
      height: DEFAULT_WINDOW.height,
    });
  });
});
