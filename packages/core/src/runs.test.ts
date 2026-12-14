import { describe, expect, it } from "vitest";
import { type CatalogType, createEditor, parseCatalog } from "./index.js";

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
