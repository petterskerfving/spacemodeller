// Placing by the place intent (see "The place intent" in the spec), asked for as a
// test sets a model up: at a transform in the world, with a row part's back at a place
// on a line, or standing at a place on a top. Each asks `place` for the point and facing
// that puts the item there, as a client's gesture would.

import {
  type ConnectorRef,
  connectorDefinition,
  rowOf,
  type TypeRef,
  type Vec3,
} from "@space-model/core";
import { frameOf, frameOnLine, partFor } from "../src/hosts.js";
import {
  type ActionResult,
  place,
  type Session,
  type TopPlace,
} from "../src/index.js";
import { standingConnectorOf } from "../src/tops.js";

/**
 * Places `item`, a type or a template, with its origin asked at `transform`, facing its
 * yaw; drawn into a set's free slot near it when `snap`.
 */
export function placeAt(
  session: Session,
  item: TypeRef,
  transform: { readonly position: Vec3; readonly yaw?: number },
  snap = false,
): ActionResult {
  return place(session, item, {
    at: transform.position,
    ...(transform.yaw === undefined ? {} : { yaw: transform.yaw }),
    ...(snap ? { snap: true } : {}),
  });
}

/**
 * Places a part of `type`, which lines up in rows, asked with its back `along` metres
 * along `line` and, on a surface such as a wall, `up` metres up it (by default as high
 * as its type's row says).
 */
export function placeAlong(
  session: Session,
  type: TypeRef,
  line: ConnectorRef,
  along: number,
  up?: number,
): ActionResult {
  const model = session.editor.model;
  const run = rowOf(model, type);
  const back = model.types
    .get(type)
    ?.connectors?.find((c) => c.name === run?.back);
  const def = connectorDefinition(model, line);
  if (!run || !back || !def) throw new Error(`${type} has no line to go on`);
  const height = def.surface ? (up ?? run.up ?? 0) : 0;
  const there = frameOnLine(model, line, along, height);
  if (!there) throw new Error(`${line.entity} is not placed`);
  const pose = partFor(there, frameOf(back));
  return place(session, type, { at: pose.position, yaw: pose.yaw });
}

/** Places a part of `type` asked to stand at `at` on a top, facing `facing` in the world. */
export function placeOnTopAt(
  session: Session,
  type: TypeRef,
  at: TopPlace,
  facing = 0,
): ActionResult {
  const model = session.editor.model;
  const own = standingConnectorOf(model, type);
  const there = frameOnLine(model, at.top, at.along, at.up);
  if (!own || !there) throw new Error(`${type} has no top to stand on`);
  const pose = partFor(
    { position: there.position, yaw: facing + (own.frame.yaw ?? 0) },
    frameOf(own),
  );
  return place(session, type, { at: pose.position, yaw: facing });
}
