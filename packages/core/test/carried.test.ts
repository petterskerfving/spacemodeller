import { describe, expect, it } from "vitest";
import {
  type Catalog,
  createEditor,
  type DispatchResult,
  worldTransform,
} from "../src/index.js";

// What a part carries by its mates, such as a lamp on a table's top, is judged where a
// `Connect` of the part takes it, as for a `Slide`: no-overlap checks every part the
// command moves, not only the ones the command is about (asked in the review of
// petterskerfving/spacemodeller#148, now that a table moved by the landing keeps what
// stands on its top). A table stands on a floor by its bottom, a lamp on its top; a
// cabinet hangs over the floor, clear of the table but not of the lamp.
const catalog: Catalog = {
  name: "carried",
  connectorKinds: {
    floor: { matesWith: ["leg"] },
    leg: { matesWith: ["floor"] },
    top: { matesWith: ["foot"] },
    foot: { matesWith: ["top"] },
  },
  types: [
    {
      id: "floor@1",
      connectors: [
        {
          name: "floor",
          kind: "floor",
          frame: { position: [0, 0, 0] },
          surface: { direction: [1, 0, 0], up: [0, 0, 1] },
        },
      ],
    },
    {
      id: "table@1",
      connectors: [
        { name: "bottom", kind: "leg", frame: { position: [0, 0, 0] } },
        {
          name: "top",
          kind: "top",
          frame: { position: [0, 0.75, 0] },
          surface: {
            direction: [1, 0, 0],
            up: [0, 0, 1],
            ends: [-0.8, 0.8],
            upEnds: [-0.4, 0.4],
          },
        },
      ],
      envelope: { size: [1.6, 0.75, 0.8], min: [-0.8, 0, -0.4] },
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "lamp@1",
      connectors: [
        { name: "bottom", kind: "foot", frame: { position: [0, 0, 0] } },
      ],
      envelope: { size: [0.3, 0.5, 0.3], min: [-0.15, 0, -0.15] },
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "cabinet@1",
      connectors: [],
      envelope: { size: [0.6, 0.6, 0.4], min: [-0.3, 1, -0.2] },
      behaviours: [{ type: "no-overlap" }],
    },
  ],
};

function codes(result: DispatchResult) {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.violations.map((v) => v.code);
}

function setup() {
  const editor = createEditor({ actor: "test" });
  expect(editor.install(catalog).ok).toBe(true);
  for (const command of [
    {
      type: "CreateEntity" as const,
      id: "floor",
      instanceOf: "floor@1",
      transform: { position: [0, 0, 0] as [number, number, number] },
    },
    { type: "CreateEntity" as const, id: "table", instanceOf: "table@1" },
    {
      type: "Connect" as const,
      from: { entity: "table", connector: "bottom" },
      to: { entity: "floor", connector: "floor" },
      along: 0,
      up: 0,
    },
    { type: "CreateEntity" as const, id: "lamp", instanceOf: "lamp@1" },
    {
      type: "Connect" as const,
      from: { entity: "lamp", connector: "bottom" },
      to: { entity: "table", connector: "top" },
      along: 0.6,
      up: 0,
    },
    {
      type: "CreateEntity" as const,
      id: "cabinet",
      instanceOf: "cabinet@1",
      transform: { position: [3.6, 0, 0] as [number, number, number] },
    },
  ])
    expect(editor.dispatch(command).ok).toBe(true);
  editor.dispatch({
    type: "Disconnect",
    from: { entity: "table", connector: "bottom" },
    to: { entity: "floor", connector: "floor" },
  });
  return editor;
}

const onFloor = (along: number) => ({
  type: "Connect" as const,
  from: { entity: "table", connector: "bottom" },
  to: { entity: "floor", connector: "floor" },
  along,
  up: 0,
});

describe("what a part carries by its mates", () => {
  it("is judged where a Connect of the part takes it", () => {
    const editor = setup();
    // At x = 3, the table clears the cabinet above it; the lamp at its end does not.
    expect(codes(editor.dispatch(onFloor(3)))).toEqual(["parts-overlap"]);
  });

  it("goes along where it is clear", () => {
    const editor = setup();
    expect(editor.dispatch(onFloor(1)).ok).toBe(true);
    expect(worldTransform(editor.model, "lamp").position[0]).toBeCloseTo(
      1.6,
      9,
    );
  });
});
