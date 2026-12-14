// Templates: recurring arrangements defined in catalog data, such as a dining set or a
// lounge (see "Templates: recurring arrangements in catalog data" in the spec). Placing
// one, moving an article in, out of and between them, and what a drag moves. Generic:
// nothing here names a template, a slot or a kind of product.

import type {
  CatalogTemplate,
  Command,
  Editor,
  EntityId,
  Model,
  TemplateSlot,
  Transform,
  TypeRef,
  Vec3,
  Violation,
} from "@space-model/core";
import { heldBy } from "./assembly.js";
import { placement } from "./connectors.js";
import {
  type ActionResult,
  act,
  type Maker,
  move,
  type Session,
} from "./session.js";

function refuse(code: string, message: string, entity?: EntityId) {
  const violation: Violation =
    entity === undefined ? { code, message } : { code, message, entity };
  return { ok: false as const, violations: [violation] };
}

/** Rotates about the vertical axis; positive yaw turns +z towards +x, as in the core. */
function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

function normaliseYaw(yaw: number): number {
  const turn = 2 * Math.PI;
  const r = (((yaw + Math.PI) % turn) + turn) % turn;
  return r === 0 ? Math.PI : r - Math.PI;
}

/** `world` seen from `frame`: the transform a child of `frame` needs to be at `world`. */
export function relativeTo(frame: Transform, world: Transform): Transform {
  const yaw = frame.yaw ?? 0;
  const d: Vec3 = [
    world.position[0] - frame.position[0],
    world.position[1] - frame.position[1],
    world.position[2] - frame.position[2],
  ];
  return {
    position: rotateY(d, -yaw),
    yaw: normaliseYaw((world.yaw ?? 0) - yaw),
  };
}

/** Where `local`, given in `frame`, is in the world. */
function inWorld(frame: Transform, local: Vec3): Vec3 {
  const r = rotateY(local, frame.yaw ?? 0);
  return [
    frame.position[0] + r[0],
    frame.position[1] + r[1],
    frame.position[2] + r[2],
  ];
}

const typeOf = (model: Model, id: EntityId) =>
  model.entities.get(id)?.components.instanceOf;

const label = (model: Model, id: EntityId) =>
  model.entities.get(id)?.components.label ?? id;

/** The categories of `entity`'s type; none for an entity without a type. */
export function categoriesOf(
  model: Model,
  entity: EntityId,
): readonly string[] {
  const type = typeOf(model, entity);
  return (type ? model.types.get(type)?.categories : undefined) ?? [];
}

/** True if an article with these categories may fill `slot`. */
export function fits(categories: readonly string[], slot: TemplateSlot) {
  return categories.some((c) => slot.categories.includes(c));
}

/** The template `group` was placed from, if it was. */
export function templateOf(
  model: Model,
  group: EntityId,
): CatalogTemplate | undefined {
  const ref = model.entities.get(group)?.components.template;
  return ref ? model.templates.get(ref) : undefined;
}

/**
 * The template group `entity` is in: its parent, if that is a group placed from a
 * template and holds it as a member (in a slot or at the top level).
 */
export function templateGroupOf(
  model: Model,
  entity: EntityId,
): EntityId | undefined {
  const parent = model.entities.get(entity)?.components.parent;
  if (!parent || !templateOf(model, parent)) return undefined;
  const members = model.entities.get(parent)?.components.members ?? [];
  return members.includes(entity) ? parent : undefined;
}

/**
 * True for an article that moves and turns on its own: a part whose type has categories,
 * unless it is in a template group whose template says `membersMoveAlone: false`, which
 * holds its members where they are. A bookcase's side panels are such articles: the
 * bookcase moves and turns as a whole, and a panel never alone. A side panel standing
 * free moves on its own, as a chair does.
 */
/**
 * A `held-by-template` refusal for the first of `entities` a template holds (see
 * `heldBy`), or undefined if it holds none. `what` says what is refused, such as
 * "replaced": a held article is moved, turned, replaced or deleted only with its group,
 * so the parts mated to it, such as a bookcase's shelves, are not left hanging.
 */
function refuseHeld(
  model: Model,
  entities: readonly EntityId[],
  what: string,
): ActionResult | undefined {
  for (const entity of entities) {
    const holder = heldBy(model, entity);
    if (holder !== undefined)
      return refuse(
        "held-by-template",
        `${label(model, entity)} is not ${what} on its own: it is part of ${label(model, holder)}`,
        entity,
      );
  }
  return undefined;
}

export function movesAlone(model: Model, entity: EntityId): boolean {
  return (
    categoriesOf(model, entity).length > 0 &&
    heldBy(model, entity) === undefined
  );
}

/** The slot `entity` fills in `group`, if any. */
export function slotOf(
  model: Model,
  group: EntityId,
  entity: EntityId,
): string | undefined {
  const slots = model.entities.get(group)?.components.slots ?? {};
  return Object.keys(slots).find((slot) => slots[slot] === entity);
}

/** The article filling the anchor slot of `group`, if it has one. */
export function anchorOf(model: Model, group: EntityId): EntityId | undefined {
  const anchor = templateOf(model, group)?.anchor;
  return anchor
    ? model.entities.get(group)?.components.slots?.[anchor]
    : undefined;
}

/**
 * How far `point` is from `entity`'s footprint on the floor (metres): zero over it, else
 * the distance to the nearest point of its envelope seen from above.
 */
export function footprintDistance(
  model: Model,
  entity: EntityId,
  point: Vec3,
): number {
  const at = placement(model, entity);
  const type = typeOf(model, entity);
  const envelope = type ? model.types.get(type)?.envelope : undefined;
  if (!at || !envelope) return Number.POSITIVE_INFINITY;
  const local = relativeTo(at, { position: point }).position;
  const min = envelope.min ?? [0, 0, 0];
  const outside = (k: 0 | 2) =>
    Math.max(min[k] - local[k], 0, local[k] - (min[k] + envelope.size[k]));
  return Math.hypot(outside(0), outside(2));
}

/** How far `point` is from `group`'s anchor, or infinity where it has no anchor or distance. */
function anchorDistance(model: Model, group: EntityId, point: Vec3) {
  const anchor = anchorOf(model, group);
  return anchor === undefined
    ? Number.POSITIVE_INFINITY
    : footprintDistance(model, anchor, point);
}

/**
 * The template group an article dropped at `point` belongs to: its own while within its
 * template's join distance of the anchor's article (always, if the template names no
 * anchor or distance; never, if its anchor slot is empty); else the
 * group whose anchor is nearest within its join distance, among those with a slot the
 * article's categories fit other than the anchor slot (the lower id on a tie);
 * else none, standing free.
 */
export function templateGroupAt(
  model: Model,
  entity: EntityId,
  point: Vec3,
): EntityId | undefined {
  const own = templateGroupOf(model, entity);
  if (own) {
    // Without an anchor slot or a join distance, a member never leaves by distance. With
    // them but the anchor slot empty (its article deleted or gone), the distance is
    // infinite, so a member dropped anywhere leaves.
    const template = templateOf(model, own);
    if (template?.joinDistance === undefined || template.anchor === undefined)
      return own;
    if (anchorDistance(model, own, point) <= template.joinDistance) return own;
  }
  const categories = categoriesOf(model, entity);
  let best: { group: EntityId; d: number } | undefined;
  for (const [id, group] of model.entities) {
    if (id === own || id === entity || !group.components.template) continue;
    const template = model.templates.get(group.components.template);
    if (!template?.joinDistance) continue;
    // The anchor slot takes no extra members. (A group whose anchor slot is empty has
    // nothing to measure from, so nothing joins it by distance anyway.)
    const takes = (slot: TemplateSlot) =>
      fits(categories, slot) && slot.id !== template.anchor;
    if (!template.slots.some(takes)) continue;
    const d = anchorDistance(model, id, point);
    if (d > template.joinDistance) continue;
    if (!best || d < best.d || (d === best.d && id < best.group))
      best = { group: id, d };
  }
  return best?.group;
}

/**
 * The empty slot of `group` an article dropped at `point` takes: the nearest to the
 * point of those its categories fit (the first in the template on a tie), or none.
 */
export function emptySlotAt(
  model: Model,
  group: EntityId,
  entity: EntityId,
  point: Vec3,
): string | undefined {
  const template = templateOf(model, group);
  const frame = placement(model, group);
  if (!template || !frame) return undefined;
  const filled = model.entities.get(group)?.components.slots ?? {};
  const categories = categoriesOf(model, entity);
  let best: { slot: string; d: number } | undefined;
  for (const slot of template.slots) {
    if (filled[slot.id] !== undefined || !fits(categories, slot)) continue;
    const at = inWorld(frame, slot.transform.position);
    const d = Math.hypot(at[0] - point[0], at[2] - point[2]);
    if (!best || d < best.d) best = { slot: slot.id, d };
  }
  return best?.slot;
}

/**
 * The entity a drag on `entity` moves: the article filling the anchor slot of a template
 * group moves the whole group, so dragging a dining table moves its set; anything else
 * moves itself.
 */
export function dragTarget(model: Model, entity: EntityId): EntityId {
  const group = templateGroupOf(model, entity);
  return group && anchorOf(model, group) === entity ? group : entity;
}

/**
 * Places the template `templateId` at `transform`, as one step: a group placed from it,
 * labelled with the template's label and the lowest free number ("Dining set 1"), and an
 * article in each slot that has a `fill`, at the slot's place, a child and member of the
 * group filling that slot. The core refuses it if anything overlaps.
 */
export function placeTemplate(
  session: Session,
  templateId: TypeRef,
  transform: Transform,
): ActionResult {
  const template = session.editor.model.templates.get(templateId);
  if (!template)
    return refuse(
      "unknown-template",
      `Template ${templateId} is not installed`,
    );
  const name = template.label ?? templateId;
  return act(session, (editor, make) => {
    const group = make.group(templateId.split("@")[0] ?? templateId, name, {
      transform,
      template: templateId,
    });
    const commands: Command[] = [group];
    const created = [group.id];
    for (const slot of template.slots) {
      if (slot.fill === undefined) continue;
      const part = make.part(slot.fill, {
        parent: group.id,
        transform: {
          position: slot.transform.position,
          yaw: slot.transform.yaw ?? 0,
        },
      });
      commands.push(part, {
        type: "AddToGroup",
        group: group.id,
        member: part.id,
        slot: slot.id,
      });
      created.push(part.id);
    }
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) return result;
    }
    return {
      ok: true,
      commands,
      label: `Add ${group.label ?? name}`,
      entity: group.id,
      created,
    };
  });
}

/**
 * Moves the article `entity` to `transform` in the world, as one step. In its template
 * group it stays while near enough (see `templateGroupAt`), at its new place relative to
 * the group and in the slot it fills. Further away it leaves, its slot emptying, and
 * stands free where it was dropped, or joins the group it was dropped near: in the
 * nearest empty slot it fits, or at the top level holding no slot if none is empty.
 * An article whose template holds its members (`membersMoveAlone: false`) is refused as
 * `held-by-template`: it moves only with its group.
 */
export function moveMember(
  session: Session,
  entity: EntityId,
  transform: Transform,
): ActionResult {
  const model = session.editor.model;
  if (!model.entities.has(entity))
    return refuse("unknown-entity", `Entity ${entity} does not exist`, entity);
  if (typeOf(model, entity) === undefined)
    return refuse("not-an-article", `${entity} is not an article`, entity);
  const from = templateGroupOf(model, entity);
  // An article its template holds (`membersMoveAlone: false`) moves only with its group,
  // as a bookcase's side panel does. Parts without categories, such as the bookcase's
  // shelves, are not held: they move by the assembly move along their holes.
  const holder = heldBy(model, entity);
  if (holder !== undefined)
    return refuse(
      "held-by-template",
      `${label(model, entity)} moves only with ${label(model, holder)}`,
      entity,
    );
  const to = templateGroupAt(model, entity, transform.position);
  const world: Transform = {
    position: transform.position,
    yaw: normaliseYaw(transform.yaw ?? 0),
  };

  const commands: Command[] = [];
  let text = `Move ${label(model, entity)}`;
  if (to !== undefined && to === from) {
    const frame = placement(model, to);
    if (!frame)
      return refuse("not-placed", `${label(model, to)} is not placed`, to);
    commands.push({
      type: "MoveEntity",
      entity,
      transform: relativeTo(frame, world),
    });
  } else {
    if (from !== undefined) {
      commands.push({ type: "RemoveFromGroup", group: from, member: entity });
    }
    if (to !== undefined) {
      const frame = placement(model, to);
      if (!frame)
        return refuse("not-placed", `${label(model, to)} is not placed`, to);
      const slot = emptySlotAt(model, to, entity, transform.position);
      commands.push(
        {
          type: "AddToGroup",
          group: to,
          member: entity,
          ...(slot === undefined ? {} : { slot }),
        },
        {
          type: "SetParent",
          entity,
          parent: to,
          transform: relativeTo(frame, world),
        },
      );
      text = `Move ${label(model, entity)} to ${label(model, to)}`;
    } else if (from !== undefined) {
      commands.push({ type: "SetParent", entity, transform: world });
      text = `Move ${label(model, entity)} out of ${label(model, from)}`;
    } else {
      commands.push({ type: "MoveEntity", entity, transform: world });
    }
  }

  return act(session, (editor) => {
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) return result;
    }
    return { ok: true, commands, label: text, entity };
  });
}

/**
 * Places a single article of `type` at `transform` in the world, as one step. Dropped
 * where a template group would take it (see `templateGroupAt`), it joins that group, in
 * the nearest empty slot it fits or at the top level; otherwise it stands free.
 */
export function placeArticle(
  session: Session,
  type: TypeRef,
  transform: Transform,
): ActionResult {
  if (!session.editor.model.types.has(type))
    return refuse("unknown-type", `Type ${type} is not installed`);
  const world: Transform = {
    position: transform.position,
    yaw: normaliseYaw(transform.yaw ?? 0),
  };
  return act(session, (editor, make) => {
    const part = make.part(type, { transform: world });
    const commands: Command[] = [part];
    const created = editor.dispatch(part);
    if (!created.ok) return created;
    const model = editor.model;
    const group = templateGroupAt(model, part.id, world.position);
    const frame = group === undefined ? undefined : placement(model, group);
    let text = `Add ${part.label ?? part.id}`;
    if (group !== undefined && frame) {
      const slot = emptySlotAt(model, group, part.id, world.position);
      const join: Command[] = [
        {
          type: "AddToGroup",
          group,
          member: part.id,
          ...(slot === undefined ? {} : { slot }),
        },
        {
          type: "SetParent",
          entity: part.id,
          parent: group,
          transform: relativeTo(frame, world),
        },
      ];
      for (const command of join) {
        const result = editor.dispatch(command);
        if (!result.ok) return result;
      }
      commands.push(...join);
      text = `${text} to ${label(model, group)}`;
    }
    return {
      ok: true,
      commands,
      label: text,
      entity: part.id,
      created: [part.id],
    };
  });
}

/** The slot type of `slot` in `template`: its `slotType`, or its own id. */
export function slotTypeOf(template: CatalogTemplate, slot: string): string {
  return template.slots.find((s) => s.id === slot)?.slotType ?? slot;
}

/**
 * The article of `slotType` in `group`: the one it was last replaced with, or the fill
 * of the type's first slot that has one.
 */
export function slotTypeArticle(
  model: Model,
  group: EntityId,
  slotType: string,
): TypeRef | undefined {
  const replaced =
    model.entities.get(group)?.components.slotArticles?.[slotType];
  if (replaced) return replaced;
  const template = templateOf(model, group);
  return template?.slots.find(
    (s) => (s.slotType ?? s.id) === slotType && s.fill !== undefined,
  )?.fill;
}

/** True if `slot` of `group` takes its slot type's replacements (its flag is on). */
export function follows(model: Model, group: EntityId, slot: string): boolean {
  return !(model.entities.get(group)?.components.detached ?? []).includes(slot);
}

/** The articles filling the slots of `slotType` in `group` whose flag is on. */
export function slotTypeMembers(
  model: Model,
  group: EntityId,
  slotType: string,
): EntityId[] {
  const template = templateOf(model, group);
  const slots = model.entities.get(group)?.components.slots ?? {};
  if (!template) return [];
  return template.slots
    .filter(
      (s) =>
        (s.slotType ?? s.id) === slotType &&
        slots[s.id] !== undefined &&
        follows(model, group, s.id),
    )
    .map((s) => slots[s.id] as EntityId);
}

const typeLabel = (model: Model, type: TypeRef) =>
  model.types.get(type)?.label ?? type;

/**
 * Sends the commands that put a new article of `type` where `entity` stands, facing the
 * same way, with the same parent, in the same group and slot: delete it, create the new
 * one, add it to the group. Returns them, or the violations that stopped them.
 */
function swap(
  editor: Editor,
  make: Maker,
  entity: EntityId,
  type: TypeRef,
):
  | { ok: true; commands: Command[]; id: EntityId }
  | { ok: false; violations: readonly Violation[] } {
  return swapAll(editor, make, [entity], type);
}

/**
 * As `swap`, for several articles at once: all of them are deleted first, so a new
 * article is checked only against what will stand beside it, not the old ones.
 */
function swapAll(
  editor: Editor,
  make: Maker,
  entities: readonly EntityId[],
  type: TypeRef,
):
  | { ok: true; commands: Command[]; id: EntityId; ids: EntityId[] }
  | { ok: false; violations: readonly Violation[] } {
  const model = editor.model;
  const places = [];
  for (const entity of entities) {
    const current = model.entities.get(entity)?.components;
    if (!current)
      return refuse(
        "unknown-entity",
        `Entity ${entity} does not exist`,
        entity,
      );
    const group = templateGroupOf(model, entity);
    places.push({
      entity,
      group,
      slot: group ? slotOf(model, group, entity) : undefined,
      transform: current.transform ?? placement(model, entity),
      parent: current.parent,
    });
  }
  const commands: Command[] = places.map(({ entity }) => ({
    type: "DeleteEntity",
    entity,
  }));
  const ids: EntityId[] = [];
  for (const { group, slot, transform, parent } of places) {
    const part = make.part(type, {
      ...(transform ? { transform } : {}),
      ...(parent ? { parent } : {}),
    });
    ids.push(part.id);
    commands.push(part);
    if (group) {
      commands.push({
        type: "AddToGroup",
        group,
        member: part.id,
        ...(slot === undefined ? {} : { slot }),
      });
    }
  }
  for (const command of commands) {
    const result = editor.dispatch(command);
    if (!result.ok) return result;
  }
  return { ok: true, commands, id: ids[0] ?? "", ids };
}

/**
 * Replaces the article `entity` with one of `type`, as one step: where it stood, facing
 * the same way, in its group and slot. In a slot, the slot's follows flag turns off,
 * unless `type` is its slot type's own article, which turns it on; in a slot alone in its
 * slot type, `type` becomes the slot type's article. The core refuses a type the slot
 * does not allow, or one that would overlap.
 */
export function replaceArticle(
  session: Session,
  entity: EntityId,
  type: TypeRef,
): ActionResult {
  const model = session.editor.model;
  if (!model.entities.has(entity))
    return refuse("unknown-entity", `Entity ${entity} does not exist`, entity);
  if (!model.types.has(type))
    return refuse("unknown-type", `Type ${type} is not installed`);
  const held = refuseHeld(model, [entity], "replaced");
  if (held) return held;
  const group = templateGroupOf(model, entity);
  const slot = group ? slotOf(model, group, entity) : undefined;
  const template = group ? templateOf(model, group) : undefined;
  const slotType = template && slot ? slotTypeOf(template, slot) : undefined;
  // A slot alone in its slot type, such as the table: replacing its article replaces the
  // slot type's, so it keeps following.
  const alone =
    template !== undefined &&
    slotType !== undefined &&
    template.slots.filter((s) => (s.slotType ?? s.id) === slotType).length ===
      1;
  return act(session, (editor, make) => {
    const commands: Command[] = [];
    if (alone && group && slotType) {
      const set: Command = {
        type: "SetSlotTypeArticle",
        group,
        slotType,
        article: type,
      };
      const result = editor.dispatch(set);
      if (!result.ok) return result;
      commands.push(set);
    }
    // The core turns the slot's flag off for an article other than its slot type's.
    const swapped = swap(editor, make, entity, type);
    if (!swapped.ok) return swapped;
    commands.push(...swapped.commands);
    return {
      ok: true,
      commands,
      label: `Replace ${label(model, entity)} with ${typeLabel(model, type)}`,
      entity: swapped.id,
      created: [swapped.id],
    };
  });
}

/**
 * Replaces the article of `slotType` in `group` with `type`, as one step: the slot type's
 * article becomes `type`, and every filled slot of the type whose flag is on gets one,
 * where the old one stood. Empty slots stay empty; slots whose flag is off keep theirs.
 */
export function replaceSlotType(
  session: Session,
  group: EntityId,
  slotType: string,
  type: TypeRef,
): ActionResult {
  const model = session.editor.model;
  // Members already of `type` stay as they are.
  const members = slotTypeMembers(model, group, slotType).filter(
    (m) => model.entities.get(m)?.components.instanceOf !== type,
  );
  const held = refuseHeld(model, members, "replaced");
  if (held) return held;
  return act(session, (editor, make) => {
    const set: Command = {
      type: "SetSlotTypeArticle",
      group,
      slotType,
      article: type,
    };
    const result = editor.dispatch(set);
    if (!result.ok) return result;
    const commands: Command[] = [set];
    const created: EntityId[] = [];
    if (members.length > 0) {
      const swapped = swapAll(editor, make, members, type);
      if (!swapped.ok) return swapped;
      commands.push(...swapped.commands);
      created.push(...swapped.ids);
    }
    return {
      ok: true,
      commands,
      label: `Replace ${members.length === 1 ? "1 article" : `${members.length} articles`} in ${label(model, group)} with ${typeLabel(model, type)}`,
      entity: group,
      created,
    };
  });
}

/**
 * Turns the follows flag of `entity`'s slot back on, as one step, and puts its slot
 * type's article in its place if it holds another.
 */
export function followSlotType(
  session: Session,
  entity: EntityId,
): ActionResult {
  const model = session.editor.model;
  const group = templateGroupOf(model, entity);
  const slot = group ? slotOf(model, group, entity) : undefined;
  const template = group ? templateOf(model, group) : undefined;
  if (!group || !slot || !template)
    return refuse(
      "not-in-slot",
      `${label(model, entity)} fills no slot of a template`,
      entity,
    );
  if (follows(model, group, slot))
    return refuse(
      "already-follows",
      `${label(model, entity)} already follows its set`,
      entity,
    );
  const article = slotTypeArticle(model, group, slotTypeOf(template, slot));
  const type = model.entities.get(entity)?.components.instanceOf;
  if (article !== undefined && article !== type) {
    const held = refuseHeld(model, [entity], "replaced");
    if (held) return held;
  }
  return act(session, (editor, make) => {
    const flag: Command = {
      type: "SetSlotFollows",
      group,
      slot,
      follows: true,
    };
    const result = editor.dispatch(flag);
    if (!result.ok) return result;
    const commands: Command[] = [flag];
    let id = entity;
    if (article !== undefined && article !== type) {
      const swapped = swap(editor, make, entity, article);
      if (!swapped.ok) return swapped;
      commands.push(...swapped.commands);
      id = swapped.id;
    }
    return {
      ok: true,
      commands,
      label: `Make ${label(model, entity)} follow ${label(model, group)} again`,
      entity: id,
      created: id === entity ? [] : [id],
    };
  });
}

/**
 * Turns what a drag of `entity` moves by `by` (radians, anticlockwise seen from above),
 * as one step labelled "Turn …", adding to the facing it has (see "Turning furniture" in
 * the spec). A group, such as a set for its anchor, turns about its own origin and
 * carries its members; an article turns about its origin where it stands, through
 * `moveMember`, so it keeps its group, unless its group holds it (see `movesAlone`).
 * Anything else is refused as `not-turnable`, and
 * the core refuses a turn that would overlap.
 */
export function turn(
  session: Session,
  entity: EntityId,
  by: number,
): ActionResult {
  const model = session.editor.model;
  if (!model.entities.has(entity))
    return refuse("unknown-entity", `Entity ${entity} does not exist`, entity);
  const target = dragTarget(model, entity);
  const e = model.entities.get(target);
  let moved: ActionResult;
  if (movesAlone(model, target)) {
    const at = placement(model, target);
    if (!at)
      return refuse(
        "not-placed",
        `${label(model, target)} is not placed`,
        target,
      );
    moved = moveMember(session, target, {
      position: at.position,
      yaw: at.yaw + by,
    });
  } else if (e?.components.members !== undefined && e.components.transform) {
    const t = e.components.transform;
    moved = move(session, target, {
      position: t.position,
      yaw: normaliseYaw((t.yaw ?? 0) + by),
    });
  } else {
    return refuse(
      "not-turnable",
      `${label(model, target)} is not turned on its own`,
      target,
    );
  }
  if (!moved.ok) return moved;
  const commands = [...moved.step.commands];
  return act(session, () => ({
    ok: true,
    commands,
    label: `Turn ${label(model, target)}`,
    entity: target,
  }));
}

/** The articles of `slotType` in `group` and its template, or a refusal. */
function slotTypeArticles(model: Model, group: EntityId, slotType: string) {
  if (!model.entities.has(group))
    return refuse("unknown-entity", `Entity ${group} does not exist`, group);
  if (!templateOf(model, group))
    return refuse(
      "not-a-template-group",
      `${label(model, group)} is not placed from a template`,
      group,
    );
  const members = slotTypeMembers(model, group, slotType);
  if (members.length === 0)
    return refuse(
      "empty-slot-type",
      `${label(model, group)} has no ${slotType} following its slot type`,
      group,
    );
  return { ok: true as const, members };
}

/** The label of a slot type's articles, such as "Chair ×6 in Dining set 1". */
function slotTypeLabel(model: Model, group: EntityId, slotType: string) {
  const type = slotTypeArticle(model, group, slotType);
  const name = type ? typeLabel(model, type) : slotType;
  const count = slotTypeMembers(model, group, slotType).length;
  return `${name} ×${count} in ${label(model, group)}`;
}

/**
 * Moves each article of `slotType` in `group` (those following it) by its own new world
 * transform from `next`, as one step labelled `text`. The articles stay in the group and
 * their slots whatever the distance (see "Moving a whole slot type" in the spec); the
 * core refuses the step if any would overlap.
 */
function reposition(
  session: Session,
  group: EntityId,
  slotType: string,
  next: (world: Transform) => Transform,
  text: (what: string) => string,
): ActionResult {
  const model = session.editor.model;
  const found = slotTypeArticles(model, group, slotType);
  if (!found.ok) return found;
  const held = refuseHeld(model, found.members, "moved");
  if (held) return held;
  const commands: Command[] = [];
  for (const member of found.members) {
    const at = placement(model, member);
    if (!at)
      return refuse(
        "not-placed",
        `${label(model, member)} is not placed`,
        member,
      );
    const world = next({ position: at.position, yaw: at.yaw });
    const parent = model.entities.get(member)?.components.parent;
    const frame = parent === undefined ? undefined : placement(model, parent);
    if (parent !== undefined && !frame)
      return refuse(
        "not-placed",
        `${label(model, parent)} is not placed`,
        parent,
      );
    commands.push({
      type: "MoveEntity",
      entity: member,
      transform: frame
        ? relativeTo(frame, world)
        : { position: world.position, yaw: normaliseYaw(world.yaw ?? 0) },
    });
  }
  return act(session, (editor) => {
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) return result;
    }
    return {
      ok: true,
      commands,
      label: text(slotTypeLabel(model, group, slotType)),
      entity: group,
    };
  });
}

/**
 * Moves every article of `slotType` in `group` that follows it `by` metres along its own
 * facing (its +z), as one step: positive pushes each in towards what it faces, such as a
 * chair towards its table, negative pulls each back. They stay in the group whatever the
 * distance (see "Moving a whole slot type" in the spec).
 */
export function pushSlotType(
  session: Session,
  group: EntityId,
  slotType: string,
  by: number,
): ActionResult {
  return reposition(
    session,
    group,
    slotType,
    (world) => {
      const step = rotateY([0, 0, by], world.yaw ?? 0);
      return {
        position: [
          world.position[0] + step[0],
          world.position[1] + step[1],
          world.position[2] + step[2],
        ],
        yaw: world.yaw ?? 0,
      };
    },
    (what) => `${by > 0 ? "Push in" : "Pull back"} ${what}`,
  );
}

/**
 * Turns every article of `slotType` in `group` that follows it `by` radians
 * (anticlockwise seen from above) about its own origin where it stands, as one step.
 */
export function turnSlotType(
  session: Session,
  group: EntityId,
  slotType: string,
  by: number,
): ActionResult {
  return reposition(
    session,
    group,
    slotType,
    (world) => ({ position: world.position, yaw: (world.yaw ?? 0) + by }),
    (what) => `Turn ${what}`,
  );
}

/**
 * Deletes every article of `slotType` in `group` that follows it, as one step, leaving
 * their slots empty; the group and its other members stay.
 */
export function deleteSlotType(
  session: Session,
  group: EntityId,
  slotType: string,
): ActionResult {
  const model = session.editor.model;
  const found = slotTypeArticles(model, group, slotType);
  if (!found.ok) return found;
  const held = refuseHeld(model, found.members, "deleted");
  if (held) return held;
  const commands: Command[] = found.members.map((entity) => ({
    type: "DeleteEntity",
    entity,
  }));
  return act(session, (editor) => {
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) return result;
    }
    return {
      ok: true,
      commands,
      label: `Delete ${slotTypeLabel(model, group, slotType)}`,
      entity: group,
    };
  });
}

/**
 * Breaks up the template group `group`, as one step labelled "Break up …": each of its
 * members is taken out of it and stands free exactly where it stood, facing the same
 * way, and the group is deleted with its slots and slot types (see "Breaking a
 * template" in the spec). Refused for anything that is not a group placed from a
 * template.
 */
export function breakTemplate(session: Session, group: EntityId): ActionResult {
  const model = session.editor.model;
  if (!model.entities.has(group))
    return refuse("unknown-entity", `Entity ${group} does not exist`, group);
  if (!templateOf(model, group))
    return refuse(
      "not-a-template-group",
      `${label(model, group)} is not placed from a template`,
      group,
    );
  const members = model.entities.get(group)?.components.members ?? [];
  const commands: Command[] = [];
  for (const member of members) {
    commands.push({ type: "RemoveFromGroup", group, member });
    if (model.entities.get(member)?.components.parent === group) {
      const at = placement(model, member);
      if (!at)
        return refuse(
          "not-placed",
          `${label(model, member)} is not placed`,
          member,
        );
      commands.push({
        type: "SetParent",
        entity: member,
        transform: { position: at.position, yaw: normaliseYaw(at.yaw) },
      });
    }
  }
  commands.push({ type: "DeleteEntity", entity: group });
  return act(session, (editor) => {
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) return result;
    }
    return {
      ok: true,
      commands,
      label: `Break up ${label(model, group)}`,
      entity: group,
    };
  });
}
