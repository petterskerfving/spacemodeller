import {
  type ActionResult,
  type Session,
  startSession,
  undo,
} from "@space-model/authoring";
import { type Transform, worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  diningCatalog,
  dragTarget,
  footprintDistance,
  moveChair,
  placeDiningSet,
  setOf,
} from "../src/index.js";

// Without a source of ids the session numbers them: the set is dining-set-1, its table
// table-1 and its chairs chair-1 to chair-6, in the order of the table's spots: two on
// the +z side, two on the -z side, one at the -x end and one at the +x end.

function ok(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

function codes(result: ActionResult): string[] {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.violations.map((v) => v.code);
}

const start = () => startSession(diningCatalog, [], { actor: "test" });

/** A session with one dining set at `transform`. */
function withSet(transform: Transform = { position: [0, 0, 0] }): Session {
  return ok(placeDiningSet(start(), "dining-set@1", transform));
}

function expectAt(session: Session, id: string, world: Transform) {
  const at = worldTransform(session.editor.model, id);
  at.position.forEach((c, k) => {
    expect(c, `${id} position[${k}]`).toBeCloseTo(world.position[k] ?? 0, 9);
  });
  expect(at.yaw).toBeCloseTo(world.yaw ?? 0, 9);
}

describe("placeDiningSet", () => {
  it("adds the group, the table and six chairs as siblings, in one step", () => {
    const result = placeDiningSet(start(), "dining-set@1", {
      position: [3, 0, 2],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const model = result.session.editor.model;
    const parts = ["table-1", ...[1, 2, 3, 4, 5, 6].map((n) => `chair-${n}`)];
    expect(result.step).toMatchObject({
      label: "Add Dining set 1",
      entity: "dining-set-1",
      created: ["dining-set-1", ...parts],
    });
    expect(model.entities.get("dining-set-1")?.components.members).toEqual(
      parts,
    );
    for (const id of parts)
      expect(model.entities.get(id)?.components.parent, id).toBe(
        "dining-set-1",
      );
    expectAt(result.session, "table-1", { position: [3, 0, 2], yaw: 0 });
    // The chair at the +x end, turned to face the table.
    expectAt(result.session, "chair-6", {
      position: [3 + 1.1715, 0, 2],
      yaw: -Math.PI / 2,
    });
    expect(undo(result.session).editor.model.entities.size).toBe(0);
  });

  it("refuses an unknown set, and a set that would overlap another", () => {
    expect(
      codes(placeDiningSet(start(), "sofa-set@1", { position: [0, 0, 0] })),
    ).toEqual(["unknown-set"]);
    const s = withSet();
    const result = placeDiningSet(s, "dining-set@1", { position: [1, 0, 0] });
    expect(codes(result)).toContain("parts-overlap");
    expect(s.steps).toHaveLength(1);
  });
});

describe("moveChair", () => {
  it("keeps a chair moved near its table in the set, relative to the set", () => {
    // The set turned a quarter, so relative and world transforms differ.
    const s = withSet({ position: [5, 0, 5], yaw: Math.PI / 2 });
    // 0.87 m from the turned table's footprint, clear of the other chairs.
    const target: Transform = { position: [6.3, 0, 6.3], yaw: 0.3 };
    const result = moveChair(s, "chair-6", target);
    const after = ok(result);
    expect(result.ok && result.step.label).toBe("Move chair-6");
    expect(setOf(after.editor.model, "chair-6")).toBe("dining-set-1");
    expectAt(after, "chair-6", target);
    // Moving the set takes the chair along.
    expect(after.editor.model.entities.get("chair-6")?.components.parent).toBe(
      "dining-set-1",
    );
  });

  it("measures the leave distance from the table's footprint", () => {
    const s = withSet();
    const model = s.editor.model;
    expect(footprintDistance(model, "table-1", [0.3, 0, 0.2])).toBe(0);
    expect(footprintDistance(model, "table-1", [0.9465 + 1, 0, 0])).toBeCloseTo(
      1,
      9,
    );
    // Past a corner, the distance is to the corner.
    expect(
      footprintDistance(model, "table-1", [0.9465 + 0.3, 0, 0.5035 + 0.4]),
    ).toBeCloseTo(0.5, 9);
  });

  it("lets a chair leave at more than 1 m from the table, standing free where dropped", () => {
    const s = withSet();
    // Exactly 1 m from the table's end still counts as near.
    const near = ok(moveChair(s, "chair-6", { position: [1.9465, 0, 0] }));
    expect(setOf(near.editor.model, "chair-6")).toBe("dining-set-1");

    const target: Transform = { position: [1.9565, 0, 0], yaw: 1 };
    const result = moveChair(s, "chair-6", target);
    const away = ok(result);
    expect(result.ok && result.step.label).toBe(
      "Move chair-6 out of Dining set 1",
    );
    const model = away.editor.model;
    expect(model.entities.get("chair-6")?.components.parent).toBeUndefined();
    expect(
      model.entities.get("dining-set-1")?.components.members,
    ).not.toContain("chair-6");
    expectAt(away, "chair-6", target);
    expect(undo(away).editor.model).toEqual(s.editor.model);
  });

  it("moves a free chair, and lets it join a table it is dropped near", () => {
    const s = ok(moveChair(withSet(), "chair-6", { position: [4, 0, 0] }));
    const free = ok(moveChair(s, "chair-6", { position: [5, 0, 0] }));
    expect(setOf(free.editor.model, "chair-6")).toBeUndefined();
    expectAt(free, "chair-6", { position: [5, 0, 0], yaw: 0 });

    const result = moveChair(free, "chair-6", {
      position: [1.5, 0, 0],
      yaw: -1.5,
    });
    const back = ok(result);
    expect(result.ok && result.step.label).toBe("Move chair-6 to Dining set 1");
    expect(setOf(back.editor.model, "chair-6")).toBe("dining-set-1");
    expect(
      back.editor.model.entities.get("dining-set-1")?.components.members,
    ).toContain("chair-6");
    expectAt(back, "chair-6", { position: [1.5, 0, 0], yaw: -1.5 });
  });

  it("moves a chair from one set straight to another table", () => {
    const one = withSet();
    const two = ok(
      placeDiningSet(one, "dining-set@1", { position: [6, 0, 0] }),
    );
    // The second set's -x end chair (chair-11) stands at x = 4.83; drop one beside it.
    const result = moveChair(two, "chair-6", { position: [4.6, 0, 1.2] });
    const moved = ok(result);
    expect(result.ok && result.step.label).toBe("Move chair-6 to Dining set 2");
    expect(setOf(moved.editor.model, "chair-6")).toBe("dining-set-2");
    expect(
      moved.editor.model.entities.get("dining-set-1")?.components.members,
    ).not.toContain("chair-6");
  });

  it("refuses a chair dropped onto the table, and anything that is not a chair", () => {
    const s = withSet();
    expect(codes(moveChair(s, "chair-6", { position: [0.5, 0, 0] }))).toEqual([
      "parts-overlap",
    ]);
    expect(codes(moveChair(s, "table-1", { position: [9, 0, 0] }))).toEqual([
      "not-a-chair",
    ]);
    expect(codes(moveChair(s, "ghost", { position: [9, 0, 0] }))).toEqual([
      "unknown-entity",
    ]);
  });
});

describe("dragTarget", () => {
  it("moves the set when the table is dragged, and a chair on its own", () => {
    const s = withSet();
    const model = s.editor.model;
    expect(dragTarget(model, "table-1")).toBe("dining-set-1");
    expect(dragTarget(model, "chair-1")).toBe("chair-1");
    expect(dragTarget(model, "dining-set-1")).toBe("dining-set-1");
  });

  it("moves a table that is in no set by itself", () => {
    const s = start();
    s.editor.dispatch({
      type: "CreateEntity",
      id: "lone",
      instanceOf: "table@1",
      transform: { position: [0, 0, 0] },
    });
    expect(dragTarget(s.editor.model, "lone")).toBe("lone");
  });
});
