import {
  canExchange,
  exchange,
  exchangeSlotType,
  moveMember,
  placeTemplate,
  startSession,
} from "@space-model/authoring";
import { createEditor } from "@space-model/core";
import { describe, expect, it } from "vitest";
import { diningCatalog } from "../src/index.js";

describe("the dining catalog", () => {
  it("installs a table and a chair, each kept apart by no-overlap", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(diningCatalog).ok).toBe(true);
    for (const id of ["table@1", "chair@1"]) {
      const type = editor.model.types.get(id);
      expect(type?.envelope?.min, id).toBeDefined();
      expect(
        type?.behaviours?.map((b) => b.type),
        id,
      ).toEqual(["no-overlap"]);
    }
  });

  it("has its origins at the bottom centre of the envelopes", () => {
    for (const type of diningCatalog.types) {
      const { size, min = [0, 0, 0] } = type.envelope ?? { size: [0, 0, 0] };
      expect(min[1]).toBe(0);
      expect(min[0]).toBeCloseTo(-size[0] / 2, 9);
      expect(min[2]).toBeCloseTo(-size[2] / 2, 9);
    }
  });
});

describe.each(diningCatalog.templates ?? [])("template $id", (template) => {
  const seats = template.slots.filter((s) => s.id !== template.anchor);

  it("is anchored by a table, with seats in its other slots", () => {
    const anchor = template.slots.find((s) => s.id === template.anchor);
    expect(anchor?.categories).toEqual(["dining-table"]);
    expect(template.joinDistance).toBe(1);
    expect(seats.length).toBeGreaterThan(0);
  });

  it("puts every seat facing the table", () => {
    for (const { transform, id } of seats) {
      const yaw = transform.yaw ?? 0;
      const front = [Math.sin(yaw), Math.cos(yaw)];
      const dot =
        (front[0] ?? 0) * -transform.position[0] +
        (front[1] ?? 0) * -transform.position[2];
      expect(dot, id).toBeGreaterThan(0);
    }
  });

  it("places as a whole, without overlapping, with every slot filled", () => {
    const session = startSession(diningCatalog, [], { actor: "test" });
    const result = placeTemplate(session, template.id, {
      position: [0, 0, 0],
    });
    if (!result.ok) throw new Error(result.violations[0]?.message);
    const group = result.step.entity;
    const slots =
      result.session.editor.model.entities.get(group)?.components.slots;
    expect(Object.keys(slots ?? {})).toHaveLength(template.slots.length);
  });
});

describe("the articles", () => {
  it("are tables, chairs, benches and stools, each with an asset", () => {
    const kinds = new Set(
      diningCatalog.types.map((t) => t.categories?.[0] ?? "none"),
    );
    expect([...kinds].sort()).toEqual(["bench", "chair", "stool", "table"]);
  });

  it("lets any chair take a dining set's chair slot, but not a stool", () => {
    const placed = placeTemplate(
      startSession(diningCatalog, [], { actor: "test" }),
      "dining-set@1",
      { position: [0, 0, 0] },
    );
    if (!placed.ok) throw new Error("not placed");
    const editor = placed.session.editor;
    editor.dispatch({
      type: "RemoveFromGroup",
      group: "dining-set-1",
      member: "chair-6",
    });
    editor.dispatch({
      type: "CreateEntity",
      id: "stool",
      instanceOf: "stool-bar@1",
    });
    editor.dispatch({
      type: "CreateEntity",
      id: "modern",
      instanceOf: "chair-modern@1",
    });
    const add = (member: string) =>
      editor.dispatch({
        type: "AddToGroup",
        group: "dining-set-1",
        member,
        slot: "chair-6",
      });
    expect(add("stool")).toMatchObject({ ok: false });
    expect(add("modern")).toMatchObject({ ok: true });
  });
});

describe("the dining set template", () => {
  const template = diningCatalog.templates?.find(
    (t) => t.id === "dining-set@1",
  );
  const chairs = template?.slots.filter((s) => s.id !== "table") ?? [];

  it("anchors a table with a chair in each of six slots, leaving at 1 m", () => {
    expect(template).toMatchObject({
      label: "Dining set",
      anchor: "table",
      joinDistance: 1,
    });
    expect(template?.slots[0]).toMatchObject({ id: "table", fill: "table@1" });
    expect(chairs).toHaveLength(6);
    for (const slot of chairs) expect(slot.fill, slot.id).toBe("chair@1");
  });

  it("puts every chair facing the table", () => {
    for (const { transform, id } of chairs) {
      const yaw = transform.yaw ?? 0;
      // The chair's front (+z) turned by its yaw, as the core turns parts.
      const front = [Math.sin(yaw), Math.cos(yaw)];
      const towardsTable = [-transform.position[0], -transform.position[2]];
      const dot =
        (front[0] ?? 0) * (towardsTable[0] ?? 0) +
        (front[1] ?? 0) * (towardsTable[1] ?? 0);
      expect(dot, id).toBeGreaterThan(0);
    }
  });

  it("places as a whole, without overlapping, with every slot filled", () => {
    const session = startSession(diningCatalog, [], { actor: "test" });
    const result = placeTemplate(session, "dining-set@1", {
      position: [0, 0, 0],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const set = result.session.editor.model.entities.get("dining-set-1");
    expect(Object.keys(set?.components.slots ?? {})).toHaveLength(7);
    expect(result.step.label).toBe("Add Dining set 1");
  });

  it("lets a chair leave beyond 1 m of the table and come back", () => {
    const placed = placeTemplate(
      startSession(diningCatalog, [], { actor: "test" }),
      "dining-set@1",
      { position: [0, 0, 0] },
    );
    if (!placed.ok) throw new Error("not placed");
    // chair-6 is the slot at the +x end; the table ends at x = 0.9465.
    const away = moveMember(placed.session, "chair-6", {
      position: [1.9565, 0, 0],
    });
    expect(away.ok && away.step.label).toBe("Move chair-6 out of Dining set 1");
    if (!away.ok) return;
    const back = moveMember(away.session, "chair-6", {
      position: [1.5, 0, 0],
      yaw: -Math.PI / 2,
    });
    expect(back.ok && back.step.label).toBe("Move chair-6 to Dining set 1");
  });
});

describe("exchanging in a dining set", () => {
  it("exchanges all six chairs for modern ones as one step", () => {
    const placed = placeTemplate(
      startSession(diningCatalog, [], { actor: "test" }),
      "dining-set@1",
      { position: [0, 0, 0] },
    );
    if (!placed.ok) throw new Error("not placed");
    const result = exchangeSlotType(
      placed.session,
      "dining-set-1",
      "chair",
      "chair-modern@1",
    );
    expect(result.ok && result.step.label).toBe(
      "Exchange 6 articles in Dining set 1 for Modern chair",
    );
    if (!result.ok) return;
    const model = result.session.editor.model;
    const slots = model.entities.get("dining-set-1")?.components.slots ?? {};
    const types = Object.entries(slots).map(
      ([, id]) => model.entities.get(id)?.components.instanceOf,
    );
    expect(types.filter((t) => t === "chair-modern@1")).toHaveLength(6);
  });

  it("exchanges one chair of a set for another chair, never for a table or a bench", () => {
    const placed = placeTemplate(
      startSession(diningCatalog, [], { actor: "test" }),
      "dining-set@1",
      { position: [0, 0, 0] },
    );
    if (!placed.ok) throw new Error("not placed");
    const model = placed.session.editor.model;
    expect(canExchange(model, ["chair-1"], "chair-rounded@1")).toBe(true);
    expect(canExchange(model, ["chair-1"], "bench@1")).toBe(false);
    expect(canExchange(model, ["chair-1"], "table-glass@1")).toBe(false);
    expect(canExchange(model, ["table-1"], "table-glass@1")).toBe(true);
    const result = exchange(placed.session, ["chair-1"], "chair-rounded@1");
    expect(result.ok && result.step.label).toBe(
      "Exchange chair-1 for Rounded chair",
    );
  });

  it("refuses benches in the chair slots", () => {
    const placed = placeTemplate(
      startSession(diningCatalog, [], { actor: "test" }),
      "dining-set@1",
      { position: [0, 0, 0] },
    );
    if (!placed.ok) throw new Error("not placed");
    const result = exchangeSlotType(
      placed.session,
      "dining-set-1",
      "chair",
      "bench@1",
    );
    expect(result.ok).toBe(false);
  });
});
