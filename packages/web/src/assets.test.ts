import { assetManifest as diningAssets } from "@space-model/dining";
import { assetManifest as livingAssets } from "@space-model/living";
import { describe, expect, it } from "vitest";
import { assetUrl } from "./assets.js";

describe("assetUrl", () => {
  it("has a URL for every real-time asset in the manifest", () => {
    for (const entry of [...diningAssets, ...livingAssets]) {
      if (!entry.purposes.includes("real-time")) continue;
      expect(assetUrl(entry.type)).toMatch(new RegExp(`${entry.file}$`));
    }
  });

  it("has none for a type without an asset, which is drawn as its box", () => {
    expect(assetUrl("shelf@1")).toBeUndefined();
  });
});
