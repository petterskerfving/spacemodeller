// Dragging from the palette onto the scene (see "Dragging from the palette" in the
// spec, decided with the owner 18 Dec 2026). The palette view starts it (`drag`), the
// scene aims it with the pointer's or finger's ray (`aim`), or with none while it is
// over the palette again, and ends it (`drop`); Esc cancels it (`cancel`). Neither view
// knows the other: the gesture is this layer's. What is dragged is tried with the place
// intent where the ray points; nothing here asks what it is.

import {
  type ActionResult,
  groundAimedAt,
  type PlaceAsk,
  place,
  type Ray,
  type Session,
} from "@space-model/authoring";
import type { TypeRef, Vec3 } from "@space-model/core";

/** How a drag asks for its place, besides where: what the place intent takes. */
export type DragAsk = Pick<PlaceAsk, "yaw" | "step" | "snap">;

/** What the place intent made of one ray, for the session it was tried on. */
export interface DragPreview {
  readonly ray: Ray;
  readonly session: Session;
  readonly ask: PlaceAsk;
  readonly result: ActionResult;
}

/** A drag under way. */
export interface PaletteDrag {
  /** What is dragged: a type or template the model has installed. */
  readonly item: TypeRef;
  readonly ask: DragAsk;
  /** The ray it is aimed with; none while it is not over the scene. */
  readonly ray?: Ray;
  /**
   * What the place intent made of the newest ray worked out, to show meanwhile: stale
   * until the one for `ray` is (`current`), and never dropped while stale.
   */
  readonly preview?: DragPreview;
  /**
   * The last preview the place intent accepted in this drag, kept while it is off the
   * scene: shown and dropped while the newest is refused (see "A drag stays at its last valid place"
   * in the spec). The last ray that fitted, not flush against what refused the next.
   */
  readonly fitted?: DragPreview;
}

/**
 * The preview to draw: the newest, unless the place intent refused it and an earlier one
 * fitted, which the drag stays at.
 */
export function shownPreview(drag: PaletteDrag): DragPreview | undefined {
  return drag.preview?.result.ok === false && drag.fitted
    ? drag.fitted
    : drag.preview;
}

/** How a drag ended, for the client to commit: dropped where the place intent took it. */
export interface PaletteDrop {
  /** Counts the drops of one interaction, so each is told once. */
  readonly seq: number;
  readonly item: TypeRef;
  /** The ask to commit, worked out again on the newest session if others wrote first. */
  readonly ask: PlaceAsk;
  /**
   * What the place intent made of it when dropped: where it last fitted, or refused
   * where it has fitted nowhere yet in this drag.
   */
  readonly result: ActionResult;
}

/**
 * The place intent's ask for `ray`: aimed with it, and, where it meets no surface the
 * item stands by, at the point where it meets the ground (`groundAimedAt`), else the
 * level y = 0, snapped to `step` across the floor; none where it meets neither, such as
 * a ray pointing up.
 */
export function askFor(session: Session, ray: Ray, ask: DragAsk): PlaceAsk {
  const ground =
    groundAimedAt(session.editor.model, ray.origin, ray.direction) ??
    onLevelZero(ray);
  const step = ask.step;
  const snap = (v: number) =>
    step === undefined ? v : Math.round(v / step) * step + 0;
  return {
    ...ask,
    aim: ray,
    ...(ground ? { at: [snap(ground[0]), ground[1], snap(ground[2])] } : {}),
  };
}

/** Where `ray` meets the level y = 0 ahead of it, if it does. */
function onLevelZero(ray: Ray): Vec3 | undefined {
  const [ox, oy, oz] = ray.origin;
  const [dx, dy, dz] = ray.direction;
  if (Math.abs(dy) < 1e-12) return undefined;
  const t = -oy / dy;
  return t > 0 ? [ox + t * dx, 0, oz + t * dz] : undefined;
}

/** What dropping `item` aimed with `ray` would do in `session`: the place intent's answer. */
export function tryDrag(
  session: Session,
  item: TypeRef,
  ray: Ray,
  ask: DragAsk,
): DragPreview {
  const asked = askFor(session, ray, ask);
  return { ray, session, ask: asked, result: place(session, item, asked) };
}
