// Architecture domain: spaces bounded by planes of any orientation, which may stay open,
// and the edges where planes meet. See "Architecture domain: rooms and construction" in
// the spec. Clients reach it through the products package.

import { type Catalog, parseCatalog, type TypeRef } from "@space-model/core";
import manifestJson from "../assets/manifest.json" with { type: "json" };
import catalogJson from "../catalogs/architecture.json" with { type: "json" };

export * from "./actions.js";
export * from "./components.js";
export * from "./describe.js";
export * from "./drawing.js";
export * from "./floors.js";
export {
  type CornerMismatch,
  type EdgeGeometry,
  edgeBetween,
  edgeGeometry,
  edgesOf,
  junctionEnds,
  type Line,
  planesOf,
  reportSpace,
  type SpaceReport,
  type WallReport,
  type Width,
} from "./geometry.js";
export {
  architectureModule,
  edgesJoining,
  FLOOR,
  FLOOR_SURFACE,
  JUNCTION,
  planeFacing,
  WALL,
  WALL_FLOOR_JUNCTION,
  WALL_SURFACE,
} from "./module.js";
export * from "./obstacles.js";
export * from "./openings.js";
export * from "./storeys.js";
export * from "./view.js";
export * from "./world.js";

/**
 * The architecture domain's connector kinds (the wall–floor junction, the wall surface
 * above it, the floor's surface, and what mates each) and its door types, with origins at the bottom centre,
 * the frame's middle in the wall's plane (see "Doors and windows" in the spec).
 */
export const architectureCatalog: Catalog = parseCatalog(
  catalogJson,
  "architecture",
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

/** The assets in this package, by type version and purpose: the door models. */
export const assetManifest: readonly AssetEntry[] = manifestJson.assets;

/** The asset file for a type version and purpose, if this package has one. */
export function assetFor(type: TypeRef, purpose: string): string | undefined {
  return assetManifest.find(
    (a) => a.type === type && a.purposes.includes(purpose),
  )?.file;
}
