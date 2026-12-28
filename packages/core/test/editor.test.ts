import { describe, expect, it } from "vitest";
import {
  applyChanges,
  type Catalog,
  createEditor,
  emptyModel,
  worldTransform,
} from "../src/index.js";

const catalog: Catalog = {
  name: "test",
  connectorKinds: {
    peg: { matesWith: ["hole"] },
    hole: { matesWith: ["peg"] },
  },
  types: [{ id: "pin@1" }, { id: "panel@1", label: "Panel" }],
};

function editorWithCatalog() {
  const editor = createEditor({ actor: "test" });
  expect(editor.install(catalog).ok).toBe(true);
  return editor;
}

function violationsOf(
  result: ReturnType<ReturnType<typeof createEditor>["dispatch"]>,
) {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.violations;
}

describe("CreateEntity", () => {
  it("creates an entity with its components", () => {
    const editor = createEditor({ actor: "test" });
    const result = editor.dispatch({
      type: "CreateEntity",
      id: "a",
      label: "A",
      transform: { position: [1, 2, 3], yaw: 0.5 },
    });

    expect(result.ok).toBe(true);
    expect(editor.model.entities.get("a")).toEqual({
      id: "a",
      components: { label: "A", transform: { position: [1, 2, 3], yaw: 0.5 } },
    });
  });

  it("marks a group a click selects first", () => {
    const editor = createEditor({ actor: "test" });
    editor.dispatch({ type: "CreateEntity", id: "g", selectsFirst: true });
    expect(editor.model.entities.get("g")?.components.selectsFirst).toBe(true);
  });

  it("marks or unmarks an entity selected first later on", () => {
    const editor = createEditor({ actor: "test" });
    editor.dispatch({ type: "CreateEntity", id: "g" });
    expect(
      editor.dispatch({
        type: "SetSelectsFirst",
        entity: "g",
        selectsFirst: true,
      }).ok,
    ).toBe(true);
    expect(editor.model.entities.get("g")?.components.selectsFirst).toBe(true);
    expect(editor.dispatch({ type: "SetSelectsFirst", entity: "g" }).ok).toBe(
      true,
    );
    expect(editor.model.entities.get("g")?.components.selectsFirst).toBe(
      undefined,
    );
    expect(
      violationsOf(
        editor.dispatch({ type: "SetSelectsFirst", entity: "nope" }),
      ),
    ).toEqual([expect.objectContaining({ code: "unknown-entity" })]);
  });

  it("rejects a duplicate id and leaves model and log untouched", () => {
    const editor = createEditor({ actor: "test" });
    editor.dispatch({ type: "CreateEntity", id: "a" });
    const before = editor.model;

    const violations = violationsOf(
      editor.dispatch({ type: "CreateEntity", id: "a" }),
    );

    expect(violations).toEqual([
      expect.objectContaining({ code: "entity-exists", entity: "a" }),
    ]);
    expect(editor.model).toBe(before);
    expect(editor.log).toHaveLength(1);
  });

  it("does not mutate the previous model", () => {
    const editor = createEditor({ actor: "test" });
    const before = editor.model;
    editor.dispatch({ type: "CreateEntity", id: "a" });
    expect(before.entities.size).toBe(0);
    expect(editor.model).not.toBe(before);
  });
});

describe("types and instances", () => {
  it("installs a catalog's types and connector kinds", () => {
    const editor = editorWithCatalog();
    expect([...editor.model.types.keys()]).toEqual(["pin@1", "panel@1"]);
    expect(editor.model.connectorKinds.get("peg")).toEqual({
      matesWith: ["hole"],
    });
  });

  it("creates an instance of an installed type", () => {
    const editor = editorWithCatalog();
    const result = editor.dispatch({
      type: "CreateEntity",
      id: "p1",
      instanceOf: "pin@1",
    });
    expect(result.ok).toBe(true);
    expect(editor.model.entities.get("p1")?.components.instanceOf).toBe(
      "pin@1",
    );
  });

  it("rejects an instance of an unknown type", () => {
    const editor = editorWithCatalog();
    const violations = violationsOf(
      editor.dispatch({ type: "CreateEntity", id: "p1", instanceOf: "pin@2" }),
    );
    expect(violations).toEqual([
      expect.objectContaining({ code: "unknown-type", entity: "p1" }),
    ]);
    expect(editor.model.entities.has("p1")).toBe(false);
  });

  it("rejects redefining an installed type version", () => {
    const editor = editorWithCatalog();
    const before = editor.model;
    const violations = violationsOf(editor.install(catalog));
    expect(violations.map((v) => v.code)).toContain("type-exists");
    expect(editor.model).toBe(before);
  });

  it("rejects a duplicate type within one catalog", () => {
    const editor = createEditor({ actor: "test" });
    const violations = violationsOf(
      editor.install({
        name: "dup",
        connectorKinds: {},
        types: [{ id: "x@1" }, { id: "x@1" }],
      }),
    );
    expect(violations.map((v) => v.code)).toEqual(["type-exists"]);
  });

  it("accepts a second catalog that restates a connector kind identically", () => {
    const editor = editorWithCatalog();
    const result = editor.install({
      name: "second",
      connectorKinds: { peg: { matesWith: ["hole"] } },
      types: [{ id: "other@1" }],
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a conflicting connector kind", () => {
    const editor = editorWithCatalog();
    const violations = violationsOf(
      editor.install({
        name: "clash",
        connectorKinds: { peg: { matesWith: ["stud"] } },
        types: [],
      }),
    );
    expect(violations.map((v) => v.code)).toEqual(["connector-kind-conflict"]);
  });

  it("rejects a connector kind restated with another way it releases", () => {
    const editor = editorWithCatalog();
    const violations = violationsOf(
      editor.install({
        name: "clash",
        connectorKinds: { peg: { matesWith: ["hole"], releases: "up" } },
        types: [],
      }),
    );
    expect(violations.map((v) => v.code)).toEqual(["connector-kind-conflict"]);
  });
});

describe("AddToGroup", () => {
  function withGroup() {
    const editor = createEditor({ actor: "test" });
    editor.dispatch({ type: "CreateEntity", id: "unit", label: "Unit" });
    editor.dispatch({ type: "CreateEntity", id: "a" });
    editor.dispatch({ type: "CreateEntity", id: "b" });
    return editor;
  }

  it("adds members in order", () => {
    const editor = withGroup();
    editor.dispatch({ type: "AddToGroup", group: "unit", member: "a" });
    editor.dispatch({ type: "AddToGroup", group: "unit", member: "b" });
    expect(editor.model.entities.get("unit")?.components.members).toEqual([
      "a",
      "b",
    ]);
  });

  it("lets an entity belong to several groups", () => {
    const editor = withGroup();
    editor.dispatch({ type: "CreateEntity", id: "zone" });
    expect(
      editor.dispatch({ type: "AddToGroup", group: "unit", member: "a" }).ok,
    ).toBe(true);
    expect(
      editor.dispatch({ type: "AddToGroup", group: "zone", member: "a" }).ok,
    ).toBe(true);
  });

  it("rejects unknown entities", () => {
    const editor = withGroup();
    const violations = violationsOf(
      editor.dispatch({ type: "AddToGroup", group: "nope", member: "ghost" }),
    );
    expect(violations).toEqual([
      expect.objectContaining({ code: "unknown-entity", entity: "nope" }),
      expect.objectContaining({ code: "unknown-entity", entity: "ghost" }),
    ]);
  });

  it("rejects a part (an entity with a type) as the group, but accepts it as a member", () => {
    const editor = createEditor({ actor: "test" });
    editor.install(catalog);
    editor.dispatch({ type: "CreateEntity", id: "unit" });
    editor.dispatch({ type: "CreateEntity", id: "pin", instanceOf: "pin@1" });
    editor.dispatch({ type: "CreateEntity", id: "other", instanceOf: "pin@1" });
    const before = editor.model;

    const violations = violationsOf(
      editor.dispatch({ type: "AddToGroup", group: "pin", member: "other" }),
    );

    expect(violations).toEqual([
      expect.objectContaining({ code: "not-a-group", entity: "pin" }),
    ]);
    expect(editor.model).toBe(before);
    expect(
      editor.dispatch({ type: "AddToGroup", group: "unit", member: "pin" }).ok,
    ).toBe(true);
  });

  it("rejects adding a group to itself and adding a member twice", () => {
    const editor = withGroup();
    expect(
      violationsOf(
        editor.dispatch({ type: "AddToGroup", group: "unit", member: "unit" }),
      ).map((v) => v.code),
    ).toEqual(["member-is-group"]);

    editor.dispatch({ type: "AddToGroup", group: "unit", member: "a" });
    expect(
      violationsOf(
        editor.dispatch({ type: "AddToGroup", group: "unit", member: "a" }),
      ).map((v) => v.code),
    ).toEqual(["already-member"]);
  });
});

describe("RemoveFromGroup", () => {
  function withMembers() {
    const editor = createEditor({ actor: "test" });
    editor.dispatch({
      type: "CreateEntity",
      id: "set",
      transform: { position: [2, 0, 1], yaw: 0 },
    });
    for (const id of ["a", "b", "c"]) {
      editor.dispatch({
        type: "CreateEntity",
        id,
        parent: "set",
        transform: { position: [1, 0, 0], yaw: 0 },
      });
      editor.dispatch({ type: "AddToGroup", group: "set", member: id });
    }
    return editor;
  }

  it("takes a member out and keeps the others in order", () => {
    const editor = withMembers();
    expect(
      editor.dispatch({ type: "RemoveFromGroup", group: "set", member: "b" })
        .ok,
    ).toBe(true);
    expect(editor.model.entities.get("set")?.components.members).toEqual([
      "a",
      "c",
    ]);
  });

  it("changes membership only, not the parent or where the member stands", () => {
    const editor = withMembers();
    const before = worldTransform(editor.model, "b");
    editor.dispatch({ type: "RemoveFromGroup", group: "set", member: "b" });
    expect(editor.model.entities.get("b")?.components.parent).toBe("set");
    expect(worldTransform(editor.model, "b")).toEqual(before);
  });

  it("leaves the member in its other groups", () => {
    const editor = withMembers();
    editor.dispatch({ type: "CreateEntity", id: "zone" });
    editor.dispatch({ type: "AddToGroup", group: "zone", member: "a" });
    editor.dispatch({ type: "RemoveFromGroup", group: "set", member: "a" });
    expect(editor.model.entities.get("zone")?.components.members).toEqual([
      "a",
    ]);
  });

  it("can be undone, and replays from the stored changes", () => {
    const editor = withMembers();
    editor.dispatch({ type: "RemoveFromGroup", group: "set", member: "a" });
    const replayed = editor.log.reduce(
      (m, entry) => applyChanges(m, entry.changes),
      emptyModel(undefined, editor.model.behaviours),
    );
    expect(replayed).toEqual(editor.model);

    expect(editor.undo().ok).toBe(true);
    expect(editor.model.entities.get("set")?.components.members).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("rejects unknown entities and a part as the group", () => {
    const editor = createEditor({ actor: "test" });
    editor.install(catalog);
    editor.dispatch({ type: "CreateEntity", id: "pin", instanceOf: "pin@1" });
    expect(
      violationsOf(
        editor.dispatch({
          type: "RemoveFromGroup",
          group: "nope",
          member: "ghost",
        }),
      ),
    ).toEqual([
      expect.objectContaining({ code: "unknown-entity", entity: "nope" }),
      expect.objectContaining({ code: "unknown-entity", entity: "ghost" }),
    ]);
    expect(
      violationsOf(
        editor.dispatch({
          type: "RemoveFromGroup",
          group: "pin",
          member: "pin",
        }),
      ).map((v) => v.code),
    ).toEqual(["not-a-group"]);
  });

  it("rejects an entity that is not a member, and changes nothing", () => {
    const editor = withMembers();
    editor.dispatch({ type: "CreateEntity", id: "loose" });
    const before = editor.model;
    expect(
      violationsOf(
        editor.dispatch({
          type: "RemoveFromGroup",
          group: "set",
          member: "loose",
        }),
      ),
    ).toEqual([
      expect.objectContaining({ code: "not-a-member", entity: "loose" }),
    ]);
    expect(editor.model).toBe(before);
  });
});

describe("command log", () => {
  it("records sequence, actor, intent and resolved changes for accepted commands only", () => {
    const editor = createEditor({ actor: "petter" });
    const create = { type: "CreateEntity", id: "a", label: "A" } as const;
    editor.dispatch(create);
    editor.dispatch(create); // rejected
    editor.dispatch({ type: "CreateEntity", id: "b" });

    expect(editor.log).toHaveLength(2);
    expect(editor.log[0]).toEqual({
      seq: 1,
      actor: "petter",
      action: 1,
      label: "CreateEntity",
      command: create,
      changes: [{ kind: "set", entity: "a", set: { label: "A" } }],
    });
    expect(editor.log[1]?.seq).toBe(2);
  });

  it("replays to the same model from the stored changes alone", () => {
    const editor = editorWithCatalog();
    editor.dispatch({ type: "CreateEntity", id: "unit", label: "Unit" });
    editor.dispatch({ type: "CreateEntity", id: "p1", instanceOf: "pin@1" });
    editor.dispatch({ type: "AddToGroup", group: "unit", member: "p1" });

    const replayed = editor.log.reduce(
      (m, entry) => applyChanges(m, entry.changes),
      emptyModel(undefined, editor.model.behaviours),
    );

    expect(replayed).toEqual(editor.model);
  });
});

describe("fork", () => {
  it("starts from the editor's model and log, and then goes its own way", () => {
    const editor = editorWithCatalog();
    editor.dispatch({ type: "CreateEntity", id: "a", instanceOf: "panel@1" });
    const before = JSON.stringify([...editor.model.entities]);

    const fork = editor.fork();
    expect(fork.model).toBe(editor.model);
    expect(fork.log).toBe(editor.log);

    // What the fork does never reaches the editor, a rejection included.
    expect(fork.dispatch({ type: "CreateEntity", id: "b" }).ok).toBe(true);
    expect(fork.dispatch({ type: "DeleteEntity", entity: "a" }).ok).toBe(true);
    expect(fork.dispatch({ type: "CreateEntity", id: "b" }).ok).toBe(false);
    expect(fork.model.entities.has("b")).toBe(true);
    expect(fork.model.entities.has("a")).toBe(false);
    expect(fork.log).toHaveLength(4);
    expect(fork.log.at(-1)?.seq).toBe(4);
    expect(fork.log.at(-1)?.actor).toBe("test");
    expect(editor.model.entities.has("b")).toBe(false);
    expect(JSON.stringify([...editor.model.entities])).toBe(before);
    expect(editor.log).toHaveLength(2);

    // Nor does what the editor does afterwards reach the fork.
    editor.dispatch({ type: "CreateEntity", id: "c" });
    expect(fork.model.entities.has("c")).toBe(false);

    // A fork of a fork works the same way.
    const again = fork.fork();
    again.dispatch({ type: "CreateEntity", id: "d" });
    expect(fork.model.entities.has("d")).toBe(false);
    expect(again.model.entities.has("b")).toBe(true);
  });
});

describe("actions", () => {
  it("logs an action's commands as consecutive entries with one number and label", () => {
    const editor = editorWithCatalog();
    const result = editor.dispatchAction({
      label: "Add a and b",
      commands: [
        { type: "CreateEntity", id: "a" },
        { type: "CreateEntity", id: "b" },
      ],
    });
    expect(result.ok).toBe(true);
    expect(editor.log.map((e) => [e.seq, e.action, e.label])).toEqual([
      [1, 1, "InstallCatalog"],
      [2, 2, "Add a and b"],
      [3, 2, "Add a and b"],
    ]);
  });

  it("accepts all of an action or none of it", () => {
    const editor = editorWithCatalog();
    const before = editor.model;
    const result = editor.dispatchAction({
      label: "Add a twice",
      commands: [
        { type: "CreateEntity", id: "a" },
        { type: "CreateEntity", id: "a" },
      ],
    });
    expect(result.ok).toBe(false);
    expect(editor.model).toBe(before);
    expect(editor.log).toHaveLength(1);
  });

  it("logs an action as the actor it names, as a server acting for a client", () => {
    const editor = editorWithCatalog();
    editor.dispatchAction({
      label: "Add a",
      actor: "web-1",
      commands: [{ type: "CreateEntity", id: "a" }],
    });
    expect(editor.log.at(-1)?.actor).toBe("web-1");
  });
});

describe("undo and redo", () => {
  /** An editor with a part, moved once, as two actions after the catalog. */
  function moved() {
    const editor = editorWithCatalog();
    editor.dispatchAction({
      label: "Add a",
      commands: [
        {
          type: "CreateEntity",
          id: "a",
          instanceOf: "panel@1",
          transform: { position: [0, 0, 0] },
        },
        { type: "CreateEntity", id: "b", label: "B" },
      ],
    });
    editor.dispatchAction({
      label: "Move a",
      commands: [
        {
          type: "MoveEntity",
          entity: "a",
          transform: { position: [1, 0, 0] },
        },
      ],
    });
    return editor;
  }

  it("takes back the last action as a whole, and logs that as an action", () => {
    const editor = moved();
    expect(editor.history).toEqual({ undo: "Move a" });

    expect(editor.undo().ok).toBe(true);
    expect(editor.model.entities.get("a")?.components.transform).toEqual({
      position: [0, 0, 0],
    });
    expect(editor.log.at(-1)).toMatchObject({
      action: 4,
      label: "Undo Move a",
      command: { type: "Undo" },
    });
    expect(editor.history).toEqual({ undo: "Add a", redo: "Move a" });

    // The whole action: both entities it created go.
    expect(editor.undo().ok).toBe(true);
    expect(editor.model.entities.size).toBe(0);
    expect(editor.history).toEqual({ redo: "Add a" });
  });

  it("does again what was taken back, until something new is done", () => {
    const editor = moved();
    const end = editor.model;
    editor.undo();
    editor.undo();
    expect(editor.redo().ok).toBe(true);
    expect(editor.model.entities.get("b")?.components.label).toBe("B");
    expect(editor.redo().ok).toBe(true);
    expect(editor.model).toEqual(end);
    expect(editor.history).toEqual({ undo: "Move a" });

    editor.undo();
    editor.dispatch({ type: "CreateEntity", id: "c" });
    expect(editor.history).toEqual({ undo: "CreateEntity" });
    expect(editor.redo().ok).toBe(false);
  });

  it("removes components an undone action added, and restores ones it removed", () => {
    const editor = moved();
    editor.dispatchAction({
      label: "Group b",
      commands: [
        { type: "CreateEntity", id: "g" },
        { type: "AddToGroup", group: "g", member: "a" },
        { type: "DeleteEntity", entity: "b" },
      ],
    });
    const after = editor.model;
    editor.undo();
    expect(editor.model.entities.has("g")).toBe(false);
    expect(editor.model.entities.get("b")?.components).toEqual({ label: "B" });
    editor.redo();
    expect(editor.model).toEqual(after);
  });

  it("refuses to undo installing a catalog, or with nothing done", () => {
    const editor = editorWithCatalog();
    expect(editor.history).toEqual({});
    expect(violationsOf(editor.undo()).map((v) => v.code)).toEqual([
      "not-undoable",
    ]);
    expect(violationsOf(editor.redo()).map((v) => v.code)).toEqual([
      "nothing-to-redo",
    ]);
    expect(
      violationsOf(createEditor({ actor: "t" }).undo()).map((v) => v.code),
    ).toEqual(["nothing-to-undo"]);
  });

  it("replays undo and redo from their stored changes like any entry", () => {
    const editor = moved();
    editor.undo();
    editor.undo();
    editor.redo();
    const replayed = editor.log.reduce(
      (m, entry) => applyChanges(m, entry.changes),
      emptyModel(undefined, editor.model.behaviours),
    );
    expect(replayed).toEqual(editor.model);
  });
});

describe("follow", () => {
  it("takes in entries accepted elsewhere, without running behaviours", () => {
    const server = editorWithCatalog();
    const client = createEditor({ actor: "client" });
    expect(client.follow(server.log).ok).toBe(true);

    server.dispatchAction({
      label: "Add a",
      actor: "other",
      commands: [{ type: "CreateEntity", id: "a", instanceOf: "panel@1" }],
    });
    expect(client.follow(server.log.slice(client.log.length)).ok).toBe(true);
    expect(client.log).toEqual(server.log);
    expect(client.model).toEqual(server.model);

    // Undo is worked out from the followed log too.
    expect(client.history).toEqual({ undo: "Add a" });
  });

  it("refuses entries that do not continue its log, and changes nothing", () => {
    const server = editorWithCatalog();
    server.dispatch({ type: "CreateEntity", id: "a" });
    const client = createEditor({ actor: "client" });
    const result = client.follow(server.log.slice(1));
    expect(violationsOf(result).map((v) => v.code)).toEqual(["log-mismatch"]);
    expect(client.log).toHaveLength(0);
  });
});
