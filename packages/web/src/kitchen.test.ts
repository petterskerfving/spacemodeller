import {
  type ActionResult,
  type Session,
  startSession,
} from "@space-model/authoring";
import { worldTransform } from "@space-model/core";
import { kitchenCatalog } from "@space-model/kitchen";
import {
  addSpace,
  addWall,
  domainModules,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import {
  dragAxis,
  isRunPart,
  movesOnFloor,
  placeOnFloorAt,
  runOf,
  shift,
} from "./session.js";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** A room whose wall w1 is z = -2, facing +z: its junction runs along +x. */
function kitchen(): Session {
  let n = 0;
  let s = startSession(kitchenCatalog, [], {
    actor: "test",
    modules: domainModules,
    newId: () => `k${++n}`,
  });
  s = done(addSpace(s, { id: "room" }));
  return done(
    addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
  );
}

const x = (s: Session, id: string) =>
  Number(worldTransform(s.editor.model, id).position[0].toFixed(6));

describe("kitchen sections in the web view", () => {
  it("are placed against the nearest wall, not where the pointer is", () => {
    const s = done(placeOnFloorAt(kitchen(), "stove@1", [1, 0, -1]));
    const at = worldTransform(s.editor.model, "k1");
    expect(at.position[0]).toBeCloseTo(1, 6);
    expect(at.position[2]).toBeCloseTo(-1.55, 6);
    expect(isRunPart(s.editor.model, "k1")).toBe(true);
  });

  it("are not placed far from any wall", () => {
    expect(placeOnFloorAt(kitchen(), "stove@1", [1, 0, 3]).ok).toBe(false);
  });

  it("drag along the floor, one alone or the whole row, along the wall only", () => {
    let s = done(placeOnFloorAt(kitchen(), "base-cabinet@1", [0, 0, -1.5]));
    s = done(placeOnFloorAt(s, "sink-cabinet@1", [0.9, 0, -1.5]));
    s = done(placeOnFloorAt(s, "stove@1", [1.7, 0, -1.5]));
    const model = s.editor.model;
    expect(runOf(model, "k1")).toEqual(["k1", "k2", "k3"]);
    expect(movesOnFloor(model, "k2")).toBe(true);
    expect(dragAxis(model, "k2")).toEqual({ along: "floor", step: 0.01 });

    // The whole row moves 0.5 m along the wall; the 1 m into the room is left out.
    const row = done(shift(s, "k2", [0.5, 0, 1], true));
    expect(["k1", "k2", "k3"].map((id) => x(row, id))).toEqual([
      0.5, 1.36, 2.22,
    ]);

    // The end part leaves its row; the middle one does not move alone.
    const alone = done(shift(s, "k3", [2, 0, 0]));
    expect(runOf(alone.editor.model, "k1")).toEqual(["k1", "k2"]);
    expect(x(alone, "k3")).toBe(3.72);
    expect(shift(s, "k2", [2, 0, 0]).ok).toBe(false);
  });
});
