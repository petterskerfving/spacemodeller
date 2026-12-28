import { describe, expect, it } from "vitest";
import {
  type Catalog,
  createEditor,
  type DispatchResult,
  parseCommand,
  worldTransform,
} from "../src/index.js";

// A table has a level top: a surface 0.75 m up, 1.6 m along its x axis and 0.8 m deep,
// measured from the middle, with `up` running towards its front (+z). Its envelope is a
// 0.9 m high box, higher than the top, as a kitchen base's is behind its counter. A lamp
// stands on it by its bottom; a board hangs a tile on an upright surface.
const catalog: Catalog = {
  name: "tops",
  connectorKinds: {
    top: { matesWith: ["foot"] },
    foot: { matesWith: ["top"] },
  },
  types: [
    {
      id: "table@1",
      connectors: [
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
      envelope: { size: [1.6, 0.9, 0.8], min: [-0.8, 0, -0.4] },
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "board@1",
      connectors: [
        {
          name: "face",
          kind: "top",
          frame: { position: [0, 0, 0] },
          surface: { direction: [1, 0, 0], up: [0, 1, 0] },
        },
      ],
    },
    {
      id: "lamp@1",
      connectors: [
        { name: "bottom", kind: "foot", frame: { position: [0, 0, 0] } },
        { name: "plug", kind: "foot", frame: { position: [0, 0, 0.1] } },
      ],
      envelope: { size: [0.3, 0.5, 0.3], min: [-0.15, 0, -0.15] },
      behaviours: [{ type: "no-overlap" }],
    },
  ],
};

function setup(yaw = 0) {
  const editor = createEditor({ actor: "test" });
  expect(editor.install(catalog).ok).toBe(true);
  editor.dispatch({
    type: "CreateEntity",
    id: "table",
    instanceOf: "table@1",
    transform: { position: [2, 0, 1], yaw },
  });
  const top = { entity: "table", connector: "top" };
  const lamp = (id: string, along: number, up: number, yaw?: number) => {
    editor.dispatch({ type: "CreateEntity", id, instanceOf: "lamp@1" });
    return editor.dispatch({
      type: "Connect",
      from: { entity: id, connector: "bottom" },
      to: top,
      along,
      up,
      ...(yaw === undefined ? {} : { yaw }),
    });
  };
  return { editor, lamp, top };
}

function codes(result: DispatchResult) {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.violations.map((v) => v.code);
}

describe("level surfaces", () => {
  it("stands a part on a table top, inside the table's envelope", () => {
    const { editor, lamp } = setup();
    // The lamp's box reaches below the envelope's top at 0.9 m: its host does not count.
    expect(lamp("l", 0.5, -0.2).ok).toBe(true);
    const at = worldTransform(editor.model, "l");
    expect(at.position[0]).toBeCloseTo(2.5, 9);
    expect(at.position[1]).toBeCloseTo(0.75, 9);
    expect(at.position[2]).toBeCloseTo(0.8, 9);
    expect(at.yaw).toBeCloseTo(0, 9);
  });

  it("turns a part on the top, and with the table", () => {
    const { editor, lamp } = setup(Math.PI / 2);
    expect(lamp("l", 0.5, 0, Math.PI / 4).ok).toBe(true);
    const at = worldTransform(editor.model, "l");
    // The table is turned a quarter anticlockwise, so its x axis runs towards -z.
    expect(at.position[0]).toBeCloseTo(2, 9);
    expect(at.position[2]).toBeCloseTo(0.5, 9);
    expect(at.yaw).toBeCloseTo((3 * Math.PI) / 4, 9);
    expect(editor.model.entities.get("l")?.components.mates?.[0]).toMatchObject(
      { along: 0.5, up: 0, yaw: Math.PI / 4 },
    );
    // Turning the table carries the lamp round with it, keeping its yaw on the top.
    editor.dispatch({
      type: "MoveEntity",
      entity: "table",
      transform: { position: [2, 0, 1], yaw: 0 },
    });
    const after = worldTransform(editor.model, "l");
    expect(after.position[0]).toBeCloseTo(2.5, 9);
    expect(after.position[2]).toBeCloseTo(1, 9);
    expect(after.yaw).toBeCloseTo(Math.PI / 4, 9);
  });

  it("agrees with a parent transform that puts the part at its yaw on the top", () => {
    const { editor, lamp } = setup(0.4);
    expect(lamp("l", 0.5, 0.2, 0.3).ok).toBe(true);
    const parent = (yaw: number) =>
      editor.dispatch({
        type: "SetParent",
        entity: "l",
        parent: "table",
        transform: { position: [0.5, 0.75, 0.2], yaw },
      });
    expect(codes(parent(0.2))).toEqual(["mate-loop-inconsistent"]);
    expect(parent(0.3).ok).toBe(true);
    expect(worldTransform(editor.model, "l").yaw).toBeCloseTo(0.7, 9);
  });

  it("places a part turned about a connector off its middle", () => {
    const { editor } = setup();
    editor.dispatch({ type: "CreateEntity", id: "l", instanceOf: "lamp@1" });
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "l", connector: "plug" },
      to: { entity: "table", connector: "top" },
      along: 0,
      up: 0,
      yaw: Math.PI / 2,
    });
    expect(result.ok).toBe(true);
    // The plug, 0.1 m in front of the lamp's middle, sits on the table's middle; the lamp
    // is turned a quarter anticlockwise, so its middle is 0.1 m towards -x of it.
    const at = worldTransform(editor.model, "l");
    expect(at.position[0]).toBeCloseTo(1.9, 9);
    expect(at.position[2]).toBeCloseTo(1, 9);
    expect(at.yaw).toBeCloseTo(Math.PI / 2, 9);
  });

  it("slides and turns on the top, keeping its yaw when it is left out", () => {
    const { editor, lamp, top } = setup();
    expect(lamp("l", 0, 0, 0.3).ok).toBe(true);
    const from = { entity: "l", connector: "bottom" };
    expect(
      editor.dispatch({ type: "Slide", from, to: top, along: 0.2, up: 0.1 }).ok,
    ).toBe(true);
    expect(worldTransform(editor.model, "l").yaw).toBeCloseTo(0.3, 9);
    expect(
      editor.dispatch({ type: "Slide", from, to: top, along: 0.2, yaw: -1 }).ok,
    ).toBe(true);
    const at = worldTransform(editor.model, "l");
    expect(at.yaw).toBeCloseTo(-1, 9);
    expect(at.position[2]).toBeCloseTo(1.1, 9);
    // Turned back to none, the mate stores no yaw on either side.
    expect(
      editor.dispatch({ type: "Slide", from, to: top, along: 0.2, yaw: 0 }).ok,
    ).toBe(true);
    for (const id of ["l", "table"]) {
      expect(
        editor.model.entities.get(id)?.components.mates?.[0]?.yaw,
      ).toBeUndefined();
    }
  });

  it("still keeps parts on the top apart from each other", () => {
    const { lamp } = setup();
    expect(lamp("a", 0, 0).ok).toBe(true);
    expect(codes(lamp("b", 0.2, 0))).toEqual(["parts-overlap"]);
    expect(lamp("c", 0.3, 0).ok).toBe(true);
  });

  it("still keeps another part clear of the table", () => {
    const { editor } = setup();
    const result = editor.dispatch({
      type: "CreateEntity",
      id: "l",
      instanceOf: "lamp@1",
      transform: { position: [2.5, 0, 1] },
    });
    expect(codes(result)).toEqual(["parts-overlap"]);
  });

  it("refuses a yaw that is not finite, not on a surface or not level", () => {
    const { editor, lamp } = setup();
    expect(codes(lamp("a", 0, 0, Number.NaN))).toEqual(["invalid-yaw"]);
    editor.dispatch({
      type: "CreateEntity",
      id: "board",
      instanceOf: "board@1",
      transform: { position: [-3, 0, 0] },
    });
    editor.dispatch({ type: "CreateEntity", id: "t", instanceOf: "lamp@1" });
    const onTheBoard = editor.dispatch({
      type: "Connect",
      from: { entity: "t", connector: "bottom" },
      to: { entity: "board", connector: "face" },
      along: 1,
      up: 1,
      yaw: 0.5,
    });
    expect(codes(onTheBoard)).toEqual(["not-level"]);
    editor.dispatch({ type: "CreateEntity", id: "u", instanceOf: "lamp@1" });
    const pointToPoint = editor.dispatch({
      type: "Connect",
      from: { entity: "u", connector: "bottom" },
      to: { entity: "t", connector: "plug" },
      yaw: 0.5,
    });
    expect(codes(pointToPoint)).toContain("not-a-surface");
  });

  it("parses yaw in Connect and Slide", () => {
    const from = { entity: "l", connector: "bottom" };
    const to = { entity: "table", connector: "top" };
    expect(
      parseCommand({ type: "Connect", from, to, along: 0, up: 0, yaw: 1 }),
    ).toMatchObject({ yaw: 1 });
    expect(
      parseCommand({
        type: "Slide",
        from,
        to,
        along: 0,
        yaw: 1,
        with: [{ from, to, along: 0, yaw: 2 }],
      }),
    ).toMatchObject({ yaw: 1, with: [{ yaw: 2 }] });
    expect(() =>
      parseCommand({ type: "Connect", from, to, along: 0, up: 0, yaw: "x" }),
    ).toThrow();
  });

  it("leaves a part placed by its mate alone where it was when its host is deleted", () => {
    const { editor, lamp } = setup(0.4);
    expect(lamp("l", 0.5, -0.2, 0.3).ok).toBe(true);
    const before = worldTransform(editor.model, "l");
    expect(
      editor.model.entities.get("l")?.components.transform,
    ).toBeUndefined();
    expect(editor.dispatch({ type: "DeleteEntity", entity: "table" }).ok).toBe(
      true,
    );
    const lamp1 = editor.model.entities.get("l")?.components;
    expect(lamp1?.mates ?? []).toEqual([]);
    const after = worldTransform(editor.model, "l");
    for (let i = 0; i < 3; i++)
      expect(after.position[i]).toBeCloseTo(before.position[i] as number, 9);
    expect(after.yaw).toBeCloseTo(before.yaw, 9);
  });
});
