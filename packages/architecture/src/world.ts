// The world's floor (see "The world as a surface" in the spec, decided with the owner
// 17 Dec 2026): an entity, made in the step that first stands something in it, whose
// level surface reaches under everything at height 0. A part standing free outside every
// room mates with it, as a chair in a room mates with the room's floor, so the world
// places it. A room's floor wins where the two are both under a part (`floorUnder`).
// Pure.

import type {
  Command,
  DerivedConnector,
  EntityId,
  Json,
  Model,
} from "@space-model/core";

/** The component that makes an entity the world's floor. Its value is `{}`. */
export const WORLD = "architecture/world";
/** The id the world's floor is made with. */
export const WORLD_ID = "world";

/** Reads a world component: an empty object. */
export function parseWorld(value: unknown): Json {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length > 0
  )
    throw new Error("A world is an empty object");
  return {};
}

/** True for the world's floor. */
export function isWorld(model: Model, id: EntityId): boolean {
  return model.entities.get(id)?.components.ext?.[WORLD] !== undefined;
}

/** The model's world floor, if it has one: the one with the lowest id. */
export function worldFloorOf(model: Model): EntityId | undefined {
  let out: EntityId | undefined;
  for (const e of model.entities.values())
    if (
      e.components.ext?.[WORLD] !== undefined &&
      (out === undefined || e.id < out)
    )
      out = e.id;
  return out;
}

/**
 * What the world's floor offers: a level surface named `floor` of the floor's kind, at
 * its origin, without bounds, so whatever stands on a floor stands on it too.
 */
export function worldConnectorsOf(
  model: Model,
  id: EntityId,
  kind: string,
  name: string,
): DerivedConnector[] {
  if (!isWorld(model, id)) return [];
  return [
    {
      name,
      kind,
      frame: { position: [0, 0, 0] },
      surface: { direction: [1, 0, 0], up: [0, 0, 1] },
    },
  ];
}

/** The commands that make the world's floor, where the model has none yet. */
export function makeWorld(model: Model): Command[] {
  if (worldFloorOf(model) !== undefined || model.entities.has(WORLD_ID))
    return [];
  return [
    {
      type: "CreateEntity",
      id: WORLD_ID,
      label: "World",
      transform: { position: [0, 0, 0], yaw: 0 },
      ext: { [WORLD]: {} },
    },
  ];
}
