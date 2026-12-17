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
import {
  holderIn,
  isSlotGroup,
  setOfSlotGroup,
  slotGroupForSlot,
  slotGroupOf,
} from "@space-model/core";
import { heldBy } from "./assembly.js";
import { placement } from "./connectors.js";
import { liftOn, lowerOn, regroundOn, standFreeOn } from "./ground.js";
import type { Landing, PlaceOffers } from "./landing.js";
import {
  type ActionResult,
  act,
  type Maker,
  move,
  type Session,
} from "./session.js";
import {
  emptyMatingSlotAt,
  matingSlotOf,
  parentOnTop,
  refuseLooseOnTop,
  reseat,
  ridersOn,
  slideOnTop,
  standingConnectorOf,
  standOn,
  topFor,
  topOf,
  turnOnTop,
} from "./tops.js";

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
 * template and holds it as a member (in a slot or at the top level); or, for an article
 * in a mating slot, which stands on its host's top, the group of that slot.
 */
export function templateGroupOf(
  model: Model,
  entity: EntityId,
): EntityId | undefined {
  // Its parent, or, for an article in a slot group, the set the slot group is in.
  const parent = model.entities.get(entity)?.components.parent;
  const set =
    parent === undefined
      ? undefined
      : (setOfSlotGroup(model, parent) ?? parent);
  if (
    set !== undefined &&
    templateOf(model, set) &&
    holderIn(model, set, entity) !== undefined
  )
    return set;
  const onTop = matingSlotOf(model, entity)?.group;
  if (onTop !== undefined) return onTop;
  // A member never made the set's child, as `sm apply` allows: still in its set, and
  // made its child by the next action on it (see "The last slices of the card").
  for (const e of model.entities.values())
    if (
      e.components.template !== undefined &&
      holderIn(model, e.id, entity) !== undefined
    )
      return e.id;
  return undefined;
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
 * "exchanged": a held article is moved, turned, exchanged or deleted only with its group,
 * so the parts mated to it, such as a bookcase's shelves, are not left hanging.
 */
export function refuseHeld(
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
  const type = typeOf(model, entity);
  return envelopeDistance(
    placement(model, entity),
    type ? model.types.get(type)?.envelope : undefined,
    point,
  );
}

/** How far `point` is from `envelope` standing at `at`, seen from above. */
function envelopeDistance(
  at: Transform | undefined,
  envelope: { readonly size: Vec3; readonly min?: Vec3 } | undefined,
  point: Vec3,
): number {
  if (!at || !envelope) return Number.POSITIVE_INFINITY;
  const local = relativeTo(at, { position: point }).position;
  const min = envelope.min ?? [0, 0, 0];
  const outside = (k: 0 | 2) =>
    Math.max(min[k] - local[k], 0, local[k] - (min[k] + envelope.size[k]));
  return Math.hypot(outside(0), outside(2));
}

/**
 * How far `point` is from `group`'s anchor: from its article's footprint, or with the
 * anchor slot empty, from the footprint the slot's article would have where the set
 * stands (see "The last slices of the card" in the spec). Infinity where the template
 * has no anchor or the set is not placed.
 */
function anchorDistance(model: Model, group: EntityId, point: Vec3) {
  const anchor = anchorOf(model, group);
  if (anchor !== undefined) return footprintDistance(model, anchor, point);
  const template = templateOf(model, group);
  const frame = placement(model, group);
  const slot = template?.slots.find((s) => s.id === template.anchor);
  if (!template || !frame || !slot?.transform) return Number.POSITIVE_INFINITY;
  const at: Transform = {
    position: inWorld(frame, slot.transform.position),
    yaw: (frame.yaw ?? 0) + (slot.transform.yaw ?? 0),
  };
  const type = slotTypeArticle(model, group, slotTypeOf(template, slot.id));
  const envelope = type ? model.types.get(type)?.envelope : undefined;
  // Without an article to measure, the slot's own place.
  return envelope
    ? envelopeDistance(at, envelope, point)
    : Math.hypot(at.position[0] - point[0], at.position[2] - point[2]);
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
    // measured from where the anchor's article would stand.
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
    // The anchor slot takes no extra members, but an empty one is filled again.
    // Nor do mating slots: an article joins one by standing on its host's top.
    const anchorEmpty = anchorOf(model, id) === undefined;
    const takes = (slot: TemplateSlot) =>
      fits(categories, slot) &&
      (slot.id !== template.anchor || anchorEmpty) &&
      slot.on === undefined;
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
    if (!slot.transform) continue; // a mating slot, taken on its host's top
    const at = inWorld(frame, slot.transform.position);
    const d = Math.hypot(at[0] - point[0], at[2] - point[2]);
    if (!best || d < best.d) best = { slot: slot.id, d };
  }
  return best?.slot;
}

/** How near (metres, seen from above) a slot's place an article snaps into it. */
export const SLOT_SNAP = 0.5;

/** A slot an article snaps into: its group, its id, and where it stands in the world. */
export interface SlotTarget {
  readonly group: EntityId;
  readonly slot: string;
  readonly transform: Transform;
}

/**
 * The slot an article of `categories` held at `point` snaps into (decided with the owner
 * 16 Dec 2026, see "Snapping into a slot" in the spec): of the slots on the floor of
 * every placed template group that it fits and that are empty, or filled by `own`
 * itself, the one whose place is nearest `point`, within `SLOT_SNAP` (the lower group
 * id, then the first in the template, on a tie). None further away.
 */
export function slotNear(
  model: Model,
  categories: readonly string[],
  point: Vec3,
  own?: EntityId,
): SlotTarget | undefined {
  const groups = [...model.entities.values()]
    .filter((e) => e.components.template !== undefined)
    .map((e) => e.id)
    .sort();
  let best: (SlotTarget & { readonly d: number }) | undefined;
  for (const group of groups)
    for (const slot of slotsNear(model, group, categories, point, own))
      if (!best || slot.d < best.d) best = slot;
  if (!best) return undefined;
  const { d: _, ...target } = best;
  return target;
}

/**
 * The slots of `group` an article of `categories` held at `point` snaps into (see
 * `slotNear`), nearest first (the first in the template on a tie), each with how far
 * its place is from `point` seen from above (`d`).
 */
export function slotsNear(
  model: Model,
  group: EntityId,
  categories: readonly string[],
  point: Vec3,
  own?: EntityId,
): (SlotTarget & { readonly d: number })[] {
  const template = templateOf(model, group);
  const frame = placement(model, group);
  if (!template || !frame) return [];
  const filled = model.entities.get(group)?.components.slots ?? {};
  const out: (SlotTarget & { readonly d: number })[] = [];
  for (const slot of template.slots) {
    if (!slot.transform || !fits(categories, slot)) continue;
    const by = filled[slot.id];
    if (by !== undefined && by !== own) continue;
    const at = inWorld(frame, slot.transform.position);
    const d = Math.hypot(at[0] - point[0], at[2] - point[2]);
    if (d > SLOT_SNAP) continue;
    out.push({
      group,
      slot: slot.id,
      transform: {
        position: at,
        yaw: normaliseYaw((frame.yaw ?? 0) + (slot.transform.yaw ?? 0)),
      },
      d,
    });
  }
  // A stable sort keeps the template's order on a tie.
  return out.sort((a, b) => a.d - b.d);
}

/**
 * The places a set offers an article moved by `by` (decided with the owner 16 Dec 2026,
 * see "One move for everything" in the spec), as the landing asks of anything placed
 * from a template (see `PlaceOffers`): while dragging, each of its slots on the floor
 * the article fits, empty or its own, within `SLOT_SNAP` of where its origin is asked to
 * be, nearest first (see "Snapping into a slot"); then that place itself, keeping its
 * facing, where the set holds the article or would take it there (see
 * `templateGroupAt`): within the join distance it stays in the set or joins it, and
 * beyond it, it leaves its set and stands free or joins another. Each is carried out by
 * the template move (`moveMemberOn`). As near as where it is asked, slots first. None to
 * an article its set holds (`membersMoveAlone: false`), nor to a set itself.
 */
export const setOffers: PlaceOffers = {
  offers(model, set, entity, by, ask) {
    const categories = categoriesOf(model, entity);
    const at = placement(model, entity);
    if (
      categories.length === 0 ||
      !at ||
      !templateOf(model, set) ||
      heldBy(model, entity) !== undefined
    )
      return [];
    const asked: Transform = {
      position: [
        at.position[0] + by[0],
        at.position[1] + by[1],
        at.position[2] + by[2],
      ],
      yaw: at.yaw ?? 0,
    };
    const out: Landing[] = [];
    if (ask.snap)
      for (const slot of slotsNear(
        model,
        set,
        categories,
        asked.position,
        entity,
      ))
        out.push({
          part: entity,
          pose: {
            position: slot.transform.position,
            yaw: slot.transform.yaw ?? 0,
          },
          distance: 0,
          rank: [0, slot.d],
          carry: (editor) =>
            moveMemberOn(editor, entity, slot.transform, {
              group: set,
              slot: slot.slot,
            }),
        });
    const takes =
      templateGroupOf(model, entity) === set ||
      templateGroupAt(model, entity, asked.position) === set;
    if (takes)
      out.push({
        part: entity,
        pose: { position: asked.position, yaw: asked.yaw ?? 0 },
        distance: 0,
        rank: [1],
        carry: (editor) => moveMemberOn(editor, entity, asked),
      });
    return out;
  },

  // Its mating slots go by the host (see "Mating slots" in the spec), judged once a thing
  // has landed (decided with the owner 17 Dec 2026): the article in one, now standing on
  // another part's top, leaves it; one come onto the top of the slots' host from anywhere
  // else joins the nearest empty one it fits. Sliding on the same top changes nothing.
  after(editor, set, entity, before) {
    const commands: Command[] = [];
    const send = (command: Command) => {
      const result = editor.dispatch(command);
      if (result.ok) commands.push(command);
      return result.ok ? undefined : result;
    };
    const model = editor.model;
    const template = templateOf(model, set);
    const filled = model.entities.get(set)?.components.slots ?? {};
    if (!template) return { ok: true, commands };
    const now = topOf(model, entity);
    const was = topOf(before, entity);
    const held = template.slots.find(
      (slot) => slot.on !== undefined && filled[slot.id] === entity,
    );
    if (held?.on) {
      const host = filled[held.on.slot];
      if (now?.host === host) return { ok: true, commands };
      const failed =
        send({ type: "RemoveFromGroup", group: set, member: entity }) ??
        parentOnTop(editor, commands, entity);
      return (
        failed ?? {
          ok: true,
          commands,
          note: `out of ${label(editor.model, set)}`,
        }
      );
    }
    const type = typeOf(model, entity);
    if (!now || !type || was?.host === now.host) return { ok: true, commands };
    const slot = emptyMatingSlotAt(model, type, now);
    if (!slot || slot.group !== set) return { ok: true, commands };
    const failed =
      send({
        type: "AddToGroup",
        group: set,
        member: entity,
        slot: slot.slot.id,
      }) ?? parentOnTop(editor, commands, entity);
    return (
      failed ?? { ok: true, commands, note: `into ${label(editor.model, set)}` }
    );
  },
};

/**
 * True if the slot's fill is installed and has a category the slot allows. A fill from
 * another catalog is checked only here, when placing (see "Mating slots" in the spec).
 */
/** Whether the template filling `slot` is installed and fits it by its categories. */
function nestedFits(model: Model, slot: TemplateSlot): boolean {
  const nested =
    slot.fill === undefined ? undefined : model.templates.get(slot.fill);
  return nested !== undefined && fits(nested.categories ?? [], slot);
}

function fillFits(model: Model, slot: TemplateSlot): boolean {
  const type = slot.fill === undefined ? undefined : model.types.get(slot.fill);
  return type !== undefined && fits(type.categories ?? [], slot);
}

/**
 * Places the template `templateId` at `transform`, as one step: a group placed from it,
 * labelled with the template's label and the lowest free number ("Dining set 1"), and an
 * article in each slot that has a `fill`, at the slot's place, a child and member of the
 * group filling that slot; in a mating slot, standing on its host slot's article. A slot
 * whose fill is not installed or does not fit it, or whose host has no top for it,
 * starts empty. The core
 * refuses it if anything overlaps.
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
    const commands: Command[] = [];
    const created: EntityId[] = [];
    const group = fillTemplate(editor, make, commands, created, templateId, {
      transform,
    });
    if (typeof group !== "string") return group;
    // Its members mate with the floor under them, and the set, with no parent, is then
    // placed from its reference member (see "The tree is composition; mates give the
    // place" in the spec).
    const stood = standFreeOn(editor, commands, group);
    if (stood) return stood;
    const label = editor.model.entities.get(group)?.components.label ?? name;
    return {
      ok: true,
      commands,
      label: `Add ${label}`,
      entity: group,
      created,
    };
  });
}

/**
 * Creates a set of `templateId` with `links` and fills it as `placeTemplate` says,
 * sending each command to `editor` and adding it to `commands` and what it creates to
 * `created`: an article in each filled slot, and in a slot filled by a template, a set of
 * that template, nested, filled the same way. Its id, or the failure.
 */
function fillTemplate(
  editor: Editor,
  make: Maker,
  commands: Command[],
  created: EntityId[],
  templateId: TypeRef,
  links: { transform: Transform; parent?: EntityId },
): EntityId | { ok: false; violations: readonly Violation[] } {
  const template = editor.model.templates.get(templateId);
  if (!template)
    return refuse(
      "unknown-template",
      `Template ${templateId} is not installed`,
    );
  const name = template.label ?? templateId;
  const send = (command: Command) => {
    const result = editor.dispatch(command);
    if (result.ok) commands.push(command);
    return result.ok ? undefined : result;
  };
  const group = make.group(templateId.split("@")[0] ?? templateId, name, {
    ...links,
    template: templateId,
  });
  const made = send(group);
  if (made) return made;
  created.push(group.id);
  for (const slot of template.slots) {
    if (slot.fill === undefined || !slot.transform) continue;
    const at = {
      position: slot.transform.position,
      yaw: slot.transform.yaw ?? 0,
    };
    let member: EntityId;
    if (editor.model.templates.has(slot.fill)) {
      // A set nested in the slot, a child and member of this one.
      if (!nestedFits(editor.model, slot)) continue;
      const inner = fillTemplate(editor, make, commands, created, slot.fill, {
        parent: group.id,
        transform: at,
      });
      if (typeof inner !== "string") return inner;
      member = inner;
    } else {
      // A fill from a catalog the model lacks leaves its slot empty.
      if (!fillFits(editor.model, slot)) continue;
      const part = make.part(slot.fill, { parent: group.id, transform: at });
      const failed = send(part);
      if (failed) return failed;
      created.push(part.id);
      member = part.id;
    }
    const joined = send({
      type: "AddToGroup",
      group: group.id,
      member,
      slot: slot.id,
    });
    if (joined) return joined;
  }
  // Then each filled mating slot's article, standing on its host slot's article. One
  // whose host slot is empty, or has no top for it, starts empty.
  for (const slot of template.slots) {
    const on = slot.on;
    if (slot.fill === undefined || !on) continue;
    if (!fillFits(editor.model, slot)) continue;
    const host = editor.model.entities.get(group.id)?.components.slots?.[
      on.slot
    ];
    const top = host ? topFor(editor.model, host, slot.fill) : undefined;
    const own = standingConnectorOf(editor.model, slot.fill);
    if (!top || !own) continue;
    const part = make.part(slot.fill);
    const madePart = send(part);
    if (madePart) return madePart;
    const failed = standOn(
      editor,
      commands,
      part.id,
      own.name,
      { top, along: on.along, up: on.up },
      on.yaw ?? 0,
    );
    if (failed) return failed;
    const joined = send({
      type: "AddToGroup",
      group: group.id,
      member: part.id,
      slot: slot.id,
    });
    if (joined) return joined;
    // A member of the set, so its child; its mate with the host's top places it.
    const parented = parentOnTop(editor, commands, part.id);
    if (parented) return parented;
    created.push(part.id);
  }
  return group.id;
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
  into?: { readonly group: EntityId; readonly slot: string },
): ActionResult {
  return act(session, (editor) => {
    const moved = moveMemberOn(editor, entity, transform, into);
    if (!moved.ok) return moved;
    return {
      ok: true,
      commands: moved.commands,
      label: moved.label,
      entity,
    };
  });
}

/**
 * `moveMember` on `editor`: sends the commands and returns them with the step's name,
 * such as "Move Chair 1 out of Dining set 1". The editor is left part-way on failure.
 */
export function moveMemberOn(
  editor: Editor,
  entity: EntityId,
  transform: Transform,
  into?: { readonly group: EntityId; readonly slot: string },
):
  | { ok: true; commands: Command[]; label: string }
  | { ok: false; violations: readonly Violation[] } {
  const model = editor.model;
  if (!model.entities.has(entity))
    return refuse("unknown-entity", `Entity ${entity} does not exist`, entity);
  if (typeOf(model, entity) === undefined)
    return refuse("not-an-article", `${entity} is not an article`, entity);
  // A part on a top, such as a plant on a table, moves across the tops (by the landing).
  if (topOf(model, entity))
    return refuse(
      "on-a-top",
      `${label(model, entity)} stands on a top: it moves across the tops`,
      entity,
    );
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
  // Snapped to a slot (see `slotNear`), it goes into that slot of that group.
  if (
    into &&
    !templateOf(model, into.group)?.slots.some((s) => s.id === into.slot)
  )
    return refuse(
      "unknown-slot",
      `${label(model, into.group)} has no slot ${into.slot}`,
      into.group,
    );
  const to = into?.group ?? templateGroupAt(model, entity, transform.position);
  // Into another slot of its own group: out of the one it fills, into that one.
  const switching =
    into !== undefined &&
    to === from &&
    from !== undefined &&
    slotOf(model, from, entity) !== into.slot;
  const world: Transform = {
    position: transform.position,
    yaw: normaliseYaw(transform.yaw ?? 0),
  };

  let text = `Move ${label(model, entity)}`;
  const frame = to === undefined ? undefined : placement(model, to);
  if (to !== undefined && !frame)
    return refuse("not-placed", `${label(model, to)} is not placed`, to);
  if (to === undefined || to !== from) {
    if (to !== undefined)
      text = `Move ${label(model, entity)} to ${label(model, to)}`;
    else if (from !== undefined)
      text = `Move ${label(model, entity)} out of ${label(model, from)}`;
  }

  const commands: Command[] = [];
  const send = (command: Command) => {
    const result = editor.dispatch(command);
    if (result.ok) commands.push(command);
    return result.ok ? undefined : result;
  };
  let failed: ReturnType<typeof send>;
  if (to !== undefined && frame) {
    // It moves in a group, or into one: off the floor first, then the group's
    // members onto the floor where they stand.
    failed = liftOn(editor, commands, entity);
    if (!failed && from !== undefined && (from !== to || switching))
      failed = send({ type: "RemoveFromGroup", group: from, member: entity });
    if (!failed && to === from && !switching) {
      // A member not yet its set's child (see `templateGroupOf`) becomes it here.
      failed = isChildOf(model, entity, to)
        ? send({
            type: "MoveEntity",
            entity,
            transform: relativeTo(frame, world),
          })
        : send({
            type: "SetParent",
            entity,
            parent: to,
            transform: relativeTo(frame, world),
          });
    } else if (!failed) {
      const slot =
        into?.slot ?? emptySlotAt(model, to, entity, transform.position);
      failed =
        send({
          type: "AddToGroup",
          group: to,
          member: entity,
          ...(slot === undefined ? {} : { slot }),
        }) ??
        send({
          type: "SetParent",
          entity,
          parent: to,
          transform: relativeTo(frame, world),
        });
    }
    if (!failed) failed = lowerOn(editor, commands, to);
    // The group it left stands on the floor by its members again (lifting the member
    // it was placed from gave it a place of its own; see `liftOn`).
    if (!failed && from !== undefined && from !== to)
      failed = lowerOn(editor, commands, from);
  } else {
    if (from !== undefined)
      failed = send({ type: "RemoveFromGroup", group: from, member: entity });
    // It stands free, on the floor under where it is dropped.
    if (!failed) failed = standFreeOn(editor, commands, entity, world);
  }
  if (failed) return failed;
  return { ok: true, commands, label: text };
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
  into?: { readonly group: EntityId; readonly slot: string },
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
    // Snapped to a slot (see `slotNear`), it goes into that slot of that group.
    const group =
      into?.group ?? templateGroupAt(model, part.id, world.position);
    const frame = group === undefined ? undefined : placement(model, group);
    let text = `Add ${part.label ?? part.id}`;
    if (group !== undefined && frame) {
      const slot =
        into?.slot ?? emptySlotAt(model, group, part.id, world.position);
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
      const lowered = lowerOn(editor, commands, group);
      if (lowered) return lowered;
    } else {
      // It stands free, on the floor under it.
      const stood = standFreeOn(editor, commands, part.id);
      if (stood) return stood;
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
  // A slot type with a slot group: the group's article.
  const slotGroup = slotGroupOf(model, group, slotType);
  if (slotGroup !== undefined)
    return model.entities.get(slotGroup)?.components.article;
  const template = templateOf(model, group);
  // A slot alone in its slot type: the article in it, or, empty, the template's.
  const lone = template?.slots.filter((s) => (s.slotType ?? s.id) === slotType);
  const filler =
    lone?.length === 1 && lone[0]
      ? model.entities.get(group)?.components.slots?.[lone[0].id]
      : undefined;
  const c =
    filler === undefined ? undefined : model.entities.get(filler)?.components;
  const own = c?.instanceOf ?? c?.template;
  if (own !== undefined) return own;
  return template?.slots.find(
    (s) => (s.slotType ?? s.id) === slotType && s.fill !== undefined,
  )?.fill;
}

/**
 * True if `slot` of `group` takes its slot type's replacements: its article is in the
 * slot type's slot group. An empty slot, or one alone in its slot type, follows.
 */
export function follows(model: Model, group: EntityId, slot: string): boolean {
  const member = model.entities.get(group)?.components.slots?.[slot];
  const slotGroup = slotGroupForSlot(model, group, slot);
  return (
    member === undefined ||
    slotGroup === undefined ||
    holderIn(model, group, member) === slotGroup
  );
}

/** True if `entity` is `set`'s child, directly or in one of its slot groups. */
export function isChildOf(
  model: Model,
  entity: EntityId,
  set: EntityId,
): boolean {
  const parent = model.entities.get(entity)?.components.parent;
  return (
    parent !== undefined &&
    (parent === set || setOfSlotGroup(model, parent) === set)
  );
}

/**
 * The articles of `set`, and the sets nested in it: its members, with each slot group in
 * it given as the articles it holds.
 */
export function articlesOf(model: Model, set: EntityId): EntityId[] {
  return (model.entities.get(set)?.components.members ?? []).flatMap((m) =>
    isSlotGroup(model, m)
      ? (model.entities.get(m)?.components.members ?? [])
      : [m],
  );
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
    // A member not yet its set's child (see `templateGroupOf`): the new one is.
    const frame = group === undefined ? undefined : placement(model, group);
    const world = placement(model, entity);
    const intoSet =
      group !== undefined &&
      !isChildOf(model, entity, group) &&
      !!frame &&
      !!world;
    places.push({
      entity,
      group,
      slot: group ? slotOf(model, group, entity) : undefined,
      transform:
        intoSet && frame && world
          ? relativeTo(frame, world)
          : (current.transform ?? world),
      // An article in a slot group is given its set, which puts it where it is held.
      parent: intoSet
        ? group
        : current.parent === undefined
          ? undefined
          : (setOfSlotGroup(model, current.parent) ?? current.parent),
      // An article standing on a top, such as a plant on a table, is placed by its mate:
      // the new one stands at the same place on the same top.
      on: topOf(model, entity),
    });
  }
  // What stands on an article in its mating slots stands again on the new one.
  const riders = entities.map((entity) => ridersOn(model, entity));
  const commands: Command[] = places.map(({ entity }) => ({
    type: "DeleteEntity",
    entity,
  }));
  for (const command of commands) {
    const result = editor.dispatch(command);
    if (!result.ok) return result;
  }
  // Deleting its host left each where it stood, by a transform of its own: take that
  // away until it stands on the new article, so the new one does not overlap it there
  // (an envelope may reach above its top, as a glass table's does).
  for (const rider of riders.flat()) {
    if (!editor.model.entities.get(rider.entity)?.components.transform)
      continue;
    const free: Command = { type: "ClearTransform", entity: rider.entity };
    const result = editor.dispatch(free);
    if (!result.ok) return result;
    commands.push(free);
  }
  const sent = commands.length;
  const ids: EntityId[] = [];
  for (const { group, slot, transform, parent, on } of places) {
    const part = make.part(
      type,
      on
        ? {}
        : {
            ...(transform ? { transform } : {}),
            ...(parent ? { parent } : {}),
          },
    );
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
  for (const command of commands.slice(sent)) {
    const result = editor.dispatch(command);
    if (!result.ok) return result;
  }
  for (const [i, id] of ids.entries()) {
    const on = places[i]?.on;
    if (on) {
      const own = standingConnectorOf(editor.model, type);
      if (!own)
        return refuse(
          "not-on-tops",
          `${typeLabel(editor.model, type)} does not stand on a top`,
          id,
        );
      const failed = standOn(editor, commands, id, own.name, on, on.yaw);
      if (failed) return failed;
    }
    const failed = reseat(editor, commands, riders[i] ?? [], id);
    if (failed) return failed;
    // Its mate with the floor went with the old one: the new one mates where it stands.
    const stood = on ? undefined : regroundOn(editor, commands, id);
    if (stood) return stood;
  }
  return { ok: true, commands, id: ids[0] ?? "", ids };
}

/**
 * Sends the commands that exchange the article `entity` for one of `type` to `editor`:
 * where it stood, facing the same way, in its group and slot. In a slot, the slot's
 * follows flag turns off, unless `type` is its slot type's own article, which turns it
 * on; in a slot alone in its slot type, `type` becomes the slot type's article. The core
 * refuses a type the slot does not allow, or one that would overlap. Used by `exchange`.
 */
export function exchangeArticleOn(
  editor: Editor,
  make: Maker,
  entity: EntityId,
  type: TypeRef,
):
  | { ok: true; commands: Command[]; id: EntityId }
  | { ok: false; violations: readonly Violation[] } {
  const model = editor.model;
  const group = templateGroupOf(model, entity);
  const slot = group ? slotOf(model, group, entity) : undefined;
  const template = group ? templateOf(model, group) : undefined;
  const slotType = template && slot ? slotTypeOf(template, slot) : undefined;
  // A slot alone in its slot type, such as the table: exchanging its article exchanges
  // the slot type's, so it keeps following.
  const alone =
    template !== undefined &&
    slotType !== undefined &&
    template.slots.filter((s) => (s.slotType ?? s.id) === slotType).length ===
      1;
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
  return { ok: true, commands, id: swapped.id };
}

/**
 * Exchanges the article of `slotType` in `group` for `type`, as one step: the slot type's
 * article becomes `type`, and every filled slot of the type whose flag is on gets one,
 * where the old one stood. Empty slots stay empty; slots whose flag is off keep theirs.
 * Whether the slot type's article may be exchanged for `type` at all is for
 * `exchangeSlotType` to say, which calls this.
 */
export function exchangeSlotTypeWith(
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
  const held = refuseHeld(model, members, "exchanged");
  if (held) return held;
  const loose = refuseLooseOnTop(model, members);
  if (loose) return loose;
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
      label: `Exchange ${members.length === 1 ? "1 article" : `${members.length} articles`} in ${label(model, group)} for ${typeLabel(model, type)}`,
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
    const held = refuseHeld(model, [entity], "exchanged");
    if (held) return held;
    const loose = refuseLooseOnTop(model, [entity]);
    if (loose) return loose;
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
  // A part standing on a top, such as a vase on a table, turns on it.
  if (topOf(model, entity)) return turnOnTop(session, entity, by);
  // What is selected turns, a set's anchor alone too (see "Select a group first, then
  // drill down" in the spec).
  const target = entity;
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
  } else if (
    e?.components.members !== undefined &&
    (e.components.transform ?? placement(model, target))
  ) {
    // A group standing on a floor has no transform of its own and no parent: its place
    // in the world, from its reference member, is what a move takes.
    const t = (e.components.transform ?? placement(model, target)) as Transform;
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
    // One standing on a top, such as a plate on a table, slides along it: the mate
    // places it, not a transform of its own.
    if (topOf(model, member)) {
      const slide = slideOnTop(
        model,
        member,
        [
          world.position[0] - at.position[0],
          0,
          world.position[2] - at.position[2],
        ],
        (world.yaw ?? 0) - at.yaw,
      );
      if (slide) {
        commands.push(slide);
        continue;
      }
    }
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
  const members = articlesOf(model, group);
  for (const member of members) {
    if (isChildOf(model, member, group) && !placement(model, member))
      return refuse(
        "not-placed",
        `${label(model, member)} is not placed`,
        member,
      );
  }
  return act(session, (editor) => {
    const commands: Command[] = [];
    for (const member of members) {
      const out: Command = { type: "RemoveFromGroup", group, member };
      const result = editor.dispatch(out);
      if (!result.ok) return result;
      commands.push(out);
      if (editor.model.entities.get(member)?.components.parent !== group)
        continue;
      // An article on another's top, such as the plant on the table, stays on it, out of
      // the set.
      if (topOf(editor.model, member)) {
        const left = parentOnTop(editor, commands, member);
        if (left) return left;
        continue;
      }
      // Each stands free where it is, on the floor under it, keeping its floor mate.
      const stood = standFreeOn(editor, commands, member);
      if (stood) return stood;
    }
    const gone: Command = { type: "DeleteEntity", entity: group };
    const deleted = editor.dispatch(gone);
    if (!deleted.ok) return deleted;
    commands.push(gone);
    return {
      ok: true,
      commands,
      label: `Break up ${label(model, group)}`,
      entity: group,
    };
  });
}
