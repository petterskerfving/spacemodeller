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
  rowlessRunOf,
  rowOf,
  rowParts,
  typeBehaviours,
  typeRowOf,
} from "./row.js";
import {
  formRow,
  hangingTogether,
  partsOfRow,
  rowGroup,
  rowKindOf,
  rowMember,
  rowOfPart,
  standMateOf,
  standRow,
} from "./row-group.js";
import { snapToGrid } from "./snap-to-grid.js";

export type { Hold };
export {
  connectorCompatibility,
  crossedObstacles,
  formRow,
  hangingTogether,
  holdLike,
  holdOf,
  metByRow,
  noOverlap,
  obstacleCrossings,
  obstacleOnTheWay,
  obstacleRefusal,
  obstacleShift,
  partsOfRow,
  release as releaseHold,
  row,
  rowGroup,
  rowKindOf,
  rowlessRunOf,
  rowMember,
  rowOf,
  rowOfPart,
  rowParts,
  snapToGrid,
  standMateOf,
  standRow,
  typeBehaviours,
  typeRowOf,
};

/** The behaviours every editor knows by default. */
export const builtInBehaviours: readonly Behaviour[] = [
  snapToGrid,
  connectorCompatibility,
  noOverlap,
  row,
  rowGroup,
  rowMember,
];
