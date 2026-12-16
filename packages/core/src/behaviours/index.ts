import type { Behaviour } from "../api.js";
import { connectorCompatibility } from "./connector-compatibility.js";
import { noOverlap } from "./no-overlap.js";
import { row, rowOf, typeBehaviours, typeRowOf } from "./row.js";
import { snapToGrid } from "./snap-to-grid.js";

export {
  connectorCompatibility,
  noOverlap,
  row,
  rowOf,
  snapToGrid,
  typeBehaviours,
  typeRowOf,
};

/** The behaviours every editor knows by default. */
export const builtInBehaviours: readonly Behaviour[] = [
  snapToGrid,
  connectorCompatibility,
  noOverlap,
  row,
];
