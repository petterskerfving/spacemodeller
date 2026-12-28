import { describe, expect, it } from "vitest";
import {
  type Behaviour,
  builtInBehaviours,
  createEditor,
  type EntityId,
} from "../src/index.js";

// The `prepare` hook (see "Seventh slice" under "Rows are entities" in the spec): what a
// behaviour sends before a command runs first, in the same step, and the command then
// runs on the model that leaves.

/** Before its entity is moved, deletes the entity its `first` names, once. */
function clearsFirst(seen: EntityId[][]): Behaviour<{ first: EntityId }> {
  return {
    type: "clears-first",
    parse: (spec) =>
      typeof spec.first === "string"
        ? { ok: true, params: { first: spec.first } }
        : { ok: false, error: "clears-first needs first" },
    prepare(command, entity, model, params) {
      if (command.type !== "MoveEntity" || command.entity !== entity.id)
        return [];
      seen.push([...model.entities.keys()]);
      return model.entities.has(params.first)
        ? [{ type: "DeleteEntity", entity: params.first }]
        : [];
    },
  };
}

/** Refuses any move of its entity before it is tried. */
const stays: Behaviour<null> = {
  type: "stays",
  parse: () => ({ ok: true, params: null }),
  prepare: (command, entity) =>
    command.type === "MoveEntity" && command.entity === entity.id
      ? { refuse: [{ code: "stays", message: "it stays", entity: entity.id }] }
      : [],
};

function editorWith(seen: EntityId[][]) {
  const editor = createEditor({
    actor: "test",
    behaviours: [...builtInBehaviours, clearsFirst(seen), stays],
  });
  for (const id of ["a", "b"]) editor.dispatch({ type: "CreateEntity", id });
  return editor;
}

const move = {
  type: "MoveEntity",
  entity: "a",
  transform: { position: [1, 0, 0] },
} as const;

describe("the prepare hook", () => {
  it("runs what a behaviour sends first, then the command, as one step", () => {
    const seen: EntityId[][] = [];
    const editor = editorWith(seen);
    editor.dispatch({
      type: "AttachBehaviour",
      entity: "a",
      behaviour: { type: "clears-first", first: "b" },
    });
    const result = editor.dispatch(move);
    expect(result.ok).toBe(true);
    expect([...editor.model.entities.keys()]).toEqual(["a"]);
    expect(
      editor.model.entities.get("a")?.components.transform?.position,
    ).toEqual([1, 0, 0]);
    // Called once, on the model before the move: not again for the command it prepared.
    expect(seen).toEqual([["a", "b"]]);
    editor.undo();
    expect([...editor.model.entities.keys()].sort()).toEqual(["a", "b"]);
    expect(
      editor.model.entities.get("a")?.components.transform,
    ).toBeUndefined();
  });

  it("refuses the command where a behaviour refuses it, changing nothing", () => {
    const editor = editorWith([]);
    editor.dispatch({
      type: "AttachBehaviour",
      entity: "a",
      behaviour: { type: "stays" },
    });
    const result = editor.dispatch(move);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.violations[0]?.code).toBe("stays");
    expect(
      editor.model.entities.get("a")?.components.transform,
    ).toBeUndefined();
  });
});
