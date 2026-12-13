import { placement, startSession } from "@space-model/authoring";
import { tableOf } from "@space-model/dining";
import { demoShelfCatalog } from "@space-model/storage";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  attachableTypes,
  DRAG_FLOOR_STEP,
  demoCatalog,
  demoSeed,
  diningSets,
  dragAxis,
  movesOnFloor,
  moveTarget,
  placeSetAt,
  type Session,
  setOnEmptyFloor,
  shift,
  startDemoSession,
} from "./session.js";

function ok(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** The demo with a dining set placed 3 m in front of the bookcase. */
function withSet() {
  const session = ok(
    placeSetAt(startDemoSession(), "dining-set@1", [0.304, 0, 3.006]),
  );
  const model = session.editor.model;
  const set = [...model.entities.keys()].find(
    (id) => model.entities.get(id)?.components.label === "Dining set 1",
  );
  if (!set) throw new Error("no set");
  const members = model.entities.get(set)?.components.members ?? [];
  const table = tableOf(model, set);
  const chair = members.find((m) => m !== table);
  if (!table || !chair) throw new Error("no table or chair");
  return { session, set, table, chair };
}

describe("the demo's catalog", () => {
  it("has the shelf parts and the dining furniture", () => {
    const ids = demoCatalog.types.map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(["shelf@1", "table@1"]));
    expect(attachableTypes).not.toContain("table@1");
    expect(attachableTypes).toContain("shelf@1");
  });

  it("offers a dining set only where the model has its types", () => {
    expect(diningSets(startDemoSession().editor.model)).toEqual([
      { id: "dining-set@1", label: "Dining set" },
    ]);
    const shelfOnly = startSession(demoShelfCatalog, demoSeed, {
      actor: "web",
    });
    expect(diningSets(shelfOnly.editor.model)).toEqual([]);
  });
});

describe("placeSetAt", () => {
  it("places the set on the floor at whole floor steps, facing +z", () => {
    const { session, set } = withSet();
    const at = placement(session.editor.model, set);
    expect(at?.position[0]).toBeCloseTo(0.3, 9);
    expect(at?.position[1]).toBe(0);
    expect(at?.position[2]).toBeCloseTo(3.01, 9);
    expect(at?.yaw ?? 0).toBe(0);
    expect(session.editor.history.undo).toBe("Add Dining set 1");
  });

  it("is refused where it would overlap the bookcase", () => {
    const result = placeSetAt(startDemoSession(), "dining-set@1", [0.3, 0, 0]);
    expect(result.ok).toBe(false);
  });

  it("can still be drawn where it is refused, from an empty floor", () => {
    expect(setOnEmptyFloor("dining-set@1", [0.3, 0, 0])).toHaveLength(7);
  });
});

describe("moving dining parts", () => {
  it("drags a chair along the floor, and a table moves its set", () => {
    const { session, set, table, chair } = withSet();
    const model = session.editor.model;
    expect(movesOnFloor(model, chair)).toBe(true);
    expect(dragAxis(model, chair)).toEqual({
      along: "floor",
      step: DRAG_FLOOR_STEP,
    });
    expect(moveTarget(model, table)).toBe(set);
    expect(moveTarget(model, chair)).toBe(chair);
  });

  it("keeps a chair moved a little in its set, with its facing", () => {
    const { session, set, chair } = withSet();
    const before = placement(session.editor.model, chair);
    const moved = ok(shift(session, chair, [0, 0, 0.1]));
    const model = moved.editor.model;
    expect(model.entities.get(chair)?.components.parent).toBe(set);
    const after = placement(model, chair);
    expect(after?.position[2]).toBeCloseTo((before?.position[2] ?? 0) + 0.1, 9);
    expect(after?.yaw).toBeCloseTo(before?.yaw ?? 0, 9);
  });

  it("takes a chair dragged far away out of its set", () => {
    const { session, set, chair } = withSet();
    const moved = ok(shift(session, chair, [3, 0, 0]));
    const model = moved.editor.model;
    expect(model.entities.get(chair)?.components.parent).toBeUndefined();
    expect(model.entities.get(set)?.components.members).not.toContain(chair);
    expect(moved.editor.history.undo).toMatch(/out of Dining set 1$/);
  });

  it("still nudges a shelf part as before", () => {
    const session = startDemoSession();
    expect(movesOnFloor(session.editor.model, "panel-left")).toBe(false);
  });
});
