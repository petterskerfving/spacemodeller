import type { Behaviour } from "../api.js";
import { connectorCompatibility } from "./connector-compatibility.js";
import { noOverlap } from "./no-overlap.js";
import { snapToGrid } from "./snap-to-grid.js";

export { connectorCompatibility, noOverlap, snapToGrid };

/** The behaviours every editor knows by default. */
export const builtInBehaviours: readonly Behaviour[] = [
  snapToGrid,
  connectorCompatibility,
  noOverlap,
];
