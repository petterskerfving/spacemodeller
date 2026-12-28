import { describe, expect, it } from "vitest";
import {
  billOfMaterials,
  type Catalog,
  createEditor,
  incomplete,
  renderText,
} from "../src/index.js";

const catalog: Catalog = {
  name: "test",
  connectorKinds: { rest: { matesWith: ["rest"] } },
  types: [
    { id: "plank@1" },
    { id: "bolt@1" },
    { id: "bolt@2" },
    {
      id: "post@1",
      connectors: [
        {
          name: "top",
          kind: "rest",
          frame: { position: [0, 1, 0] },
          required: true,
        },
        { name: "side", kind: "rest", frame: { position: [0, 0.5, 0] } },
      ],
    },
    {
      id: "cap@1",
      connectors: [
        { name: "base", kind: "rest", frame: { position: [0, 0, 0] } },
      ],
    },
  ],
};

function setup() {
  const editor = createEditor({ actor: "test" });
  expect(editor.install(catalog).ok).toBe(true);
  const create = (id: string, extra: object = {}) => {
    const result = editor.dispatch({ type: "CreateEntity", id, ...extra });
    expect(result.ok).toBe(true);
  };
  const group = (g: string, ...members: string[]) => {
    for (const member of members) {
      expect(editor.dispatch({ type: "AddToGroup", group: g, member }).ok).toBe(
        true,
      );
    }
  };
  return { editor, create, group };
}

describe("billOfMaterials", () => {
  it("counts parts by type, sorted by type id", () => {
    const { editor, create } = setup();
    create("b1", { instanceOf: "bolt@2" });
    create("p1", { instanceOf: "plank@1" });
    create("b2", { instanceOf: "bolt@1" });
    create("b3", { instanceOf: "bolt@2" });

    expect(billOfMaterials(editor.model)).toEqual([
      { type: "bolt@1", count: 1 },
      { type: "bolt@2", count: 2 },
      { type: "plank@1", count: 1 },
    ]);
  });

  it("does not count groups or other entities without a type", () => {
    const { editor, create, group } = setup();
    create("g", { label: "Group" });
    create("p", { instanceOf: "plank@1" });
    create("note");
    group("g", "p");
    expect(billOfMaterials(editor.model)).toEqual([
      { type: "plank@1", count: 1 },
    ]);
  });

  it("is empty for an empty model", () => {
    expect(billOfMaterials(createEditor({ actor: "t" }).model)).toEqual([]);
  });

  it("counts only what is in a group, including nested groups and shared members", () => {
    const { editor, create, group } = setup();
    create("outer");
    create("inner");
    create("other");
    for (const id of ["p1", "p2", "p3"]) create(id, { instanceOf: "plank@1" });
    create("b1", { instanceOf: "bolt@1" });
    group("outer", "inner", "p1");
    group("inner", "p2", "b1");
    group("other", "p2", "p3"); // p2 is in two groups

    expect(billOfMaterials(editor.model, { root: "outer" })).toEqual([
      { type: "bolt@1", count: 1 },
      { type: "plank@1", count: 2 },
    ]);
    expect(billOfMaterials(editor.model, { root: "other" })).toEqual([
      { type: "plank@1", count: 2 },
    ]);
    expect(() => billOfMaterials(editor.model, { root: "ghost" })).toThrow(
      /Unknown entity/,
    );
  });

  it("terminates on groups that contain each other", () => {
    const { editor, create, group } = setup();
    create("a");
    create("b");
    create("p", { instanceOf: "plank@1" });
    group("a", "b", "p");
    group("b", "a");
    expect(billOfMaterials(editor.model, { root: "a" })).toEqual([
      { type: "plank@1", count: 1 },
    ]);
  });
});

describe("incomplete", () => {
  it("reports parts that are not placed", () => {
    const { editor, create } = setup();
    create("anchored", {
      instanceOf: "plank@1",
      transform: { position: [0, 0, 0] },
    });
    create("floating", { instanceOf: "plank@1" });
    expect(incomplete(editor.model)).toEqual([
      { entity: "floating", kind: "unplaced" },
    ]);
  });

  it("reports required connectors without a mate, and not optional ones", () => {
    const { editor, create } = setup();
    create("post", {
      instanceOf: "post@1",
      transform: { position: [0, 0, 0] },
    });
    expect(incomplete(editor.model)).toEqual([
      { entity: "post", kind: "unconnected", connector: "top" },
    ]);

    create("cap", { instanceOf: "cap@1" });
    editor.dispatch({
      type: "Connect",
      from: { entity: "cap", connector: "base" },
      to: { entity: "post", connector: "top" },
    });
    expect(incomplete(editor.model)).toEqual([]);
  });

  it("covers only what is in the group", () => {
    const { editor, create, group } = setup();
    create("g");
    create("in", { instanceOf: "plank@1" });
    create("out", { instanceOf: "plank@1" });
    group("g", "in");
    expect(incomplete(editor.model, { root: "g" })).toEqual([
      { entity: "in", kind: "unplaced" },
    ]);
    expect(incomplete(editor.model)).toHaveLength(2);
  });

  it("does not allow a lattice to be required", () => {
    const editor = createEditor({ actor: "t" });
    const result = editor.install({
      name: "bad",
      connectorKinds: { k: { matesWith: [] } },
      types: [
        {
          id: "x@1",
          connectors: [
            {
              name: "holes",
              kind: "k",
              frame: { position: [0, 0, 0] },
              required: true,
              grid: { pitch: 1, columns: 2, rows: 2 },
            },
          ],
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.violations.map((v) => v.code)).toEqual([
        "invalid-connector",
      ]);
  });
});

describe("renderText", () => {
  it("describes a group, its contents, part heights and what is missing", () => {
    const { editor, create, group } = setup();
    create("unit", { label: "Bookcase" });
    create("p1", {
      label: "Left plank",
      instanceOf: "plank@1",
      transform: { position: [0, 0.1945, 0] },
    });
    create("p2", {
      instanceOf: "plank@1",
      transform: { position: [0, -0.0004, 0] },
    });
    create("b", { instanceOf: "bolt@1" });
    group("unit", "p1", "p2", "b");

    expect(renderText(editor.model, { root: "unit" })).toBe(
      [
        "Bookcase (unit)",
        "  Contains: 1 × bolt@1, 2 × plank@1",
        "  Left plank (p1): 0.195 m above the floor (plank@1)",
        "  p2: 0.000 m above the floor (plank@1)", // -0.0004 does not print as -0.000
        "  b: not placed (bolt@1)",
        "Incomplete:",
        "  - b: not placed",
      ].join("\n"),
    );
  });

  it("says nothing is missing when nothing is", () => {
    const { editor, create, group } = setup();
    create("g");
    create("p", { instanceOf: "plank@1", transform: { position: [0, 1, 0] } });
    group("g", "p");
    const text = renderText(editor.model, { root: "g" });
    expect(text).toContain("g\n  Contains: 1 × plank@1");
    expect(text.endsWith("Incomplete: nothing")).toBe(true);
  });

  it("names unconnected required connectors", () => {
    const { editor, create, group } = setup();
    create("g");
    create("post", {
      instanceOf: "post@1",
      transform: { position: [0, 0, 0] },
    });
    group("g", "post");
    expect(renderText(editor.model, { root: "g" })).toContain(
      "  - post: connector top is not connected",
    );
  });

  it("indents nested groups and shows a repeated entity once", () => {
    const { editor, create, group } = setup();
    create("outer", { label: "Outer" });
    create("inner", { label: "Inner" });
    create("p", { instanceOf: "plank@1", transform: { position: [0, 0, 0] } });
    group("outer", "inner", "p");
    group("inner", "p", "outer"); // p twice, and a cycle back to outer

    expect(renderText(editor.model, { root: "outer" }).split("\n")).toEqual([
      "Outer (outer)",
      "  Contains: 1 × plank@1",
      "  Inner (inner)",
      "    Contains: 1 × plank@1",
      "    p: 0.000 m above the floor (plank@1)",
      "    Outer (listed above)",
      "  p (listed above)",
      "Incomplete: nothing",
    ]);
  });

  it("can start from a single part and rejects an unknown root", () => {
    const { editor, create } = setup();
    create("p", { instanceOf: "plank@1", transform: { position: [0, 2, 0] } });
    expect(renderText(editor.model, { root: "p" })).toBe(
      "p: 2.000 m above the floor (plank@1)\nIncomplete: nothing",
    );
    expect(() => renderText(editor.model, { root: "ghost" })).toThrow(
      /Unknown entity/,
    );
  });

  it("gives the same text for the same model", () => {
    const { editor, create, group } = setup();
    create("g");
    create("p", { instanceOf: "plank@1", transform: { position: [0, 1, 0] } });
    group("g", "p");
    expect(renderText(editor.model, { root: "g" })).toBe(
      renderText(editor.model, { root: "g" }),
    );
  });
});
