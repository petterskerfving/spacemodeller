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
