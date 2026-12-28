import { describe, expect, it } from "vitest";
import { installsTypes } from "../src/history.js";
import {
  applyChanges,
  type Catalog,
  type CatalogCheck,
  createEditor,
  emptyModel,
  ParseError,
  parseCatalog,
} from "../src/index.js";

// Generic data, no domain: a lamp kept away from a desk and from the ends of its line.
const apart: CatalogCheck = {
  id: "lamp-desk-apart@1",
  advice: "Keep a lamp at least 50 cm from a desk.",
  spacing: { from: "lamp", to: "desk", atLeast: 0.5 },
};
const fromEnd: CatalogCheck = {
  id: "lamp-end@1",
  advice: "Keep a lamp at least 30 cm from the end of its line.",
  spacing: { from: "lamp", toLineEnd: true, atLeast: 0.3 },
};
const catalog: Catalog = {
  name: "lamps",
  connectorKinds: {},
  types: [],
  checks: [apart, fromEnd],
};

const codes = (r: { ok: boolean; violations?: readonly { code: string }[] }) =>
  r.ok ? [] : (r.violations ?? []).map((v) => v.code);

describe("catalog checks", () => {
  it("reads checks from catalog data", () => {
    expect(parseCatalog(JSON.parse(JSON.stringify(catalog)))).toEqual(catalog);
  });

  it("refuses a check with both or neither of `to` and `toLineEnd`", () => {
    const withSpacing = (spacing: object) => ({
      ...catalog,
      checks: [{ id: "x@1", advice: "x", spacing }],
    });
    expect(() =>
      parseCatalog(
        withSpacing({ from: "a", to: "b", toLineEnd: true, atLeast: 1 }),
      ),
    ).toThrow(ParseError);
    expect(() => parseCatalog(withSpacing({ from: "a", atLeast: 1 }))).toThrow(
      ParseError,
    );
    expect(() =>
      parseCatalog(withSpacing({ from: "a", to: "b", atLeast: -1 })),
    ).toThrow(ParseError);
  });

  it("makes a catalog's checks known to the model, and replays them", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(catalog).ok).toBe(true);
    expect(editor.model.checks?.get("lamp-desk-apart@1")).toEqual(apart);
    expect(installsTypes(editor.log)).toBe(true);
    const replayed = editor.log.reduce(
      (m, e) => applyChanges(m, e.changes),
      emptyModel(),
    );
    expect([...(replayed.checks?.values() ?? [])]).toEqual([apart, fromEnd]);
  });

  it("leaves a model without checks without the map", () => {
    expect(emptyModel().checks).toBeUndefined();
    expect(applyChanges(emptyModel(), []).checks).toBeUndefined();
  });

  it("refuses a check installed twice", () => {
    const editor = createEditor({ actor: "test" });
    editor.install(catalog);
    const again = editor.install({
      name: "again",
      connectorKinds: {},
      types: [],
      checks: [apart],
    });
    expect(codes(again)).toEqual(["check-exists"]);
  });
});
