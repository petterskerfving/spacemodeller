// Dragging a door or a window on its wall, or a window group, step by step: each pointer
// move tried as a real move from where the drag began. A step the core refuses, such as
// past the wall's end or over another opening, keeps the last valid one (see "A drag
// stays at its last valid place" in the spec), as every drag does. A door or a window
// goes onto another wall of its room that the pointer is over, round a corner (see
// "Doors and windows" in the spec); a window group stays on its walls.

import type { ActionResult, Ray, Session } from "@space-model/authoring";
import type { EntityId, Vec3 } from "@space-model/core";
import { type Steps, stepFlush } from "@space-model/interaction";
import { openingOf, windowGroupOf } from "@space-model/products/modules";
import { openingDragTo, wallAimedAt, windowGroupDragTo } from "./scene.js";
import { moveOpeningTo } from "./session.js";

/**
 * Where a drag takes an opening (`along`, `sill`, on `wall` where that is not its own),
 * or a window group (`by` along each window's wall, `sill`).
 */
export interface OpeningTo {
  readonly along?: number;
  readonly by?: number;
  readonly sill?: number;
  readonly wall?: EntityId;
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
  /** Where it was pressed, in the world, once known: what aims it at another wall. */
  readonly from?: Vec3 | undefined;
  readonly to: OpeningTo | undefined;
  readonly result: ActionResult | undefined;
}

/** A drag of `opening`, pressed on `pressed` at `from`, beginning in `base`. */
export function startOpeningDrag(
  base: Session,
  opening: EntityId,
  pressed: EntityId,
  from?: Vec3,
): OpeningDrag {
  return {
    opening,
    pressed,
    base,
    ...(from ? { from } : {}),
    to: undefined,
    result: undefined,
  };
}

/**
 * The drag tried with the pointer `raw` from where it was pressed, nothing kept: `d`
 * itself while that snaps to where it is already. With the pointer's `ray`, a door or a
 * window goes onto the wall of its room the ray meets, `raw` taken to where it meets it;
 * without, it stays on the wall it is on in `d`, as when tried along the pointer's path.
 */
export function openingAt(d: OpeningDrag, raw: Vec3, ray?: Ray): OpeningDrag {
  const base = d.base.editor.model;
  if (windowGroupOf(base, d.opening)) {
    return tried(d, raw, windowGroupDragTo(base, d.opening, d.pressed, raw));
  }
  const own = openingOf(base, d.opening)?.plane;
  const space =
    own === undefined ? undefined : base.entities.get(own)?.components.parent;
  const aimed =
    ray && d.from && space !== undefined
      ? wallAimedAt(base, space, ray)
      : undefined;
  const from = d.from;
  const at: Vec3 =
    aimed && from
      ? [
          aimed.point[0] - from[0],
          aimed.point[1] - from[1],
          aimed.point[2] - from[2],
        ]
      : raw;
  const wall = ray ? (aimed?.wall ?? own) : (d.to?.wall ?? own);
  const to = openingDragTo(
    base,
    d.opening,
    at,
    from && wall !== undefined ? { wall, from } : undefined,
  );
  return tried(d, at, to);
}

/** The drag tried at `to`, the pointer `raw` from where it was pressed. */
function tried(
  d: OpeningDrag,
  raw: Vec3,
  to: OpeningTo | undefined,
): OpeningDrag {
  if (
    !to ||
    (to.along === d.to?.along &&
      to.by === d.to?.by &&
      to.sill === d.to?.sill &&
      to.wall === d.to?.wall)
  )
    return d;
  const moved = moveOpeningTo(d.base, d.opening, to);
  // Back in its own place: where the drag began, which is valid, not a blocker.
  const result =
    !moved.ok && moved.violations[0]?.code === "in-place" ? undefined : moved;
  const { kept: _, ...rest } = d;
  return { ...rest, raw, to, result };
}

/**
 * The drag once the pointer is `raw` from where it was pressed, its ray `ray`: `d` itself
 * while that snaps to where it is already; refused, flush against the blocker on the wall
 * it was last valid on, such as at the end of its wall while the pointer is in the corner
 * of the next one.
 */
export function dragOpening(d: OpeningDrag, raw: Vec3, ray?: Ray): OpeningDrag {
  const next = openingAt(d, raw, ray);
  return next === d ? d : stepFlush(d, next, (x, r) => openingAt(x, r));
}
