// Actions a user means, turned into the core commands that carry them out. Shared by
// clients so that none of them repeats how a gesture becomes commands. Depends on the
// core only and names no domain: what it does follows from the catalog.

export {
  addToAssemblyOn,
  type Commands,
  deletedWhole,
  heldBy,
  moveOn,
} from "./assembly.js";
export { addCatalogs, missingFrom } from "./catalogs.js";
export { type CheckFinding, checkFindings } from "./checks.js";
export {
  attachingConnectors,
  distance,
  kindsMatingWith,
  openConnectors,
  type Place,
  placement,
  placesFor,
  requiredConnectors,
  type Support,
  supportedAttachments,
  supportsFor,
} from "./connectors.js";
export { type RemoveResult, remove } from "./delete.js";
export {
  canExchange,
  canExchangeSlotType,
  type Exchanged,
  exchange,
  exchangeable,
  exchangeSlotType,
  exchangesFor,
} from "./exchange.js";
export {
  adoptCommands,
  contentsOf,
  floorConnectorOf,
  floorMatesOf,
  groundAimedAt,
  groundOf,
  liftOn,
  lowerOn,
  offGroundOn,
  ownerOf,
  ownsGround,
  referencePart,
  regroundOn,
  standFreeOn,
  standsFree,
} from "./ground.js";
export {
  GUIDE_OFF,
  type GuidePoint,
  guideShift,
  guidesAlong,
  pointGuidesOf,
} from "./guides.js";
export {
  type Frame,
  frameOnLine,
  type Hosting,
  type HostNear,
  heldConnectorOf,
  heldOn,
  hostOf,
  hostsNear,
  isHost,
  worldOf,
} from "./hosts.js";
export { intentBehaviours, registerIntents } from "./intents.js";
export {
  type Landing,
  type LandingRules,
  land,
  landingsOf,
  landOn,
  type Needed,
  neededBy,
  openNeeds,
  optionRankOf,
  requiredOf,
} from "./landing.js";
export {
  type LineMate,
  lineMatesOf,
  nearestAlong,
  nearestUp,
  type SurfaceHit,
  slide,
  slideOn,
  surfaceHit,
} from "./lines.js";
export {
  addOptions,
  type FirstPlace,
  hangsOrStands,
  type OptionsAsk,
  type PlaceOption,
  pickOption,
  samePlace,
} from "./options.js";
export { type PlaceAsk, place, type Ray } from "./place.js";
export {
  copyOn,
  FIT,
  fitOn,
  offeredConnectors,
  partsOf,
  placedParts,
  primaryMateOf,
  replaceOn,
  replaceWithReference,
  updateReference,
} from "./references.js";
export { type Moving, releaseOf, whatMoves } from "./release.js";
export {
  formRows,
  rowlessRuns,
  standRows,
  unstoodRows,
} from "./rows.js";
export {
  changeKeepingRuns,
  isFreeRun,
  isRunPart,
  keepRunsWithinLines,
  type LineNear,
  linesNear,
  needsALine,
  neighbourOf,
  RUN_SNAP,
  type RunRoot,
  type RunTarget,
  runConnectorsOf,
  runOf,
  runPartAlong,
  runPartSpan,
  runPartUp,
  runRootOf,
  type Side,
} from "./runs.js";
export {
  type ActionResult,
  type AttachResult,
  act,
  addToAssembly,
  assemblyAt,
  attach,
  type Maker,
  move,
  type NewId,
  nextId,
  redo,
  SCENE_LABEL,
  type Session,
  type Step,
  sceneAction,
  startSession,
  supportingParts,
  undo,
} from "./session.js";
export {
  anchorOf,
  articlesOf,
  breakTemplate,
  categoriesOf,
  deleteSlotType,
  emptySlotAt,
  fits,
  followSlotType,
  follows,
  footprintDistance,
  isChildOf,
  moveMember,
  movesAlone,
  pushSlotType,
  relativeTo,
  SLOT_SNAP,
  type SlotTarget,
  slotOf,
  slotTypeArticle,
  slotTypeMembers,
  slotTypeOf,
  templateGroupAt,
  templateGroupOf,
  templateOf,
  turnSlotType,
} from "./templates.js";
export {
  deleteStandingOn,
  emptyMatingSlotAt,
  type MatingSlot,
  matingSlotOf,
  matingSlotsOn,
  type OnTop,
  partOnTop,
  standingConnectorOf,
  standingOn,
  standsOnTops,
  type TopPlace,
  topAt,
  topOf,
} from "./tops.js";
export { type TransformAsk, transform } from "./transform.js";
