import { readFileSync } from "node:fs";
import {
  canExchange,
  exchange,
  exchangeSlotType,
  exchangesFor,
  missingFrom,
  moveMember,
  placeTemplate,
  startSession,
} from "@space-model/authoring";
import {
  type Catalog,
  createEditor,
  parseCatalog,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import { diningCatalog } from "../src/index.js";

// The third versions of the dining sets have a plant from the accessories catalog on the
// table (see "Mating slots" in the spec), so the dining catalog installs with it, as the
// clients install all catalogs together. Read from its file: the accessories package
// depends on this one in its tests, and a dependency back would make a loop.
const accessories = parseCatalog(
  JSON.parse(
    readFileSync(
      new URL("../../accessories/catalogs/accessories.json", import.meta.url),
      "utf8",
    ),
  ),
  "accessories",
);
const withPlants: Catalog = {
  ...diningCatalog,
  connectorKinds: {
    ...accessories.connectorKinds,
    ...diningCatalog.connectorKinds,
  },
  types: [...diningCatalog.types, ...accessories.types],
};

describe("the dining catalog", () => {
  it("installs a table and a chair, each kept apart by no-overlap", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(withPlants).ok).toBe(true);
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

describe("the tops of the tables", () => {
  // The tables' second versions: the first stay as first published, without a top.
  const tables = diningCatalog.types.filter(
    (t) => t.categories?.includes("table") && t.id.endsWith("@2"),
  );
  const topOf = (id: string) =>
    diningCatalog.types
      .find((t) => t.id === id)
      ?.connectors?.find((c) => c.name === "top");

  it("gives every table a level top at the top of its envelope", () => {
    expect(tables.map((t) => t.id)).toHaveLength(6);
    for (const table of tables) {
      const top = topOf(table.id);
      expect(top?.kind, table.id).toBe("top-surface");
      expect(top?.frame.position, table.id).toEqual([
        0,
        table.envelope?.size[1],
        0,
      ]);
      expect(top?.surface?.direction).toEqual([1, 0, 0]);
      expect(top?.surface?.up).toEqual([0, 0, 1]);
    }
  });

  it("covers a rectangular table's whole top", () => {
    for (const table of tables) {
      if (table.id === "table-round@2") continue;
      const { size, min = [0, 0, 0] } = table.envelope ?? { size: [0, 0, 0] };
      const surface = topOf(table.id)?.surface;
      expect(surface?.ends, table.id).toEqual([min[0], min[0] + size[0]]);
      expect(surface?.upEnds, table.id).toEqual([min[2], min[2] + size[2]]);
    }
  });

  it("keeps the round table's top within its oval", () => {
    const table = tables.find((t) => t.id === "table-round@2");
    const [w = 0, , d = 0] = table?.envelope?.size ?? [];
    const surface = topOf("table-round@2")?.surface;
    const x = surface?.ends?.[1] ?? 0;
    const z = surface?.upEnds?.[1] ?? 0;
    expect(surface?.ends?.[0]).toBe(-x);
    expect(surface?.upEnds?.[0]).toBe(-z);
    // The corner lies on the oval, within a millimetre: the largest such rectangle.
    expect((x / (w / 2)) ** 2 + (z / (d / 2)) ** 2).toBeLessThanOrEqual(1);
    expect((x / (w / 2)) ** 2 + (z / (d / 2)) ** 2).toBeGreaterThan(0.998);
  });

  it("keeps the first version of every table as first published, without a top", () => {
    const first = diningCatalog.types.filter(
      (t) => t.categories?.includes("table") && t.id.endsWith("@1"),
    );
    expect(first).toHaveLength(6);
    for (const table of first)
      expect(topOf(table.id), table.id).toBeUndefined();
  });

  it("fills the second version of every set with tables that have a top", () => {
    const templates = diningCatalog.templates ?? [];
    for (const name of [
      "dining-set",
      "dining-set-round",
      "dining-set-glass",
      "dining-set-benches",
    ]) {
      const table = (v: number) =>
        templates
          .find((t) => t.id === `${name}@${v}`)
          ?.slots.find((s) => s.id === "table")?.fill;
      expect(table(1), name).toMatch(/@1$/);
      expect(table(2), name).toBe(table(1)?.replace(/@1$/, "@2"));
      expect(topOf(table(2) ?? ""), name).toBeDefined();
    }
  });

  it("puts a plant in the middle of the table in the third version of every set", () => {
    const templates = diningCatalog.templates ?? [];
    for (const name of [
      "dining-set",
      "dining-set-round",
      "dining-set-glass",
      "dining-set-benches",
    ]) {
      const second = templates.find((t) => t.id === `${name}@2`);
      const third = templates.find((t) => t.id === `${name}@3`);
      expect(third?.slots.slice(0, -1), name).toEqual(second?.slots);
      expect(third?.slots.at(-1), name).toEqual({
        id: "centrepiece",
        categories: ["plant"],
        fill: "plant-small-1@1",
        on: { slot: "table", along: 0, up: 0 },
      });
    }
  });

  it("offers the second versions in the exchange group of tables", () => {
    const group = diningCatalog.exchangeGroups?.find(
      (g) => g.id === "dining-tables@2",
    );
    for (const table of tables) {
      expect(group?.types).toContain(table.id);
      expect(group?.types).toContain(table.id.replace(/@2$/, "@1"));
    }
  });

  it("lets a model made before exchange its first tables for the second", () => {
    const editor = createEditor({ actor: "test" });
    const before: Catalog = {
      ...diningCatalog,
      types: diningCatalog.types.filter((t) => !t.id.endsWith("@2")),
      templates: (diningCatalog.templates ?? []).filter((t) =>
        t.id.endsWith("@1"),
      ),
      exchangeGroups: (diningCatalog.exchangeGroups ?? []).filter((g) =>
        g.id.endsWith("@1"),
      ),
    };
    expect(editor.install(before).ok).toBe(true);
    const missing = missingFrom(editor.model, withPlants);
    expect(missing && editor.install(missing).ok).toBe(true);
    expect(exchangesFor(editor.model, "table@1")).toContain("table@2");
  });

  it("stands a part on a table, moving and turning with it", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(withPlants).ok).toBe(true);
    expect(
      editor.install({
        name: "vases",
        connectorKinds: { "vase-bottom": { matesWith: ["top-surface"] } },
        types: [
          {
            id: "vase@1",
            connectors: [
              {
                name: "bottom",
                kind: "vase-bottom",
                frame: { position: [0, 0, 0] },
              },
            ],
            envelope: { size: [0.2, 0.4, 0.2], min: [-0.1, 0, -0.1] },
            behaviours: [{ type: "no-overlap" }],
          },
        ],
      }).ok,
    ).toBe(true);
    editor.dispatch({
      type: "CreateEntity",
      id: "table",
      instanceOf: "table-cross@2",
      transform: { position: [0, 0, 0] },
    });
    editor.dispatch({ type: "CreateEntity", id: "vase", instanceOf: "vase@1" });
    expect(
      editor.dispatch({
        type: "Connect",
        from: { entity: "vase", connector: "bottom" },
        to: { entity: "table", connector: "top" },
        along: 0.5,
        up: 0,
        yaw: 0.25,
      }).ok,
    ).toBe(true);
    expect(worldTransform(editor.model, "vase").position[1]).toBeCloseTo(
      0.7817,
      9,
    );
    editor.dispatch({
      type: "MoveEntity",
      entity: "table",
      transform: { position: [3, 0, 0], yaw: Math.PI },
    });
    const at = worldTransform(editor.model, "vase");
    expect(at.position[0]).toBeCloseTo(2.5, 9);
    expect(at.yaw).toBeCloseTo(-Math.PI + 0.25, 9);
  });
});

describe.each(diningCatalog.templates ?? [])("template $id", (template) => {
  const seats = template.slots.flatMap((s) =>
    s.id !== template.anchor && s.transform
      ? [{ ...s, transform: s.transform }]
      : [],
  );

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
    const session = startSession(withPlants, [], { actor: "test" });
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

describe("standing on the floor", () => {
  const bottom = {
    name: "bottom",
    kind: "floor-surface-bottom",
    frame: { position: [0, 0, 0] },
  };
  const newest = (name: string) =>
    diningCatalog.types
      .filter((t) => t.id.startsWith(`${name}@`))
      .sort((a, b) => Number(b.id.split("@")[1]) - Number(a.id.split("@")[1]));

  it("gives every article a new version with a bottom at its origin, mating with the floor", () => {
    expect(diningCatalog.connectorKinds["floor-surface-bottom"]).toEqual({
      matesWith: ["floor-surface"],
    });
    const names = new Set(diningCatalog.types.map((t) => t.id.split("@")[0]));
    expect(names.size).toBe(16);
    for (const name of names) {
      const [last, before] = newest(name as string);
      expect(last?.connectors?.at(-1), last?.id).toEqual(bottom);
      expect(last?.connectors?.slice(0, -1) ?? [], last?.id).toEqual(
        before?.connectors ?? [],
      );
      expect(
        before?.connectors?.some((c) => c.name === "bottom"),
        before?.id,
      ).not.toBe(true);
    }
  });

  it("fills the fourth version of every set with them, the third's slots otherwise", () => {
    const templates = diningCatalog.templates ?? [];
    for (const name of [
      "dining-set",
      "dining-set-round",
      "dining-set-glass",
      "dining-set-benches",
    ]) {
      const third = templates.find((t) => t.id === `${name}@3`);
      const fourth = templates.find((t) => t.id === `${name}@4`);
      expect(fourth?.slots.length, name).toBe(third?.slots.length);
      third?.slots.forEach((slot, i) => {
        const fill = fourth?.slots[i]?.fill ?? "";
        const kept = newest((slot.fill ?? "").split("@")[0] as string)[0];
        if (slot.categories.includes("plant")) expect(fill).toBe(slot.fill);
        else expect(fill, `${name} ${slot.id}`).toBe(kept?.id);
        expect({ ...fourth?.slots[i], fill: "" }).toEqual({
          ...slot,
          fill: "",
        });
      });
    }
  });

  it("has newer sets whose centrepiece is the plant that must stand on a top, the slots otherwise as before", () => {
    // So the centrepiece moves by the landing too (see "One move for everything").
    const templates = diningCatalog.templates ?? [];
    for (const [name, version] of [
      ["dining-set", 6],
      ["dining-set-round", 5],
      ["dining-set-glass", 5],
      ["dining-set-benches", 5],
    ] as const) {
      const before = templates.find((t) => t.id === `${name}@${version - 1}`);
      const now = templates.find((t) => t.id === `${name}@${version}`);
      expect(now, name).toBeDefined();
      expect({ ...now, id: "", slots: [] }).toEqual({
        ...before,
        id: "",
        slots: [],
      });
      expect(now?.slots.length).toBe(before?.slots.length);
      before?.slots.forEach((slot, i) => {
        const fill =
          slot.fill === "plant-small-1@1" ? "plant-small-1@2" : slot.fill;
        expect(now?.slots[i], `${name} ${slot.id}`).toEqual({ ...slot, fill });
      });
      expect(now?.slots.some((s) => s.fill === "plant-small-1@2")).toBe(true);
    }
  });

  it("offers them in new versions of the exchange groups, beside the earlier ones", () => {
    for (const [group, version] of [
      ["dining-chairs", 2],
      ["dining-tables", 3],
      ["benches", 2],
      ["bar-stools", 2],
    ] as const) {
      const was = diningCatalog.exchangeGroups?.find(
        (g) => g.id === `${group}@${version - 1}`,
      );
      const now = diningCatalog.exchangeGroups?.find(
        (g) => g.id === `${group}@${version}`,
      );
      for (const type of was?.types ?? []) expect(now?.types).toContain(type);
      for (const type of was?.types ?? []) {
        const last = newest(type.split("@")[0] as string)[0]?.id;
        expect(now?.types, group).toContain(last);
      }
    }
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
      startSession(withPlants, [], { actor: "test" }),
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
      if (!transform) throw new Error(`${id} stands on another slot`);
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
    const session = startSession(withPlants, [], { actor: "test" });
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
      startSession(withPlants, [], { actor: "test" }),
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
      startSession(withPlants, [], { actor: "test" }),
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
      startSession(withPlants, [], { actor: "test" }),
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
      startSession(withPlants, [], { actor: "test" }),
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
