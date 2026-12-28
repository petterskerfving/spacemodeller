import { exchange, type Session } from "@space-model/authoring";
import {
  addSelects,
  clickSelects,
  deleteNotOffered,
  levelUp,
  selectionPath,
} from "@space-model/interaction";
import { describe, expect, it } from "vitest";
import {
  bookcaseSeed,
  placeOnFloorAt,
  startDemoSession,
} from "../src/session.js";

/** A dining set placed at `x` on the floor, and its table and two of its chairs. */
function diningSet(s: Session = startDemoSession({ seed: [] }), x = 0) {
  const placed = placeOnFloorAt(s, "dining-set@5", [x, 0, 0]);
  if (!placed.ok) throw new Error("not placed");
  const set = placed.step.entity;
  const slots =
    placed.session.editor.model.entities.get(set)?.components.slots ?? {};
  return {
    s: placed.session,
    set,
    table: slots.table as string,
    chair: slots["chair-1"] as string,
    other: slots["chair-2"] as string,
  };
}

describe("selecting a group first, then drilling down", () => {
  it("goes from the set to its chairs to the chair, and the table straight under the set", () => {
    const { s, set, table, chair } = diningSet();
    const model = s.editor.model;
    expect(selectionPath(model, chair)).toEqual([set, `${set}.chair`, chair]);
    expect(selectionPath(model, table)).toEqual([set, table]);
    expect(clickSelects(model, undefined, chair)).toBe(set);
    expect(clickSelects(model, set, chair)).toBe(`${set}.chair`);
    expect(clickSelects(model, `${set}.chair`, chair)).toBe(chair);
    // At the bottom, a click keeps the chair.
    expect(clickSelects(model, chair, chair)).toBe(chair);
  });

  it("stays at the level for another part of the same set, and starts over in another set", () => {
    const first = diningSet();
    const { s, set: second, chair: theirs } = diningSet(first.s, 6);
    const model = s.editor.model;
    const { set, table, chair, other } = first;
    expect(clickSelects(model, chair, other)).toBe(other);
    expect(clickSelects(model, chair, table)).toBe(table);
    expect(clickSelects(model, `${set}.chair`, table)).toBe(table);
    expect(clickSelects(model, chair, theirs)).toBe(second);
  });

  it("goes up a level with Esc, and lets go at the top", () => {
    const { s, set, chair } = diningSet();
    const model = s.editor.model;
    expect(levelUp(model, chair)).toBe(`${set}.chair`);
    expect(levelUp(model, `${set}.chair`)).toBe(set);
    expect(levelUp(model, set)).toBeUndefined();
  });

  it("adds at the depth of the selection with Shift or ⌘", () => {
    const { s, set, table, chair, other } = diningSet();
    const model = s.editor.model;
    expect(addSelects(model, undefined, chair)).toBe(set);
    expect(addSelects(model, chair, other)).toBe(other);
    expect(addSelects(model, chair, table)).toBe(table);
    expect(addSelects(model, set, chair)).toBe(set);
  });

  it("drills through a set nested in another", () => {
    const placed = placeOnFloorAt(
      startDemoSession({ seed: [] }),
      "living-dining@1",
      [0, 0, 0],
    );
    if (!placed.ok) throw new Error("not placed");
    const model = placed.session.editor.model;
    const outer = placed.step.entity;
    const dining = model.entities.get(outer)?.components.slots?.dining ?? "";
    const chair =
      model.entities.get(dining)?.components.slots?.["chair-1"] ?? "";
    expect(selectionPath(model, chair)).toEqual([
      outer,
      dining,
      `${dining}.chair`,
      chair,
    ]);
    expect(clickSelects(model, outer, chair)).toBe(dining);
  });

  it("skips a slot group holding only one article, and a separated chair is under the set", () => {
    const { s, set, chair } = diningSet();
    const r = exchange(s, [chair], "chair-rounded@2");
    if (!r.ok) throw new Error("not exchanged");
    const model = r.session.editor.model;
    const rounded =
      model.entities.get(set)?.components.slots?.["chair-1"] ?? "";
    expect(selectionPath(model, rounded)).toEqual([set, rounded]);
  });

  it("selects an assembly first, then its part", () => {
    const model = startDemoSession({ seed: bookcaseSeed }).editor.model;
    const unit = model.entities.get("panel-left")?.components.parent ?? "";
    expect(selectionPath(model, "panel-left")).toEqual([unit, "panel-left"]);
    expect(clickSelects(model, undefined, "panel-left")).toBe(unit);
    expect(clickSelects(model, unit, "panel-left")).toBe("panel-left");
  });
});

describe("what Delete is offered for", () => {
  it("is offered for a dining set, and not for a group placed from no template", () => {
    const { s, set, table, chair } = diningSet();
    const model = s.editor.model;
    expect(deleteNotOffered(model, [chair])).toBe(false);
    expect(deleteNotOffered(model, [chair, table])).toBe(false);
    expect(deleteNotOffered(model, [set])).toBe(false);
    const editor = s.editor.fork();
    expect(editor.dispatch({ type: "CreateEntity", id: "bunch" }).ok).toBe(
      true,
    );
    expect(
      editor.dispatch({ type: "AddToGroup", group: "bunch", member: chair }).ok,
    ).toBe(true);
    expect(deleteNotOffered(editor.model, ["bunch"])).toBe(true);
    expect(deleteNotOffered(editor.model, [chair, "bunch"])).toBe(true);
  });
});
