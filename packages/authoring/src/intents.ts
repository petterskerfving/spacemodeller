// The one registry (decided with the owner 20 Dec 2026, see "Ninth slice, the one
// registry" under "Rows are entities" in the spec): a behaviour carries its intent hooks
// beside its core hooks, so the landing runs whatever the behaviours an entity carries
// say, and keeps no list of its own. The hooks are typed here, by declaration merging,
// since the core never imports the authoring layer; the core never calls them.

import {
  type Behaviour,
  type Editor,
  type EntityId,
  type Model,
  rowGroup,
  rowMember,
  set,
  type TypeRef,
} from "@space-model/core";
import type { Exchanged } from "./exchange.js";
import type { LandingRules, PlaceOffers } from "./landing.js";
import type { PlaceOption } from "./options.js";
import { rowGroupLanding, rowLanding } from "./runs.js";
import type { Maker } from "./session.js";
import { setOffers } from "./templates.js";

declare module "@space-model/core" {
  interface Behaviour<P> {
    /** What the behaviour adds to the landing of what carries it (see `LandingRules`). */
    landing?: LandingRules;
    /** The places what carries it offers a moving thing (see `PlaceOffers`). */
    offers?: PlaceOffers;
    /**
     * Which of the places click to add lists for what carries it goes first (see
     * `FirstPlace` and "A domain chooses the first place" under "Click to add" in the
     * spec), such as a kitchen section starting in a corner.
     */
    firstPlace?(
      model: Model,
      options: readonly PlaceOption[],
      params: P,
    ): number | undefined;
    /**
     * Exchanges what carries it for a new part of `type` where that takes more than
     * putting one in the other's place (see "Exchanging articles" in the spec), such as a
     * leg, which its row never stands without: sends the commands to `editor`. Undefined
     * to leave it to the exchange.
     */
    exchange?(
      editor: Editor,
      make: Maker,
      entity: EntityId,
      type: TypeRef,
    ): Exchanged | undefined;
  }
}

/**
 * The core's behaviours with the intent hooks the authoring layer gives them: a part's
 * moves in its row or in none yet are its row type's `row-member`'s, a whole row's its
 * `row-group`'s (see "A row's moves are its row type's landing rules" in the spec), and
 * a set offers its slots. Made when asked, as the modules that define the hooks import
 * the session, which registers them.
 */
export function intentBehaviours(): readonly Behaviour[] {
  return [
    { ...rowMember, landing: rowLanding } as Behaviour,
    { ...rowGroup, landing: rowGroupLanding } as Behaviour,
    { ...set, offers: setOffers } as Behaviour,
  ];
}

/** Registers the intent hooks with `editor`, as starting a session does. */
export function registerIntents(editor: Editor): Editor {
  editor.register(intentBehaviours());
  return editor;
}
