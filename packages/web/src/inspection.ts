// The model inspector: the whole model as the parent tree, each entity's components and
// behaviours, and the entities it is tied to by mates and groups (see "Model inspector" in
// the spec).
// Read-only: nothing here changes the model.

import {
  type Behaviour,
  type BehaviourSource,
  behavioursGiven,
  type EntityId,
  type Json,
  type Model,
} from "@space-model/core";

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

/** A behaviour an entity carries, its parameters if it has any, and what gives it. */
export interface BehaviourEntry {
  readonly name: string;
  readonly params?: unknown;
  readonly sources: readonly string[];
}

const SOURCES: Readonly<Record<BehaviourSource["kind"], string>> = {
  type: "type",
  own: "own",
  rule: "domain rule",
  arrangement: "arrangement",
  template: "template",
  row: "row type",
};

/**
 * The behaviours an entity carries, however it is given them, in the order the core runs
 * them (see `behavioursGiven`), each with every source it has: its kind and which one.
 * Those that read the same, such as one that spells out a default its type leaves out,
 * are one entry with the sources of each.
 */
export function behavioursIn(model: Model, id: EntityId): BehaviourEntry[] {
  const entries = new Map<string, BehaviourEntry>();
  for (const given of behavioursGiven(model, id).behaviours) {
    const name = given.behaviour.type;
    const params =
      Object.keys(given.params ?? {}).length > 0 ? given.params : undefined;
    const sources = given.sources.map((s) =>
      s.name === undefined ? SOURCES[s.kind] : `${SOURCES[s.kind]} ${s.name}`,
    );
    const key = `${name} ${componentText(params)}`;
    entries.set(key, {
      name,
      ...(params === undefined ? {} : { params }),
      sources: [...(entries.get(key)?.sources ?? []), ...sources],
    });
  }
  return [...entries.values()];
}

/** Why behaviours an entity is given are not among `behavioursIn`, for people. */
export function behaviourProblemsIn(model: Model, id: EntityId): string[] {
  return [
    ...new Set(behavioursGiven(model, id).problems.map((p) => p.message)),
  ];
}

/** A hook a behaviour can implement: all but its name and how its parameters are read. */
type HookName = Exclude<keyof Behaviour, "type" | "parse">;

/**
 * Every hook there is, the core's and then the landing's, in the order they are shown.
 * A record, so a hook added to `Behaviour` fails the type check until it is here.
 */
const HOOKS: Readonly<Record<HookName, true>> = {
  prepare: true,
  adjust: true,
  validate: true,
  react: true,
  deleted: true,
  transformed: true,
  moved: true,
  handsUp: true,
  member: true,
  landing: true,
  offers: true,
  firstPlace: true,
  exchange: true,
};

/** A hook, and which of an entity's behaviours implement it, in the order they run. */
export interface HookEntry {
  readonly name: string;
  readonly behaviours: readonly string[];
}

/** Every hook there is, with the behaviours `id` carries that implement it, or none. */
export function hooksIn(model: Model, id: EntityId): HookEntry[] {
  const carried = behavioursGiven(model, id).behaviours.map((a) => a.behaviour);
  return (Object.keys(HOOKS) as HookName[]).map((name) => ({
    name,
    behaviours: [
      ...new Set(
        carried.filter((b) => b[name] !== undefined).map((b) => b.type),
      ),
    ],
  }));
}

/** A component's or parameters' value for people: as JSON, two spaces in. */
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
