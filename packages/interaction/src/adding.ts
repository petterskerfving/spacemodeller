// Click to add, in one client (see "Click to add" in the spec): the places offered for
// an item picked in the palette. Since 23 Dec 2026 (see "A domain chooses the first
// place"), the first is shown at once as if added, the others as ghosts to move it to,
// and it is kept, as one step, on whatever the person does next. Its own part of the
// interaction state (`adding`), apart from the selection and from any gesture another
// card adds. Placing itself is the place intent, in `authoring`.

import {
  type ActionResult,
  addOptions,
  type PlaceOption,
  place,
  type Session,
  samePlace,
} from "@space-model/authoring";
import type { EntityId, TypeRef } from "@space-model/core";
import type { Selection } from "./state.js";

/** How many options are shown as ghosts at most, the best ranked (the owner, 18 Dec 2026). */
export const MAX_GHOSTS = 5;

/** Click to add under way: the item being added and the places it is offered. */
export interface Adding {
  /** What the palette item places: a type or a template installed in the model. */
  readonly item: TypeRef;
  /** Every place it could go, best first (see `addOptions`). */
  readonly options: readonly PlaceOption[];
  /**
   * The option shown as if added (counted from 0): the first, until a ghost moves it.
   * Nothing is in the model until it is kept (see `keepIntent`).
   */
  readonly shown: number;
}

/** What is selected: the chosen entity and those beside it, and the plane picked. */
function selected(selection: Selection): EntityId[] {
  return [
    ...(selection.chosen === undefined
      ? []
      : [selection.chosen, ...selection.also]),
    ...(selection.plane === undefined ? [] : [selection.plane]),
  ];
}

/**
 * The places `item` is offered in `session`, the selection's first (see `addOptions`):
 * worked out again whenever the model changes while it is offered (the owner, 18 Dec
 * 2026), so a ghost always shows where a pick would put it.
 */
export function offerIn(
  session: Session,
  item: TypeRef,
  selection: Selection,
  was?: Adding,
): Adding {
  const options = addOptions(session, item, {
    selection: selected(selection),
  });
  // Worked out again, it is shown where it was where that place is still offered.
  const before = was?.options[was.shown];
  const kept = before ? options.findIndex((o) => samePlace(o, before)) : -1;
  return { item, options, shown: kept < 0 ? 0 : kept };
}

/** The option shown as if added, if there is one. */
export function shownOf(adding: Adding): PlaceOption | undefined {
  return adding.options[adding.shown];
}

/**
 * The options drawn as ghosts, to move it to: the best `MAX_GHOSTS` but the one shown,
 * each with its index among the options.
 */
export function ghostsOf(
  adding: Adding,
): readonly { readonly option: PlaceOption; readonly index: number }[] {
  return adding.options
    .map((option, index) => ({ option, index }))
    .filter(({ index }) => index !== adding.shown)
    .slice(0, MAX_GHOSTS);
}

/**
 * What a client does to keep the item where it is shown, as one step: the place intent
 * asked as that option says. Undefined where there is none.
 */
export function keepIntent(
  adding: Adding,
): ((session: Session) => ActionResult) | undefined {
  return pickIntent(adding, adding.shown);
}

/**
 * What a client does to add the item at its option `index` (counted from 0): the place
 * intent asked as the option says. Undefined where there is no such option.
 */
export function pickIntent(
  adding: Adding,
  index: number,
): ((session: Session) => ActionResult) | undefined {
  const option = adding.options[index];
  if (!option) return undefined;
  const { item } = adding;
  return (session) => place(session, item, option.ask);
}
