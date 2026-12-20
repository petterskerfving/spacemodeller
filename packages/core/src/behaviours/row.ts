// Lining up side by side (see "Runs along a line" and "Rows are entities" in the spec): what
// a part's type says of the row it lines up in (`run` or `row`), its neighbours by their
// side mates, and the check that no part stands past its line's ends. A row's reactions
// are its row type's behaviours (`row-group`, `row-member`); the per-part `row` behaviour
// and its hold, handed from part to part, went with the eighth slice of "Rows are
// entities" (decided with the owner 20 Dec 2026). Pure.

import type {
  CatalogType,
  ConnectorRef,
  EntityId,
  Model,
  RunConnectors,
  TypeRef,
  Vec3,
  Violation,
} from "../api.js";
import {
  alongLine,
  connectorDefinition,
  type Frame,
  lineSpan,
  localFrame,
  rotateY,
  unit,
} from "../connectors.js";
import { solve, worldFrame } from "../placement.js";
import {
  hangingTogether,
  rowOfPart,
  sharedRowType,
  standMateOf,
} from "./row-group.js";

export type Side = "left" | "right";

/**
 * The connectors parts of `type` line up by, if they line up in rows: its `row`, or the
 * older `run`, which names the same connectors and forms rows of the generic row type.
 */
export function typeRowOf(type: CatalogType): RunConnectors | undefined {
  const c = type.row ?? type.run;
  if (!c) return undefined;
  const { back, left, right, up } = c;
  return { back, left, right, ...(up === undefined ? {} : { up }) };
}

/**
 * The parts hanging together with `entity` by their mates, `entity` first, that line up
 * in rows, are in no row, and may share a row with it (`sharedRowType`).
 */
export function rowlessRunOf(model: Model, entity: EntityId): EntityId[] {
  const rowless = [...model.entities.keys()].filter(
    (id) =>
      rowOfPart(model, id) === undefined &&
      partRow(model, id) !== undefined &&
      sharedRowType(model, entity, id) !== undefined,
  );
  const group =
    hangingTogether(model, rowless).find((g) => g.includes(entity)) ?? [];
  return [entity, ...group.filter((id) => id !== entity)];
}

/** The row parts of `type` line up in, if they do (see `row`). */
export function rowOf(
  model: Model,
  type: TypeRef | undefined,
): RunConnectors | undefined {
  const t = type === undefined ? undefined : model.types.get(type);
  return t ? typeRowOf(t) : undefined;
}

/** The row `entity` lines up in, if it does. */
function partRow(model: Model, entity: EntityId): RunConnectors | undefined {
  return rowOf(model, model.entities.get(entity)?.components.instanceOf);
}

/** Which side of its row `connector` is, if it is one. */
export function sideOf(
  row: RunConnectors,
  connector: string,
): Side | undefined {
  if (connector === row.left) return "left";
  if (connector === row.right) return "right";
  return undefined;
}

/**
 * The neighbour mated with `entity`'s `side`: a side of another part in a row. Undefined
 * where the side is free.
 */
export function neighbour(
  model: Model,
  entity: EntityId,
  side: Side,
): ConnectorRef | undefined {
  const own = partRow(model, entity);
  if (!own) return undefined;
  for (const mate of model.entities.get(entity)?.components.mates ?? []) {
    if (mate.connector !== own[side]) continue;
    const theirs = partRow(model, mate.other.entity);
    if (theirs && sideOf(theirs, mate.other.connector)) return mate.other;
  }
  return undefined;
}

/**
 * The parts `entity`'s row reaches from it on `side`, nearest first, following each
 * part's neighbour on that side.
 */
export function beyond(model: Model, entity: EntityId, side: Side): EntityId[] {
  const out: EntityId[] = [];
  const seen = new Set<EntityId>([entity]);
  for (let at = neighbour(model, entity, side); at; ) {
    if (seen.has(at.entity)) break;
    seen.add(at.entity);
    out.push(at.entity);
    at = neighbour(model, at.entity, side);
  }
  return out;
}

/** The parts of `entity`'s row from left to right. */
export function rowParts(model: Model, entity: EntityId): EntityId[] {
  if (!partRow(model, entity)) return [];
  return [
    ...beyond(model, entity, "left").reverse(),
    entity,
    ...beyond(model, entity, "right"),
  ];
}

const solutions = new WeakMap<Model, ReadonlyMap<EntityId, Frame>>();

/** Where everything placed stands in `model`'s world, worked out once per model. */
function placements(model: Model): ReadonlyMap<EntityId, Frame> {
  let found = solutions.get(model);
  if (!found) {
    found = solve(model).placements;
    solutions.set(model, found);
  }
  return found;
}

/** Where `entity` stands in `model`'s world. */
function placed(model: Model, entity: EntityId): Frame | undefined {
  return placements(model).get(entity);
}

/** Past this, a part stands past its line's end (metres). */
const END_TOLERANCE = 1e-3;

/**
 * How far past the ends of the line or surface it stands on by its back each part of
 * `parts` stands, by part: measured at its sides along it, each part on its own, as a row
 * turning a corner stands on two walls.
 */
function pastEnds(
  model: Model,
  parts: readonly EntityId[],
): Map<EntityId, number> {
  const out = new Map<EntityId, number>();
  for (const part of parts) {
    const sides = partRow(model, part);
    const stand = standMateOf(model, part);
    if (!sides || !stand || stand.connector !== sides.back) continue;
    const def = connectorDefinition(model, stand.other);
    const line = def && alongLine(def);
    const span = line && lineSpan(line);
    const lineAt = placed(model, stand.other.entity);
    const at = placed(model, part);
    if (!def || !line || !span || !lineAt || !at) continue;
    const start = worldFrame(lineAt, localFrame(def, stand.other.at)).position;
    const direction = rotateY(unit(line.direction), lineAt.yaw);
    let past = 0;
    for (const name of [sides.left, sides.right]) {
      const d = connectorDefinition(model, { entity: part, connector: name });
      if (!d) continue;
      const p = worldFrame(at, localFrame(d)).position;
      const along = dot(sub(p, start), direction);
      past = Math.max(past, span[0] - along, along - span[1]);
    }
    out.set(part, past);
  }
  return out;
}

/**
 * Wall ends: the command, with its reactions, takes a part of `entity`'s row further past
 * an end of the line it stands on by its back than it was (`past-line-end`, decided with
 * the owner 14 Dec 2026), measured at its sides within a millimetre. A part already past
 * its end, as after a wall was made shorter, is not refused for what it was. Checked by
 * `row-member` (the owner, 20 Dec 2026).
 */
export function pastLineEnd(
  model: Model,
  after: Model,
  entity: EntityId,
): Violation[] {
  if (!after.entities.has(entity)) return [];
  const parts = rowParts(after, entity);
  const now = pastEnds(after, parts.length > 0 ? parts : [entity]);
  const was = pastEnds(model, parts.length > 0 ? parts : [entity]);
  for (const [part, past] of now) {
    if (past <= END_TOLERANCE) continue;
    if (past <= (was.get(part) ?? 0) + 1e-9) continue;
    const name = after.entities.get(part)?.components.label ?? part;
    return [
      {
        code: "past-line-end",
        message: `${name} would take its row past the end of the line it stands on`,
        entity: part,
      },
    ];
  }
  return [];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
