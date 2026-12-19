import { describe, expect, it } from "vitest";
import {
  type Catalog,
  createEditor,
  crossedObstacles,
  type DispatchResult,
  type DomainModule,
  type Obstacle,
  obstacleCrossings,
} from "./index.js";

// Obstacles a domain module gives (see "Walls keep furniture out" in the spec): a flat
// upright rectangle, here a "wall" along x = 2 from z = -2 to z = 2, with a hole from
// z = -0.5 to 0.5 up to 2 m, which no-overlap keeps parts from crossing. The module's
// component `test/wall` on an entity says where its wall's foot is along x, so moving it
// is a change of that component.
function wallModule(lets: string[] = []): DomainModule {
  return {
    name: "test",
    components: {
      "test/wall": (value) => {
        if (typeof value !== "number") throw new Error("expected a number");
        return value;
      },
    },
    obstacles(model) {
      const out: Obstacle[] = [];
      for (const [id, e] of model.entities) {
        const x = e.components.ext?.["test/wall"];
        if (typeof x !== "number") continue;
        out.push({
          entity: id,
          from: [x, 0, -2],
          to: [x, 0, 2],
          holes: [{ from: 1.5, to: 2.5, bottom: 0, top: 2 }],
          lets,
        });
      }
      return out;
    },
  };
}

const boxes: Catalog = {
  name: "boxes",
  connectorKinds: {},
  types: [
    {
      id: "box@1",
      connectors: [],
      envelope: { size: [1, 1, 1], min: [-0.5, 0, -0.5] },
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "tall@1",
      connectors: [],
      envelope: { size: [0.6, 2.5, 0.6], min: [-0.3, 0, -0.3] },
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "ghost@1",
      connectors: [],
      envelope: { size: [1, 1, 1], min: [-0.5, 0, -0.5] },
    },
  ],
};

function setup(lets: string[] = []) {
  const editor = createEditor({ actor: "test", modules: [wallModule(lets)] });
  expect(editor.install(boxes).ok).toBe(true);
  expect(editor.dispatch({ type: "CreateEntity", id: "wall" }).ok).toBe(true);
  expect(
    editor.dispatch({
      type: "SetDomainComponent",
      entity: "wall",
      component: "test/wall",
      value: 2,
    }).ok,
  ).toBe(true);
  const put = (id: string, x: number, z = -1.5, type = "box@1") =>
    editor.dispatch({
      type: "CreateEntity",
      id,
      instanceOf: type,
      transform: { position: [x, 0, z] },
    });
  const move = (id: string, x: number, z = -1.5, yaw = 0) =>
    editor.dispatch({
      type: "MoveEntity",
      entity: id,
      transform: { position: [x, 0, z], yaw },
    });
  return { editor, put, move };
}

function codes(result: DispatchResult) {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.violations.map((v) => v.code);
}

describe("obstacles from a domain module", () => {
  it("keep a part from being placed or moved across them", () => {
    const { put, move } = setup();
    expect(codes(put("a", 2))).toEqual(["crosses-obstacle"]);
    expect(put("a", 1).ok).toBe(true);
    expect(codes(move("a", 2.2))).toEqual(["crosses-obstacle"]);
    // Wholly on the other side, it is clear.
    expect(move("a", 3).ok).toBe(true);
  });

  it("let a part touch them", () => {
    const { put, move } = setup();
    expect(put("a", 1.5).ok).toBe(true);
    expect(move("a", 2.5).ok).toBe(true);
  });

  it("let a part turned off square cross only where it reaches across", () => {
    const { put, move } = setup();
    expect(put("a", 1.4).ok).toBe(true);
    // Turned 45°, its corner reaches 0.707 m from its middle, past x = 2.
    expect(codes(move("a", 1.4, -1.5, Math.PI / 4))).toEqual([
      "crosses-obstacle",
    ]);
    expect(move("a", 1.25, -1.5, Math.PI / 4).ok).toBe(true);
  });

  it("stop where their foot ends", () => {
    expect(setup().put("a", 2, -2.6).ok).toBe(true);
    expect(codes(setup().put("b", 2, -2.4))).toEqual(["crosses-obstacle"]);
  });

  it("let a part through a hole it fits within", () => {
    expect(setup().put("a", 2, 0).ok).toBe(true);
  });

  it("refuse a part reaching above a hole, and one only partly within it", () => {
    const { put } = setup();
    expect(codes(put("t", 2, 0, "tall@1"))).toEqual(["crosses-obstacle"]);
    expect(codes(put("b", 2, -0.8))).toEqual(["crosses-obstacle"]);
  });

  it("let through the parts they name", () => {
    const { put } = setup(["a"]);
    expect(put("a", 2).ok).toBe(true);
    expect(codes(put("b", 2, 1.5))).toEqual(["crosses-obstacle"]);
  });

  it("do not stop a part without no-overlap", () => {
    const { put } = setup();
    expect(put("g", 2, -1.5, "ghost@1").ok).toBe(true);
  });

  it("are judged against what stands in their way when they move", () => {
    const { editor, put } = setup();
    expect(put("a", 3).ok).toBe(true);
    const moved = editor.fork();
    moved.dispatch({
      type: "SetDomainComponent",
      entity: "wall",
      component: "test/wall",
      value: 3,
    });
    expect(
      obstacleCrossings(editor.model, moved.model).map((v) => v.entity),
    ).toEqual(["a"]);
    // A part nothing moved, against an obstacle that did not change, is not judged.
    expect(obstacleCrossings(moved.model, moved.model)).toEqual([]);
  });

  it("never judge a part without no-overlap, even when they move into it", () => {
    const { editor, put } = setup();
    expect(put("g", 3, -1.5, "ghost@1").ok).toBe(true);
    const moved = editor.fork();
    moved.dispatch({
      type: "SetDomainComponent",
      entity: "wall",
      component: "test/wall",
      value: 3,
    });
    expect(obstacleCrossings(editor.model, moved.model)).toEqual([]);
    expect(crossedObstacles(moved.model)).toEqual([]);
  });

  it("are worked out once per change, however many parts ask", () => {
    const { editor, put } = setup();
    expect(put("a", 3).ok).toBe(true);
    const moved = editor.fork();
    moved.dispatch({
      type: "SetDomainComponent",
      entity: "wall",
      component: "test/wall",
      value: 3,
    });
    const first = obstacleCrossings(editor.model, moved.model);
    expect(obstacleCrossings(editor.model, moved.model)).toBe(first);
    expect(crossedObstacles(moved.model)).toEqual([
      { entity: "a", obstacle: "wall" },
    ]);
  });

  it("name the part and the obstacle", () => {
    const { put } = setup();
    const result = put("a", 2);
    expect(result.ok ? "" : result.violations[0]?.message).toBe(
      "a would go through wall",
    );
  });
});
