// Actions a user means, turned into the core commands that carry them out. Shared by
// clients so that none of them repeats how a gesture becomes commands. Depends on the
// core only and names no domain: what it does follows from the catalog.

export {
  addToAssemblyOn,
  type Commands,
  moveOn,
} from "./assembly.js";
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
  type ActionResult,
  type AttachResult,
  addToAssembly,
  attach,
  move,
  nextId,
  type RemoveResult,
  remove,
  type Session,
  type Step,
  startSession,
  supportingParts,
  undo,
} from "./session.js";
