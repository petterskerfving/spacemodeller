// Rooms connected through doors, as the web view draws and tells them (see "Connecting
// rooms through doors" in the spec).

import {
  type ActionResult,
  type Session,
  startSession,
} from "@space-model/authoring";
import {
  addOpening,
  addSpace,
  addWall,
  architectureCatalog,
  connectDoors,
  domainModules,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import { openingSummary, parts, storeyWarnings } from "../src/scene.js";
import { pushWall } from "../src/session.js";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** A room's corner at `at`: `<id>-w1` is x = 0, `<id>-w2` is z = 0 with a door in it. */
function corner(
  s: Session,
  id: string,
  at: [number, number, number],
  door: string,
) {
  s = done(addSpace(s, { id, at }));
  s = done(
    addWall(s, { space: id, id: `${id}-w1`, through: [0, 0], facing: [1, 0] }),
  );
  s = done(
    addWall(s, {
      space: id,
      id: `${id}-w2`,
      through: [0, 0],
      facing: [0, 1],
      meets: `${id}-w1`,
    }),
  );
  return done(
    addOpening(s, {
      wall: `${id}-w2`,
      id: door,
      along: 1,
      kind: { door: "door@1" },
    }),
  );
}

function connected(): Session {
  let s = startSession(architectureCatalog, [], {
    actor: "test",
    modules: [...domainModules],
  });
  s = corner(s, "living", [0, 0, 0], "d1");
  s = corner(s, "hall", [10, 0, 10], "d2");
  return done(connectDoors(s, { doors: ["d1", "d2"] }));
}

describe("a matched door in the view", () => {
  it("is drawn once, stretched across the wall by its first side", () => {
    const drawn = parts(connected().editor.model);
    const first = drawn.find((p) => p.id === "d1");
    const second = drawn.find((p) => p.id === "d2");
    expect(first?.stretch).toBe(0.1);
    expect(first?.drawnByOtherSide).toBeUndefined();
    expect(second?.drawnByOtherSide).toBe(true);
    expect(second?.stretch).toBeUndefined();
  });

  it("tells its other side when selected", () => {
    expect(openingSummary(connected().editor.model, "d1")).toContain(
      "It is one door with d2 in hall, through a wall 0.1 m thick.",
    );
  });
});

describe("a storey's warnings in the view", () => {
  it("are none once rooms are connected", () => {
    expect(storeyWarnings(connected().editor.model)).toEqual([]);
  });

  it("tell a matched door pulled apart by a wall, with its sides to select", () => {
    const s = done(pushWall(connected(), "living-w2", -0.05));
    expect(storeyWarnings(s.editor.model)).toEqual([
      {
        key: "drift/d1~d2",
        text: "The two sides of door d1 and d2 are 5 cm out; move a wall so they face each other again.",
        entities: ["d1", "d2"],
      },
    ]);
  });
});
