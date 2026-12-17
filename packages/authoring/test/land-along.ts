// Moving a part that lines up in rows by the landing (see "One move for everything" in
// the spec), asked for as a place on a line: the move in the world that asks for its
// back to be `along` metres along `line` (its own row's line by default) and, on a
// surface, `up` metres up it, as a drag to there would.

import {
  type ConnectorRef,
  connectorDefinition,
  type EntityId,
  type Vec3,
} from "@space-model/core";
import { placement } from "../src/connectors.js";
import { frameOf, frameOnLine, partFor, worldOf } from "../src/hosts.js";
import {
  type ActionResult,
  land,
  runConnectorsOf,
  runOf,
  runPartUp,
  runRootOf,
  type Session,
} from "../src/index.js";

/** Where `entity`'s middle is when it stands at `at`. */
function middleAt(
  session: Session,
  entity: EntityId,
  at: { position: Vec3; yaw: number },
): Vec3 {
  const model = session.editor.model;
  const type = model.entities.get(entity)?.components.instanceOf;
  const envelope = type ? model.types.get(type)?.envelope : undefined;
  if (!envelope) throw new Error(`${entity} has no envelope`);
  const min = envelope.min ?? [0, 0, 0];
  return worldOf(at, {
    position: [
      min[0] + envelope.size[0] / 2,
      min[1] + envelope.size[1] / 2,
      min[2] + envelope.size[2] / 2,
    ],
    yaw: 0,
  }).position;
}

/** The move in the world that asks for `entity`'s back to be `along` (and `up`) on `line`. */
export function byTo(
  session: Session,
  entity: EntityId,
  along: number,
  line?: ConnectorRef,
  up?: number,
): Vec3 {
  const model = session.editor.model;
  const run = runConnectorsOf(model, entity);
  const target = line ?? runRootOf(model, entity)?.line;
  const now = placement(model, entity);
  if (!run || !target || !now) throw new Error(`${entity} is not on a line`);
  const surface = connectorDefinition(model, target)?.surface !== undefined;
  const height = surface ? (up ?? runPartUp(model, entity)) : undefined;
  const back = connectorDefinition(model, { entity, connector: run.back });
  const there = frameOnLine(model, target, along, height);
  if (!back || !there) throw new Error("the line is not placed");
  const pose = partFor(there, frameOf(back));
  const from = middleAt(session, entity, now);
  const to = middleAt(session, entity, pose);
  return [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
}

/** Moves `entity` by the landing to where `byTo` asks for. */
export function landAlong(
  session: Session,
  entity: EntityId,
  along: number,
  line?: ConnectorRef,
  up?: number,
): ActionResult {
  return land(session, entity, byTo(session, entity, along, line, up));
}

/** Moves `entity`'s whole row by `by` by the landing, the row selected with it. */
export function landRow(
  session: Session,
  entity: EntityId,
  by: Vec3,
): ActionResult {
  return land(session, entity, by, undefined, false, {
    with: runOf(session.editor.model, entity),
  });
}

/** Moves `entity`'s whole row by the landing to where `byTo` asks for `entity`. */
export function landRowAlong(
  session: Session,
  entity: EntityId,
  along: number,
  line?: ConnectorRef,
  up?: number,
): ActionResult {
  return landRow(session, entity, byTo(session, entity, along, line, up));
}
