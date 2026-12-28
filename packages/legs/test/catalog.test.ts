import { readFileSync } from "node:fs";
import { exchangesFor } from "@space-model/authoring";
import { createEditor } from "@space-model/core";
// The GLB reader is the dining package's tooling, used here by tests only.
import { bounds, readGlb } from "@space-model/dining/glb";
import { describe, expect, it } from "vitest";
import {
  assetFor,
  assetsFolder,
  legsCatalog,
  legsModule,
} from "../src/index.js";

// How units stand on legs is tested where such units are, in the kitchen package
// (`test/legs.test.ts`): it needs this package to install its catalog, so this one cannot
// need it too.
const LEG = "leg-15@1";
const SHORT = "leg-10@1";

describe("the legs catalog", () => {
  it("has a leg of 10 and of 15 cm, 4 cm thick, exchanged for each other", () => {
    const editor = createEditor({ actor: "test", modules: [legsModule] });
    expect(editor.install(legsCatalog).ok).toBe(true);
    expect(legsCatalog.types.map((t) => [t.id, t.envelope?.size])).toEqual([
      [SHORT, [0.04, 0.1, 0.04]],
      [LEG, [0.04, 0.15, 0.04]],
    ]);
    expect(exchangesFor(editor.model, LEG)).toEqual([SHORT]);
  });

  it("has a model for each, filling its envelope from its bottom centre", () => {
    for (const type of legsCatalog.types) {
      const file = assetFor(type.id, "real-time") ?? "";
      const { min, max } = bounds(
        readGlb(readFileSync(new URL(file, assetsFolder))).json,
      );
      const size = type.envelope?.size ?? [0, 0, 0];
      const low = type.envelope?.min ?? [0, 0, 0];
      for (const k of [0, 1, 2] as const) {
        expect(min[k]).toBeCloseTo(low[k], 6);
        expect(max[k]).toBeCloseTo(low[k] + size[k], 6);
      }
    }
  });
});
