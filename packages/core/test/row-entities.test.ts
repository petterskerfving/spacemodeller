// Rows as entities, placed and deleted (see "Rows are entities" in the spec, the second
// slice): a part's back connected while it is in no row makes a row of one; a side
// connected to a part in a row brings it, or its whole row, into one row; a row cut in
// two becomes two rows; a row left empty is deleted.

import { describe, expect, it } from "vitest";
import {
  type Command,
  createEditor,
  type Editor,
  type EntityId,
  parseCatalog,
  rowOfPart,
  worldTransform,
} from "../src/index.js";

const sides = [
  { name: "back", kind: "back", frame: { position: [0, 0, -0.3] } },
  { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
  { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
];

const catalog = parseCatalog({
  name: "rows",
  connectorKinds: {
    back: { matesWith: ["line"] },
    line: { matesWith: ["back"] },
    side: { matesWith: ["side"] },
  },
  rowTypes: [
    {
      id: "test/base-row@1",
      label: "Base row",
      behaviours: [{ type: "row-group" }],
      members: [{ type: "row-member" }],
    },
    {
      id: "test/wall-row@1",
      label: "Wall row",
      behaviours: [{ type: "row-group" }],
      members: [{ type: "row-member" }],
    },
  ],
  types: [
    {
      id: "section@1",
      connectors: sides,
      row: {
        type: "test/base-row@1",
        back: "back",
        left: "left",
        right: "right",
      },
    },
    {
      // Of another catalog row type, with sides that mate with a section's.
      id: "wall-section@1",
      connectors: sides,
      row: {
        type: "test/wall-row@1",
        back: "back",
        left: "left",
        right: "right",
      },
    },
    {
      // Published before row types: it lines up by `run`, in rows of the generic type.
      id: "old-section@1",
      connectors: sides,
      run: { back: "back", left: "left", right: "right" },
    },
    {
      id: "wall@1",
      connectors: [
        {
          name: "base",
          kind: "line",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0], ends: [0, 6] },
        },
      ],
    },
  ],
});

const line = { entity: "wall", connector: "base" };
const ref = (entity: EntityId, connector: string) => ({ entity, connector });

function ok(editor: Editor, command: Command) {
  const result = editor.dispatch(command);
  if (!result.ok) throw new Error(JSON.stringify(result.violations));
}

function room(): Editor {
  const editor = createEditor({ actor: "test" });
  ok(editor, { type: "InstallCatalog", catalog });
  ok(editor, {
    type: "CreateEntity",
    id: "wall",
    instanceOf: "wall@1",
    transform: { position: [0, 0, 0] },
  });
  return editor;
}

/** `id`, of `type`, standing on the wall by its back `along` metres. */
function stand(
  editor: Editor,
  id: EntityId,
  along: number,
  type = "section@1",
) {
  ok(editor, { type: "CreateEntity", id, instanceOf: type });
  ok(editor, { type: "Connect", from: ref(id, "back"), to: line, along });
}

/** `id` hung by its left side on `on`'s right. */
function hang(editor: Editor, id: EntityId, on: EntityId, type = "section@1") {
  ok(editor, { type: "CreateEntity", id, instanceOf: type });
  ok(editor, {
    type: "Connect",
    from: ref(id, "left"),
    to: ref(on, "right"),
  });
}

const rows = (editor: Editor) =>
  [...editor.model.entities.values()]
    .filter((e) => e.components.rowType !== undefined)
    .map((e) => e.id);

const partsOf = (editor: Editor, row: EntityId) =>
  [...editor.model.entities.values()]
    .filter((e) => e.components.parent === row)
    .map((e) => e.id);

const x = (editor: Editor, id: EntityId) =>
  Math.round(worldTransform(editor.model, id).position[0] * 1000) / 1000;

describe("a part's back connected while it is in no row", () => {
  it("makes a row of one, of the row type its type names, standing where it stands", () => {
    const editor = room();
    stand(editor, "a", 1);
    expect(rows(editor)).toEqual(["a.row"]);
    const row = editor.model.entities.get("a.row")?.components;
    expect(row?.rowType).toBe("test/base-row@1");
    expect(row?.transform?.position).toEqual(
      worldTransform(editor.model, "a").position,
    );
    // Its mates alone place it, under the row.
    const a = editor.model.entities.get("a")?.components;
    expect(a?.parent).toBe("a.row");
    expect(a?.transform).toBeUndefined();
    expect(x(editor, "a")).toBe(1);
  });

  it("makes a row of the generic row type for a type with `run`", () => {
    const editor = room();
    stand(editor, "a", 1, "old-section@1");
    expect(editor.model.entities.get("a.row")?.components.rowType).toBe(
      "row@1",
    );
  });

  it("makes the whole step one entry, undone at once", () => {
    const editor = room();
    ok(editor, { type: "CreateEntity", id: "a", instanceOf: "section@1" });
    const before = editor.model;
    ok(editor, { type: "Connect", from: ref("a", "back"), to: line, along: 1 });
    editor.undo();
    expect(editor.model).toEqual(before);
  });
});

describe("a side connected to a part in a row", () => {
  it("brings a part in no row into that row", () => {
    const editor = room();
    stand(editor, "a", 1);
    hang(editor, "b", "a");
    expect(rows(editor)).toEqual(["a.row"]);
    expect(partsOf(editor, "a.row")).toEqual(["a", "b"]);
    expect(
      editor.model.entities.get("b")?.components.transform,
    ).toBeUndefined();
    expect(x(editor, "b")).toBe(1.6);
  });

  it("brings the smaller of two rows into the larger, deleting it", () => {
    const editor = room();
    stand(editor, "a", 1);
    hang(editor, "b", "a");
    stand(editor, "c", 2.2);
    expect(rows(editor)).toEqual(["a.row", "c.row"]);
    ok(editor, {
      type: "Connect",
      from: ref("c", "left"),
      to: ref("b", "right"),
    });
    expect(rows(editor)).toEqual(["a.row"]);
    expect(partsOf(editor, "a.row")).toEqual(["a", "b", "c"]);
  });
});

describe("only parts of one kind share a row", () => {
  it("keeps parts of two catalogs' row types in rows of their own", () => {
    const editor = room();
    stand(editor, "a", 1);
    stand(editor, "w", 1.6, "wall-section@1");
    ok(editor, {
      type: "Connect",
      from: ref("w", "left"),
      to: ref("a", "right"),
    });
    expect(rowOfPart(editor.model, "a")).toBe("a.row");
    expect(rowOfPart(editor.model, "w")).toBe("w.row");
  });

  it("keeps a row under one part from taking in parts standing elsewhere", () => {
    const editor = room();
    ok(editor, {
      type: "CreateEntity",
      id: "stove",
      transform: { position: [0, 0, 0] },
    });
    ok(editor, {
      type: "CreateEntity",
      id: "hood",
      instanceOf: "section@1",
      parent: "stove",
      transform: { position: [1, 0, 0.3] },
    });
    ok(editor, {
      type: "Connect",
      from: ref("hood", "back"),
      to: line,
      along: 1,
    });
    expect(editor.model.entities.get("hood.row")?.components.parent).toBe(
      "stove",
    );
    hang(editor, "w", "hood");
    expect(rowOfPart(editor.model, "w")).toBeUndefined();
    expect(partsOf(editor, "hood.row")).toEqual(["hood"]);
  });
});

describe("a generic row meeting a catalog's", () => {
  // Decided with the owner 20 Dec 2026: older parts, in rows of the generic row type, and
  // newer ones line up as one row of the newer ones' row type.
  it("joins the catalog's row, whichever is larger", () => {
    const editor = room();
    stand(editor, "o1", 1, "old-section@1");
    hang(editor, "o2", "o1", "old-section@1");
    stand(editor, "a", 2.2);
    expect(rows(editor)).toEqual(["o1.row", "a.row"]);
    ok(editor, {
      type: "Connect",
      from: ref("a", "left"),
      to: ref("o2", "right"),
    });
    expect(rows(editor)).toEqual(["a.row"]);
    expect(partsOf(editor, "a.row").sort()).toEqual(["a", "o1", "o2"]);
    expect(editor.model.entities.get("a.row")?.components.rowType).toBe(
      "test/base-row@1",
    );
  });

  it("makes a row of the catalog's type for a newer part hung on an older row", () => {
    const editor = room();
    stand(editor, "o", 1, "old-section@1");
    hang(editor, "a", "o");
    const [row] = rows(editor);
    expect(rows(editor)).toHaveLength(1);
    expect(editor.model.entities.get(row as string)?.components.rowType).toBe(
      "test/base-row@1",
    );
    expect(partsOf(editor, row as string)).toEqual(["o", "a"]);
    // The newer part stands on the line by its back, as every part of a row does.
    expect(
      editor.model.entities
        .get("a")
        ?.components.mates?.some((m) => m.connector === "back"),
    ).toBe(true);
    expect(x(editor, "a")).toBe(1.6);
  });
});

describe("a row cut or emptied", () => {
  it("leaves an end part cut loose standing on its line, a row of its own", () => {
    const editor = room();
    stand(editor, "a", 1);
    hang(editor, "b", "a");
    // b stood on the wall by its back when it came in (the third slice).
    ok(editor, {
      type: "Disconnect",
      from: ref("b", "left"),
      to: ref("a", "right"),
    });
    expect(rowOfPart(editor.model, "b")).toBe("b.row");
    expect(x(editor, "b")).toBe(1.6);
    expect(partsOf(editor, "a.row")).toEqual(["a"]);
  });

  it("closes up behind a part deleted from the middle, keeping one row", () => {
    const editor = room();
    stand(editor, "a", 1);
    hang(editor, "b", "a");
    hang(editor, "c", "b");
    ok(editor, { type: "DeleteEntity", entity: "b" });
    expect(rows(editor)).toEqual(["a.row"]);
    expect(partsOf(editor, "a.row")).toEqual(["a", "c"]);
    expect([x(editor, "a"), x(editor, "c")]).toEqual([1, 1.6]);
  });

  it("only splits a row where a seam is cut alone, every part still standing", () => {
    const editor = room();
    stand(editor, "a", 1);
    hang(editor, "b", "a");
    hang(editor, "c", "b");
    ok(editor, {
      type: "Disconnect",
      from: ref("b", "right"),
      to: ref("c", "left"),
    });
    expect(rows(editor)).toEqual(["a.row", "c.row"]);
    expect([x(editor, "a"), x(editor, "b"), x(editor, "c")]).toEqual([
      1, 1.6, 2.2,
    ]);
    for (const id of ["a", "b", "c"])
      expect(
        editor.model.entities
          .get(id)
          ?.components.mates?.some((m) => m.connector === "back"),
      ).toBe(true);
  });

  it("deletes a row once its last part is deleted", () => {
    const editor = room();
    stand(editor, "a", 1);
    ok(editor, { type: "DeleteEntity", entity: "a" });
    expect(rows(editor)).toEqual([]);
  });

  it("takes a part leaving the middle off its line, the rest closing up in one row", () => {
    const editor = room();
    stand(editor, "a", 1);
    hang(editor, "b", "a");
    stand(editor, "c", 2.2);
    hang(editor, "d", "c");
    ok(editor, {
      type: "Connect",
      from: ref("c", "left"),
      to: ref("b", "right"),
    });
    // Two rows alike: the one the side was connected from keeps its parts.
    expect(rows(editor)).toEqual(["c.row"]);
    expect(partsOf(editor, "c.row")).toEqual(["a", "b", "c", "d"]);
    // c leaves: it lets go of the wall, then of b, and d closes up behind it.
    ok(editor, {
      type: "Disconnect",
      from: ref("c", "back"),
      to: ref("wall", "base"),
    });
    ok(editor, {
      type: "Disconnect",
      from: ref("b", "right"),
      to: ref("c", "left"),
    });
    expect(partsOf(editor, "c.row")).toEqual(["a", "b", "d"]);
    expect(editor.model.entities.get("c")?.components.parent).toBeUndefined();
    expect(editor.model.entities.get("c")?.components.mates ?? []).toEqual([]);
    expect([x(editor, "b"), x(editor, "d")]).toEqual([1.6, 2.2]);
    expect(rows(editor)).toEqual(["c.row"]);
  });

  it("stands every part on its line by its back, so a slide of one slides the row", () => {
    const editor = room();
    stand(editor, "a", 1);
    hang(editor, "b", "a");
    hang(editor, "c", "b");
    for (const id of ["b", "c"])
      expect(
        editor.model.entities
          .get(id)
          ?.components.mates?.some((m) => m.connector === "back"),
      ).toBe(true);
    ok(editor, { type: "Slide", from: ref("c", "back"), to: line, along: 3 });
    expect([x(editor, "a"), x(editor, "b"), x(editor, "c")]).toEqual([
      1.8, 2.4, 3,
    ]);
    const before = editor.model;
    editor.undo();
    ok(editor, { type: "Slide", from: ref("a", "back"), to: line, along: 2 });
    expect(x(editor, "c")).toBe(3.2);
    expect(before).not.toBe(editor.model);
  });
});
