import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  type ActionResult,
  exchangesFor,
  remove,
  type Session,
  standsOnTops,
  startSession,
  topAt,
} from "@space-model/authoring";
import { placeAt, placeOnTopAt } from "@space-model/authoring/testing";
import { type Catalog, createEditor, worldTransform } from "@space-model/core";
import { diningCatalog } from "@space-model/dining";
// The GLB reader is the dining package's tooling, used here by tests only.
import { bounds, readGlb } from "@space-model/dining/glb";
import { kitchenCatalog, kitchenModule } from "@space-model/kitchen";
import { legsModule } from "@space-model/legs";
import { describe, expect, it } from "vitest";
import { accessoriesCatalog, assetFor, assetManifest } from "../src/index.js";

const PLANT = "plant-small-1@1";

/** How far an asset may reach past its type's envelope, or fall short of it (metres). */
const TOLERANCE = 0.005;

const assetPath = (file: string) =>
  resolve(import.meta.dirname, "../assets", file);

describe("the accessories catalog", () => {
  it("installs beside the dining and kitchen catalogs", () => {
    // The kitchen's newest sections carry its module's behaviours.
    const editor = createEditor({
      actor: "test",
      modules: [kitchenModule, legsModule],
    });
    for (const catalog of [diningCatalog, kitchenCatalog, accessoriesCatalog])
      expect(editor.install(catalog).ok, catalog.name).toBe(true);
    expect(standsOnTops(editor.model, PLANT)).toBe(true);
  });

  it("has thirteen models from the Kenney kit, each an accessory standing on its bottom centre", () => {
    const first = [
      "toaster@1",
      "blender@1",
      "coffee-machine@1",
      "microwave@1",
      "table-lamp-round@1",
      "table-lamp-square@1",
      "plant-small-1@1",
      "plant-small-2@1",
      "plant-small-3@1",
      "books@1",
      "laptop@1",
      "radio@1",
      "speaker-small@1",
    ];
    // Each with its @2 after it, whose bottom is required (the owner, 16 Dec 2026), so
    // it goes only where it stands on a top (see "One move for everything" in the spec).
    expect(accessoriesCatalog.types.map((t) => t.id)).toEqual(
      first.flatMap((id) => [id, id.replace("@1", "@2")]),
    );
    for (const type of accessoriesCatalog.types) {
      expect(type.categories?.[0], type.id).toBe("accessory");
      expect(type.connectors, type.id).toEqual([
        {
          name: "bottom",
          kind: "top-surface-bottom",
          frame: { position: [0, 0, 0] },
          ...(type.id.endsWith("@2") ? { required: true } : {}),
        },
      ]);
      expect(
        type.behaviours?.map((b) => b.type),
        type.id,
      ).toEqual(["no-overlap"]);
      if (type.id.endsWith("@2")) {
        const before = accessoriesCatalog.types.find(
          (t) => t.id === type.id.replace("@2", "@1"),
        );
        expect({ ...type, id: "", connectors: [] }).toEqual({
          ...before,
          id: "",
          connectors: [],
        });
        expect(assetFor(type.id, "real-time")).toBe(
          assetFor(before?.id ?? "", "real-time"),
        );
      }
    }
    expect(accessoriesCatalog.connectorKinds["top-surface-bottom"]).toEqual({
      matesWith: ["top-surface"],
    });
  });

  it("no longer has the placeholder box", () => {
    expect(
      accessoriesCatalog.types.some((t) => t.id === "accessory-box@1"),
    ).toBe(false);
  });

  it("lets a table lamp or a small plant be exchanged for another", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(accessoriesCatalog).ok).toBe(true);
    // Either version for either, in the groups' @2s.
    expect(exchangesFor(editor.model, "table-lamp-round@2")).toEqual([
      "table-lamp-round@1",
      "table-lamp-square@1",
      "table-lamp-square@2",
    ]);
    expect(exchangesFor(editor.model, "plant-small-1@1")).toEqual([
      "plant-small-2@1",
      "plant-small-3@1",
      "plant-small-1@2",
      "plant-small-2@2",
      "plant-small-3@2",
    ]);
    expect(exchangesFor(editor.model, "toaster@1")).toEqual([]);
  });
});

describe("the asset manifest", () => {
  it("names a file for every type, with its licence, all in the package", () => {
    expect(existsSync(assetPath("License.txt"))).toBe(true);
    for (const type of accessoriesCatalog.types) {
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
  const envelope = accessoriesCatalog.types.find(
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

describe("accessories on tables and counters", () => {
  const catalog: Catalog = {
    name: "tops",
    connectorKinds: {
      ...diningCatalog.connectorKinds,
      ...kitchenCatalog.connectorKinds,
      ...accessoriesCatalog.connectorKinds,
    },
    types: [
      ...diningCatalog.types,
      ...kitchenCatalog.types,
      ...accessoriesCatalog.types,
    ],
    rowTypes: kitchenCatalog.rowTypes ?? [],
  };

  function ok(result: ActionResult): Session {
    if (!result.ok)
      throw new Error(result.violations.map((v) => v.message).join("; "));
    return result.session;
  }

  /** A dining table at the origin and a row of a base cabinet and a stove 3 m off. */
  function scene(): Session {
    let n = 0;
    let session = startSession(catalog, [], {
      actor: "test",
      modules: [kitchenModule, legsModule],
      newId: (type) => `${type.split("@")[0]}-${++n}`,
    });
    session = ok(placeAt(session, "table@2", { position: [0, 0, 0], yaw: 0 }));
    session = ok(placeAt(session, "base-cabinet@2", { position: [3, 0, 0] }));
    return ok(placeAt(session, "stove@1", { position: [3.86, 0, 0] }));
  }

  it("stands on a dining table at its top, and on a cabinet at its counter", () => {
    let session = scene();
    const model = session.editor.model;
    const onTable = topAt(model, PLANT, [0.3, 0, 0]);
    const onCounter = topAt(model, PLANT, [3, 0, 0.2]);
    expect(onTable?.top.entity).toBe("table-1");
    expect(onCounter?.top.entity).toBe("base-cabinet-2");
    if (!onTable || !onCounter) return;
    session = ok(placeOnTopAt(session, PLANT, onTable));
    session = ok(placeOnTopAt(session, PLANT, onCounter));
    expect(
      worldTransform(session.editor.model, "plant-small-1-4").position[1],
    ).toBeCloseTo(0.735, 9);
    expect(
      worldTransform(session.editor.model, "plant-small-1-5").position[1],
    ).toBeCloseTo(0.84, 9);
  });

  it("does not stand on a stove", () => {
    expect(topAt(scene().editor.model, PLANT, [3.86, 0, 0])).toBeUndefined();
  });

  it("goes with the section it stands on when that is taken out of its row", () => {
    let session = scene();
    const onCounter = topAt(session.editor.model, PLANT, [3, 0, 0]);
    if (!onCounter) throw new Error("no counter");
    session = ok(placeOnTopAt(session, PLANT, onCounter));
    const removed = remove(session, "base-cabinet-2");
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    const model = removed.session.editor.model;
    expect(model.entities.has("plant-small-1-4")).toBe(false);
    expect(model.entities.has("stove-3")).toBe(true);
  });

  it("goes with the table it stands on", () => {
    let session = scene();
    const onTable = topAt(session.editor.model, PLANT, [0, 0, 0]);
    if (!onTable) throw new Error("no table top");
    session = ok(placeOnTopAt(session, PLANT, onTable));
    const removed = remove(session, "table-1");
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.session.editor.model.entities.has("plant-small-1-4")).toBe(
      false,
    );
  });
});
