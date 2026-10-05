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
      if (def.required && !mated) {
        gaps.push({ entity: id, kind: "unconnected", connector: def.name });
      }
    }
  }
  return gaps;
}
