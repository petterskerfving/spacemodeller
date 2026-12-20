// Slot groups: in a set placed from a template, the group each slot type with two or more
// slots forms, holding the articles that follow it (see "A slot type is a group in the
// model" in the spec). The core forms them and keeps them in step; these are their rules.
import type {
  CatalogTemplate,
  Change,
  Components,
  EntityId,
  Model,
  Transform,
  TypeRef,
} from "./api.js";

/** The id of `set`'s slot group for `slotType`, such as `dining-set-1.chair`. */
export function slotGroupId(set: EntityId, slotType: string): EntityId {
  return `${set}.${slotType}`;
}

/** The slot type of `slot` in `template`: its `slotType`, or its own id. */
export function slotTypeIn(
  template: CatalogTemplate,
  slot: string,
): string | undefined {
  const def = template.slots.find((s) => s.id === slot);
  return def === undefined ? undefined : (def.slotType ?? def.id);
}

/** The slot types of `template` that form a slot group: those with two or more slots. */
export function groupedSlotTypes(template: CatalogTemplate): string[] {
  const counts = new Map<string, number>();
  for (const slot of template.slots) {
    const type = slot.slotType ?? slot.id;
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts].filter(([, n]) => n >= 2).map(([type]) => type);
}

/** The article a slot type starts with: the fill of its first slot that has one. */
export function templateArticle(
  template: CatalogTemplate,
  slotType: string,
): TypeRef | undefined {
  return template.slots.find(
    (s) => (s.slotType ?? s.id) === slotType && s.fill !== undefined,
  )?.fill;
}

/** Whether `id` is a slot group. */
export function isSlotGroup(model: Model, id: EntityId): boolean {
  return model.entities.get(id)?.components.slotType !== undefined;
}

/** The set a slot group is in, if `id` is one. */
export function setOfSlotGroup(
  model: Model,
  id: EntityId,
): EntityId | undefined {
  const c = model.entities.get(id)?.components;
  return c?.slotType === undefined ? undefined : c.parent;
}

/** `set`'s slot group for `slotType`, if it has one. */
export function slotGroupOf(
  model: Model,
  set: EntityId,
  slotType: string,
): EntityId | undefined {
  const id = slotGroupId(set, slotType);
  const c = model.entities.get(id)?.components;
  return c?.slotType === slotType && c.parent === set ? id : undefined;
}

/** `set`'s slot group for the slot type of `slot`, if that type has one. */
export function slotGroupForSlot(
  model: Model,
  set: EntityId,
  slot: string,
): EntityId | undefined {
  const c = model.entities.get(set)?.components;
  const template = c?.template ? model.templates.get(c.template) : undefined;
  const type = template && slotTypeIn(template, slot);
  return type === undefined ? undefined : slotGroupOf(model, set, type);
}

/** `set`'s slot groups, in the order of its members. */
export function slotGroupsOf(model: Model, set: EntityId): EntityId[] {
  return (model.entities.get(set)?.components.members ?? []).filter(
    (m) => setOfSlotGroup(model, m) === set,
  );
}

/**
 * Where `member` of `set` is held: the slot group it is in, or the set itself; undefined
 * if it is in neither.
 */
export function holderIn(
  model: Model,
  set: EntityId,
  member: EntityId,
): EntityId | undefined {
  for (const group of slotGroupsOf(model, set)) {
    if (model.entities.get(group)?.components.members?.includes(member))
      return group;
  }
  return model.entities.get(set)?.components.members?.includes(member)
    ? set
    : undefined;
}

const ORIGIN: Transform = { position: [0, 0, 0], yaw: 0 };

/** The changes creating `set`'s slot groups for `template`, and its members list. */
export function formSlotGroups(
  set: EntityId,
  template: CatalogTemplate,
): { changes: Extract<Change, { kind: "set" }>[]; members: EntityId[] } {
  const changes: Extract<Change, { kind: "set" }>[] = [];
  const members: EntityId[] = [];
  for (const slotType of groupedSlotTypes(template)) {
    const id = slotGroupId(set, slotType);
    const article = templateArticle(template, slotType);
    const set_: Components = {
      label: slotType,
      parent: set,
      transform: ORIGIN,
      members: [],
      slotType,
    };
    if (article !== undefined) set_.article = article;
    const arrangement = template.slotTypes?.[slotType]?.arrangement;
    if (arrangement !== undefined) set_.arrangement = arrangement;
    changes.push({ kind: "set", entity: id, set: set_ });
    members.push(id);
  }
  return { changes, members };
}

/**
 * The changes moving `member` of `set` from where it is held to `to` (the set or one of
 * its slot groups): out of one members list, into the other, and its parent with it when
 * its parent is where it was held (the frames coincide, so its transform stays).
 */
export function moveHolder(
  model: Model,
  set: EntityId,
  member: EntityId,
  to: EntityId,
): Change[] {
  const from = holderIn(model, set, member);
  if (from === undefined || from === to) return [];
  const members = (id: EntityId) =>
    model.entities.get(id)?.components.members ?? [];
  const changes: Change[] = [
    {
      kind: "set",
      entity: from,
      set: { members: members(from).filter((m) => m !== member) },
    },
    { kind: "set", entity: to, set: { members: [...members(to), member] } },
  ];
  if (model.entities.get(member)?.components.parent === from)
    changes.push({ kind: "set", entity: member, set: { parent: to } });
  return changes;
}

/**
 * The parent `entity` gets when given `parent`: an article of a set given that set, or
 * one of its slot groups, gets whichever holds it. Others keep `parent`.
 */
export function parentFor(
  model: Model,
  entity: EntityId,
  parent: EntityId,
): EntityId {
  const set = setOfSlotGroup(model, parent) ?? parent;
  return holderIn(model, set, entity) ?? parent;
}
