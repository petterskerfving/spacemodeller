// Advice on how parts stand to each other, from the catalogs' checks: parts of one
// category at least so far from parts of another along the line they stand on, or from
// its ends. A computed status like the incomplete list, never a refusal. Names no domain:
// what is checked follows from the catalog (see "Checks" in the spec).

import {
  alongLine,
  type CatalogCheck,
  type ConnectorRef,
  connectorDefinition,
  type EntityId,
  lineSpan,
  type Model,
  type TypeRef,
} from "@space-model/core";
import { runPartSpan } from "./runs.js";

/** How far short of `atLeast` a distance may be and still count as kept (metres). */
const KEPT = 1e-6;

/** A place where a check's advice is not followed. */
export interface CheckFinding {
  readonly check: TypeRef;
  readonly advice: string;
  /** The part of the check's `from` category, then the part of its `to` category, if any. */
  readonly entities: readonly EntityId[];
  /** Edge to edge along the line, in metres; 0 where they touch. */
  readonly distance: number;
  readonly atLeast: number;
}

/**
 * Where the model's checks are not followed, check by check in the order installed. Only
 * parts in runs on a line count, each compared with parts on the same line; a line's ends
 * count only where the line has both.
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
      if (b === a || !other || !sameRef(span.line, other.line)) continue;
      if (from === to && b < a) continue;
      const distance = Math.max(other.from - span.to, span.from - other.to);
      if (distance < atLeast - KEPT) out.push(finding([a, b], distance));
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
