import { describe, expect, it } from "vitest";
import {
  type Behaviour,
  type Command,
  createEditor,
  type Editor,
  type EntityId,
  parseCatalog,
} from "../src/index.js";

// A wall with a face to hang on (a surface going up) and a foot to stand on (a line), and
// cabinets 0.6 m wide that line up in rows by their sides, by their backs on either.
const catalog = parseCatalog({
  name: "transformed",
  connectorKinds: {
    back: { matesWith: ["face", "foot"] },
    face: { matesWith: ["back"] },
    foot: { matesWith: ["back"] },
    side: { matesWith: ["side"] },
  },
  types: [
    {
      id: "cabinet@1",
      connectors: [
        { name: "back", kind: "back", frame: { position: [0, 0, -0.2] } },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
      ],
      run: { back: "back", left: "left", right: "right" },
    },
    {
      id: "wall@1",
      connectors: [
        {
          name: "face",
          kind: "face",
          frame: { position: [0, 0, 0] },
          surface: { direction: [1, 0, 0], up: [0, 1, 0] },
        },
        {
          name: "foot",
          kind: "foot",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0], ends: [0, 4] },
        },
      ],
    },
  ],
});

function ok(editor: Editor, command: Command) {
  const result = editor.dispatch(command);
  if (!result.ok) throw new Error(JSON.stringify(result.violations));
}

/** A row of `ids` on the wall by `on` (its face or its foot), held by the first. */
function rowOn(on: "face" | "foot", ids: EntityId[], behaviours?: Behaviour[]) {
  const editor = createEditor({
    actor: "test",
    ...(behaviours ? { behaviours } : {}),
  });
  ok(editor, { type: "InstallCatalog", catalog });
  ok(editor, {
    type: "CreateEntity",
    id: "wall",
    instanceOf: "wall@1",
    transform: { position: [0, 0, 0] },
  });
  for (const id of ids)
    ok(editor, { type: "CreateEntity", id, instanceOf: "cabinet@1" });
  ok(editor, {
    type: "Connect",
    from: { entity: ids[0] as EntityId, connector: "back" },
    to: { entity: "wall", connector: on },
    along: 1,
    ...(on === "face" ? { up: 1.5 } : {}),
  });
  for (let k = 1; k < ids.length; k++)
    ok(editor, {
      type: "Connect",
      from: { entity: ids[k] as EntityId, connector: "left" },
      to: { entity: ids[k - 1] as EntityId, connector: "right" },
    });
  return editor;
}

describe("transformed: what moves with what is transformed", () => {
  it("takes a row on a wall's face along when one of it is raised or lowered straight", () => {
    const editor = rowOn("face", ["a", "b", "c"]);
    expect(editor.moving(["b"], { by: [0, 0.1, 0] })).toEqual(["b", "a", "c"]);
    // Worked out from positions, as `sm move --to` is, it is still straight.
    expect(editor.moving(["b"], { by: [1e-16, 0.1, -1e-16] })).toEqual([
      "b",
      "a",
      "c",
    ]);
    expect(editor.moving(["c"], { by: [0, -0.1, 0] })).toEqual(["c", "a", "b"]);
  });

  it("moves it alone any other way: along, out, aslant or turned", () => {
    const editor = rowOn("face", ["a", "b", "c"]);
    for (const by of [
      [0.1, 0, 0],
      [0, 0, 0.1],
      [0.1, 0.1, 0],
    ] as const)
      expect(editor.moving(["b"], { by: [...by] })).toEqual(["b"]);
    expect(editor.moving(["b"], { by: [0, 0.1, 0], turn: 0.5 })).toEqual(["b"]);
  });

  it("moves it alone on a line, which a raise does not run along", () => {
    const editor = rowOn("foot", ["a", "b"]);
    expect(editor.moving(["b"], { by: [0, 0.1, 0] })).toEqual(["b"]);
  });

  it("names each once, whatever is selected", () => {
    const editor = rowOn("face", ["a", "b", "c"]);
    expect(editor.moving(["c", "a", "c"], { by: [0, 0.1, 0] })).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  it("asks again of what was added, until nothing more is", () => {
    // Each entity names the next one by its id's letter: a takes b, b takes c.
    const next: Behaviour<null> = {
      type: "next",
      parse: () => ({ ok: true, params: null }),
      transformed: (entity) =>
        entity.id === "a" ? ["b"] : entity.id === "b" ? ["c"] : [],
    };
    const editor = createEditor({ actor: "test", behaviours: [next] });
    for (const id of ["a", "b", "c"]) {
      ok(editor, {
        type: "CreateEntity",
        id,
        transform: { position: [0, 0, 0] },
      });
      ok(editor, {
        type: "AttachBehaviour",
        entity: id,
        behaviour: { type: "next" },
      });
    }
    expect(editor.moving(["a"], { by: [1, 0, 0] })).toEqual(["a", "b", "c"]);
  });
});

describe("moved: how a thing moves that the landing does not move", () => {
  /** Says a move of what holds it is a `SetContainer`, and refuses a turn. */
  const offset: Behaviour = {
    type: "test/offset",
    parse: () => ({ ok: true, params: null }),
    moved: (entity, _model, _params, ask) =>
      ask.turn
        ? {
            refuse: [
              { code: "not-turnable", message: "no", entity: entity.id },
            ],
          }
        : [{ type: "SetContainer", entity: entity.id }],
  };

  it("says the commands that move it, a refusal, or nothing for the landing", () => {
    const editor = rowOn("foot", ["a"], [offset]);
    ok(editor, {
      type: "InstallCatalog",
      catalog: parseCatalog({
        name: "moved",
        connectorKinds: {},
        types: [{ id: "panel@1", behaviours: [{ type: "test/offset" }] }],
      }),
    });
    ok(editor, {
      type: "CreateEntity",
      id: "p",
      instanceOf: "panel@1",
      transform: { position: [0, 0, 0] },
    });
    expect(editor.movedBy("p", { by: [1, 0, 0] })).toEqual([
      { type: "SetContainer", entity: "p" },
    ]);
    expect(editor.movedBy("p", { by: [0, 0, 0], turn: 1 })).toEqual({
      refuse: [{ code: "not-turnable", message: "no", entity: "p" }],
    });
    // A cabinet has no such function: the landing moves it.
    expect(editor.movedBy("a", { by: [1, 0, 0] })).toBeUndefined();
    expect(editor.movedBy("nobody", { by: [1, 0, 0] })).toBeUndefined();
  });
});
