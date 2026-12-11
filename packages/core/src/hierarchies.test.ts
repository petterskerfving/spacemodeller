import { describe, expect, it } from "vitest";
import {
  applyChanges,
  type Catalog,
  type Command,
  children,
  containerOf,
  contents,
  createEditor,
  emptyModel,
  incomplete,
  type Model,
  parentOf,
  parseCommand,
  worldTransform,
} from "./index.js";

// A box that can stand on another box.
const catalog: Catalog = {
  name: "test",
  connectorKinds: { rest: { matesWith: ["rest"] } },
  types: [
    {
      id: "box@1",
      connectors: [
        { name: "top", kind: "rest", frame: { position: [0, 1, 0] } },
        { name: "bottom", kind: "rest", frame: { position: [0, 0, 0] } },
      ],
    },
  ],
};

function editorWith(...commands: Command[]) {
  const editor = createEditor({ actor: "test" });
  expect(editor.install(catalog).ok).toBe(true);
  for (const command of commands) {
    const result = editor.dispatch(command);
    if (!result.ok) throw new Error(JSON.stringify(result.violations));
  }
  return editor;
}

function codes(
  result: ReturnType<ReturnType<typeof createEditor>["dispatch"]>,
) {
  return result.ok ? [] : result.violations.map((v) => v.code);
}

function near(actual: readonly number[], expected: readonly number[]) {
  actual.forEach((v, i) => {
    expect(v).toBeCloseTo(expected[i] as number, 9);
  });
}

function components(model: Model, id: string) {
  const entity = model.entities.get(id);
  if (!entity) throw new Error(`No entity ${id}`);
  return entity.components;
}

function transformOf(model: Model, id: string) {
  const transform = components(model, id).transform;
  if (!transform) throw new Error(`${id} has no transform`);
  return transform;
}

const quarter = Math.PI / 2;

describe("spatial containment", () => {
  it("puts an entity in a container on creation and answers both ways", () => {
    const { model } = editorWith(
      { type: "CreateEntity", id: "kitchen" },
      { type: "CreateEntity", id: "chair", container: "kitchen" },
      { type: "CreateEntity", id: "table", container: "kitchen" },
    );
    expect(containerOf(model, "chair")).toBe("kitchen");
    expect(containerOf(model, "kitchen")).toBeUndefined();
    expect(contents(model, "kitchen")).toEqual(["chair", "table"]);
    expect(() => contents(model, "nowhere")).toThrow("Unknown entity");
  });

  it("moves an entity to another container and takes it out", () => {
    const editor = editorWith(
      { type: "CreateEntity", id: "kitchen" },
      { type: "CreateEntity", id: "hall" },
      { type: "CreateEntity", id: "chair", container: "kitchen" },
      { type: "SetContainer", entity: "chair", container: "hall" },
    );
    expect(containerOf(editor.model, "chair")).toBe("hall");
    expect(contents(editor.model, "kitchen")).toEqual([]);

    expect(editor.dispatch({ type: "SetContainer", entity: "chair" }).ok).toBe(
      true,
    );
    expect(containerOf(editor.model, "chair")).toBeUndefined();
    expect("container" in components(editor.model, "chair")).toBe(false);
  });

  it("rejects unknown entities and loops", () => {
    const editor = editorWith(
      { type: "CreateEntity", id: "storey" },
      { type: "CreateEntity", id: "kitchen", container: "storey" },
    );
    expect(
      codes(
        editor.dispatch({ type: "CreateEntity", id: "x", container: "nope" }),
      ),
    ).toEqual(["unknown-entity"]);
    expect(
      codes(
        editor.dispatch({
          type: "SetContainer",
          entity: "nope",
          container: "storey",
        }),
      ),
    ).toEqual(["unknown-entity"]);
    expect(
      codes(
        editor.dispatch({
          type: "SetContainer",
          entity: "kitchen",
          container: "nope",
        }),
      ),
    ).toEqual(["unknown-entity"]);
    expect(
      codes(
        editor.dispatch({
          type: "SetContainer",
          entity: "storey",
          container: "storey",
        }),
      ),
    ).toEqual(["container-cycle"]);
    expect(
      codes(
        editor.dispatch({
          type: "SetContainer",
          entity: "storey",
          container: "kitchen",
        }),
      ),
    ).toEqual(["container-cycle"]);
  });

  it("is independent of groups and of transform parenting", () => {
    const { model } = editorWith(
      { type: "CreateEntity", id: "kitchen" },
      { type: "CreateEntity", id: "set", transform: { position: [1, 0, 0] } },
      { type: "CreateEntity", id: "zone" },
      {
        type: "CreateEntity",
        id: "chair",
        container: "kitchen",
        parent: "set",
        transform: { position: [0.5, 0, 0] },
      },
      { type: "AddToGroup", group: "zone", member: "chair" },
    );
    expect(containerOf(model, "chair")).toBe("kitchen");
    expect(parentOf(model, "chair")).toBe("set");
    expect(components(model, "zone").members).toEqual(["chair"]);
    // Being in the kitchen does not place it relative to the kitchen.
    near(worldTransform(model, "chair").position, [1.5, 0, 0]);
  });

  it("releases the contents when the container is deleted", () => {
    const editor = editorWith(
      { type: "CreateEntity", id: "kitchen" },
      { type: "CreateEntity", id: "chair", container: "kitchen" },
      { type: "DeleteEntity", entity: "kitchen" },
    );
    expect(containerOf(editor.model, "chair")).toBeUndefined();
  });
});

describe("transform parenting", () => {
  it("places a child by its transform relative to its parent", () => {
    const { model } = editorWith(
      {
        type: "CreateEntity",
        id: "set",
        transform: { position: [2, 0, 1], yaw: quarter },
      },
      {
        type: "CreateEntity",
        id: "chair",
        parent: "set",
        transform: { position: [1, 0, 0], yaw: quarter },
      },
      {
        type: "CreateEntity",
        id: "cushion",
        parent: "chair",
        transform: { position: [0, 0.4, 0] },
      },
    );
    expect(parentOf(model, "chair")).toBe("set");
    expect(children(model, "set")).toEqual(["chair"]);
    // Positive yaw turns +x towards -z.
    const chair = worldTransform(model, "chair");
    near(chair.position, [2, 0, 0]);
    expect(chair.yaw).toBeCloseTo(Math.PI, 9);
    near(worldTransform(model, "cushion").position, [2, 0.4, 0]);
  });

  it("positions a set's pieces relative to the set, not to one another", () => {
    // The dining set is an entity without a type: a group of its pieces and their parent.
    const editor = editorWith(
      { type: "CreateEntity", id: "set", transform: { position: [3, 0, 2] } },
      {
        type: "CreateEntity",
        id: "table",
        parent: "set",
        transform: { position: [0, 0, 0] },
      },
      {
        type: "CreateEntity",
        id: "chair-1",
        parent: "set",
        transform: { position: [-0.6, 0, 0] },
      },
      {
        type: "CreateEntity",
        id: "chair-2",
        parent: "set",
        transform: { position: [0.6, 0, 0] },
      },
      { type: "AddToGroup", group: "set", member: "table" },
      { type: "AddToGroup", group: "set", member: "chair-1" },
      { type: "AddToGroup", group: "set", member: "chair-2" },
    );

    // Moving the table within the set leaves the chairs where they are.
    editor.dispatch({
      type: "SetParent",
      entity: "table",
      parent: "set",
      transform: { position: [0, 0, 1] },
    });
    near(worldTransform(editor.model, "table").position, [3, 0, 3]);
    near(worldTransform(editor.model, "chair-1").position, [2.4, 0, 2]);

    // Moving the set moves every piece and keeps their relation to it.
    editor.dispatch({
      type: "SetParent",
      entity: "set",
      transform: { position: [0, 0, 0] },
    });
    near(worldTransform(editor.model, "table").position, [0, 0, 1]);
    near(worldTransform(editor.model, "chair-1").position, [-0.6, 0, 0]);
    near(worldTransform(editor.model, "chair-2").position, [0.6, 0, 0]);
  });

  it("moves the children with the parent", () => {
    const editor = editorWith(
      { type: "CreateEntity", id: "set", transform: { position: [0, 0, 0] } },
      {
        type: "CreateEntity",
        id: "chair",
        parent: "set",
        transform: { position: [1, 0, 0] },
      },
      { type: "SetParent", entity: "set", transform: { position: [5, 0, 0] } },
    );
    near(worldTransform(editor.model, "chair").position, [6, 0, 0]);
  });

  it("places a child from a parent placed by mates, and the child's mates from it", () => {
    const { model } = editorWith(
      {
        type: "CreateEntity",
        id: "base",
        instanceOf: "box@1",
        transform: { position: [0, 0, 0] },
      },
      { type: "CreateEntity", id: "middle", instanceOf: "box@1" },
      {
        type: "Connect",
        from: { entity: "middle", connector: "bottom" },
        to: { entity: "base", connector: "top" },
      },
      {
        type: "CreateEntity",
        id: "lamp",
        instanceOf: "box@1",
        parent: "middle",
        transform: { position: [0, 1, 0] },
      },
      { type: "CreateEntity", id: "shade", instanceOf: "box@1" },
      {
        type: "Connect",
        from: { entity: "shade", connector: "bottom" },
        to: { entity: "lamp", connector: "top" },
      },
    );
    near(worldTransform(model, "lamp").position, [0, 2, 0]);
    near(worldTransform(model, "shade").position, [0, 3, 0]);
  });

  it("never places a parent from its child", () => {
    const { model } = editorWith(
      { type: "CreateEntity", id: "set" },
      {
        type: "CreateEntity",
        id: "chair",
        instanceOf: "box@1",
        parent: "set",
        transform: { position: [1, 0, 0] },
      },
    );
    expect(() => worldTransform(model, "chair")).toThrow("not placed");
    expect(incomplete(model)).toContainEqual({
      entity: "chair",
      kind: "unplaced",
    });
  });

  it("requires a transform with a parent on creation, and a known parent", () => {
    const editor = editorWith({ type: "CreateEntity", id: "set" });
    expect(
      codes(
        editor.dispatch({ type: "CreateEntity", id: "chair", parent: "set" }),
      ),
    ).toEqual(["transform-required"]);
    expect(
      codes(
        editor.dispatch({
          type: "CreateEntity",
          id: "chair",
          parent: "nope",
          transform: { position: [0, 0, 0] },
        }),
      ),
    ).toEqual(["unknown-entity"]);
  });

  it("keeps the world position when an entity is given a parent or leaves one", () => {
    const editor = editorWith(
      {
        type: "CreateEntity",
        id: "set",
        transform: { position: [2, 0, 0], yaw: quarter },
      },
      {
        type: "CreateEntity",
        id: "chair",
        transform: { position: [2, 0, -1] },
      },
      { type: "SetParent", entity: "chair", parent: "set" },
    );
    const local = transformOf(editor.model, "chair");
    near(local.position, [1, 0, 0]);
    expect(local.yaw).toBeCloseTo(-quarter, 9);
    near(worldTransform(editor.model, "chair").position, [2, 0, -1]);

    expect(editor.dispatch({ type: "SetParent", entity: "chair" }).ok).toBe(
      true,
    );
    expect(parentOf(editor.model, "chair")).toBeUndefined();
    const world = transformOf(editor.model, "chair");
    near(world.position, [2, 0, -1]);
    expect(world.yaw).toBeCloseTo(0, 9);
  });

  it("takes an explicit transform relative to the new parent", () => {
    const editor = editorWith(
      { type: "CreateEntity", id: "set", transform: { position: [2, 0, 0] } },
      { type: "CreateEntity", id: "chair", transform: { position: [9, 9, 9] } },
      {
        type: "SetParent",
        entity: "chair",
        parent: "set",
        transform: { position: [0, 0, 1] },
      },
    );
    near(worldTransform(editor.model, "chair").position, [2, 0, 1]);
  });

  it("gives a mate-placed part a transform that keeps it where its mates hold it", () => {
    const editor = editorWith(
      {
        type: "CreateEntity",
        id: "base",
        instanceOf: "box@1",
        transform: { position: [0, 0, 0] },
      },
      { type: "CreateEntity", id: "top", instanceOf: "box@1" },
      {
        type: "Connect",
        from: { entity: "top", connector: "bottom" },
        to: { entity: "base", connector: "top" },
      },
      { type: "CreateEntity", id: "set", transform: { position: [0, 0, 0] } },
      { type: "SetParent", entity: "top", parent: "set" },
    );
    near(transformOf(editor.model, "top").position, [0, 1, 0]);
  });

  it("rejects a transform that disagrees with the child's mates", () => {
    const editor = editorWith(
      {
        type: "CreateEntity",
        id: "base",
        instanceOf: "box@1",
        transform: { position: [0, 0, 0] },
      },
      { type: "CreateEntity", id: "top", instanceOf: "box@1" },
      {
        type: "Connect",
        from: { entity: "top", connector: "bottom" },
        to: { entity: "base", connector: "top" },
      },
      { type: "CreateEntity", id: "set", transform: { position: [0, 0, 0] } },
    );
    const result = editor.dispatch({
      type: "SetParent",
      entity: "top",
      parent: "set",
      transform: { position: [0, 2, 0] },
    });
    expect(codes(result)).toEqual(["mate-loop-inconsistent"]);
    expect(result.ok ? "" : result.violations[0]?.message).toContain(
      "relative to its parent set",
    );
  });

  it("rejects what it cannot do", () => {
    const editor = editorWith(
      { type: "CreateEntity", id: "set", transform: { position: [0, 0, 0] } },
      { type: "CreateEntity", id: "loose" },
      {
        type: "CreateEntity",
        id: "chair",
        parent: "set",
        transform: { position: [1, 0, 0] },
      },
      { type: "CreateEntity", id: "floating", instanceOf: "box@1" },
    );
    const set = (cmd: Omit<Extract<Command, { type: "SetParent" }>, "type">) =>
      codes(editor.dispatch({ type: "SetParent", ...cmd }));
    expect(set({ entity: "nope", parent: "set" })).toEqual(["unknown-entity"]);
    expect(set({ entity: "chair", parent: "nope" })).toEqual([
      "unknown-entity",
    ]);
    expect(set({ entity: "set", parent: "set" })).toEqual(["parent-cycle"]);
    expect(set({ entity: "set", parent: "chair" })).toEqual(["parent-cycle"]);
    expect(set({ entity: "chair", parent: "loose" })).toEqual([
      "parent-not-placed",
    ]);
    expect(set({ entity: "floating", parent: "set" })).toEqual([
      "transform-required",
    ]);
    expect(set({ entity: "set" })).toEqual(["no-parent"]);
  });

  it("leaves the children where they are when the parent is deleted", () => {
    const editor = editorWith(
      {
        type: "CreateEntity",
        id: "set",
        transform: { position: [2, 0, 0], yaw: quarter },
      },
      {
        type: "CreateEntity",
        id: "chair",
        parent: "set",
        transform: { position: [1, 0, 0] },
      },
      { type: "DeleteEntity", entity: "set" },
    );
    const chair = components(editor.model, "chair");
    expect(chair.parent).toBeUndefined();
    near(transformOf(editor.model, "chair").position, [2, 0, -1]);
    expect(transformOf(editor.model, "chair").yaw).toBeCloseTo(quarter, 9);
  });

  it("drops the transform of an unplaced child when its parent is deleted", () => {
    const editor = editorWith(
      { type: "CreateEntity", id: "set" },
      {
        type: "CreateEntity",
        id: "chair",
        parent: "set",
        transform: { position: [1, 0, 0] },
      },
      { type: "DeleteEntity", entity: "set" },
    );
    expect(components(editor.model, "chair")).toEqual({});
  });
});

describe("hierarchy commands as data", () => {
  it("parses the new commands and fields", () => {
    expect(
      parseCommand({
        type: "CreateEntity",
        id: "c",
        container: "k",
        parent: "s",
        transform: { position: [0, 0, 0] },
      }),
    ).toEqual({
      type: "CreateEntity",
      id: "c",
      container: "k",
      parent: "s",
      transform: { position: [0, 0, 0] },
    });
    expect(parseCommand({ type: "SetContainer", entity: "c" })).toEqual({
      type: "SetContainer",
      entity: "c",
    });
    expect(
      parseCommand({
        type: "SetParent",
        entity: "c",
        parent: "s",
        transform: { position: [1, 0, 0] },
      }),
    ).toEqual({
      type: "SetParent",
      entity: "c",
      parent: "s",
      transform: { position: [1, 0, 0] },
    });
    expect(() =>
      parseCommand({ type: "SetParent", entity: "c", extra: 1 }),
    ).toThrow("unknown field extra");
  });

  it("replays from changes after a JSON round trip, removals included", () => {
    const editor = editorWith(
      { type: "CreateEntity", id: "kitchen" },
      { type: "CreateEntity", id: "set", transform: { position: [1, 0, 0] } },
      {
        type: "CreateEntity",
        id: "chair",
        container: "kitchen",
        parent: "set",
        transform: { position: [1, 0, 0] },
      },
      { type: "SetContainer", entity: "chair" },
      { type: "SetParent", entity: "chair" },
    );
    const log = JSON.parse(JSON.stringify(editor.log)) as typeof editor.log;
    const replayed = log.reduce(
      (m, entry) => applyChanges(m, entry.changes),
      emptyModel(),
    );
    expect(replayed.entities).toEqual(editor.model.entities);
    expect(components(replayed, "chair")).toEqual({
      transform: { position: [2, 0, 0], yaw: 0 },
    });
  });
});

describe("parts that move with their parent", () => {
  // A crate that must not overlap anything.
  const crates: Catalog = {
    name: "crates",
    connectorKinds: { rest: { matesWith: ["rest"] } },
    types: [
      {
        id: "crate@1",
        envelope: { size: [1, 1, 1] },
        behaviours: [{ type: "no-overlap" }],
        connectors: [
          { name: "top", kind: "rest", frame: { position: [0, 1, 0] } },
          { name: "bottom", kind: "rest", frame: { position: [0, 0, 0] } },
        ],
      },
      {
        id: "tray@1",
        connectors: [
          { name: "top", kind: "rest", frame: { position: [0, 1, 0] } },
          { name: "bottom", kind: "rest", frame: { position: [0, 0, 0] } },
        ],
      },
    ],
  };

  function cratesWith(...commands: Command[]) {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(crates).ok).toBe(true);
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) throw new Error(JSON.stringify(result.violations));
    }
    return editor;
  }

  it("are checked for overlap when the parent is moved", () => {
    const editor = cratesWith(
      {
        type: "CreateEntity",
        id: "wall",
        instanceOf: "crate@1",
        transform: { position: [5, 0, 0] },
      },
      { type: "CreateEntity", id: "set", transform: { position: [0, 0, 0] } },
      {
        type: "CreateEntity",
        id: "box",
        instanceOf: "crate@1",
        parent: "set",
        transform: { position: [0, 0, 0] },
      },
    );
    expect(
      codes(
        editor.dispatch({
          type: "SetParent",
          entity: "set",
          transform: { position: [4.5, 0, 0] },
        }),
      ),
    ).toEqual(["parts-overlap"]);
    expect(
      editor.dispatch({
        type: "SetParent",
        entity: "set",
        transform: { position: [3, 0, 0] },
      }).ok,
    ).toBe(true);
  });

  it("are checked for overlap when a mate places their parent", () => {
    // Trays carry no behaviours, so only the crate riding on one judges overlap.
    const editor = cratesWith(
      {
        type: "CreateEntity",
        id: "base",
        instanceOf: "tray@1",
        transform: { position: [0, 0, 0] },
      },
      {
        type: "CreateEntity",
        id: "wall",
        instanceOf: "crate@1",
        transform: { position: [0, 1, 1.5] },
      },
      { type: "CreateEntity", id: "tray", instanceOf: "tray@1" },
      {
        type: "CreateEntity",
        id: "box",
        instanceOf: "crate@1",
        parent: "tray",
        transform: { position: [0, 0, 1] },
      },
    );
    expect(
      codes(
        editor.dispatch({
          type: "Connect",
          from: { entity: "tray", connector: "bottom" },
          to: { entity: "base", connector: "top" },
        }),
      ),
    ).toEqual(["parts-overlap"]);
  });

  it("rejects a self-link on creation as a loop", () => {
    const editor = cratesWith();
    expect(
      codes(editor.dispatch({ type: "CreateEntity", id: "k", container: "k" })),
    ).toEqual(["container-cycle"]);
    expect(
      codes(
        editor.dispatch({
          type: "CreateEntity",
          id: "k",
          parent: "k",
          transform: { position: [0, 0, 0] },
        }),
      ),
    ).toEqual(["parent-cycle"]);
  });
});
