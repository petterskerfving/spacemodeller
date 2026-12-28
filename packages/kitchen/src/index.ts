// Furniture domain: kitchen. Base sections (cabinets, a sink, stoves and a built-in
// fridge) that stand against a wall on the room's wall–floor junction, and wall sections
// (wall cabinets and hoods) that hang anywhere on the wall above it; both line up side by
// side in runs. Data and assets, and one module of code: where click to add puts a section
// first (see "A domain chooses the first place" under "Click to add"); the run actions are
// the authoring layer's. See "Furniture domain: kitchen" and "Runs along a line" in the
// spec.

import { type Catalog, parseCatalog, type TypeRef } from "@space-model/core";
import manifestJson from "../assets/manifest.json" with { type: "json" };
import kitchenJson from "../catalogs/kitchen.json" with { type: "json" };

export {
  FROM_CORNER,
  fromCorner,
  IN_CORNER,
  inCorner,
  kitchenModule,
} from "./corners.js";

/**
 * The kitchen sections, with origins at the bottom centre and fronts at +z. A base section
 * stands on a wall–floor junction by its back, a wall section hangs on the wall surface by
 * the top of its back; each mates with its neighbours at its sides.
 */
export const kitchenCatalog: Catalog = parseCatalog(kitchenJson, "kitchen");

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
