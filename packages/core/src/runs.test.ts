import { describe, expect, it } from "vitest";
import {
  type CatalogType,
  createEditor,
  parseCatalog,
  rowOf,
  typeBehaviours,
} from "./index.js";

// A section of a run: its back mates with a line, and neighbours mate at its sides.
const section = (run?: unknown, extra: object = {}) => ({
  id: "section@1",
  connectors: [
    { name: "back", kind: "back", frame: { position: [0, 0, -0.3] } },
    { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
    { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
    {
      name: "rail",
      kind: "side",
      frame: { position: [0, 0, 0] },
      line: { direction: [1, 0, 0] },
    },
  ],
  ...(run === undefined ? {} : { run }),
  ...extra,
});

function install(type: unknown) {
  const editor = createEditor({ actor: "test" });
  return editor.dispatch({
    type: "InstallCatalog",
    catalog: parseCatalog({
      name: "runs",
      connectorKinds: {
        back: { matesWith: [] },
        side: { matesWith: ["side"] },
      },
      types: [type],
    }),
  });
}

describe("run connectors on a catalog type", () => {
  it("are read from the catalog and kept on the type", () => {
    const run = { back: "back", left: "left", right: "right" };
    const catalog = parseCatalog({
      name: "runs",
      connectorKinds: {},
      types: [section(run)],
    });
    expect((catalog.types[0] as CatalogType).run).toEqual(run);
    expect(install(section(run)).ok).toBe(true);
  });

  it("must name all three connectors", () => {
    expect(() =>
      parseCatalog({
        name: "runs",
        connectorKinds: {},
        types: [section({ back: "back", left: "left" })],
      }),
    ).toThrow(/run\.right/);
  });

  it("are refused when they name a connector the type does not have", () => {
    const result = install(
      section({ back: "back", left: "left", right: "elsewhere" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.violations.map((v) => v.code)).toEqual(["invalid-run"]);
    }
  });

  it("are refused when one is a line or two are the same", () => {
    for (const run of [
      { back: "rail", left: "left", right: "right" },
      { back: "back", left: "left", right: "left" },
    ]) {
      const result = install(section(run));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.violations.map((v) => v.code)).toEqual(["invalid-run"]);
      }
    }
  });
});

describe("the row behaviour", () => {
  const run = { back: "back", left: "left", right: "right" };
  const catalog = (type: unknown) =>
    parseCatalog({
      name: "runs",
      connectorKinds: {
        back: { matesWith: [] },
        side: { matesWith: ["side"] },
      },
      types: [type],
    });
  function installed(type: unknown) {
    const editor = createEditor({ actor: "test" });
    const result = editor.dispatch({
      type: "InstallCatalog",
      catalog: catalog(type),
    });
    return { editor, result };
  }

  it("is what a type's run stands for, so the type carries it", () => {
    const type = catalog(section(run)).types[0] as CatalogType;
    expect(typeBehaviours(type)).toEqual([{ type: "row", ...run }]);
    const { editor, result } = installed(section(run));
    expect(result.ok).toBe(true);
    expect(rowOf(editor.model, "section@1")).toEqual(run);
  });

  it("can be attached as a behaviour instead, with the same parameters", () => {
    const { editor, result } = installed(
      section(undefined, {
        behaviours: [{ type: "row", ...run, up: 2.23 }],
      }),
    );
    expect(result.ok).toBe(true);
    expect(rowOf(editor.model, "section@1")).toEqual({ ...run, up: 2.23 });
  });

  it("is checked as a run is, and refused with both or without its connectors", () => {
    expect(
      installed(
        section(undefined, {
          behaviours: [
            { type: "row", back: "back", left: "left", right: "nope" },
          ],
        }),
      ).result.ok,
    ).toBe(false);
    expect(
      installed(
        section(undefined, {
          behaviours: [{ type: "row", back: "back", left: "left" }],
        }),
      ).result.ok,
    ).toBe(false);
    expect(
      installed(section(run, { behaviours: [{ type: "row", ...run }] })).result
        .ok,
    ).toBe(false);
  });

  it("is known to an editor given behaviours of its own", () => {
    const editor = createEditor({ actor: "test", behaviours: [] });
    expect(
      editor.dispatch({
        type: "InstallCatalog",
        catalog: catalog(section(run)),
      }).ok,
    ).toBe(true);
    expect(
      editor.dispatch({
        type: "CreateEntity",
        id: "s",
        instanceOf: "section@1",
        transform: { position: [0, 0, 0] },
      }).ok,
    ).toBe(true);
  });
});
