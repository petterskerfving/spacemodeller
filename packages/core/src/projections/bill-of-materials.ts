import type { BomLine, EntityId, Model } from "../api.js";
import { scope } from "../groups.js";

/**
 * Counts parts by type, sorted by type id. A part is an entity with a type; groups and
 * other non-physical entities are not counted. With `root`, counts what is in that group.
 */
export function billOfMaterials(
  model: Model,
  options: { root?: EntityId } = {},
): BomLine[] {
  const counts = new Map<string, number>();
  for (const id of scope(model, options.root)) {
    const type = model.entities.get(id)?.components.instanceOf;
    if (type !== undefined) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([type, count]) => ({ type, count }));
}
