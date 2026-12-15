// The model inspector: the whole model as the parent tree, each entity's components, and
// the entities it is tied to by mates and groups (see "Model inspector" in the spec).
// Read-only: nothing here changes the model.

import type { EntityId, Json, Model } from "@space-model/core";

/** An entity in the parent tree, with its children in the model's order. */
export interface TreeNode {
  readonly id: EntityId;
  readonly label?: string;
  readonly type?: string;
  readonly children: readonly TreeNode[];
}

/**
 * The model as the parent tree: entities with no parent, or a parent not in the model, at
 * the top, each with its children under it, in the order the model holds them.
 */
export function inspectorTree(model: Model): TreeNode[] {
  const children = new Map<EntityId, EntityId[]>();
  const roots: EntityId[] = [];
  for (const [id, entity] of model.entities) {
    const parent = entity.components.parent;
    if (parent === undefined || !model.entities.has(parent)) {
      roots.push(id);
    } else {
      children.set(parent, [...(children.get(parent) ?? []), id]);
    }
  }
  const seen = new Set<EntityId>();
  const node = (id: EntityId): TreeNode => {
    seen.add(id);
    const c = model.entities.get(id)?.components;
    return {
      id,
      ...(c?.label !== undefined ? { label: c.label } : {}),
      ...(c?.instanceOf !== undefined
        ? { type: c.instanceOf }
        : c?.template !== undefined
          ? { type: c.template }
          : {}),
      children: (children.get(id) ?? [])
        .filter((child) => !seen.has(child))
        .map(node),
    };
  };
  return roots.map(node);
}

/** Every entity in a tree, depth first. */
export function treeIds(tree: readonly TreeNode[]): EntityId[] {
  return tree.flatMap((n) => [n.id, ...treeIds(n.children)]);
}

/** One component of an entity: a core one by its name, a domain one by its namespaced name. */
export interface ComponentEntry {
  readonly name: string;
  readonly domain: boolean;
  readonly value: unknown;
}

/**
 * The components an entity has, the core's first in the order they are declared and the
 * domains' after them by name. Its id is not a component.
 */
export function componentsOf(model: Model, id: EntityId): ComponentEntry[] {
  const c = model.entities.get(id)?.components;
  if (!c) return [];
  const core: ComponentEntry[] = Object.entries(c)
    .filter(([name, value]) => name !== "ext" && value !== undefined)
    .map(([name, value]) => ({ name, domain: false, value }));
  const domain: ComponentEntry[] = Object.entries(c.ext ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => ({ name, domain: true, value: value as Json }));
  return [...core, ...domain];
}

/** A component's value for people: as JSON, two spaces in. */
export function componentText(value: unknown): string {
  return JSON.stringify(value, null, 2) ?? String(value);
}

/** A group an entity is a member of, with the group's other members. */
export interface Membership {
  readonly group: EntityId;
  readonly others: readonly EntityId[];
}

/** What an entity is tied to: the entities it is mated with, and its groups. */
export interface Related {
  readonly mates: readonly EntityId[];
  readonly groups: readonly Membership[];
}

/** The entities `id` is mated with, each once, and the groups it is a member of. */
export function relatedTo(model: Model, id: EntityId): Related {
  const mates = [
    ...new Set(
      (model.entities.get(id)?.components.mates ?? [])
        .map((m) => m.other.entity)
        .filter((other) => other !== id),
    ),
  ];
  const groups: Membership[] = [];
  for (const [group, entity] of model.entities) {
    const members = entity.components.members;
    if (members?.includes(id)) {
      groups.push({ group, others: members.filter((m) => m !== id) });
    }
  }
  return { mates, groups };
}

/** All the entities `related` names, each once: those the tree highlights. */
export function relatedIds(related: Related): Set<EntityId> {
  return new Set([
    ...related.mates,
    ...related.groups.flatMap((g) => [g.group, ...g.others]),
  ]);
}

/** The ancestors of `id` in the parent tree, outermost first, to open to reveal it. */
export function ancestorsOf(model: Model, id: EntityId): EntityId[] {
  const out: EntityId[] = [];
  const seen = new Set<EntityId>([id]);
  let parent = model.entities.get(id)?.components.parent;
  while (
    parent !== undefined &&
    model.entities.has(parent) &&
    !seen.has(parent)
  ) {
    seen.add(parent);
    out.unshift(parent);
    parent = model.entities.get(parent)?.components.parent;
  }
  return out;
}
