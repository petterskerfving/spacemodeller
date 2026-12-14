// Accessories: things that stand on the top of a table or a kitchen base section, such as
// lamps, plants and countertop appliances. Data and assets only, with no code of its own:
// placing one on a top is the authoring layer's (see "Accessories on tops" in the spec).
// Thirteen models from the Kenney Furniture Kit: countertop appliances, table lamps, small
// plants, books and electronics.

import { type Catalog, parseCatalog, type TypeRef } from "@space-model/core";
import manifestJson from "../assets/manifest.json" with { type: "json" };
import accessoriesJson from "../catalogs/accessories.json" with {
  type: "json",
};

/**
 * The accessories, with origins at the bottom centre and fronts at +z, each standing on a
 * top by its `bottom`, whose kind mates with the shared `top-surface` kind.
 */
export const accessoriesCatalog: Catalog = parseCatalog(
  accessoriesJson,
  "accessories",
);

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
