import type { Command, ConnectorRef, EntityId, Model, Vec3 } from "./api.js";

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

/**
 * The commands that make the ground at `point` where none is yet, as the model's domain
 * modules say (see `DomainModule.makeGround`): the first that makes one. Pure.
 */
export function makeGroundAt(model: Model, point: Vec3): readonly Command[] {
  for (const module of model.modules ?? []) {
    const made = module.makeGround?.(model, point) ?? [];
    if (made.length > 0) return made;
  }
  return [];
}

/**
 * Whether the line or surface connector `ref` reaches `point` (in the world): unless a
 * domain module says it does not (see `DomainModule.covers`), as a room's floor does not
 * reach past its room's outline. Pure.
 */
export function covers(model: Model, ref: ConnectorRef, point: Vec3): boolean {
  return !(model.modules ?? []).some(
    (m) => m.covers?.(model, ref, point) === false,
  );
}

/**
 * The middle of the line or surface connector `ref` (in the world) as the model's domain
 * modules say (see `DomainModule.middle`): the first that names one, or undefined. Pure.
 */
export function middleAsDomainSays(
  model: Model,
  ref: ConnectorRef,
): Vec3 | undefined {
  for (const module of model.modules ?? []) {
    const middle = module.middle?.(model, ref);
    if (middle !== undefined) return middle;
  }
  return undefined;
}

/**
 * The entities whose connectors parts mate with when they are on `id`, besides its own,
 * as the model's domain modules say (see `DomainModule.carriers`). Pure.
 */
export function carriersOf(model: Model, id: EntityId): EntityId[] {
  return (model.modules ?? []).flatMap((m) => [
    ...(m.carriers?.(model, id) ?? []),
  ]);
}
