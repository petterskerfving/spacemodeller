// Architecture domain: spaces bounded by planes of any orientation, which may stay open,
// and the edges where planes meet. See "Architecture domain: rooms and construction" in
// the spec. Clients reach it through the products package.

import { type Catalog, parseCatalog } from "@space-model/core";
import catalogJson from "../catalogs/architecture.json" with { type: "json" };

export * from "./actions.js";
export * from "./components.js";
export * from "./describe.js";
export * from "./drawing.js";
export {
  type CornerMismatch,
  type EdgeGeometry,
  edgeGeometry,
  edgesOf,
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
  JUNCTION,
  WALL,
  WALL_FLOOR_JUNCTION,
  WALL_SURFACE,
} from "./module.js";
export * from "./view.js";

/**
 * The architecture domain's connector kinds: the wall–floor junction, the wall surface
 * above it, and what mates each.
 */
export const architectureCatalog: Catalog = parseCatalog(
  catalogJson,
  "architecture",
);
