import type { Catalog } from "@space-model/core";
import { describe, expect, it } from "vitest";
import { addCatalogs, missingFrom, startSession } from "../src/index.js";

const base: Catalog = {
  name: "base",
  connectorKinds: {},
  types: [{ id: "box@1" }],
};
const extra: Catalog = {
  name: "extra",
  connectorKinds: {},
  types: [{ id: "seat@1", categories: ["seat"] }],
  templates: [
    {
      id: "pair@1",
      slots: [
        { id: "a", categories: ["seat"], transform: { position: [0, 0, 0] } },
      ],
    },
  ],
};

describe("adding catalogs to a model that exists", () => {
  it("finds only what the model lacks, and nothing for what it has", () => {
    const s = startSession(base, [], { actor: "test" });
    expect(missingFrom(s.editor.model, base)).toBeUndefined();
    const newer: Catalog = {
      ...base,
      types: [{ id: "box@1" }, { id: "box@2" }],
    };
    expect(missingFrom(s.editor.model, newer)?.types).toEqual([
      { id: "box@2" },
    ]);
  });

  it("adds the checks a model made before them lacks, and no check twice", () => {
    const s = startSession(base, [], { actor: "test" });
    const check = {
      id: "box-apart@1",
      advice: "Keep boxes apart.",
      spacing: { from: "box", to: "box", atLeast: 0.1 },
    } as const;
    const withCheck: Catalog = { ...base, checks: [check] };
    // The types are all there; only the check is missing.
    expect(missingFrom(s.editor.model, withCheck)).toEqual({
      name: "base",
      connectorKinds: {},
      types: [],
      checks: [check],
    });
    const added = addCatalogs(s, [withCheck, { ...withCheck, name: "again" }]);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.session.editor.model.checks?.get("box-apart@1")).toEqual(
      check,
    );
    expect(missingFrom(added.session.editor.model, withCheck)).toBeUndefined();
  });

  it("adds the exchange groups a model made before them lacks, and no group twice", () => {
    const s = startSession(base, [], { actor: "test" });
    const group = { id: "boxes@1", types: ["box@1"] };
    const withGroup: Catalog = { ...base, exchangeGroups: [group] };
    expect(missingFrom(s.editor.model, withGroup)).toEqual({
      name: "base",
      connectorKinds: {},
      types: [],
      exchangeGroups: [group],
    });
    const added = addCatalogs(s, [withGroup, { ...withGroup, name: "again" }]);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.session.editor.model.exchangeGroups?.get("boxes@1")).toEqual(
      group,
    );
    expect(missingFrom(added.session.editor.model, withGroup)).toBeUndefined();
  });

  it("adds the row types a model made before them lacks, and no row type twice", () => {
    const s = startSession(base, [], { actor: "test" });
    const rowType = { id: "test/row@1", label: "Row" };
    const withRows: Catalog = { ...base, rowTypes: [rowType] };
    expect(missingFrom(s.editor.model, withRows)).toEqual({
      name: "base",
      connectorKinds: {},
      types: [],
      rowTypes: [rowType],
    });
    const added = addCatalogs(s, [withRows, { ...withRows, name: "again" }]);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.session.editor.model.rowTypes?.get("test/row@1")).toEqual(
      rowType,
    );
    expect(missingFrom(added.session.editor.model, withRows)).toBeUndefined();
  });

  it("keeps the catalog's label on what is missing", () => {
    const s = startSession(base, [], { actor: "test" });
    expect(
      missingFrom(s.editor.model, { ...extra, label: "Extra" })?.label,
    ).toBe("Extra");
    expect(missingFrom(s.editor.model, extra)).not.toHaveProperty("label");
  });

  it("installs the missing catalogs as one step, once", () => {
    const s = startSession(base, [], { actor: "test" });
    const result = addCatalogs(s, [base, extra]);
    expect(result.ok && result.step.label).toBe("Add catalog extra");
    if (!result.ok) return;
    const model = result.session.editor.model;
    expect(model.types.has("seat@1")).toBe(true);
    expect(model.templates.has("pair@1")).toBe(true);
    expect(addCatalogs(result.session, [base, extra]).ok).toBe(false);
  });

  it("adds a type two catalogs both offer once, from the first", () => {
    const s = startSession(base, [], { actor: "test" });
    const also: Catalog = {
      name: "also",
      connectorKinds: {},
      types: [{ id: "seat@1", categories: ["seat"] }, { id: "stool@1" }],
    };
    const result = addCatalogs(s, [extra, also]);
    expect(result.ok && result.step.label).toBe("Add catalogs extra and also");
    if (!result.ok) return;
    expect(result.session.editor.model.types.has("stool@1")).toBe(true);
  });

  it("names every catalog it adds", () => {
    const s = startSession(
      { name: "none", connectorKinds: {}, types: [] },
      [],
      { actor: "test" },
    );
    const result = addCatalogs(s, [base, extra]);
    expect(result.ok && result.step.label).toBe("Add catalogs base and extra");
  });
});
