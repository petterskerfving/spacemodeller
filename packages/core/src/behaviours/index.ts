import type { Behaviour } from "../api.js";
import { connectorCompatibility } from "./connector-compatibility.js";
import {
  crossedObstacles,
  noOverlap,
  obstacleCrossings,
  obstacleOnTheWay,
  obstacleRefusal,
  obstacleShift,
} from "./no-overlap.js";
import {
  type Hold,
  holdLike,
  holdOf,
  metByRow,
  release,
  row,
  rowOf,
  rowParts,
  typeBehaviours,
  typeRowOf,
} from "./row.js";
import { snapToGrid } from "./snap-to-grid.js";

export type { Hold };
export {
  connectorCompatibility,
  crossedObstacles,
  holdLike,
  holdOf,
  metByRow,
  noOverlap,
  obstacleCrossings,
  obstacleOnTheWay,
  obstacleRefusal,
  obstacleShift,
  release as releaseHold,
  row,
  rowOf,
  rowParts,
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
