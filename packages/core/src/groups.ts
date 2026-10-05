import type { EntityId, Model } from "./api.js";

/** An entity and everything in it, depth first, each once. Throws for an unknown entity. */
export function subtree(model: Model, root: EntityId): EntityId[] {
  if (!model.entities.has(root)) throw new Error(`Unknown entity ${root}`);
  const seen = new Set<EntityId>();
  const visit = (id: EntityId) => {
    const entity = model.entities.get(id);
    if (!entity || seen.has(id)) return;
    seen.add(id);
    for (const member of entity.components.members ?? []) visit(member);
  };
  visit(root);
  return [...seen];
}

/** The entities a projection covers: all of them, or those in a group. */
export function scope(model: Model, root?: EntityId): EntityId[] {
  return root === undefined ? [...model.entities.keys()] : subtree(model, root);
}
