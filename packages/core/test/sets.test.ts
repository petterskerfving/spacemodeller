import { describe, expect, it } from "vitest";
import {
  type Catalog,
  createEditor,
  type Editor,
  referenceOf,
  worldTransform,
} from "../src/index.js";
import { solve } from "../src/placement.js";

// A set placed from its reference member (see "The tree is composition; mates give the
// place" in the spec): a board stands in for a room's floor, and two stools are the
// set's children, the first standing on the board by its mate.
const catalog: Catalog = {
  name: "sets",
  connectorKinds: {
    floor: { matesWith: ["foot"] },
    foot: { matesWith: ["floor"] },
  },
  types: [
    {
      id: "board@1",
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
      id: "stool@1",
      connectors: [
        { name: "bottom", kind: "foot", frame: { position: [0, 0, 0] } },
      ],
    },
    {
      // Stands on the board and has a top of its own to stand stools on.
      id: "crate@1",
      connectors: [
        { name: "bottom", kind: "foot", frame: { position: [0, 0, 0] } },
        {
          name: "top",
          kind: "floor",
          frame: { position: [0, 0.5, 0] },
          surface: { direction: [1, 0, 0], up: [0, 0, 1] },
        },
      ],
    },
  ],
};

function ok(editor: Editor, command: Parameters<Editor["dispatch"]>[0]) {
  const result = editor.dispatch(command);
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
}

/** A set at (1, 0, 1), turned a quarter, with stools at (0, 0, 0) and (2, 0, 0) in it. */
function setOnBoard(): Editor {
  const editor = createEditor({ actor: "test" });
  expect(editor.install(catalog).ok).toBe(true);
  ok(editor, {
    type: "CreateEntity",
    id: "board",
    instanceOf: "board@1",
    transform: { position: [0, 0, 0] },
  });
  ok(editor, {
    type: "CreateEntity",
    id: "set",
    transform: { position: [1, 0, 1], yaw: Math.PI / 2 },
  });
  for (const [id, x] of [
    ["a", 0],
    ["b", 2],
  ] as const) {
    ok(editor, {
      type: "CreateEntity",
      id,
      instanceOf: "stool@1",
      parent: "set",
      transform: { position: [x, 0, 0] },
    });
    ok(editor, { type: "AddToGroup", group: "set", member: id });
    const at = worldTransform(editor.model, id);
    ok(editor, {
      type: "Connect",
      from: { entity: id, connector: "bottom" },
      to: { entity: "board", connector: "floor" },
      along: at.position[0],
      up: at.position[2],
      yaw: at.yaw,
    });
  }
  ok(editor, { type: "ClearTransform", entity: "set" });
  return editor;
}

function near(a: readonly number[], b: readonly number[]) {
  for (let i = 0; i < b.length; i++)
    expect(a[i]).toBeCloseTo(b[i] as number, 9);
}

describe("a set placed from its reference member", () => {
  it("is placed where its first member is, less that member's place in it", () => {
    const editor = setOnBoard();
    expect(referenceOf(editor.model, "set")).toBe("a");
    expect(editor.model.entities.get("set")?.components.transform).toBe(
      undefined,
    );
    const set = worldTransform(editor.model, "set");
    near(set.position, [1, 0, 1]);
    expect(set.yaw).toBeCloseTo(Math.PI / 2, 9);
    near(worldTransform(editor.model, "b").position, [1, 0, -1]);
  });

  it("moves with what its reference member stands on, its members with it", () => {
    const editor = setOnBoard();
    ok(editor, {
      type: "MoveEntity",
      entity: "board",
      transform: { position: [5, 0, 0] },
    });
    near(worldTransform(editor.model, "set").position, [6, 0, 1]);
    near(worldTransform(editor.model, "b").position, [6, 0, -1]);
  });

  it("may be given a place of its own again", () => {
    const editor = setOnBoard();
    ok(editor, {
      type: "MoveEntity",
      entity: "set",
      transform: { position: [1, 0, 1], yaw: Math.PI / 2 },
    });
    expect(referenceOf(editor.model, "set")).toBeUndefined();
    near(worldTransform(editor.model, "b").position, [1, 0, -1]);
  });

  it("keeps its place, and its members theirs, when its reference member is deleted", () => {
    const editor = setOnBoard();
    ok(editor, { type: "DeleteEntity", entity: "a" });
    near(worldTransform(editor.model, "set").position, [1, 0, 1]);
    near(worldTransform(editor.model, "b").position, [1, 0, -1]);
  });
});

describe("a set's child placed by its mate alone", () => {
  it("keeps its place, relative to the set, when what it stands on is deleted", () => {
    const editor = setOnBoard();
    ok(editor, { type: "CreateEntity", id: "c", instanceOf: "stool@1" });
    ok(editor, {
      type: "Connect",
      from: { entity: "c", connector: "bottom" },
      to: { entity: "board", connector: "floor" },
      along: 3,
      up: 2,
    });
    ok(editor, { type: "AddToGroup", group: "set", member: "c" });
    ok(editor, { type: "SetParent", entity: "c", parent: "set" });
    ok(editor, { type: "ClearTransform", entity: "c" });
    const was = worldTransform(editor.model, "c");
    ok(editor, { type: "DeleteEntity", entity: "board" });
    const c = editor.model.entities.get("c")?.components;
    expect(c?.parent).toBe("set");
    expect(c?.transform).toBeDefined();
    near(worldTransform(editor.model, "c").position, was.position);
    near(worldTransform(editor.model, "set").position, [1, 0, 1]);
  });
});

describe("parts that hang together through a set's child", () => {
  it("are given one transform between them when what they all stand on is deleted", () => {
    const editor = setOnBoard();
    // A crate in the set, on the board by its mate alone, with two stools on its top.
    ok(editor, { type: "CreateEntity", id: "c", instanceOf: "crate@1" });
    ok(editor, {
      type: "Connect",
      from: { entity: "c", connector: "bottom" },
      to: { entity: "board", connector: "floor" },
      along: 3,
      up: 2,
    });
    ok(editor, { type: "AddToGroup", group: "set", member: "c" });
    ok(editor, { type: "SetParent", entity: "c", parent: "set" });
    ok(editor, { type: "ClearTransform", entity: "c" });
    for (const [id, along] of [
      ["d1", -0.2],
      ["d2", 0.2],
    ] as const) {
      ok(editor, { type: "CreateEntity", id, instanceOf: "stool@1" });
      ok(editor, {
        type: "Connect",
        from: { entity: id, connector: "bottom" },
        to: { entity: "c", connector: "top" },
        along,
        up: 0,
      });
    }
    const was = ["c", "d1", "d2"].map((id) => worldTransform(editor.model, id));
    ok(editor, { type: "DeleteEntity", entity: "board" });
    // d1 keeps its place by a transform; the crate stands under it by their mate, and
    // d2 on the crate, so the three still move together.
    expect(editor.model.entities.get("d1")?.components.transform).toBeDefined();
    expect(
      editor.model.entities.get("c")?.components.transform,
    ).toBeUndefined();
    expect(
      editor.model.entities.get("d2")?.components.transform,
    ).toBeUndefined();
    ["c", "d1", "d2"].forEach((id, i) => {
      near(worldTransform(editor.model, id).position, was[i]?.position ?? []);
    });
  });
});

describe("parts placed by their mates alone", () => {
  it("each keep their place when what they stand on is deleted", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(catalog).ok).toBe(true);
    ok(editor, {
      type: "CreateEntity",
      id: "board",
      instanceOf: "board@1",
      transform: { position: [1, 0, 0] },
    });
    for (const [id, along] of [
      ["a", 0.5],
      ["b", 2],
    ] as const) {
      ok(editor, { type: "CreateEntity", id, instanceOf: "stool@1" });
      ok(editor, {
        type: "Connect",
        from: { entity: id, connector: "bottom" },
        to: { entity: "board", connector: "floor" },
        along,
        up: 1,
      });
    }
    const was = ["a", "b"].map((id) => worldTransform(editor.model, id));
    ok(editor, { type: "DeleteEntity", entity: "board" });
    ["a", "b"].forEach((id, i) => {
      const t = editor.model.entities.get(id)?.components.transform;
      expect(t).toBeDefined();
      near(t?.position ?? [], was[i]?.position ?? []);
    });
  });
});

describe("a set nested in a set", () => {
  it("places the outer set from the inner set's reference member, through the inner set", () => {
    const editor = setOnBoard();
    // An outer set around the set, which is now a child of it at (1, 0, 0) in it.
    ok(editor, {
      type: "CreateEntity",
      id: "outer",
      transform: { position: [0, 0, 1] },
    });
    ok(editor, {
      type: "SetParent",
      entity: "set",
      parent: "outer",
      transform: { position: [1, 0, 0], yaw: Math.PI / 2 },
    });
    ok(editor, { type: "AddToGroup", group: "outer", member: "set" });
    const was = ["outer", "set", "a", "b"].map((id) =>
      worldTransform(editor.model, id),
    );
    ok(editor, { type: "ClearTransform", entity: "outer" });
    expect(referenceOf(editor.model, "outer")).toBe("set");
    ["outer", "set", "a", "b"].forEach((id, i) => {
      near(worldTransform(editor.model, id).position, was[i]?.position ?? []);
    });
    expect(solve(editor.model).inconsistencies).toEqual([]);
  });
});
