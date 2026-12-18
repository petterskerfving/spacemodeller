import type { Catalog } from "@space-model/core";
import { describe, expect, it } from "vitest";
import { paletteOf } from "../src/index.js";
import { catalog } from "./fixtures.js";

const furniture: Catalog = {
  name: "furniture",
  connectorKinds: {},
  types: [
    {
      id: "chair@2",
      label: "Chair",
      categories: ["chair"],
      envelope: { size: [0.5, 1, 0.5] },
    },
    { id: "box@1", envelope: { size: [1, 1, 1] } },
  ],
  templates: [{ id: "set@1", label: "A set", slots: [] }],
};

describe("the palette's data", () => {
  it("groups what each catalog on offer brings, labelled, in the order offered", () => {
    expect(paletteOf([catalog])).toEqual([
      {
        key: "test",
        label: "Test things",
        items: [
          { id: "box@1", label: "Box", catalog: "test", kind: "part" },
          { id: "chair@1", label: "Chair", catalog: "test", kind: "article" },
        ],
      },
    ]);
  });

  it("lists sets first, the newest version only, and an id once", () => {
    const groups = paletteOf([catalog, furniture]);
    expect(groups.map((g) => g.items.map((i) => `${i.kind} ${i.id}`))).toEqual([
      ["part box@1"],
      ["set set@1", "article chair@2"],
    ]);
    expect(groups[1]?.label).toBe("furniture");
  });

  it("is empty with nothing on offer", () => {
    expect(paletteOf([])).toEqual([]);
  });
});
