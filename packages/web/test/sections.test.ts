import type { Catalog } from "@space-model/core";
import { paletteOf } from "@space-model/interaction";
import { describe, expect, it } from "vitest";
import {
  CLOSED_KEY,
  readClosed,
  toggled,
  writeClosed,
} from "../src/sections.js";
import {
  demoCatalogs,
  paletteSections,
  splitOpenings,
} from "../src/session.js";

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
describe("the palette's sections", () => {
  it("splits each catalog's group into its parts, sets and articles, in catalog order", () => {
    const sections = paletteSections(paletteOf([shelves, dining]));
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
        articles: ["panel@2"],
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

  it("lists nothing with nothing on offer", () => {
    expect(paletteSections(paletteOf([]))).toEqual([]);
  });

  it("gives the demo a Storage, a Dining, a Living, a Kitchen, a Legs and an Accessories section", () => {
    const sections = paletteSections(paletteOf(demoCatalogs()));
    expect(sections.map((s) => s.label)).toEqual([
      "Storage",
      "Dining",
      "Living",
      "Kitchen",
      "Legs",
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
      "Legs",
      "Accessories",
    ]);
    expect(split.openings.map((o) => o.id)).toEqual([
      "door@2",
      "door-glass@2",
      "doorway@2",
      "window@2",
    ]);
    const [storage, diningSection, living, kitchen] = sections;
    expect(storage?.parts.map((p) => p.id)).toEqual(["shelf-pin@1", "shelf@1"]);
    expect(storage?.sets.map((f) => f.id)).toEqual(["bookcase@3"]);
    expect(diningSection?.sets.map((f) => f.id)).toContain("dining-set@7");
    expect(diningSection?.articles.map((f) => f.id)).toContain("chair@2");
    expect(living?.sets.map((f) => f.id)).toEqual([
      "lounge@4",
      "living-dining@3",
    ]);
    expect(kitchen?.articles.map((f) => f.id)).toContain("base-cabinet@6");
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
