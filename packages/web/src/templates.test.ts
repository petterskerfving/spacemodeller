import { anchorOf, placement, startSession } from "@space-model/authoring";
import { demoShelfCatalog } from "@space-model/storage";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  canReplace,
  DRAG_FLOOR_STEP,
  demoCatalog,
  demoSeed,
  dragAxis,
  furnitureIn,
  isAttachable,
  movesOnFloor,
  moveTarget,
  onEmptyFloor,
  placeOnFloorAt,
  replaceWith,
  type Session,
  shift,
  slotInfo,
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
    placeOnFloorAt(startDemoSession(), "dining-set@1", [0.304, 0, 3.006]),
  );
  const model = session.editor.model;
  const set = [...model.entities.keys()].find(
    (id) => model.entities.get(id)?.components.label === "Dining set 1",
  );
  if (!set) throw new Error("no set");
  const members = model.entities.get(set)?.components.members ?? [];
  const table = anchorOf(model, set);
  const chair = members.find((m) => m !== table);
  if (!table || !chair) throw new Error("no table or chair");
  return { session, set, table, chair };
}

describe("the demo's catalog", () => {
  it("has the shelf parts and the dining furniture", () => {
    const ids = demoCatalog().types.map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(["shelf@1", "table@1"]));
    const attachable = demoCatalog()
      .types.filter(isAttachable)
      .map((t) => t.id);
    expect(attachable).not.toContain("table@1");
    expect(attachable).toContain("shelf@1");
  });

  it("offers the installed templates as sets, then every article", () => {
    const items = furnitureIn(startDemoSession().editor.model);
    expect(items.filter((f) => f.kind === "set").map((f) => f.id)).toEqual([
      "dining-set@1",
      "dining-set-round@1",
      "dining-set-glass@1",
      "dining-set-benches@1",
      "lounge@1",
    ]);
    const articles = items.filter((f) => f.kind === "article");
    expect(articles.map((f) => f.id)).toEqual(
      expect.arrayContaining([
        "chair@1",
        "chair-rounded@1",
        "stool-bar@1",
        "sofa@1",
      ]),
    );
    expect(articles.map((f) => f.id)).not.toContain("shelf@1");
    const shelfOnly = startSession(demoShelfCatalog, demoSeed, {
      actor: "web",
    });
    expect(furnitureIn(shelfOnly.editor.model)).toEqual([]);
  });
});

describe("placeOnFloorAt", () => {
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
    const result = placeOnFloorAt(
      startDemoSession(),
      "dining-set@1",
      [0.3, 0, 0],
    );
    expect(result.ok).toBe(false);
  });

  it("places a single chair, joining a set whose empty slot it fits", () => {
    const { session, chair } = withSet();
    const at = placement(session.editor.model, chair);
    if (!at) throw new Error("not placed");
    const away = ok(shift(session, chair, [4, 0, 0]));
    const result = placeOnFloorAt(away, "chair-modern@1", at.position);
    expect(result.ok && result.step.label).toMatch(/^Add .* to Dining set 1$/);
  });

  it("can still be drawn where it is refused, from an empty floor", () => {
    expect(onEmptyFloor("dining-set@1", [0.3, 0, 0])).toHaveLength(7);
  });
});

describe("moving the articles of a template", () => {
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

  it("places a lounge and moves its armchair out of it, with no lounge code", () => {
    const placed = ok(
      placeOnFloorAt(startDemoSession(), "lounge@1", [4, 0, 3]),
    );
    const model = placed.editor.model;
    const armchair = [...model.entities.keys()].find(
      (id) => model.entities.get(id)?.components.instanceOf === "armchair@1",
    );
    if (!armchair) throw new Error("no armchair");
    expect(movesOnFloor(model, armchair)).toBe(true);
    const moved = ok(shift(placed, armchair, [3, 0, 0]));
    expect(moved.editor.history.undo).toMatch(/out of Lounge 1$/);
  });

  it("still nudges a shelf part as before", () => {
    const session = startDemoSession();
    expect(movesOnFloor(session.editor.model, "panel-left")).toBe(false);
  });
});

describe("replacing in the web view", () => {
  it("knows a chair's slot type and the chairs following it", () => {
    const { session, set, chair } = withSet();
    const info = slotInfo(session.editor.model, chair);
    expect(info?.group).toBe(set);
    expect(info?.slotType).toBe("chair");
    expect(info?.follows).toBe(true);
    expect(info?.members).toHaveLength(6);
  });

  it("offers any chair for a chair, and no table or bench", () => {
    const { session, chair } = withSet();
    const model = session.editor.model;
    expect(canReplace(model, chair, "chair-modern@1", true)).toBe(true);
    expect(canReplace(model, chair, "table-round@1", false)).toBe(false);
    expect(canReplace(model, chair, "bench@1", true)).toBe(false);
  });

  it("replaces all chairs of the set, or one, turning its flag off", () => {
    const { session, chair } = withSet();
    const all = ok(replaceWith(session, chair, "chair-cushion@1", true));
    const model = all.editor.model;
    const chairs =
      slotInfo(
        model,
        [...model.entities.keys()].find(
          (id) =>
            model.entities.get(id)?.components.instanceOf === "chair-cushion@1",
        ) ?? "",
      )?.members ?? [];
    expect(chairs).toHaveLength(6);
    const one = ok(replaceWith(all, chairs[0] ?? "", "chair-rounded@1", false));
    const swapped = [...one.editor.model.entities.keys()].find(
      (id) =>
        one.editor.model.entities.get(id)?.components.instanceOf ===
        "chair-rounded@1",
    );
    expect(slotInfo(one.editor.model, swapped ?? "")?.follows).toBe(false);
  });
});
