// Furniture domain: legs. A unit that can hang on a wall may also stand on the floor, on
// legs: the leg types with their models, and the behaviours that keep a row's legs right.
// A range, such as the kitchen's wall cabinets, says so in its catalog, by name only. See
// "Furniture domain: legs" in the spec.

import { type Catalog, parseCatalog, type TypeRef } from "@space-model/core";
import manifestJson from "../assets/manifest.json" with { type: "json" };
import legsJson from "../catalogs/legs.json" with { type: "json" };

export { LEG, leg, legsModule, legsOf, ON_LEGS, onLegs } from "./legs.js";

/** The legs, with origins at the bottom centre, each held by its `top` under a unit. */
export const legsCatalog: Catalog = parseCatalog(legsJson, "legs");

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
