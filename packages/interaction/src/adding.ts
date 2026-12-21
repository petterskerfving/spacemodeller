// Click to add, in one client (see "Click to add" in the spec): the places offered for
// an item picked in the palette, shown as ghosts until one is picked or Esc lets go. Its
// own part of the interaction state (`adding`), apart from the selection and from any
// gesture another card adds. Placing itself is the place intent, in `authoring`.

import {
  type ActionResult,
  addOptions,
  type PlaceOption,
  place,
  type Session,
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
): Adding {
  return {
    item,
    options: addOptions(session, item, { selection: selected(selection) }),
  };
}

/** The options shown as ghosts: the best `MAX_GHOSTS`. */
export function ghostsOf(adding: Adding): readonly PlaceOption[] {
  return adding.options.slice(0, MAX_GHOSTS);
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
