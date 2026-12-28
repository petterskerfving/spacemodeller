// Exchanging articles (see "Exchanging articles" in the spec): an article becomes another
// where it stands, such as a chair for another chair or a kitchen cabinet for a drawer
// section. Which may be exchanged for which is catalog data, the exchange groups; nothing
// here names a group or a kind of product.

import {
  behavioursOn,
  type Command,
  type Editor,
  type EntityId,
  type Model,
  type TypeRef,
  type Violation,
} from "@space-model/core";
import { heldBy } from "./assembly.js";
import { exchangeRunPart, isRunPart } from "./runs.js";
import { type ActionResult, act, type Maker, type Session } from "./session.js";
import {
  exchangeArticleOn,
  exchangeSlotTypeWith,
  fits,
  refuseHeld,
  slotOf,
  slotTypeArticle,
  slotTypeMembers,
  templateGroupOf,
  templateOf,
} from "./templates.js";
import { refuseLooseOnTop } from "./tops.js";

function refuse(code: string, message: string, entity?: EntityId) {
  const violation: Violation =
    entity === undefined ? { code, message } : { code, message, entity };
  return { ok: false as const, violations: [violation] };
}

const typeOf = (model: Model, id: EntityId) =>
  model.entities.get(id)?.components.instanceOf;

const nameOf = (model: Model, id: EntityId) =>
  model.entities.get(id)?.components.label ?? id;

const typeLabel = (model: Model, type: TypeRef) =>
  model.types.get(type)?.label ?? type;

/**
 * The installed types an article of `type` may be exchanged for: every other type that
 * shares an exchange group with it, in the order the groups list them. None for a type in
 * no group.
 */
export function exchangesFor(model: Model, type: TypeRef): TypeRef[] {
  const out: TypeRef[] = [];
  for (const group of model.exchangeGroups?.values() ?? []) {
    if (!group.types.includes(type)) continue;
    for (const other of group.types) {
      if (other !== type && model.types.has(other) && !out.includes(other))
        out.push(other);
    }
  }
  return out;
}

/** True if an article of `from` may be exchanged for one of `to` (see `exchangesFor`). */
export function exchangeable(
  model: Model,
  from: TypeRef,
  to: TypeRef,
): boolean {
  return exchangesFor(model, from).includes(to);
}

/**
 * Why `entity` cannot be exchanged for an article of `type`, or undefined if it can. An
 * entity already of `type` can (it stays as it is). Only what can be told without trying:
 * the core may still refuse the exchange, such as where the new article would overlap.
 */
function whyNot(
  model: Model,
  entity: EntityId,
  type: TypeRef,
): ActionResult | undefined {
  const from = typeOf(model, entity);
  if (!model.entities.has(entity) || from === undefined)
    return refuse("unknown-entity", `Entity ${entity} is no article`, entity);
  if (!model.types.has(type))
    return refuse("unknown-type", `Type ${type} is not installed`);
  if (from === type) return undefined;
  const held = refuseHeld(model, [entity], "exchanged");
  if (held) return held;
  if (!exchangeable(model, from, type))
    return refuse(
      "not-exchangeable",
      `${nameOf(model, entity)} cannot be exchanged for ${typeLabel(model, type)}`,
      entity,
    );
  // In a slot, the new article must fit the slot too.
  const group = templateGroupOf(model, entity);
  const slot = group ? slotOf(model, group, entity) : undefined;
  const def =
    group && slot
      ? templateOf(model, group)?.slots.find((s) => s.id === slot)
      : undefined;
  if (def && !fits(model.types.get(type)?.categories ?? [], def))
    return refuse(
      "slot-category",
      `${typeLabel(model, type)} does not fit the slot ${nameOf(model, entity)} fills`,
      entity,
    );
  return undefined;
}

/**
 * True if every one of `entities` may be exchanged for an article of `type`, and at least
 * one of them is of another type: what the palette enables for a selection.
 */
export function canExchange(
  model: Model,
  entities: readonly EntityId[],
  type: TypeRef,
): boolean {
  return (
    entities.some((e) => typeOf(model, e) !== type) &&
    entities.every((e) => whyNot(model, e, type) === undefined)
  );
}

/**
 * Exchanges each of `entities` for a new article of `type` where it stands, as one step
 * labelled "Exchange Chair 1 for Modern chair" (or "Exchange 3 articles for …"). An
 * article already of `type` stays as it is. Refused whole if any of them cannot be
 * exchanged for `type` (`not-exchangeable`, `slot-category`, `held-by-template`), if all
 * of them already are of `type` (`in-place`), or if the core refuses the result, such as
 * where a new article would overlap. In a template, an article keeps its group and slot
 * (see `exchangeArticleOn`); in a run, its place in the run (see `exchangeRunPart`).
 * The step's `created` lists the new articles in the order of `entities`.
 */
export function exchange(
  session: Session,
  entities: readonly EntityId[],
  type: TypeRef,
): ActionResult {
  const model = session.editor.model;
  const unique = [...new Set(entities)];
  if (unique.length === 0)
    return refuse("nothing-to-exchange", "Nothing is chosen to exchange");
  for (const entity of unique) {
    const failed = whyNot(model, entity, type);
    if (failed) return failed;
  }
  // What stands on a part, such as a vase on a table, is not carried over to the new one
  // (chosen while building; an open question in the spec): take it off first. What
  // stands on it in a mating slot of its template stands again on the new one.
  const loose = refuseLooseOnTop(
    model,
    unique.filter((e) => typeOf(model, e) !== type),
  );
  if (loose) return loose;
  const changing = unique.filter((e) => typeOf(model, e) !== type);
  if (changing.length === 0)
    return refuse(
      "in-place",
      `${unique.length === 1 ? nameOf(model, unique[0] as EntityId) : "They"} already ${unique.length === 1 ? "is" : "are"} ${typeLabel(model, type)}`,
    );
  return act(session, (editor, make) => {
    const commands: Command[] = [];
    const created: EntityId[] = [];
    for (const entity of changing) {
      // Gone with one exchanged before it, as the legs of one row change together.
      if (!editor.model.entities.has(entity)) continue;
      const done =
        ownExchange(editor, make, entity, type) ??
        (isRunPart(editor.model, entity)
          ? exchangeRunPart(editor, make, entity, type)
          : exchangeArticleOn(editor, make, entity, type));
      if (!done.ok) return done;
      commands.push(...done.commands);
      created.push(done.id);
    }
    return {
      ok: true,
      commands,
      label:
        changing.length === 1
          ? `Exchange ${nameOf(model, changing[0] as EntityId)} for ${typeLabel(model, type)}`
          : `Exchange ${changing.length} articles for ${typeLabel(model, type)}`,
      entity: created[0] ?? "",
      created,
    };
  });
}

/** What exchanging one entity came to: the commands sent, and the new one's id. */
export type Exchanged =
  | { ok: true; commands: Command[]; id: EntityId }
  | { ok: false; violations: readonly Violation[] };

/** The exchange a behaviour `entity` carries does itself, if any (see `exchange` there). */
function ownExchange(
  editor: Editor,
  make: Maker,
  entity: EntityId,
  type: TypeRef,
): Exchanged | undefined {
  for (const { behaviour } of behavioursOn(editor.model, entity)) {
    const done = behaviour.exchange?.(editor, make, entity, type);
    if (done) return done;
  }
  return undefined;
}

/**
 * Exchanges the article of `slotType` in `group` for `type`, as one step, in every
 * filled slot of the type whose flag is on (see `exchangeSlotTypeWith`). Refused as
 * `not-exchangeable` unless the slot type's article may be exchanged for `type`.
 */
export function exchangeSlotType(
  session: Session,
  group: EntityId,
  slotType: string,
  type: TypeRef,
): ActionResult {
  const model = session.editor.model;
  const held = refuseHeld(
    model,
    slotTypeMembers(model, group, slotType),
    "exchanged",
  );
  if (held) return held;
  const current = slotTypeArticle(model, group, slotType);
  if (current !== undefined && current !== type) {
    if (!exchangeable(model, current, type))
      return refuse(
        "not-exchangeable",
        `${typeLabel(model, current)} cannot be exchanged for ${typeLabel(model, type)}`,
        group,
      );
  }
  return exchangeSlotTypeWith(session, group, slotType, type);
}

/**
 * True if the article of `slotType` in `group` may be exchanged for `type`, and every
 * slot of the type allows it: what the palette enables with a slot type selected.
 */
export function canExchangeSlotType(
  model: Model,
  group: EntityId,
  slotType: string,
  type: TypeRef,
): boolean {
  const current = slotTypeArticle(model, group, slotType);
  const template = templateOf(model, group);
  if (current === undefined || current === type || !template) return false;
  if (!exchangeable(model, current, type)) return false;
  if (slotTypeMembers(model, group, slotType).some((m) => heldBy(model, m)))
    return false;
  const categories = model.types.get(type)?.categories ?? [];
  return template.slots
    .filter((s) => (s.slotType ?? s.id) === slotType)
    .every((s) => fits(categories, s));
}
