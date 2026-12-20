// One person's interaction state in one client (see "Interaction layer" in the spec):
// the session it edits, what is selected, and the palette's data. Never part of the
// shared model. Changed only by `reduce`, which is pure.

import type { Ray, Session } from "@space-model/authoring";
import type { Catalog, EntityId, Model, TypeRef } from "@space-model/core";
import { type Adding, offerIn } from "./adding.js";
import {
  type DragAsk,
  type DragPreview,
  type PaletteDrag,
  type PaletteDrop,
  tryDrag,
} from "./drag.js";
import { type PaletteGroup, paletteOf } from "./palette.js";

/** What is selected in the scene. */
export interface Selection {
  /** The entity chosen: moved, deleted, or drilled down from. */
  readonly chosen?: EntityId;
  /** Entities selected beside `chosen` (Shift- or ⌘-click); empty without `chosen`. */
  readonly also: readonly EntityId[];
  /** The article whose whole slot type is selected, a level counted while it is chosen. */
  readonly slotLevelFor?: EntityId;
  /**
   * The part whose whole run is selected, a level counted while it is chosen: only for a
   * run standing free on the floor, which has no row entity yet (until the sixth slice of
   * "Rows are entities"); a row entity is chosen itself instead.
   */
  readonly runLevelFor?: EntityId;
  /** The plane picked, such as a wall or a floor. */
  readonly plane?: EntityId;
}

export const NOTHING_SELECTED: Selection = { also: [] };

export interface InteractionState {
  readonly session: Session;
  readonly selection: Selection;
  /** The palette's groups, from the catalogs on offer. */
  readonly palette: readonly PaletteGroup[];
  /** An item being dragged from the palette onto the scene, if one is. */
  readonly drag?: PaletteDrag;
  /** The last drag dropped onto the scene, for the client to commit. */
  readonly dropped?: PaletteDrop;
  /** Click to add under way, if any: the places offered for an item (see `Adding`). */
  readonly adding?: Adding;
}

export type InteractionAction =
  /** The session moved on: an action, an undo, or others' actions taken in. */
  | { readonly type: "session"; readonly session: Session }
  /** Chooses `entity`, or nothing; with nothing, those beside it go too. */
  | { readonly type: "choose"; readonly entity?: EntityId }
  /** Sets what is selected beside the chosen entity. */
  | { readonly type: "also"; readonly entities: readonly EntityId[] }
  | { readonly type: "slot-level"; readonly entity?: EntityId }
  | { readonly type: "run-level"; readonly entity?: EntityId }
  | { readonly type: "plane"; readonly plane?: EntityId }
  /** The catalogs on offer, from the products SDK. */
  | { readonly type: "catalogs"; readonly catalogs: readonly Catalog[] }
  /** Starts dragging `item` from the palette, ending any drag under way. */
  | { readonly type: "drag"; readonly item: TypeRef; readonly ask?: DragAsk }
  /** Aims the drag with the pointer's ray over the scene, or with none off it. */
  | { readonly type: "aim"; readonly ray?: Ray }
  /** What the place intent made of a ray; taken only while it is not stale. */
  | { readonly type: "preview"; readonly preview: DragPreview }
  /** Ends the drag where it is aimed: a drop, or nothing where it has no ray. */
  | { readonly type: "drop" }
  /** Ends the drag, changing nothing (Esc). */
  | { readonly type: "cancel" }
  /** Click to add: offers the places `item`, installed in the model, could go. */
  | { readonly type: "offer"; readonly item: TypeRef }
  /** Click to add ends: picked, or let go of (Esc). */
  | { readonly type: "stop-offering" };

/** The state for `session`, with nothing selected and the palette of `catalogs`. */
export function initialState(
  session: Session,
  catalogs: readonly Catalog[] = [],
): InteractionState {
  return { session, selection: NOTHING_SELECTED, palette: paletteOf(catalogs) };
}

/** `selection` less what is not in `model`. */
export function selectionIn(model: Model, selection: Selection): Selection {
  const has = (id: EntityId | undefined) =>
    id !== undefined && model.entities.has(id);
  const chosen = has(selection.chosen) ? selection.chosen : undefined;
  const also =
    chosen === undefined ? [] : selection.also.filter((id) => has(id));
  const kept: Selection = {
    ...(chosen === undefined ? {} : { chosen }),
    also: also.length === selection.also.length ? selection.also : also,
    ...(has(selection.slotLevelFor)
      ? { slotLevelFor: selection.slotLevelFor }
      : {}),
    ...(has(selection.runLevelFor)
      ? { runLevelFor: selection.runLevelFor }
      : {}),
    ...(has(selection.plane) ? { plane: selection.plane } : {}),
  };
  return same(kept, selection) ? selection : kept;
}

function same(a: Selection, b: Selection): boolean {
  return (
    a.chosen === b.chosen &&
    a.also === b.also &&
    a.slotLevelFor === b.slotLevelFor &&
    a.runLevelFor === b.runLevelFor &&
    a.plane === b.plane
  );
}

/** `selection` with `key` set to `value`, or without it when undefined. */
function withKey(
  selection: Selection,
  key: "chosen" | "slotLevelFor" | "runLevelFor" | "plane",
  value: EntityId | undefined,
): Selection {
  if (selection[key] === value) return selection;
  const { [key]: _, ...rest } = selection;
  return value === undefined ? rest : { ...rest, [key]: value };
}

/** The state after `action`. Pure: same inputs, same output. */
export function reduce(
  state: InteractionState,
  action: InteractionAction,
): InteractionState {
  const select = (selection: Selection) =>
    selection === state.selection ? state : { ...state, selection };
  switch (action.type) {
    case "session": {
      if (action.session === state.session) return state;
      const selection = selectionIn(
        action.session.editor.model,
        state.selection,
      );
      return {
        ...state,
        session: action.session,
        selection,
        // Offered again on the model as it is now.
        ...(state.adding
          ? {
              adding: offerIn(action.session, state.adding.item, selection),
            }
          : {}),
        ...(state.drag?.fitted
          ? { drag: refitted(state.drag, action.session) }
          : {}),
      };
    }
    case "offer":
      return {
        ...state,
        adding: offerIn(state.session, action.item, state.selection),
      };
    case "stop-offering": {
      if (!state.adding) return state;
      const { adding: _, ...rest } = state;
      return rest;
    }
    case "choose": {
      const chosen = withKey(state.selection, "chosen", action.entity);
      return select(
        action.entity === undefined && chosen.also.length > 0
          ? { ...chosen, also: [] }
          : chosen,
      );
    }
    case "also":
      return select(
        action.entities.length === 0 && state.selection.also.length === 0
          ? state.selection
          : { ...state.selection, also: action.entities },
      );
    case "slot-level":
      return select(withKey(state.selection, "slotLevelFor", action.entity));
    case "run-level":
      return select(withKey(state.selection, "runLevelFor", action.entity));
    case "plane":
      return select(withKey(state.selection, "plane", action.plane));
    case "catalogs":
      return { ...state, palette: paletteOf(action.catalogs) };
    case "drag":
      return {
        ...state,
        drag: { item: action.item, ask: action.ask ?? {} },
      };
    case "aim": {
      const drag = state.drag;
      if (!drag || drag.ray === action.ray) return state;
      // A new ray makes the preview stale: it is shown until the one for this ray is
      // worked out, and not dropped. Off the scene there is none; where it last fitted
      // is kept, for when it comes back over a place it won't fit.
      const { ray: _, preview: __, ...rest } = drag;
      return {
        ...state,
        drag: action.ray === undefined ? rest : { ...drag, ray: action.ray },
      };
    }
    case "preview": {
      const drag = state.drag;
      const p = action.preview;
      if (!drag || drag.ray !== p.ray || state.session !== p.session)
        return state;
      return {
        ...state,
        drag: { ...drag, preview: p, ...(p.result.ok ? { fitted: p } : {}) },
      };
    }
    case "drop": {
      const drag = state.drag;
      if (!drag) return state;
      const { drag: _, ...rest } = state;
      if (drag.ray === undefined) return rest;
      // Dropped before its preview was worked out: worked out now. Pure, as `place` is.
      const newest = current(state, drag)
        ? (drag.preview as DragPreview)
        : tryDrag(state.session, drag.item, drag.ray, drag.ask);
      // Refused there: dropped where it last fitted, worked out again if the session
      // moved on since, as long as it still fits there.
      const fitted =
        newest.result.ok || !drag.fitted
          ? undefined
          : drag.fitted.session === state.session
            ? drag.fitted
            : tryDrag(state.session, drag.item, drag.fitted.ray, drag.ask);
      const p = fitted?.result.ok ? fitted : newest;
      return {
        ...rest,
        dropped: {
          seq: (state.dropped?.seq ?? 0) + 1,
          item: drag.item,
          ask: p.ask,
          result: p.result,
        },
      };
    }
    case "cancel": {
      if (!state.drag) return state;
      const { drag: _, ...rest } = state;
      return rest;
    }
  }
}

/**
 * `drag` once the session moved on to `session`: where it last fitted worked out again
 * there, and forgotten if it no longer fits, so the ghost is never blue where the drop
 * would place nothing. Pure, as `place` is.
 */
function refitted(drag: PaletteDrag, session: Session): PaletteDrag {
  const { fitted, ...rest } = drag;
  if (!fitted) return drag;
  const again = tryDrag(session, drag.item, fitted.ray, drag.ask);
  return again.result.ok ? { ...rest, fitted: again } : rest;
}

/** True if `drag`'s preview is for its ray and the session it would be dropped on. */
export function current(state: InteractionState, drag: PaletteDrag): boolean {
  return (
    drag.preview !== undefined &&
    drag.preview.ray === drag.ray &&
    drag.preview.session === state.session
  );
}
