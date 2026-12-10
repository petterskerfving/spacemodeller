// The web view's session: the demo scene it starts from, and hints about where a part
// fits. How an action becomes commands lives in @space-model/authoring.

import {
  attach,
  distance,
  kindsMatingWith,
  openConnectors,
  type Session,
  startSession,
} from "@space-model/authoring";
import type { Command, TypeRef } from "@space-model/core";
import { demoShelfCatalog } from "@space-model/storage";
import type { Spot } from "./scene.js";

export {
  type AttachResult,
  attach,
  type RemoveResult,
  remove,
  type Session,
  type Step,
  undo,
} from "@space-model/authoring";

/** The group new parts join, as in the CLI's example unit. */
export const UNIT = "unit";

/** Two side panels standing 0.6 m apart, as in the CLI's shelving-unit example. */
export const demoSeed: readonly Command[] = [
  { type: "CreateEntity", id: UNIT, label: "Bookcase" },
  {
    type: "CreateEntity",
    id: "panel-left",
    instanceOf: "side-panel@1",
    transform: { position: [0, 0, 0] },
  },
  {
    type: "CreateEntity",
    id: "panel-right",
    instanceOf: "side-panel@1",
    transform: { position: [0.636, 0, 0.288], yaw: Math.PI },
  },
  { type: "AddToGroup", group: UNIT, member: "panel-left" },
  { type: "AddToGroup", group: UNIT, member: "panel-right" },
];

/** The demo shelf: its catalog and the two panels; new parts join the unit. */
export function startDemoSession(): Session {
  return startSession(demoShelfCatalog, demoSeed, { group: UNIT });
}

/** Spots further than this (metres) from a waiting connector are not tried by `snugSpots`. */
const NEAR = 0.05;
/** With this many spots or fewer, `snugSpots` tries them all. */
const FEW = 24;

/**
 * The spots where a new part of `type` would make more than one connection, so that it
 * also completes something already there, such as the hole under a waiting shelf seat.
 * Each candidate is tried through the pipeline with `attach`, so the core decides.
 * Trying every spot would be slow with many of them, so beyond `FEW` only spots near a
 * waiting connector are tried: an open connector the new part could mate with that is
 * not itself a spot. Proximity is a shortcut, never a verdict; a part whose other
 * connectors only mate with spots (a shelf among many loose pins) then gets no marks.
 */
export function snugSpots(
  session: Session,
  type: TypeRef,
  spots: readonly Spot[],
): Set<string> {
  let candidates: readonly Spot[] = spots;
  if (spots.length > FEW) {
    const model = session.editor.model;
    const kinds = kindsMatingWith(model, type);
    const isSpot = new Set(spots.map((s) => s.key));
    const waiting = openConnectors(model, (k) => kinds.has(k)).filter(
      (o) => !isSpot.has(o.key),
    );
    candidates = spots.filter((s) =>
      waiting.some(
        (o) =>
          o.ref.entity !== s.ref.entity &&
          distance(o.position, s.position) < NEAR,
      ),
    );
  }
  const out = new Set<string>();
  for (const spot of candidates) {
    const result = attach(session, type, spot.ref);
    if (result.ok && result.mates > 1) out.add(spot.key);
  }
  return out;
}
