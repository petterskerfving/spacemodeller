// Advice on how parts stand to each other, from the catalogs' checks: parts of one
// category at least so far from parts of another along the line they stand on, or round
// an inside corner onto the line beside it, or from its ends. A computed status like the
// incomplete list, never a refusal. Names no domain: what is checked follows from the
// catalog, and a corner is wherever two lines' ends meet (see "Checks" in the spec).

import {
  alongLine,
  type CatalogCheck,
  type ConnectorRef,
  connectorDefinition,
  connectorsOf,
  type EntityId,
  lineSpan,
  type Model,
  type TypeRef,
  type Vec3,
} from "@space-model/core";
import { placement } from "./connectors.js";
import { frameOf, rotateY, unit, worldOf } from "./hosts.js";
import { runConnectorsOf, runPartSpan } from "./runs.js";

/** How far short of `atLeast` a distance may be and still count as kept (metres). */
const KEPT = 1e-6;

/** How close two lines' ends must be to meet at a corner (metres). */
const CORNER = 1e-3;

/** A place where a check's advice is not followed. */
export interface CheckFinding {
  readonly check: TypeRef;
  readonly advice: string;
  /** The part of the check's `from` category, then the part of its `to` category, if any. */
  readonly entities: readonly EntityId[];
  /**
   * Edge to edge along the line, in metres; round a corner, along the rows' fronts from
   * one part's front corner to the other's. 0 where they touch.
   */
  readonly distance: number;
  readonly atLeast: number;
}

/**
 * Where the model's checks are not followed, check by check in the order installed. Only
 * parts in runs on a line count, each compared with parts on the same line, and with
 * parts on a line that meets it at an inside corner; a line's ends count only where the
 * line has both.
 */
export function checkFindings(model: Model): CheckFinding[] {
  const spans = new Map<
    EntityId,
    NonNullable<ReturnType<typeof runPartSpan>>
  >();
  const categories = new Map<EntityId, readonly string[]>();
  for (const [id, entity] of model.entities) {
    const type = entity.components.instanceOf;
    const cats = type ? model.types.get(type)?.categories : undefined;
    if (!cats || cats.length === 0) continue;
    const span = runPartSpan(model, id);
    if (!span) continue;
    spans.set(id, span);
    categories.set(id, cats);
  }
  const having = (category: string) =>
    [...categories].filter(([, c]) => c.includes(category)).map(([id]) => id);
  const out: CheckFinding[] = [];
  for (const check of model.checks?.values() ?? []) {
    out.push(...findingsOf(model, check, spans, having));
  }
  return out;
}

function findingsOf(
  model: Model,
  check: CatalogCheck,
  spans: ReadonlyMap<EntityId, NonNullable<ReturnType<typeof runPartSpan>>>,
  having: (category: string) => EntityId[],
): CheckFinding[] {
  const { from, to, toLineEnd, atLeast } = check.spacing;
  const finding = (entities: EntityId[], distance: number): CheckFinding => ({
    check: check.id,
    advice: check.advice,
    entities,
    distance: Math.max(0, distance),
    atLeast,
  });
  const out: CheckFinding[] = [];
  for (const a of having(from)) {
    const span = spans.get(a);
    if (!span) continue;
    if (toLineEnd) {
      const ends = endsOf(model, span.line);
      if (!ends) continue;
      const distance = Math.min(span.from - ends[0], ends[1] - span.to);
      if (distance < atLeast - KEPT) out.push(finding([a], distance));
      continue;
    }
    for (const b of to === undefined ? [] : having(to)) {
      const other = spans.get(b);
      // Each pair once, even where a check keeps a category from itself.
      if (b === a || !other) continue;
      if (from === to && b < a) continue;
      const distance = sameRef(span.line, other.line)
        ? Math.max(other.from - span.to, span.from - other.to)
        : roundCorner(model, { id: a, ...span }, { id: b, ...other });
      if (distance !== undefined && distance < atLeast - KEPT) {
        out.push(finding([a, b], distance));
      }
    }
  }
  return out;
}

/** Where `line` starts and ends along it, or undefined unless it has both ends. */
function endsOf(model: Model, line: ConnectorRef) {
  const def = connectorDefinition(model, line);
  const along = def && alongLine(def);
  return along ? lineSpan(along) : undefined;
}

function sameRef(a: ConnectorRef, b: ConnectorRef): boolean {
  return a.entity === b.entity && a.connector === b.connector;
}

type Placed = NonNullable<ReturnType<typeof runPartSpan>> & {
  readonly id: EntityId;
};

/** A line in the world, on the floor's plane: where it starts, its direction and ends. */
function worldLine(model: Model, line: ConnectorRef) {
  const def = connectorDefinition(model, line);
  const along = def && alongLine(def);
  const ends = along && lineSpan(along);
  const at = placement(model, line.entity);
  if (!def || !along || !ends || !at) return undefined;
  const frame = { position: at.position, yaw: at.yaw ?? 0 };
  const start = worldOf(frame, frameOf(def)).position;
  return { start, direction: unit(rotateY(along.direction, frame.yaw)), ends };
}

/** Which way a part's front faces, in the world, and how far it stands out from its line. */
function front(model: Model, id: EntityId) {
  const at = placement(model, id);
  const entity = model.entities.get(id);
  const type = entity?.components.instanceOf;
  const def = type ? model.types.get(type) : undefined;
  const run = runConnectorsOf(model, id);
  const back = connectorsOf(model, id).find((c) => c.name === run?.back);
  if (!at || !def || !back) return undefined;
  const envelope = def.envelope;
  const reach = envelope
    ? (envelope.min?.[2] ?? 0) + envelope.size[2] - back.frame.position[2]
    : 0;
  return { facing: rotateY([0, 0, 1], at.yaw ?? 0), depth: Math.max(0, reach) };
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[2] * b[2];

/**
 * How far apart two parts on lines that meet at an inside corner are, along their rows'
 * fronts: from each part's front corner nearer the corner to where the two fronts meet,
 * each front as far out from its line as its part's depth. Undefined where the lines do
 * not meet, or meet at an outside corner.
 */
function roundCorner(model: Model, a: Placed, b: Placed): number | undefined {
  const lineA = worldLine(model, a.line);
  const lineB = worldLine(model, b.line);
  const frontA = front(model, a.id);
  const frontB = front(model, b.id);
  if (!lineA || !lineB || !frontA || !frontB) return undefined;
  let best: number | undefined;
  for (const endA of [0, 1] as const) {
    for (const endB of [0, 1] as const) {
      const pA = pointOn(lineA, lineA.ends[endA]);
      const pB = pointOn(lineB, lineB.ends[endB]);
      if (Math.hypot(pA[0] - pB[0], pA[2] - pB[2]) > CORNER) continue;
      // Away from the corner along each line, and how far each part is from it.
      const uA = endA === 1 ? scale(lineA.direction, -1) : lineA.direction;
      const uB = endB === 1 ? scale(lineB.direction, -1) : lineB.direction;
      const gapA = endA === 1 ? lineA.ends[1] - a.to : a.from - lineA.ends[0];
      const gapB = endB === 1 ? lineB.ends[1] - b.to : b.from - lineB.ends[0];
      // Inside: each line leaves the corner on the other row's front side.
      if (dot(uB, frontA.facing) <= 0 || dot(uA, frontB.facing) <= 0) continue;
      const meet = frontsMeet(uA, frontA, uB, frontB);
      if (!meet) continue;
      const distance = gapA - meet.alongA + (gapB - meet.alongB);
      best = best === undefined ? distance : Math.min(best, distance);
    }
  }
  return best;
}

/**
 * Where two rows' fronts meet, as how far from the corner along each line: the front of
 * a row on the line away from the corner along `uA` runs `depth` out along its facing.
 */
function frontsMeet(
  uA: Vec3,
  a: { facing: Vec3; depth: number },
  uB: Vec3,
  b: { facing: Vec3; depth: number },
): { alongA: number; alongB: number } | undefined {
  // uA·t − uB·s = facingB·depthB − facingA·depthA, on the floor's plane.
  const r: Vec3 = [
    b.facing[0] * b.depth - a.facing[0] * a.depth,
    0,
    b.facing[2] * b.depth - a.facing[2] * a.depth,
  ];
  const det = -uA[0] * uB[2] + uB[0] * uA[2];
  if (Math.abs(det) < 1e-9) return undefined;
  return {
    alongA: (-r[0] * uB[2] + uB[0] * r[2]) / det,
    alongB: (uA[0] * r[2] - uA[2] * r[0]) / det,
  };
}

function pointOn(line: { start: Vec3; direction: Vec3 }, along: number): Vec3 {
  return [
    line.start[0] + line.direction[0] * along,
    line.start[1] + line.direction[1] * along,
    line.start[2] + line.direction[2] * along,
  ];
}

function scale(v: Vec3, k: number): Vec3 {
  return [v[0] * k, v[1] * k, v[2] * k];
}
