import type { EntityId, Gap, Model } from "../api.js";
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
  const gaps: Gap[] = [];
  for (const id of scope(model, options.root)) {
    const entity = model.entities.get(id);
    const typeRef = entity?.components.instanceOf;
    if (!entity || typeRef === undefined) continue;
    if (!placements.has(id)) gaps.push({ entity: id, kind: "unplaced" });
    for (const def of model.types.get(typeRef)?.connectors ?? []) {
      const mated = (entity.components.mates ?? []).some(
        (m) => m.connector === def.name,
      );
      const required =
        def.required === "when-available"
          ? available(model, id, def.kind)
          : def.required === true;
      if (required && !mated && !metByRun(model, id, def.name)) {
        gaps.push({ entity: id, kind: "unconnected", connector: def.name });
      }
    }
  }
  return gaps;
}

/** True if the kinds `a` and `b` can be mated, as either kind's `matesWith` says. */
function matesWith(model: Model, a: string, b: string): boolean {
  return (
    (model.connectorKinds.get(a)?.matesWith.includes(b) ?? false) ||
    (model.connectorKinds.get(b)?.matesWith.includes(a) ?? false)
  );
}

/**
 * True if an entity other than `self` has a connector of a kind that `kind` mates with,
 * its type's or one a domain module derives: then a `"when-available"` connector of
 * that kind is required.
 */
function available(model: Model, self: EntityId, kind: string): boolean {
  for (const [id, entity] of model.entities) {
    if (id === self) continue;
    const typeRef = entity.components.instanceOf;
    const own = typeRef ? (model.types.get(typeRef)?.connectors ?? []) : [];
    if (own.some((c) => matesWith(model, kind, c.kind))) return true;
    for (const module of model.modules ?? []) {
      const derived = module.connectors?.(model, id) ?? [];
      if (derived.some((c) => matesWith(model, kind, c.kind))) return true;
    }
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
    return type ? model.types.get(type)?.run : undefined;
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
