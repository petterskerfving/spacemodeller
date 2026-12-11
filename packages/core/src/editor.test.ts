import { describe, expect, it } from "vitest";
import {
  applyChanges,
  type Catalog,
  createEditor,
  emptyModel,
} from "./index.js";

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
      emptyModel(),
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
