import type { EntityId, Model, Vec3 } from "./api.js";

/**
 * What a part standing free at `point` (in the world) stands on, as the model's domain
 * modules say (see `DomainModule.ground`): the first that names one, or undefined for
 * the world's floor. Pure.
 */
export function groundAt(model: Model, point: Vec3): EntityId | undefined {
  for (const module of model.modules ?? []) {
    const ground = module.ground?.(model, point);
    if (ground !== undefined) return ground;
  }
  return undefined;
}

/** True for an entity a domain module stands free parts on (see `groundAt`). Pure. */
export function isGround(model: Model, id: EntityId): boolean {
  return (model.modules ?? []).some((m) => m.isGround?.(model, id) === true);
}
