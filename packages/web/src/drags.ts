// Dragging a door or a window on its wall, or a window group, step by step: each pointer
// move tried as a real move from where the drag began. A step the core refuses, such as
// past the wall's end or over another opening, keeps the last valid one (see "A drag
// stays at its last valid place" in the spec), as every drag does.

import type { ActionResult, Session } from "@space-model/authoring";
import type { EntityId, Vec3 } from "@space-model/core";
import { type Steps, stepFlush } from "@space-model/interaction";
import { windowGroupOf } from "@space-model/products/modules";
import { openingDragTo, windowGroupDragTo } from "./scene.js";
import { moveOpeningTo } from "./session.js";

/**
 * Where a drag takes an opening (`along`, `sill`), or a window group (`by` along each
 * window's wall, `sill`).
 */
export interface OpeningTo {
  readonly along?: number;
  readonly by?: number;
  readonly sill?: number;
}

/**
 * A door or window being dragged on its wall, or a window group: the session it began
 * from, where it would be, and what the core made of moving it there.
 */
export interface OpeningDrag extends Steps<OpeningDrag> {
  /** The door or window dragged, or a window group. */
  readonly opening: EntityId;
  /** The window pressed, whose wall a window group's drag is on. */
  readonly pressed: EntityId;
  readonly base: Session;
  readonly to: OpeningTo | undefined;
  readonly result: ActionResult | undefined;
}

/** A drag of `opening`, pressed on `pressed`, beginning in `base`. */
export function startOpeningDrag(
  base: Session,
  opening: EntityId,
  pressed: EntityId,
): OpeningDrag {
  return { opening, pressed, base, to: undefined, result: undefined };
}

/**
 * The drag tried with the pointer `raw` from where it was pressed, nothing kept: `d`
 * itself while that snaps to where it is already.
 */
export function openingAt(d: OpeningDrag, raw: Vec3): OpeningDrag {
  const base = d.base.editor.model;
  const to: OpeningTo | undefined = windowGroupOf(base, d.opening)
    ? windowGroupDragTo(base, d.opening, d.pressed, raw)
    : openingDragTo(base, d.opening, raw);
  if (
    !to ||
    (to.along === d.to?.along && to.by === d.to?.by && to.sill === d.to?.sill)
  )
    return d;
  const tried = moveOpeningTo(d.base, d.opening, to);
  // Back in its own place: where the drag began, which is valid, not a blocker.
  const result =
    !tried.ok && tried.violations[0]?.code === "in-place" ? undefined : tried;
  const { kept: _, ...rest } = d;
  return { ...rest, raw, to, result };
}

/**
 * The drag once the pointer is `raw` from where it was pressed: `d` itself while that
 * snaps to where it is already; refused, flush against the blocker.
 */
export function dragOpening(d: OpeningDrag, raw: Vec3): OpeningDrag {
  const next = openingAt(d, raw);
  return next === d ? d : stepFlush(d, next, openingAt);
}
