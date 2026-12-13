// Actions a user means, turned into the core commands that carry them out. Shared by
// clients so that none of them repeats how a gesture becomes commands. Depends on the
// core only and names no domain: what it does follows from the catalog.

export {
  addToAssemblyOn,
  type Commands,
  moveOn,
} from "./assembly.js";
export { addCatalogs, missingFrom } from "./catalogs.js";
export {
  attachingConnectors,
  distance,
  kindsMatingWith,
  openConnectors,
  type Place,
  placement,
  placesFor,
  type Support,
  supportedAttachments,
  supportsFor,
} from "./connectors.js";
export {
  type LineMate,
  lineMatesOf,
  nearestAlong,
  slide,
  slideOn,
} from "./lines.js";
export {
  type ActionResult,
  type AttachResult,
  act,
  addToAssembly,
  attach,
  type Maker,
  move,
  type NewId,
  nextId,
  type RemoveResult,
  redo,
  remove,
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
  breakTemplate,
  categoriesOf,
  deleteSlotType,
  dragTarget,
  emptySlotAt,
  fits,
  followSlotType,
  follows,
  footprintDistance,
  moveMember,
  placeArticle,
  placeTemplate,
  pushSlotType,
  relativeTo,
  replaceArticle,
  replaceSlotType,
  slotOf,
  slotTypeArticle,
  slotTypeMembers,
  slotTypeOf,
  templateGroupAt,
  templateGroupOf,
  templateOf,
  turn,
  turnSlotType,
} from "./templates.js";
