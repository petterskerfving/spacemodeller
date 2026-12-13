// The 3D projection: what to draw for a model. Reads the model, never changes it.

import { type Place, placement, placesFor } from "@space-model/authoring";
import type { EntityId, Model, TypeRef, Vec3 } from "@space-model/core";

/** A connector the picked part could attach to, where it is in the world. */
export type Spot = Place;

/** Where a new part of `type` could go; a hint for the pointer, the core decides. */
export function spots(model: Model, type: TypeRef): Spot[] {
  return placesFor(model, type);
}

export interface PartView {
  readonly id: EntityId;
  readonly type: TypeRef;
  readonly position: Vec3;
  readonly yaw: number;
  /** The type's envelope, drawn as a box: the spec's bounding-box representation. */
  readonly size: Vec3;
  /** The envelope's low corner relative to the part's origin. */
  readonly min: Vec3;
}

/** Placed parts with an envelope, in a stable order. */
export function parts(model: Model): PartView[] {
  const out: PartView[] = [];
  for (const [id, entity] of model.entities) {
    const type = entity.components.instanceOf;
    const envelope = type ? model.types.get(type)?.envelope : undefined;
    const at = type && envelope ? placement(model, id) : undefined;
    if (!type || !envelope || !at) continue;
    out.push({
      id,
      type,
      position: at.position,
      yaw: at.yaw,
      size: envelope.size,
      min: envelope.min ?? [0, 0, 0],
    });
  }
  return out;
}

/** The parts, each moved by `by` (metres, in the world): where a drag would take them. */
export function shifted(parts: readonly PartView[], by: Vec3): PartView[] {
  return parts.map((p) => ({
    ...p,
    position: [
      p.position[0] + by[0],
      p.position[1] + by[1],
      p.position[2] + by[2],
    ],
  }));
}

/** An axis-aligned box in the world. */
export interface Bounds {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** Rotates about the vertical axis; positive yaw turns +z towards +x, as in the core. */
function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/**
 * The world box around the parts' boxes, each turned by its yaw, or undefined for none.
 * Only parts whose id is in `only` count, when it is given.
 */
export function boundsOf(
  parts: readonly PartView[],
  only?: ReadonlySet<EntityId>,
): Bounds | undefined {
  let min: Vec3 | undefined;
  let max: Vec3 | undefined;
  for (const p of parts) {
    if (only && !only.has(p.id)) continue;
    for (const cx of [0, 1])
      for (const cy of [0, 1])
        for (const cz of [0, 1]) {
          const local: Vec3 = [
            p.min[0] + cx * p.size[0],
            p.min[1] + cy * p.size[1],
            p.min[2] + cz * p.size[2],
          ];
          const r = rotateY(local, p.yaw);
          const w: Vec3 = [
            p.position[0] + r[0],
            p.position[1] + r[1],
            p.position[2] + r[2],
          ];
          const lo: Vec3 = min ?? w;
          const hi: Vec3 = max ?? w;
          min = [
            Math.min(lo[0], w[0]),
            Math.min(lo[1], w[1]),
            Math.min(lo[2], w[2]),
          ];
          max = [
            Math.max(hi[0], w[0]),
            Math.max(hi[1], w[1]),
            Math.max(hi[2], w[2]),
          ];
        }
  }
  return min && max ? { min, max } : undefined;
}

/** What an empty model frames: a patch of floor around the origin. */
export const EMPTY_BOUNDS: Bounds = { min: [-1, 0, -1], max: [1, 0.8, 1] };

/**
 * The raised front-quarter angle the camera frames from when the page opens: from the
 * target towards the camera, as the demo has always been seen.
 */
export const OPENING_DIRECTION: Vec3 = [0.98, 0.64, -1.59];

/** Never closer than this to what is framed (metres), so a small part is not filled in. */
const MIN_DISTANCE = 0.6;
/** How much room to leave around what is framed: 1 is a tight fit. */
const MARGIN = 1.2;

/**
 * Where to put the camera to see all of `bounds`: aimed at its middle, back along
 * `direction` (from the target towards the camera) far enough that the sphere around
 * the box fits the narrower of the view's two angles, with a margin. `fov` is
 * the vertical field of view in degrees; `aspect` is width over height.
 */
export function frameView(
  bounds: Bounds,
  direction: Vec3,
  fov: number,
  aspect: number,
): { target: Vec3; position: Vec3; distance: number } {
  const target: Vec3 = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];
  const radius =
    Math.hypot(
      bounds.max[0] - bounds.min[0],
      bounds.max[1] - bounds.min[1],
      bounds.max[2] - bounds.min[2],
    ) / 2;
  const vertical = (fov * Math.PI) / 180;
  const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * aspect);
  const half = Math.min(vertical, horizontal) / 2;
  const distance = Math.max(MIN_DISTANCE, (radius / Math.sin(half)) * MARGIN);
  const length = Math.hypot(...direction) || 1;
  const position: Vec3 = [
    target[0] + (direction[0] / length) * distance,
    target[1] + (direction[1] / length) * distance,
    target[2] + (direction[2] / length) * distance,
  ];
  return { target, position, distance };
}
