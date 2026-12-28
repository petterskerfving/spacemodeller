import { describe, expect, it } from "vitest";
import {
  type Behaviour,
  builtInBehaviours,
  createEditor,
  type EntityId,
} from "../src/index.js";

// The `deleted` lifecycle function (see "Components with lifecycle functions" in the
// spec): called only for the entity being deleted, before it goes.

/** Takes the entity its `with` names along when it is deleted, and counts its calls. */
function takesAlong(calls: EntityId[]): Behaviour<{ with: EntityId }> {
  return {
    type: "takes-along",
    parse: (spec) =>
      typeof spec.with === "string"
        ? { ok: true, params: { with: spec.with } }
        : { ok: false, error: "takes-along needs with" },
    deleted(entity, model, params) {
      calls.push(entity.id);
      // The model is as it still is: the entity is there.
      if (!model.entities.has(entity.id)) throw new Error("already gone");
      return model.entities.has(params.with)
        ? [{ type: "DeleteEntity", entity: params.with }]
        : [];
    },
  };
}

/** Refuses deleting `entity` while `while` exists, judged on the model the delete meets. */
const notWhile: Behaviour<{ while: EntityId }> = {
  type: "not-while",
  parse: (spec) =>
    typeof spec.while === "string"
      ? { ok: true, params: { while: spec.while } }
      : { ok: false, error: "not-while needs while" },
  validate(command, entity, model, params) {
    return command.type === "DeleteEntity" &&
      command.entity === entity.id &&
      model.entities.has(params.while)
      ? [{ code: "still-there", message: `${params.while} is still there` }]
      : [];
  },
};

const refuses: Behaviour<null> = {
  type: "refuses",
  parse: () => ({ ok: true, params: null }),
  deleted: (entity) => ({
    refuse: [{ code: "stays", message: "it stays", entity: entity.id }],
  }),
};

function editorWith(calls: EntityId[]) {
  const editor = createEditor({
    actor: "test",
    behaviours: [...builtInBehaviours, takesAlong(calls), notWhile, refuses],
  });
  for (const id of ["a", "b", "c"])
    editor.dispatch({ type: "CreateEntity", id });
  return editor;
}

describe("the deleted lifecycle function", () => {
  it("runs what the entity sends before it goes, as one command", () => {
    const calls: EntityId[] = [];
    const editor = editorWith(calls);
    editor.dispatch({
      type: "AttachBehaviour",
      entity: "a",
      behaviour: { type: "takes-along", with: "b" },
    });
    const result = editor.dispatch({ type: "DeleteEntity", entity: "a" });
    expect(result.ok).toBe(true);
    expect([...editor.model.entities.keys()]).toEqual(["c"]);
    // b goes first, then a.
    const removed = result.ok
      ? result.changes.filter((c) => c.kind === "removed").map((c) => c.entity)
      : [];
    expect(removed).toEqual(["b", "a"]);
    expect(calls).toEqual(["a"]);
    // One step: undone at once.
    editor.undo();
    expect([...editor.model.entities.keys()].sort()).toEqual(["a", "b", "c"]);
  });

  it("is called only for the entity being deleted", () => {
    const calls: EntityId[] = [];
    const editor = editorWith(calls);
    editor.dispatch({
      type: "AttachBehaviour",
      entity: "a",
      behaviour: { type: "takes-along", with: "c" },
    });
    expect(editor.dispatch({ type: "DeleteEntity", entity: "b" }).ok).toBe(
      true,
    );
    expect(calls).toEqual([]);
    expect(editor.model.entities.has("c")).toBe(true);
  });

  it("refuses the delete where it refuses, changing nothing", () => {
    const editor = editorWith([]);
    editor.dispatch({
      type: "AttachBehaviour",
      entity: "a",
      behaviour: { type: "refuses" },
    });
    const before = editor.model;
    const result = editor.dispatch({ type: "DeleteEntity", entity: "a" });
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.violations.map((v) => v.code)).toEqual([
      "stays",
    ]);
    expect(editor.model).toBe(before);
  });

  it("lets the delete be judged on where its commands leave the model", () => {
    const calls: EntityId[] = [];
    const editor = editorWith(calls);
    editor.dispatch({
      type: "AttachBehaviour",
      entity: "a",
      behaviour: { type: "not-while", while: "b" },
    });
    // Refused while b is there.
    const refused = editor.dispatch({ type: "DeleteEntity", entity: "a" });
    expect(refused.ok ? [] : refused.violations.map((v) => v.code)).toEqual([
      "still-there",
    ]);
    // Once a takes b along, deleting a is accepted.
    editor.dispatch({
      type: "AttachBehaviour",
      entity: "a",
      behaviour: { type: "takes-along", with: "b" },
    });
    expect(editor.dispatch({ type: "DeleteEntity", entity: "a" }).ok).toBe(
      true,
    );
    expect([...editor.model.entities.keys()]).toEqual(["c"]);
  });
});
