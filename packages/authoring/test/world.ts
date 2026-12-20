// A world's floor for tests (see "The world as a surface" in the spec): made in the step
// that first stands something on the floor, a level surface named `floor`, of kind
// `floor-surface`, under everything at height 0, as the architecture module's world is.
// Parts stand on it by a connector of kind `floor-surface-bottom`, so rows on the floor
// stand on it by every part (the owner, 20 Dec 2026, the eighth slice of "Rows are
// entities").

import type { DomainModule, Model } from "@space-model/core";

const WORLD = "test-world/floor";
const ID = "world";

const isWorld = (model: Model, id: string) =>
  model.entities.get(id)?.components.ext?.[WORLD] !== undefined;

export const world: DomainModule = {
  name: "test-world",
  components: { [WORLD]: () => true },
  place: (model, id) =>
    isWorld(model, id) ? { position: [0, 0, 0] } : undefined,
  connectors: (model, id) =>
    isWorld(model, id)
      ? [
          {
            name: "floor",
            kind: "floor-surface",
            frame: { position: [0, 0, 0] },
            surface: { direction: [1, 0, 0], up: [0, 0, 1] },
          },
        ]
      : [],
  ground: (model) => (isWorld(model, ID) ? ID : undefined),
  isGround: isWorld,
  makeGround: (model) =>
    model.entities.has(ID)
      ? []
      : [
          {
            type: "CreateEntity",
            id: ID,
            transform: { position: [0, 0, 0], yaw: 0 },
            ext: { [WORLD]: {} },
          },
        ],
  covers: (model, ref) => (isWorld(model, ref.entity) ? true : undefined),
};

/** The connector kinds a catalog needs for its parts to stand on the world's floor. */
export const floorKinds = {
  "floor-surface": { matesWith: ["floor-surface-bottom"] },
  "floor-surface-bottom": { matesWith: ["floor-surface"] },
};

/** A part's bottom, at its origin, by which it stands on the floor. */
export const bottom = {
  name: "bottom",
  kind: "floor-surface-bottom",
  frame: { position: [0, 0, 0] as [number, number, number] },
};
