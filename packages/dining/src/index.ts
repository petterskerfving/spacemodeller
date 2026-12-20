// Furniture domain: dining. A table and chairs, placed together as the dining set
// template, and the first parts drawn with real assets. Data and assets, and one piece of
// code: how the chairs or benches round a table move together (`around-anchor`, in
// `arrangement.ts`). The template's other actions are the authoring layer's. See
// "Furniture domain: dining" and "Moving a whole slot type" in the spec.

import type { TypeRef } from "@space-model/core";
import manifestJson from "../assets/manifest.json" with { type: "json" };

export {
  AROUND_ANCHOR,
  aroundAnchor,
  arrangeSlotGroups,
  diningModule,
  unarrangedSlotGroups,
} from "./arrangement.js";
export { diningCatalog } from "./catalog.js";

/** An asset file for a type version and the purposes it serves. */
export interface AssetEntry {
  readonly type: TypeRef;
  readonly purposes: readonly string[];
  /** File name in this package's `assets` folder. */
  readonly file: string;
  readonly source: string;
  readonly licence: string;
}

/** The folder holding this package's asset files, for tools that publish them. */
export const assetsFolder: URL = new URL("../assets/", import.meta.url);

/** The assets in this package, by type version and purpose. */
export const assetManifest: readonly AssetEntry[] = manifestJson.assets;

/** The asset file for a type version and purpose, if this package has one. */
export function assetFor(type: TypeRef, purpose: string): string | undefined {
  return assetManifest.find(
    (a) => a.type === type && a.purposes.includes(purpose),
  )?.file;
}
