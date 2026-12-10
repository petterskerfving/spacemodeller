// Small catalogs for the authoring tests, built here rather than taken from a domain
// package: authoring never imports from one, tests included (CLAUDE.md, rule 2).

import type {
  BehaviourSpec,
  Catalog,
  ConnectorDef,
  Vec3,
} from "@space-model/core";

const solid: readonly BehaviourSpec[] = [
  { type: "connector-compatibility" },
  { type: "no-overlap" },
];

const seat = (name: string, position: Vec3, yaw?: number): ConnectorDef => ({
  name,
  kind: "seat",
  frame: yaw === undefined ? { position } : { position, yaw },
  required: true,
});

/**
 * Shelving with the same shapes as the demo shelf: side panels with a 32 mm hole
 * lattice, pins that plug into it, and shelves that rest on four pins.
 */
export const shelfCatalog: Catalog = {
  name: "test-shelf",
  connectorKinds: {
    hole: { matesWith: ["peg"] },
    peg: { matesWith: ["hole"] },
    ledge: { matesWith: ["seat"] },
    seat: { matesWith: ["ledge"] },
  },
  types: [
    {
      id: "side-panel@1",
      label: "Side panel",
      envelope: { size: [0.018, 0.8, 0.288] },
      behaviours: solid,
      connectors: [
        {
          name: "hole",
          kind: "hole",
          frame: { position: [0.018, 0, 0] },
          grid: { pitch: 0.032, columns: 9, rows: 25 },
        },
      ],
    },
    {
      id: "shelf-pin@1",
      label: "Shelf pin",
      envelope: { size: [0.008, 0.004, 0.004] },
      behaviours: solid,
      connectors: [
        {
          name: "peg",
          kind: "peg",
          frame: { position: [0, 0.002, 0.002] },
          required: true,
        },
        {
          name: "ledge",
          kind: "ledge",
          frame: { position: [0.004, 0.004, 0.002] },
        },
      ],
    },
    {
      id: "shelf@1",
      label: "Shelf",
      envelope: { size: [0.6, 0.018, 0.288] },
      behaviours: solid,
      connectors: [
        seat("seat-left-front", [0.004, 0, 0.064]),
        seat("seat-left-back", [0.004, 0, 0.224]),
        seat("seat-right-front", [0.596, 0, 0.064], Math.PI),
        seat("seat-right-back", [0.596, 0, 0.224], Math.PI),
      ],
    },
  ],
};

/**
 * Blocks that stack: a block's required `bottom` fits its own `top`, and also a base's
 * `top`. Only the base is a supporting type for a block.
 */
export const stackCatalog: Catalog = {
  name: "test-stack",
  connectorKinds: {
    top: { matesWith: ["bottom"] },
    bottom: { matesWith: ["top"] },
  },
  types: [
    {
      id: "block@1",
      label: "Block",
      connectors: [
        {
          name: "bottom",
          kind: "bottom",
          frame: { position: [0, 0, 0] },
          required: true,
        },
        { name: "top", kind: "top", frame: { position: [0, 0.1, 0] } },
      ],
    },
    {
      id: "base@1",
      label: "Base",
      connectors: [
        { name: "top", kind: "top", frame: { position: [0, 0.05, 0] } },
      ],
    },
  ],
};

/**
 * Beams that rest on posts: a beam needs a post under each end, and a post has two tops,
 * so one post can hold the ends of two beams.
 */
export const beamCatalog: Catalog = {
  name: "test-beam",
  connectorKinds: {
    top: { matesWith: ["end"] },
    end: { matesWith: ["top"] },
  },
  types: [
    {
      id: "beam@1",
      label: "Beam",
      connectors: [
        {
          name: "end-a",
          kind: "end",
          frame: { position: [0, 0, 0] },
          required: true,
        },
        {
          name: "end-b",
          kind: "end",
          frame: { position: [1, 0, 0] },
          required: true,
        },
      ],
    },
    {
      id: "post@1",
      label: "Post",
      connectors: [
        { name: "top-a", kind: "top", frame: { position: [0, 1, 0] } },
        { name: "top-b", kind: "top", frame: { position: [0, 1, 0] } },
      ],
    },
  ],
};
