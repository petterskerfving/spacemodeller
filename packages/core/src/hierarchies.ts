// Spatial containment and transform parenting: two trees, each link stored on the child.
// Logical membership (groups) is separate; see groups.ts.

import type {
  Change,
  Command,
  Components,
  DispatchResult,
  EntityId,
  Model,
  Violation,
} from "./api.js";
import { domainPlacement } from "./domains.js";
import { applyChanges } from "./model.js";
import { relativeFrame, solve } from "./placement.js";

type Link = "container" | "parent";

/** The container an entity is in, if any. Throws for an unknown entity. */
export function containerOf(model: Model, id: EntityId): EntityId | undefined {
  return known(model, id).components.container;
}

/** The entities directly in a container, in model order. Throws for an unknown entity. */
export function contents(model: Model, id: EntityId): EntityId[] {
  return linked(model, id, "container");
}

/** The transform parent of an entity, if any. Throws for an unknown entity. */
export function parentOf(model: Model, id: EntityId): EntityId | undefined {
  return known(model, id).components.parent;
}

/** The entities whose transform parent is this one, in model order. Throws for an unknown entity. */
export function children(model: Model, id: EntityId): EntityId[] {
  return linked(model, id, "parent");
}

/**
 * Everything that moves with an entity: its children, theirs, and so on, each once, in
 * model order per level. Unknown ids give nothing.
 */
export function descendants(model: Model, id: EntityId): EntityId[] {
  const byParent = new Map<EntityId, EntityId[]>();
  for (const e of model.entities.values()) {
    const parent = e.components.parent;
    if (parent !== undefined)
      byParent.set(parent, [...(byParent.get(parent) ?? []), e.id]);
  }
  const found: EntityId[] = [];
  const seen = new Set<EntityId>([id]);
  for (let i = -1; i < found.length; i++) {
    const at = i < 0 ? id : (found[i] as EntityId);
    for (const child of byParent.get(at) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      found.push(child);
    }
  }
  return found;
}

function known(model: Model, id: EntityId) {
  const entity = model.entities.get(id);
  if (!entity) throw new Error(`Unknown entity ${id}`);
  return entity;
}

function linked(model: Model, id: EntityId, link: Link): EntityId[] {
  known(model, id);
  return [...model.entities.values()]
    .filter((e) => e.components[link] === id)
    .map((e) => e.id);
}

/** Whether linking `entity` under `target` would close a loop in that tree. */
function wouldCycle(
  model: Model,
  entity: EntityId,
  target: EntityId,
  link: Link,
): boolean {
  const seen = new Set<EntityId>();
  for (
    let at: EntityId | undefined = target;
    at !== undefined && !seen.has(at);
    at = model.entities.get(at)?.components[link]
  ) {
    if (at === entity) return true;
    seen.add(at);
  }
  return false;
}

function fail(code: string, message: string, entity: EntityId): DispatchResult {
  return { ok: false, violations: [{ code, message, entity }] };
}

/**
 * Checks the container and parent named by a CreateEntity. `domainPlaced` says whether a
 * domain module places the new entity, which then needs no transform relative to its parent.
 */
export function createLinkViolations(
  model: Model,
  command: Extract<Command, { type: "CreateEntity" }>,
  domainPlaced = false,
): Violation[] {
  const violations: Violation[] = [];
  for (const link of ["container", "parent"] as const) {
    const target = command[link];
    if (target === command.id) {
      violations.push({
        code: `${link}-cycle`,
        message:
          link === "container"
            ? `${command.id} cannot be in itself`
            : `${command.id} cannot move with itself`,
        entity: command.id,
      });
    } else if (target !== undefined && !model.entities.has(target)) {
      violations.push({
        code: "unknown-entity",
        message: `${link === "container" ? "Container" : "Parent"} ${target} does not exist`,
        entity: command.id,
      });
    }
  }
  if (
    command.parent !== undefined &&
    command.transform === undefined &&
    !domainPlaced
  ) {
    violations.push({
      code: "transform-required",
      message: `${command.id} needs a transform relative to its parent ${command.parent}`,
      entity: command.id,
    });
  }
  return violations;
}

export function resolveSetContainer(
  model: Model,
  { entity, container }: Extract<Command, { type: "SetContainer" }>,
): DispatchResult {
  if (!model.entities.has(entity)) {
    return fail("unknown-entity", `Entity ${entity} does not exist`, entity);
  }
  if (container === undefined) {
    return {
      ok: true,
      changes: [{ kind: "unset", entity, components: ["container"] }],
    };
  }
  if (!model.entities.has(container)) {
    return fail(
      "unknown-entity",
      `Container ${container} does not exist`,
      entity,
    );
  }
  if (wouldCycle(model, entity, container, "container")) {
    return fail(
      "container-cycle",
      `${entity} cannot be in ${container}, which is ${container === entity ? "itself" : `already in ${entity}`}`,
      entity,
    );
  }
  return { ok: true, changes: [{ kind: "set", entity, set: { container } }] };
}

export function resolveSetParent(
  model: Model,
  { entity, parent, transform }: Extract<Command, { type: "SetParent" }>,
): DispatchResult {
  const current = model.entities.get(entity);
  if (!current) {
    return fail("unknown-entity", `Entity ${entity} does not exist`, entity);
  }
  if (parent === undefined && current.components.parent === undefined) {
    return fail(
      "no-parent",
      `${entity} has no parent to leave; to move it, use MoveEntity`,
      entity,
    );
  }
  if (parent !== undefined) {
    if (!model.entities.has(parent)) {
      return fail("unknown-entity", `Parent ${parent} does not exist`, entity);
    }
    if (wouldCycle(model, entity, parent, "parent")) {
      return fail(
        "parent-cycle",
        `${entity} cannot move with ${parent}, which ${parent === entity ? "is itself" : `already moves with ${entity}`}`,
        entity,
      );
    }
  }

  const changes: Change[] = [];
  let local = transform;
  // An entity a domain module places under its new parent needs no transform.
  const domainPlaced =
    local === undefined &&
    parent !== undefined &&
    domainPlacement(
      applyChanges(model, [
        { kind: "set", entity, set: { parent } },
        { kind: "unset", entity, components: ["transform"] },
      ]),
      entity,
    ) !== undefined;
  if (local === undefined && !domainPlaced) {
    // Keep the world position, expressed relative to the new parent.
    const placements = solve(model).placements;
    const world = placements.get(entity);
    if (world) {
      const base = parent === undefined ? undefined : placements.get(parent);
      if (parent !== undefined && !base) {
        return fail(
          "parent-not-placed",
          `${parent} is not placed, so ${entity} cannot keep its position relative to it: give a transform`,
          entity,
        );
      }
      local = base ? relativeFrame(base, world) : world;
    } else if (parent !== undefined) {
      return fail(
        "transform-required",
        `${entity} is not placed, so it needs a transform relative to ${parent}`,
        entity,
      );
    }
  }

  const set: Components = {};
  if (parent !== undefined) set.parent = parent;
  if (local !== undefined) set.transform = local;
  if (Object.keys(set).length > 0) changes.push({ kind: "set", entity, set });
  const unset: (keyof Components)[] = [];
  if (parent === undefined) unset.push("parent");
  if (local === undefined) unset.push("transform");
  if (unset.length > 0)
    changes.push({ kind: "unset", entity, components: unset });

  const { inconsistencies } = solve(applyChanges(model, changes));
  if (inconsistencies.length > 0) {
    return {
      ok: false,
      violations: inconsistencies.map((i) => ({
        code: "mate-loop-inconsistent",
        message: i.message,
        entity,
      })),
    };
  }
  return { ok: true, changes };
}

/**
 * When `id` is deleted, its contents leave the container, and its children become
 * independent where they are in the world. A child that was not placed loses its transform,
 * which was relative to the deleted entity, and stays unplaced unless its mates place it.
 */
export function releaseLinks(model: Model, id: EntityId): Change[] {
  const placements = solve(model).placements;
  const changes: Change[] = [];
  for (const other of model.entities.values()) {
    if (other.id === id) continue;
    if (other.components.container === id) {
      changes.push({
        kind: "unset",
        entity: other.id,
        components: ["container"],
      });
    }
    if (other.components.parent === id) {
      const world = placements.get(other.id);
      if (world) {
        changes.push({
          kind: "set",
          entity: other.id,
          set: { transform: world },
        });
        changes.push({
          kind: "unset",
          entity: other.id,
          components: ["parent"],
        });
      } else {
        changes.push({
          kind: "unset",
          entity: other.id,
          components: ["parent", "transform"],
        });
      }
    }
  }
  return changes;
}

/** Sets an entity's transform, relative to its parent or the world; what hangs off it follows. */
export function resolveMoveEntity(
  model: Model,
  { entity, transform }: Extract<Command, { type: "MoveEntity" }>,
): DispatchResult {
  const current = model.entities.get(entity);
  if (!current) {
    return fail("unknown-entity", `Entity ${entity} does not exist`, entity);
  }
  const { parent, transform: stored } = current.components;
  if (
    parent === undefined &&
    stored === undefined &&
    current.components.members === undefined &&
    solve(model).placements.has(entity)
  ) {
    // A position of its own would anchor it in the world, and it would stop following
    // what holds it. It moves through its assembly, or after Disconnect. A group placed
    // from its reference member may be given a place of its own.
    return fail(
      "placed-by-mates",
      `${entity} is held in place by its mates and has no position of its own; move it through its assembly, or disconnect it first`,
      entity,
    );
  }
  const changes: Change[] = [{ kind: "set", entity, set: { transform } }];
  const { inconsistencies } = solve(applyChanges(model, changes));
  if (inconsistencies.length > 0) {
    return {
      ok: false,
      violations: inconsistencies.map((i) => ({
        code: "mate-loop-inconsistent",
        message: i.message,
        entity,
      })),
    };
  }
  return { ok: true, changes };
}

/**
 * Takes away an entity's own transform; it is placed by its mates from then on, or, with
 * none, is unplaced. Refused for an entity with no transform of its own
 * (`no-transform`), or where its mates would then place it inconsistently.
 */
export function resolveClearTransform(
  model: Model,
  { entity }: Extract<Command, { type: "ClearTransform" }>,
): DispatchResult {
  const current = model.entities.get(entity);
  if (!current) {
    return fail("unknown-entity", `Entity ${entity} does not exist`, entity);
  }
  if (current.components.transform === undefined) {
    return fail(
      "no-transform",
      `${entity} has no transform of its own`,
      entity,
    );
  }
  const changes: Change[] = [
    { kind: "unset", entity, components: ["transform"] },
  ];
  const { inconsistencies } = solve(applyChanges(model, changes));
  if (inconsistencies.length > 0) {
    return {
      ok: false,
      violations: inconsistencies.map((i) => ({
        code: "mate-loop-inconsistent",
        message: i.message,
        entity,
      })),
    };
  }
  return { ok: true, changes };
}
