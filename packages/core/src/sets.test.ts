import { describe, expect, it } from "vitest";
import {
  type Catalog,
  createEditor,
  type Editor,
  referenceOf,
  worldTransform,
} from "./index.js";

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
