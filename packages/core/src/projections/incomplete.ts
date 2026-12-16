import type { ConnectorDef, EntityId, Gap, Mate, Model } from "../api.js";
import { rowOf } from "../behaviours/row.js";
import { scope } from "../groups.js";
import { solve } from "../placement.js";

/**
 * What is still missing: parts that are not placed, and required connectors without a
 * mate. A computed status, not a validation error. With `root`, covers what is in that group.
 */
export function incomplete(
  model: Model,
  options: { root?: EntityId } = {},
): Gap[] {
  const placements = solve(model).placements;
  // Worked out once, and only when a connector asks.
  let offers: Map<string, Set<EntityId>> | undefined;
  const offersNow = () => {
    if (!offers) offers = offered(model);
    return offers;
  };
  const gaps: Gap[] = [];
  for (const id of scope(model, options.root)) {
    const entity = model.entities.get(id);
    if (!entity) continue;
    const mates = entity.components.mates ?? [];
    // Connectors a module derives for it, such as a model reference's.
    for (const module of model.modules ?? []) {
      for (const def of module.connectors?.(model, id) ?? []) {
        const required =
          def.required === "when-available"
            ? available(model, offersNow(), id, def.kind)
            : def.required === true;
        if (required && !mates.some((m) => m.connector === def.name)) {
          gaps.push({ entity: id, kind: "unconnected", connector: def.name });
        }
      }
    }
    const typeRef = entity.components.instanceOf;
    if (typeRef === undefined) continue;
    if (!placements.has(id)) gaps.push({ entity: id, kind: "unplaced" });
    for (const def of model.types.get(typeRef)?.connectors ?? []) {
      // Met by its own mate, or by a mate of a connector that stands in for it.
      const mated = (entity.components.mates ?? []).some(
        (m) =>
          m.connector === def.name ||
          standsInFor(model, typeRef, m.connector, def.name),
      );
      const required =
        def.required === "when-available"
          ? available(model, offersNow(), id, def.kind)
          : def.required === true;
      if (required && !mated && !metByRun(model, id, def.name)) {
        gaps.push({ entity: id, kind: "unconnected", connector: def.name });
      }
    }
  }
  return gaps;
}

/**
 * True if `connector` of `type` says it meets the requirement of `other` once mated
 * (`instead`), such as a hood's connector held by a stove's line for its wall back.
 */
function standsInFor(
  model: Model,
  type: string,
  connector: string,
  other: string,
): boolean {
  return (
    model.types.get(type)?.connectors?.find((c) => c.name === connector)
      ?.instead === other
  );
}

/** True if the kinds `a` and `b` can be mated, as either kind's `matesWith` says. */
function matesWith(model: Model, a: string, b: string): boolean {
  return (
    (model.connectorKinds.get(a)?.matesWith.includes(b) ?? false) ||
    (model.connectorKinds.get(b)?.matesWith.includes(a) ?? false)
  );
}

/**
 * The connector kinds the model offers, each with the entities that offer it: their
 * types' connectors and those a domain module derives for them.
 */
function offered(model: Model): Map<string, Set<EntityId>> {
  const out = new Map<string, Set<EntityId>>();
  const add = (kind: string, id: EntityId) => {
    const ids = out.get(kind) ?? new Set<EntityId>();
    ids.add(id);
    out.set(kind, ids);
  };
  for (const [id, entity] of model.entities) {
    const typeRef = entity.components.instanceOf;
    const mates = entity.components.mates ?? [];
    for (const c of [
      ...(typeRef ? (model.types.get(typeRef)?.connectors ?? []) : []),
      ...(model.modules ?? []).flatMap(
        (module) => module.connectors?.(model, id) ?? [],
      ),
    ]) {
      if (hasRoom(c, mates)) add(c.kind, id);
    }
  }
  return out;
}

/**
 * True while `def` can take another mate (see "How many a connector holds" in the spec):
 * up to its `holds`; without one, a line, surface or lattice always, and a point until
 * it is mated.
 */
export function hasRoom(def: ConnectorDef, mates: readonly Mate[]): boolean {
  const taken = mates.filter((m) => m.connector === def.name).length;
  if (def.holds !== undefined) return taken < def.holds;
  if (def.line || def.surface) return true;
  if (def.grid) return taken < def.grid.columns * def.grid.rows;
  return taken === 0;
}

/**
 * True if an entity other than `self` offers a connector of a kind that `kind` mates
 * with, and with room for it (`hasRoom`): then a `"when-available"` connector of that
 * kind is required. So a hood on the wall needs no stove while every stove has its hood.
 */
function available(
  model: Model,
  offers: ReadonlyMap<string, ReadonlySet<EntityId>>,
  self: EntityId,
  kind: string,
): boolean {
  for (const [offeredKind, ids] of offers) {
    if (!matesWith(model, kind, offeredKind)) continue;
    if (ids.size > 1 || !ids.has(self)) return true;
  }
  return false;
}

/**
 * True if `connector` is the back of a run part whose run has a part with its back mated:
 * a run stands on its line by one part, and the others hang on it by their sides (see
 * "Runs along a line" in the spec), so the run's back is met for all of them.
 */
function metByRun(model: Model, id: EntityId, connector: string): boolean {
  const runOf = (e: EntityId) => {
    const type = model.entities.get(e)?.components.instanceOf;
    return rowOf(model, type);
  };
  if (runOf(id)?.back !== connector) return false;
  const seen = new Set<EntityId>([id]);
  const queue = [id];
  while (queue.length > 0) {
    const at = queue.pop() as EntityId;
    const run = runOf(at);
    if (!run) continue;
    for (const m of model.entities.get(at)?.components.mates ?? []) {
      if (m.connector === run.back) return true;
      if (m.connector !== run.left && m.connector !== run.right) continue;
      const other = m.other.entity;
      if (!seen.has(other) && runOf(other)) {
        seen.add(other);
        queue.push(other);
      }
    }
  }
  return false;
}
