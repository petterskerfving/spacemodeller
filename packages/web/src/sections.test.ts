import type { Catalog } from "@space-model/core";
import { describe, expect, it } from "vitest";
import { CLOSED_KEY, readClosed, toggled, writeClosed } from "./sections.js";
import {
  demoCatalogs,
  type FurnitureItem,
  furnitureIn,
  OTHER,
  paletteSections,
  partsIn,
  splitOpenings,
  startDemoSession,
  WINDOW_ITEM,
} from "./session.js";

const shelves: Catalog = {
  name: "shelves",
  label: "Storage",
  connectorKinds: {},
  types: [{ id: "shelf@1" }, { id: "panel@2", categories: ["panel"] }],
  templates: [{ id: "bookcase@2", slots: [] }],
};
const dining: Catalog = {
  name: "dining",
  connectorKinds: {},
  types: [{ id: "chair@1", categories: ["chair"] }],
  templates: [{ id: "dining-set@1", slots: [] }],
};
const set = (id: string): FurnitureItem => ({ id, label: id, kind: "set" });
const article = (id: string): FurnitureItem => ({
  id,
  label: id,
  kind: "article",
});

describe("the palette's sections", () => {
  it("puts each item under the catalog that has it, in catalog order", () => {
    const sections = paletteSections(
      [shelves, dining],
      [{ id: "shelf@1" }],
      [set("dining-set@1"), set("bookcase@2"), article("chair@1")],
    );
    expect(
      sections.map((s) => ({
        key: s.key,
        label: s.label,
        parts: s.parts.map((p) => p.id),
        sets: s.sets.map((f) => f.id),
        articles: s.articles.map((f) => f.id),
      })),
    ).toEqual([
      {
        key: "shelves",
        label: "Storage",
        parts: ["shelf@1"],
        sets: ["bookcase@2"],
        articles: [],
      },
      // No label: the catalog's name heads it.
      {
        key: "dining",
        label: "dining",
        parts: [],
        sets: ["dining-set@1"],
        articles: ["chair@1"],
      },
    ]);
  });

  it("matches an older version by name, and puts the rest under Other", () => {
    const sections = paletteSections(
      [shelves, dining],
      [],
      [set("bookcase@1"), article("lamp@1")],
    );
    expect(sections.map((s) => [s.key, s.label])).toEqual([
      ["shelves", "Storage"],
      [OTHER, "Other"],
    ]);
    expect(sections[0]?.sets.map((f) => f.id)).toEqual(["bookcase@1"]);
    expect(sections[1]?.articles.map((f) => f.id)).toEqual(["lamp@1"]);
  });

  it("leaves out a catalog with nothing listed", () => {
    expect(paletteSections([shelves, dining], [], [])).toEqual([]);
  });

  it("gives the demo a Storage, a Dining, a Living, a Kitchen and an Accessories section", () => {
    const session = startDemoSession();
    const model = session.editor.model;
    const sections = paletteSections(
      demoCatalogs(),
      partsIn(session.catalog.types, model.types.keys()),
      furnitureIn(model),
    );
    expect(sections.map((s) => s.label)).toEqual([
      "Storage",
      "Dining",
      "Living",
      "Kitchen",
      "Accessories",
      "Rooms",
    ]);
    // The architecture catalog's doors go under the palette's own Rooms section instead,
    // with the window.
    const split = splitOpenings(sections);
    expect(split.sections.map((s) => s.label)).toEqual([
      "Storage",
      "Dining",
      "Living",
      "Kitchen",
      "Accessories",
    ]);
    expect(split.openings.map((o) => o.id)).toEqual([
      "door@1",
      "door-glass@1",
      "doorway@1",
      WINDOW_ITEM,
    ]);
    const [storage, diningSection, living, kitchen] = sections;
    expect(storage?.parts.map((p) => p.id)).toEqual(["shelf-pin@1", "shelf@1"]);
    expect(storage?.sets.map((f) => f.id)).toEqual(["bookcase@3"]);
    expect(diningSection?.sets.map((f) => f.id)).toContain("dining-set@6");
    expect(diningSection?.articles.map((f) => f.id)).toContain("chair@2");
    expect(living?.sets.map((f) => f.id)).toEqual([
      "lounge@4",
      "living-dining@2",
    ]);
    expect(kitchen?.articles.map((f) => f.id)).toContain("base-cabinet@3");
  });
});

describe("which sections are closed", () => {
  const memory = () => {
    const items = new Map<string, string>();
    return {
      items,
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
    };
  };

  it("starts with every section open", () => {
    expect([...readClosed(memory())]).toEqual([]);
    expect([...readClosed(undefined)]).toEqual([]);
  });

  it("keeps what is closed between visits", () => {
    const storage = memory();
    let closed = toggled(new Set(), "dining", false);
    closed = toggled(closed, "rooms", false);
    writeClosed(storage, closed);
    expect([...readClosed(storage)].sort()).toEqual(["dining", "rooms"]);
    writeClosed(storage, toggled(closed, "dining", true));
    expect([...readClosed(storage)]).toEqual(["rooms"]);
  });

  it("reads anything else stored as every section open", () => {
    const storage = memory();
    for (const bad of ["not json", '{"a":1}', "3"]) {
      storage.items.set(CLOSED_KEY, bad);
      expect([...readClosed(storage)]).toEqual([]);
    }
    storage.items.set(CLOSED_KEY, '["living", 4]');
    expect([...readClosed(storage)]).toEqual(["living"]);
  });

  it("ignores a storage that refuses", () => {
    const refusing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("full");
      },
    };
    expect(() => writeClosed(refusing, new Set(["a"]))).not.toThrow();
    expect([...readClosed(refusing)]).toEqual([]);
  });
});
