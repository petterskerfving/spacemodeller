import { assetManifest as diningAssets } from "@space-model/dining";
import { assetManifest as livingAssets } from "@space-model/living";
import { describe, expect, it } from "vitest";
import { assetUrl } from "../src/assets.js";

describe("assetUrl", () => {
  it("has an address from the products SDK for every real-time asset", () => {
    for (const entry of [...diningAssets, ...livingAssets]) {
      if (!entry.purposes.includes("real-time")) continue;
      expect(assetUrl(entry.type)).toMatch(/^assets\/[0-9a-f]{16}\.glb$/);
    }
  });

  it("has none for a type without an asset, which is drawn as its box", () => {
    expect(assetUrl("shelf@1")).toBeUndefined();
  });
});
