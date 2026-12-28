import { describe, expect, it } from "vitest";
import { installsTypes } from "../src/history.js";
import {
  applyChanges,
  type Catalog,
  type CatalogExchangeGroup,
  createEditor,
  emptyModel,
  ParseError,
  parseCatalog,
} from "../src/index.js";

// Generic data, no domain: two lamps that may be exchanged for each other.
const lamps: CatalogExchangeGroup = {
  id: "lamps@1",
  label: "Lamps",
  types: ["lamp@1", "lamp-tall@1"],
};
const catalog: Catalog = {
  name: "lamps",
  connectorKinds: {},
  types: [
    { id: "lamp@1", connectors: [] },
    { id: "lamp-tall@1", connectors: [] },
  ],
  exchangeGroups: [lamps],
};

const codes = (r: { ok: boolean; violations?: readonly { code: string }[] }) =>
  r.ok ? [] : (r.violations ?? []).map((v) => v.code);

describe("exchange groups", () => {
  it("reads exchange groups from catalog data", () => {
    expect(parseCatalog(JSON.parse(JSON.stringify(catalog)))).toEqual(catalog);
  });

  it("refuses a group without a versioned id or with types that are not strings", () => {
    expect(() =>
      parseCatalog({ ...catalog, exchangeGroups: [{ id: "x", types: [] }] }),
    ).toThrow(ParseError);
    expect(() =>
      parseCatalog({ ...catalog, exchangeGroups: [{ id: "x@1", types: [1] }] }),
    ).toThrow(ParseError);
  });

  it("makes a catalog's groups known to the model, and replays them", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(catalog).ok).toBe(true);
    expect(editor.model.exchangeGroups?.get("lamps@1")).toEqual(lamps);
    expect(installsTypes(editor.log)).toBe(true);
    const replayed = editor.log.reduce(
      (m, e) => applyChanges(m, e.changes),
      emptyModel(),
    );
    expect([...(replayed.exchangeGroups?.values() ?? [])]).toEqual([lamps]);
  });

  it("leaves a model without groups without the map", () => {
    expect(emptyModel().exchangeGroups).toBeUndefined();
  });

  it("refuses a group installed twice", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(catalog).ok).toBe(true);
    expect(
      codes(editor.install({ ...catalog, name: "again", types: [] })),
    ).toEqual(["exchange-group-exists"]);
  });

  it("refuses a group naming a type neither installed nor in its catalog", () => {
    const editor = createEditor({ actor: "test" });
    expect(
      codes(
        editor.install({
          ...catalog,
          exchangeGroups: [{ id: "lamps@1", types: ["lamp@1", "sofa@1"] }],
        }),
      ),
    ).toEqual(["invalid-exchange-group"]);
  });

  it("accepts a group naming types installed earlier", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install({ ...catalog, exchangeGroups: [] }).ok).toBe(true);
    expect(
      editor.install({
        name: "groups",
        connectorKinds: {},
        types: [],
        exchangeGroups: [lamps],
      }).ok,
    ).toBe(true);
  });
});
