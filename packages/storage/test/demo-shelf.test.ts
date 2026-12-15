import {
  createEditor,
  type EntityId,
  incomplete,
  parseCatalog,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import { catalogs, demoShelfCatalog } from "../src/index.js";

function unit() {
  const editor = createEditor({ actor: "test" });
  expect(editor.install(demoShelfCatalog).ok).toBe(true);
  const create = (id: EntityId, type: string, transform?: object) =>
    editor.dispatch({
      type: "CreateEntity",
      id,
      instanceOf: type,
      ...(transform ? { transform } : {}),
    } as never);
  create("panel", "side-panel@1", { position: [0, 0, 0] });
  const plug = (pin: EntityId, at: [number, number]) => {
    create(pin, "shelf-pin@1");
    return editor.dispatch({
      type: "Connect",
      from: { entity: pin, connector: "peg" },
      to: { entity: "panel", connector: "hole", at },
    });
  };
  return { editor, create, plug };
}

describe("demo-shelf catalog", () => {
  it("is available by name and survives a JSON round trip", () => {
    expect(catalogs["demo-shelf"]).toBe(demoShelfCatalog);
    expect(parseCatalog(JSON.parse(JSON.stringify(demoShelfCatalog)))).toEqual(
      demoShelfCatalog,
    );
  });

  it("puts a pin's ledge 2 mm above its hole's centre", () => {
    const { editor, plug } = unit();
    expect(plug("pin", [3, 5]).ok).toBe(true);
    const { position } = worldTransform(editor.model, "pin");
    // The pin's origin is at a corner of its envelope: 2 mm below and beside the hole's centre.
    expect(position[0]).toBeCloseTo(0.018, 9);
    expect(position[1]).toBeCloseTo(5 * 0.032 - 0.002, 9);
    expect(position[2]).toBeCloseTo(3 * 0.032 - 0.002, 9);
  });

  it("covers the lattice and nothing beyond it", () => {
    const { plug } = unit();
    expect(plug("far-corner", [8, 24]).ok).toBe(true);
    const outside = plug("outside", [9, 0]);
    expect(outside.ok).toBe(false);
    if (!outside.ok)
      expect(outside.violations[0]?.code).toBe("invalid-lattice-coordinate");
  });

  it("does not let two pins share a hole", () => {
    const { plug } = unit();
    expect(plug("one", [2, 6]).ok).toBe(true);
    const second = plug("two", [2, 6]);
    expect(second.ok).toBe(false);
    if (!second.ok)
      expect(second.violations.map((v) => v.code)).toEqual(["parts-overlap"]);
  });

  it("does not let a peg mate with a seat", () => {
    const { editor, create } = unit();
    create("shelf", "shelf@1");
    create("pin", "shelf-pin@1");
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "pin", connector: "peg" },
      to: { entity: "shelf", connector: "seat-left-front" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.violations.map((v) => v.code)).toEqual([
        "connector-incompatible",
      ]);
  });

  it("reports an unplugged pin and a shelf without pins as incomplete", () => {
    const { editor, create, plug } = unit();
    create("loose-pin", "shelf-pin@1");
    plug("plugged", [1, 1]);
    create("shelf", "shelf@1");

    expect(incomplete(editor.model)).toEqual([
      { entity: "loose-pin", kind: "unplaced" },
      { entity: "loose-pin", kind: "unconnected", connector: "peg" },
      { entity: "shelf", kind: "unplaced" },
      { entity: "shelf", kind: "unconnected", connector: "seat-left-front" },
      { entity: "shelf", kind: "unconnected", connector: "seat-left-back" },
      { entity: "shelf", kind: "unconnected", connector: "seat-right-front" },
      { entity: "shelf", kind: "unconnected", connector: "seat-right-back" },
    ]);
  });
});

describe("standing on the floor", () => {
  it("gives the side panel a third version with a bottom at its origin, mating with the floor", () => {
    expect(demoShelfCatalog.connectorKinds["floor-surface-bottom"]).toEqual({
      matesWith: ["floor-surface"],
    });
    const second = demoShelfCatalog.types.find((t) => t.id === "side-panel@2");
    const third = demoShelfCatalog.types.find((t) => t.id === "side-panel@3");
    expect(third?.connectors).toEqual([
      ...(second?.connectors ?? []),
      {
        name: "bottom",
        kind: "floor-surface-bottom",
        frame: { position: [0, 0, 0] },
      },
    ]);
  });

  it("builds the third bookcase from it, as the second otherwise", () => {
    const templates = demoShelfCatalog.templates ?? [];
    const second = templates.find((t) => t.id === "bookcase@2");
    const third = templates.find((t) => t.id === "bookcase@3");
    expect(third?.slots.map((s) => s.fill)).toEqual([
      "side-panel@3",
      "side-panel@3",
    ]);
    expect({ ...third, id: "", slots: [] }).toEqual({
      ...second,
      id: "",
      slots: [],
    });
    expect(third?.slots.map((s) => ({ ...s, fill: "" }))).toEqual(
      second?.slots.map((s) => ({ ...s, fill: "" })),
    );
  });
});
