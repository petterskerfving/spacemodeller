import { describe, expect, it } from "vitest";
import {
  type Catalog,
  COVERS_HOLE,
  coveredHoles,
  createEditor,
  crossedObstacles,
  type DispatchResult,
  type DomainModule,
  type Obstacle,
  obstacleCrossings,
} from "../src/index.js";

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

// Holes some parts may not cover (see "Wall furniture leaves windows clear" in the spec):
// the same wall along x = 2, with a hole "win" from z = `at` - 2 to `at` - 1 and from
// 0.5 m to 2 m up. The parts named "hung…" are kept out of it, those named "stood…"
// advised to keep clear, as a wall cabinet and a base section are, and so is one given
// `test/kept`. The component `test/hole` on the wall says where along it the hole starts.
function holeModule(): DomainModule {
  return {
    name: "test",
    components: {
      "test/wall": (value) => value as number,
      "test/hole": (value) => value as number,
      "test/kept": (value) => value as boolean,
    },
    obstacles(model) {
      const out: Obstacle[] = [];
      const ids = [...model.entities.keys()];
      for (const [id, e] of model.entities) {
        const x = e.components.ext?.["test/wall"];
        if (typeof x !== "number") continue;
        const at = e.components.ext?.["test/hole"];
        const from = typeof at === "number" ? at : 1.5;
        out.push({
          entity: id,
          from: [x, 0, -2],
          to: [x, 0, 2],
          holes: [
            {
              from,
              to: from + 1,
              bottom: 0.5,
              top: 2,
              entity: "win",
              keepsOut: ids.filter(
                (i) =>
                  i.startsWith("hung") ||
                  model.entities.get(i)?.components.ext?.["test/kept"] === true,
              ),
              advises: ids.filter((i) => i.startsWith("stood")),
            },
          ],
        });
      }
      return out;
    },
  };
}

function holeSetup() {
  const editor = createEditor({ actor: "test", modules: [holeModule()] });
  expect(editor.install(boxes).ok).toBe(true);
  for (const command of [
    { type: "CreateEntity", id: "wall" },
    { type: "CreateEntity", id: "win" },
    {
      type: "SetDomainComponent",
      entity: "wall",
      component: "test/wall",
      value: 2,
    },
  ] as const)
    expect(editor.dispatch(command).ok).toBe(true);
  // In front of the wall, 1.4 m along x, its box from 0.9 to 1.9 and 1 m high.
  const put = (id: string, z: number, x = 1.4) =>
    editor.dispatch({
      type: "CreateEntity",
      id,
      instanceOf: "box@1",
      transform: { position: [x, 0, z] },
    });
  const move = (id: string, z: number, x = 1.4) =>
    editor.dispatch({
      type: "MoveEntity",
      entity: id,
      transform: { position: [x, 0, z] },
    });
  return { editor, put, move };
}

describe("holes some parts may not cover", () => {
  it("refuse a part kept out of one where it would cover it", () => {
    const { put, move } = holeSetup();
    const covering = put("hung", 0);
    expect(codes(covering)).toEqual([COVERS_HOLE]);
    expect(covering.ok ? "" : covering.violations[0]?.message).toBe(
      "hung would cover win",
    );
    expect(put("hung", -1.5).ok).toBe(true);
    // Touching the hole's edge is allowed, reaching past it by a millimetre is not.
    expect(move("hung", -1).ok).toBe(true);
    expect(codes(move("hung", -0.999))).toEqual([COVERS_HOLE]);
  });

  it("let a part kept out pass under or over it", () => {
    const { editor, put } = holeSetup();
    // Its box is 1 m high, the hole from 0.5 m: half a metre of it is in front.
    expect(codes(put("hung", 0))).toEqual([COVERS_HOLE]);
    expect(
      editor.dispatch({
        type: "CreateEntity",
        id: "hung-low",
        instanceOf: "box@1",
        transform: { position: [1.4, -0.5, 0] },
      }).ok,
    ).toBe(true);
    expect(
      editor.dispatch({
        type: "CreateEntity",
        id: "hung-high",
        instanceOf: "box@1",
        transform: { position: [1.4, 2, 0] },
      }).ok,
    ).toBe(true);
  });

  it("only advise a part advised to keep clear, and ask nothing of others", () => {
    const { editor, put } = holeSetup();
    expect(put("stood", 0).ok).toBe(true);
    expect(put("other", 0, 0).ok).toBe(true);
    expect(coveredHoles(editor.model)).toEqual([
      { entity: "stood", obstacle: "wall", hole: "win", refused: false },
    ]);
  });

  it("refuse a hole moved onto a part kept out of it", () => {
    const { editor, put } = holeSetup();
    expect(put("hung", -1.5).ok).toBe(true);
    const moved = editor.fork();
    moved.dispatch({
      type: "SetDomainComponent",
      entity: "wall",
      component: "test/hole",
      value: 0.2,
    });
    expect(
      obstacleCrossings(editor.model, moved.model, { movedParts: false }).map(
        (v) => [v.code, v.entity],
      ),
    ).toEqual([[COVERS_HOLE, "hung"]]);
    // As the model stands it is listed, refused.
    expect(coveredHoles(moved.model)).toEqual([
      { entity: "hung", obstacle: "wall", hole: "win", refused: true },
    ]);
  });

  it("judge a part that comes to be kept out where it stands", () => {
    // As a hood held again by its stove where it already was.
    const { editor, put } = holeSetup();
    expect(put("free", 0).ok).toBe(true);
    const kept = editor.dispatch({
      type: "SetDomainComponent",
      entity: "free",
      component: "test/kept",
      value: true,
    });
    expect(codes(kept)).toEqual([COVERS_HOLE]);
    // Kept out where it is clear, it is not judged again when nothing about it changes.
    expect(
      editor.dispatch({
        type: "MoveEntity",
        entity: "free",
        transform: { position: [1.4, 0, -1.5] },
      }).ok,
    ).toBe(true);
    const clear = editor.dispatch({
      type: "SetDomainComponent",
      entity: "free",
      component: "test/kept",
      value: true,
    });
    expect(clear.ok).toBe(true);
    expect(obstacleCrossings(editor.model, editor.model)).toEqual([]);
  });
});
