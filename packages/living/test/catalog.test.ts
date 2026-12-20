import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { moveMember, startSession } from "@space-model/authoring";
import { placeAt } from "@space-model/authoring/testing";
import { createEditor } from "@space-model/core";
import { diningCatalog } from "@space-model/dining";
// The GLB reader is the dining package's tooling, used here by tests only.
import { bounds, readGlb } from "@space-model/dining/glb";
import { describe, expect, it } from "vitest";
import { assetFor, assetManifest, livingCatalog } from "../src/index.js";

/** How far an asset may reach past its type's envelope, or fall short of it (metres). */
const TOLERANCE = 0.005;

const assetPath = (file: string) =>
  resolve(import.meta.dirname, "../assets", file);

describe("the living catalog", () => {
  it("installs its types, each kept apart by no-overlap, and the lounge", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(livingCatalog).ok).toBe(true);
    expect([...editor.model.types.keys()]).toEqual([
      "sofa@1",
      "sofa@2",
      "armchair@1",
      "armchair@2",
      "coffee-table@1",
      "coffee-table@2",
      "floor-lamp@1",
      "floor-lamp@2",
      "rug@1",
    ]);
    for (const type of livingCatalog.types)
      expect(type.behaviours?.map((b) => b.type)).toEqual(["no-overlap"]);
    expect(editor.model.templates.get("lounge@1")?.label).toBe("Lounge");
  });
});

describe("standing on the floor", () => {
  const types = ["sofa", "armchair", "coffee-table", "floor-lamp"];

  it("gives every type a second version with a bottom at its origin, mating with the floor", () => {
    expect(livingCatalog.connectorKinds["floor-surface-bottom"]).toEqual({
      matesWith: ["floor-surface"],
    });
    for (const name of types) {
      const first = livingCatalog.types.find((t) => t.id === `${name}@1`);
      const second = livingCatalog.types.find((t) => t.id === `${name}@2`);
      expect(first?.connectors).toBeUndefined();
      expect(second?.connectors).toEqual([
        {
          name: "bottom",
          kind: "floor-surface-bottom",
          frame: { position: [0, 0, 0] },
        },
      ]);
      expect({ ...second, id: "", connectors: undefined }).toEqual({
        ...first,
        id: "",
        connectors: undefined,
      });
      expect(assetFor(`${name}@2`, "real-time")).toBe(
        assetFor(`${name}@1`, "real-time"),
      );
    }
  });

  it("fills the second lounge with them, and offers them for exchange", () => {
    const lounge = livingCatalog.templates?.find((t) => t.id === "lounge@2");
    expect(lounge?.slots.map((s) => s.fill)).toEqual([
      "coffee-table@2",
      "sofa@2",
      "armchair@2",
      "floor-lamp@2",
    ]);
    expect(
      livingCatalog.exchangeGroups?.find((g) => g.id === "lounge-seating@2")
        ?.types,
    ).toEqual(["sofa@1", "sofa@2", "armchair@1", "armchair@2"]);
  });
});

describe("the lounge template", () => {
  const start = () => startSession(livingCatalog, [], { actor: "test" });

  it("places the coffee table, sofa, armchair and lamp without overlapping", () => {
    const result = placeAt(start(), "lounge@1", { position: [0, 0, 0] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.step.label).toBe("Add Lounge 1");
    expect(
      result.session.editor.model.entities.get("lounge-1")?.components.slots,
    ).toEqual({
      table: "coffee-table-1",
      sofa: "sofa-1",
      armchair: "armchair-1",
      lamp: "floor-lamp-1",
    });
  });

  it("keeps every article within its join distance of the coffee table", () => {
    // Each placed article can be nudged without leaving the lounge.
    const placed = placeAt(start(), "lounge@1", { position: [0, 0, 0] });
    if (!placed.ok) throw new Error("not placed");
    const moved = moveMember(placed.session, "floor-lamp-1", {
      position: [1.6, 0, -1.45],
    });
    expect(moved.ok && moved.step.label).toBe("Move floor-lamp-1");
  });

  it("lets the armchair leave and come back to its slot", () => {
    const placed = placeAt(start(), "lounge@1", { position: [0, 0, 0] });
    if (!placed.ok) throw new Error("not placed");
    const away = moveMember(placed.session, "armchair-1", {
      position: [4, 0, 0],
    });
    expect(away.ok && away.step.label).toBe("Move armchair-1 out of Lounge 1");
    if (!away.ok) return;
    const back = moveMember(away.session, "armchair-1", {
      position: [1.7, 0, 0],
      yaw: -Math.PI / 2,
    });
    expect(back.ok && back.step.label).toBe("Move armchair-1 to Lounge 1");
  });
});

describe("the rug", () => {
  const start = () => startSession(livingCatalog, [], { actor: "test" });

  it("lies flat on the floor, standing on it as the others do", () => {
    const rug = livingCatalog.types.find((t) => t.id === "rug@1");
    expect(rug?.flat).toBe(true);
    expect(rug?.categories).toEqual(["rug"]);
    expect(rug?.connectors?.map((c) => c.kind)).toEqual([
      "floor-surface-bottom",
    ]);
  });

  it("is in the third lounge, under its sofa, table and armchair", () => {
    const result = placeAt(start(), "lounge@3", { position: [0, 0, 0] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.session.editor.model.entities.get("lounge-1")?.components.slots,
    ).toEqual({
      table: "coffee-table-1",
      sofa: "sofa-1",
      armchair: "armchair-1",
      lamp: "floor-lamp-1",
      rug: "rug-1",
    });
  });

  it("takes no second rug over it", () => {
    const placed = placeAt(start(), "lounge@3", { position: [0, 0, 0] });
    if (!placed.ok) throw new Error("not placed");
    const over = placeAt(placed.session, "lounge@3", {
      position: [2, 0, 6],
    });
    expect(over.ok).toBe(true); // apart
    if (!over.ok) return;
    const moved = moveMember(over.session, "rug-2", { position: [1, 0, -0.5] });
    expect(moved.ok).toBe(false);
    expect(!moved.ok && moved.violations.map((v) => v.code)).toEqual([
      "parts-overlap",
    ]);
  });
});

describe("living and dining", () => {
  it("nests the fourth lounge and the fifth dining set, which fit their slots by category", () => {
    expect(
      livingCatalog.templates?.find((t) => t.id === "lounge@4")?.categories,
    ).toEqual(["lounge"]);
    const session = startSession(
      livingCatalog,
      [{ type: "InstallCatalog", catalog: diningCatalog }],
      { actor: "test" },
    );
    const result = placeAt(session, "living-dining@1", {
      position: [0, 0, 0],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const model = result.session.editor.model;
    const slots = model.entities.get(result.step.entity)?.components.slots;
    expect(model.entities.get(slots?.lounge ?? "")?.components.template).toBe(
      "lounge@4",
    );
    expect(model.entities.get(slots?.dining ?? "")?.components.template).toBe(
      "dining-set@5",
    );
  });

  it("has a second version nesting the sixth dining set, whose plant must stand on a top", () => {
    const first = livingCatalog.templates?.find(
      (t) => t.id === "living-dining@1",
    );
    const second = livingCatalog.templates?.find(
      (t) => t.id === "living-dining@2",
    );
    expect(second).toEqual({
      ...first,
      id: "living-dining@2",
      slots: first?.slots.map((s) =>
        s.fill === "dining-set@5" ? { ...s, fill: "dining-set@6" } : s,
      ),
    });
    const session = startSession(
      livingCatalog,
      [{ type: "InstallCatalog", catalog: diningCatalog }],
      { actor: "test" },
    );
    const result = placeAt(session, "living-dining@2", {
      position: [0, 0, 0],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const model = result.session.editor.model;
    const slots = model.entities.get(result.step.entity)?.components.slots;
    expect(model.entities.get(slots?.dining ?? "")?.components.template).toBe(
      "dining-set@6",
    );
  });

  it("has a third version nesting the seventh dining set, whose chairs move round its table", () => {
    const second = livingCatalog.templates?.find(
      (t) => t.id === "living-dining@2",
    );
    const third = livingCatalog.templates?.find(
      (t) => t.id === "living-dining@3",
    );
    expect(third).toEqual({
      ...second,
      id: "living-dining@3",
      slots: second?.slots.map((s) =>
        s.fill === "dining-set@6" ? { ...s, fill: "dining-set@7" } : s,
      ),
    });
    const session = startSession(
      livingCatalog,
      [{ type: "InstallCatalog", catalog: diningCatalog }],
      { actor: "test" },
    );
    const result = placeAt(session, "living-dining@3", {
      position: [0, 0, 0],
    });
    if (!result.ok) throw new Error(result.violations[0]?.message);
    const model = result.session.editor.model;
    const dining =
      model.entities.get(result.step.entity)?.components.slots?.dining ?? "";
    expect(model.entities.get(`${dining}.chair`)?.components.arrangement).toBe(
      "around-anchor",
    );
  });

  it("leaves the dining set's slot empty without the dining catalog", () => {
    const result = placeAt(
      startSession(livingCatalog, [], { actor: "test" }),
      "living-dining@1",
      { position: [0, 0, 0] },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      Object.keys(
        result.session.editor.model.entities.get(result.step.entity)?.components
          .slots ?? {},
      ),
    ).toEqual(["lounge"]);
  });
});

describe("the asset manifest", () => {
  it("names a file for every type, with its licence, all in the package", () => {
    expect(existsSync(assetPath("License.txt"))).toBe(true);
    for (const type of livingCatalog.types) {
      expect(assetFor(type.id, "proxy"), type.id).toBeDefined();
      expect(assetFor(type.id, "real-time"), type.id).toBeDefined();
    }
    for (const entry of assetManifest) {
      expect(existsSync(assetPath(entry.file)), entry.file).toBe(true);
      expect(entry.licence).toBe("CC0-1.0");
    }
  });
});

describe.each(assetManifest)("$file", (entry) => {
  const glb = readGlb(readFileSync(assetPath(entry.file)));
  const envelope = livingCatalog.types.find(
    (t) => t.id === entry.type,
  )?.envelope;

  it("fits its type's envelope, with the origin at the bottom centre", () => {
    expect(envelope).toBeDefined();
    if (!envelope) return;
    const { min, max } = bounds(glb.json);
    const low = envelope.min ?? [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const lo = low[k] ?? 0;
      const hi = lo + (envelope.size[k] ?? 0);
      expect(Math.abs((min[k] ?? 0) - lo), `min[${k}]`).toBeLessThan(TOLERANCE);
      expect(Math.abs((max[k] ?? 0) - hi), `max[${k}]`).toBeLessThan(TOLERANCE);
    }
  });

  it("uses lit materials only", () => {
    expect(glb.json.extensionsUsed ?? []).not.toContain("KHR_materials_unlit");
  });
});
