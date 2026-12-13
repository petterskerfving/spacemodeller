// Furniture domain: living room. A sofa, an armchair, a coffee table and a floor lamp,
// placed together as the lounge template. Data and assets only, with no code of its own:
// the template's actions are the authoring layer's. See "Templates: recurring
// arrangements in catalog data" in the spec.

import { type Catalog, parseCatalog, type TypeRef } from "@space-model/core";
import manifestJson from "../assets/manifest.json" with { type: "json" };
import livingJson from "../catalogs/living.json" with { type: "json" };

/**
 * The living room furniture, with origins at the bottom centre and fronts at +z, and the
 * lounge template: the coffee table anchoring it, the sofa, armchair and lamp around it.
 */
export const livingCatalog: Catalog = parseCatalog(livingJson, "living");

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
