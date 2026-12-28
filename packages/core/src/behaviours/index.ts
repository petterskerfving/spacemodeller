import type { Behaviour } from "../api.js";
import { connectorCompatibility } from "./connector-compatibility.js";
import {
  COVERS_HOLE,
  coveredHoles,
  crossedObstacles,
  noOverlap,
  obstacleCrossings,
  obstacleOnTheWay,
  obstacleRefusal,
  obstacleShift,
} from "./no-overlap.js";
import {
  partRow,
  rowlessRunOf,
  rowOf,
  rowParts,
  typeRowOf,
  waysOf,
  waysOfPart,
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

export { set } from "./set.js";
export {
  COVERS_HOLE,
  connectorCompatibility,
  coveredHoles,
  crossedObstacles,
  formRow,
  hangingTogether,
  noOverlap,
  obstacleCrossings,
  obstacleOnTheWay,
  obstacleRefusal,
  obstacleShift,
  partRow,
  partsOfRow,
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
  typeRowOf,
  waysOf,
  waysOfPart,
};

/** The behaviours every editor knows by default. */
export const builtInBehaviours: readonly Behaviour[] = [
  snapToGrid,
  connectorCompatibility,
  noOverlap,
  rowGroup,
  rowMember,
];
