import { describe, expect, it } from "vitest";
import {
  type Command,
  createEditor,
  type Editor,
  type EntityId,
  parseCatalog,
  worldTransform,
} from "./index.js";

// A row of sections 0.6 m wide standing on a wall's line by their backs, or on their own.
const catalog = parseCatalog({
  name: "rows",
  connectorKinds: {
    back: { matesWith: ["line"] },
    line: { matesWith: ["back"] },
    perch: { matesWith: ["rail"] },
    rail: { matesWith: ["perch"] },
    side: { matesWith: ["side"] },
  },
  types: [
    {
      id: "section@1",
      connectors: [
        { name: "back", kind: "back", frame: { position: [0, 0, -0.3] } },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
      ],
      run: { back: "back", left: "left", right: "right" },
    },
    {
      // A section that can also hold its row by a perch on a rail, which the others lack.
      id: "perched@1",
      connectors: [
        { name: "back", kind: "back", frame: { position: [0, 0, -0.3] } },
        { name: "perch", kind: "perch", frame: { position: [0, 0, -0.3] } },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
      ],
      run: { back: "back", left: "left", right: "right" },
    },
    {
      id: "rail@1",
      connectors: [
        {
          name: "line",
          kind: "rail",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0], ends: [0, 4] },
        },
      ],
    },
    {
      // Something that mates with a section's side without lining up in its row.
      id: "cap@1",
      connectors: [
        { name: "side", kind: "side", frame: { position: [0, 0, 0] } },
      ],
    },
    {
      id: "wall@1",
      connectors: [
        {
          name: "base",
          kind: "line",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0], ends: [0, 4] },
        },
      ],
    },
  ],
});

const line = { entity: "wall", connector: "base" };
const back = (entity: EntityId) => ({ entity, connector: "back" });
const left = (entity: EntityId) => ({ entity, connector: "left" });
const right = (entity: EntityId) => ({ entity, connector: "right" });
/** `entity` lets go of the wall, as a part taken out of its row to go elsewhere does. */
const offWall = (editor: Editor, entity: EntityId) =>
  ok(editor, {
    type: "Disconnect",
    from: { entity, connector: "back" },
    to: { entity: "wall", connector: "base" },
  });

function ok(editor: Editor, command: Command) {
  const result = editor.dispatch(command);
  if (!result.ok) throw new Error(JSON.stringify(result.violations));
}

/** A wall and a row of `ids` on it from `from` metres, held by `root`. */
function rowOn(ids: EntityId[], root: EntityId, from = 1) {
  const editor = createEditor({ actor: "test" });
  ok(editor, { type: "InstallCatalog", catalog });
  ok(editor, {
    type: "CreateEntity",
    id: "wall",
    instanceOf: "wall@1",
    transform: { position: [0, 0, 0] },
  });
  for (const id of [...ids, "x"])
    ok(editor, { type: "CreateEntity", id, instanceOf: "section@1" });
  const i = ids.indexOf(root);
  ok(editor, {
    type: "Connect",
    from: back(root),
    to: line,
    along: from + 0.6 * i,
  });
  for (let k = 1; k < ids.length; k++) {
    ok(editor, {
      type: "Connect",
      from: left(ids[k] as EntityId),
      to: right(ids[k - 1] as EntityId),
    });
  }
  return editor;
}

/** Where each part's back is along the wall, rounded to the millimetre. */
function along(editor: Editor, ...ids: EntityId[]) {
  return ids.map((id) => {
    try {
      return (
        Math.round(worldTransform(editor.model, id).position[0] * 1000) / 1000
      );
    } catch {
      return undefined;
    }
  });
}

const neighbours = (editor: Editor, id: EntityId) =>
  (editor.model.entities.get(id)?.components.mates ?? []).map(
    (m) => `${m.connector}>${m.other.entity}.${m.other.connector}`,
  );

describe("the row's reactions", () => {
  describe("leaving", () => {
    it("closes the row up behind a part leaving its middle, its first part staying", () => {
      const editor = rowOn(["a", "b", "c", "d"], "a");
      offWall(editor, "b");
      ok(editor, { type: "Disconnect", from: left("b"), to: right("a") });
      expect(along(editor, "a", "c", "d", "b")).toEqual([
        1,
        1.6,
        2.2,
        undefined,
      ]);
      expect(neighbours(editor, "b")).toEqual([]);
      expect(neighbours(editor, "c")).toContain("left>a.right");
    });

    it("leaves the row alone when the part's side is still mated with something", () => {
      const editor = rowOn(["a", "b", "c"], "a");
      ok(editor, { type: "CreateEntity", id: "cap", instanceOf: "cap@1" });
      ok(editor, {
        type: "Connect",
        from: { entity: "cap", connector: "side" },
        to: right("a"),
      });
      ok(editor, { type: "Disconnect", from: right("a"), to: left("b") });
      // Nothing left: the row is only cut there, c staying on b.
      expect(neighbours(editor, "a")).toEqual([
        "back>wall.base",
        "right>cap.side",
      ]);
      expect(neighbours(editor, "c")).toEqual([
        "left>b.right",
        "back>wall.base",
      ]);
    });

    it("closes up from the right whichever part stood the row first", () => {
      // Every part stands on the line by its back (the owner, 20 Dec 2026), so the parts
      // after it slide back, wherever the row first stood.
      const editor = rowOn(["a", "b", "c", "d"], "d");
      offWall(editor, "b");
      ok(editor, { type: "Disconnect", from: right("b"), to: left("c") });
      expect(along(editor, "a", "c", "d")).toEqual([1, 1.6, 2.2]);
      expect(neighbours(editor, "d")).toContain("back>wall.base");
      expect(neighbours(editor, "c")).toContain("left>a.right");
      expect(neighbours(editor, "b")).toEqual([]);
    });

    it("takes a part that let go of its line out of the middle, handing nothing over", () => {
      const editor = rowOn(["a", "b", "c", "d"], "b");
      offWall(editor, "b");
      ok(editor, { type: "Disconnect", from: left("b"), to: right("a") });
      expect(along(editor, "a", "c", "d")).toEqual([1, 1.6, 2.2]);
      for (const id of ["a", "c", "d"])
        expect(neighbours(editor, id)).toContain("back>wall.base");
      expect(neighbours(editor, "c")).toContain("left>a.right");
      expect(neighbours(editor, "b")).toEqual([]);
    });

    it("only splits the row where a seam is cut with both parts on the line", () => {
      // Which part leaves is never read from the order a command names them in.
      for (const [from, to] of [
        [right("b"), left("c")],
        [left("c"), right("b")],
      ] as const) {
        const editor = rowOn(["a", "b", "c", "d"], "a");
        ok(editor, { type: "Disconnect", from, to });
        expect(along(editor, "a", "b", "c", "d")).toEqual([1, 1.6, 2.2, 2.8]);
        for (const id of ["a", "b", "c", "d"])
          expect(neighbours(editor, id)).toContain("back>wall.base");
      }
    });

    it("only stands the rest where it was when an end part holding the row leaves", () => {
      const editor = rowOn(["a", "b", "c"], "a");
      ok(editor, { type: "Disconnect", from: right("a"), to: left("b") });
      expect(along(editor, "a", "b", "c")).toEqual([1, 1.6, 2.2]);
      expect(neighbours(editor, "b")).toContain("back>wall.base");
    });

    it("leaves an end part standing where it was, a row of its own", () => {
      const editor = rowOn(["a", "b", "c"], "a");
      ok(editor, { type: "Disconnect", from: left("c"), to: right("b") });
      expect(along(editor, "a", "b", "c")).toEqual([1, 1.6, 2.2]);
      expect(neighbours(editor, "c")).toEqual(["back>wall.base"]);
    });

    it("gives a row standing on its own a transform where it stood", () => {
      const editor = createEditor({ actor: "test" });
      ok(editor, { type: "InstallCatalog", catalog });
      ok(editor, {
        type: "CreateEntity",
        id: "a",
        instanceOf: "section@1",
        transform: { position: [1, 0, 0] },
      });
      for (const id of ["b", "c"])
        ok(editor, { type: "CreateEntity", id, instanceOf: "section@1" });
      ok(editor, { type: "Connect", from: left("b"), to: right("a") });
      ok(editor, { type: "Connect", from: left("c"), to: right("b") });
      ok(editor, { type: "Disconnect", from: right("a"), to: left("b") });
      expect(along(editor, "a", "b", "c")).toEqual([1, 1.6, 2.2]);
      expect(editor.model.entities.get("b")?.components.transform).toEqual({
        position: [1.6, 0, 0],
        yaw: 0,
      });
    });
  });

  describe("opening", () => {
    it("lets a part in at a taken seam, the parts beyond shifting along", () => {
      const editor = rowOn(["a", "b", "c"], "a");
      ok(editor, { type: "Connect", from: left("x"), to: right("b") });
      expect(along(editor, "a", "b", "x", "c")).toEqual([1, 1.6, 2.2, 2.8]);
      expect(neighbours(editor, "c")).toEqual([
        "back>wall.base",
        "left>x.right",
      ]);
      expect(neighbours(editor, "x")).toContain("back>wall.base");
    });

    it("opens either way, the parts beyond going the newcomer's way", () => {
      const editor = rowOn(["a", "b", "c"], "c");
      ok(editor, { type: "Connect", from: right("x"), to: left("b") });
      expect(along(editor, "b", "c", "x", "a")).toEqual([1.6, 2.2, 1, 0.4]);
    });

    it("opens the same wherever the row first stood", () => {
      const editor = rowOn(["a", "b", "c"], "c");
      ok(editor, { type: "Connect", from: left("x"), to: right("b") });
      expect(along(editor, "a", "b", "x", "c")).toEqual([1, 1.6, 2.2, 2.8]);
      expect(neighbours(editor, "b")).toContain("back>wall.base");
      expect(neighbours(editor, "c")).toEqual([
        "back>wall.base",
        "left>x.right",
      ]);
    });
  });

  it("are judged where things end up, so a wider part can be let in", () => {
    // Parts that may not overlap: let in at a seam, the wider part first stands over the
    // part there and the one after it, until the rest has shifted along.
    const solid = parseCatalog({
      name: "solid",
      connectorKinds: { side: { matesWith: ["side"] } },
      types: [0.6, 0.9].map((width) => ({
        id: `solid-${width * 10}@1`,
        envelope: { min: [-width / 2, 0, -0.3], size: [width, 0.9, 0.6] },
        connectors: [
          { name: "back", kind: "side", frame: { position: [0, 0, -0.3] } },
          {
            name: "left",
            kind: "side",
            frame: { position: [-width / 2, 0, 0] },
          },
          {
            name: "right",
            kind: "side",
            frame: { position: [width / 2, 0, 0] },
          },
        ],
        run: { back: "back", left: "left", right: "right" },
        behaviours: [{ type: "no-overlap" }],
      })),
    });
    const editor = createEditor({ actor: "test" });
    ok(editor, { type: "InstallCatalog", catalog: solid });
    ok(editor, {
      type: "CreateEntity",
      id: "a",
      instanceOf: "solid-6@1",
      transform: { position: [1, 0, 0] },
    });
    for (const id of ["b", "c"])
      ok(editor, { type: "CreateEntity", id, instanceOf: "solid-6@1" });
    ok(editor, { type: "CreateEntity", id: "w", instanceOf: "solid-9@1" });
    ok(editor, { type: "Connect", from: left("b"), to: right("a") });
    ok(editor, { type: "Connect", from: left("c"), to: right("b") });
    ok(editor, { type: "Connect", from: left("w"), to: right("a") });
    expect(along(editor, "a", "w", "b", "c")).toEqual([1, 1.75, 2.5, 3.1]);
  });

  describe("wall ends", () => {
    it("refuses taking a row past its line's end", () => {
      const editor = rowOn(["a", "b", "c"], "a");
      // Its last part's side past the end; its back, carried along, still on the line.
      const result = editor.dispatch({
        type: "Slide",
        from: back("a"),
        to: line,
        along: 2.6,
      });
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.violations.map((v) => v.code)).toEqual(["past-line-end"]);
      // Further, its back is taken off the line, which the core refuses first.
      const further = editor.dispatch({
        type: "Slide",
        from: back("a"),
        to: line,
        along: 3,
      });
      expect(further.ok).toBe(false);
      if (!further.ok)
        expect(further.violations.map((v) => v.code)).toEqual(["off-the-line"]);
    });

    it("refuses opening a row that has no room left on its line", () => {
      const editor = rowOn(["a", "b", "c", "d", "e"], "a", 1);
      const result = editor.dispatch({
        type: "Connect",
        from: left("x"),
        to: right("b"),
      });
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.violations.map((v) => v.code)).toEqual(["past-line-end"]);
    });
  });

  describe("refusing where it cannot close up or open", () => {
    /**
     * A row of `ids` from 1 m along the wall, `perched` among them on a rail lying
     * along the wall's line, and `onWall` (if any) on the wall by its back.
     */
    function perchedRow(ids: EntityId[], perched: EntityId, onWall?: EntityId) {
      const editor = createEditor({ actor: "test" });
      ok(editor, { type: "InstallCatalog", catalog });
      for (const [id, type] of [
        ["wall", "wall@1"],
        ["rail", "rail@1"],
      ] as const)
        ok(editor, {
          type: "CreateEntity",
          id,
          instanceOf: type,
          transform: { position: [0, 0, 0] },
        });
      for (const id of [...ids, "x"])
        ok(editor, {
          type: "CreateEntity",
          id,
          instanceOf: id === perched ? "perched@1" : "section@1",
        });
      ok(editor, {
        type: "Connect",
        from: { entity: perched, connector: "perch" },
        to: { entity: "rail", connector: "line" },
        along: 1 + 0.6 * ids.indexOf(perched),
      });
      for (let k = 1; k < ids.length; k++)
        ok(editor, {
          type: "Connect",
          from: left(ids[k] as EntityId),
          to: right(ids[k - 1] as EntityId),
        });
      if (onWall)
        ok(editor, {
          type: "Connect",
          from: back(onWall),
          to: line,
          along: 1 + 0.6 * ids.indexOf(onWall),
        });
      return editor;
    }

    function refused(editor: Editor, command: Command) {
      const was = editor.model;
      const result = editor.dispatch(command);
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.violations.map((v) => v.code)).toEqual([
          "row-cannot-close",
        ]);
      expect(editor.model).toBe(was);
    }

    it("refuses an end part leaving whose hold the rest cannot take", () => {
      const editor = perchedRow(["h", "a", "b"], "h");
      refused(editor, { type: "Disconnect", from: right("h"), to: left("a") });
    });

    it("shifts the parts before it towards the hold of those after, which they need not share", () => {
      // It used to stand the parts before it by a hold like h's, which they lack, and so
      // refused; now the side held stays (the owner, 17 Dec 2026).
      const editor = perchedRow(["a", "b", "h"], "h");
      ok(editor, { type: "Disconnect", from: left("b"), to: right("a") });
      expect(along(editor, "a", "h")).toEqual([1.6, 2.2]);
      expect(neighbours(editor, "a")).toEqual(["right>h.left"]);
    });

    it("leaves the gap open where the row is held on both sides of the part leaving", () => {
      // A gap is not illegal (the owner, 17 Dec 2026): the row becomes two rows.
      const editor = perchedRow(["a", "b", "h", "c"], "h", "a");
      offWall(editor, "b");
      ok(editor, { type: "Disconnect", from: left("b"), to: right("a") });
      expect(along(editor, "a", "h", "c")).toEqual([1, 2.2, 2.8]);
      expect(neighbours(editor, "b")).toEqual([]);
      expect(neighbours(editor, "a")).toEqual(["back>wall.base"]);
      // Past both holds, a part leaves as ever.
      offWall(editor, "c");
      ok(editor, { type: "Disconnect", from: left("c"), to: right("h") });
      expect(neighbours(editor, "h")).toEqual([
        "perch>rail.line",
        "back>wall.base",
      ]);
    });

    it("leaves the gap open where the part holding the row stood the parts before it as it left", () => {
      // e holds the row, h holds it besides; e's right side cut first stands a where it
      // is, so the parts before it are held too and do not close up with those after.
      const editor = perchedRow(["a", "e", "b", "h"], "h", "e");
      offWall(editor, "e");
      ok(editor, { type: "Disconnect", from: right("e"), to: left("b") });
      expect(along(editor, "a", "b", "h")).toEqual([1, 2.2, 2.8]);
      expect(neighbours(editor, "a")).toEqual(["back>wall.base"]);
      expect(neighbours(editor, "b")).toEqual([
        "right>h.left",
        "back>wall.base",
      ]);
    });

    it("lets the part holding the row in a place of its own leave it", () => {
      // The leaving part keeps its own hold; only the rest needs to close up.
      const editor = perchedRow(["a", "h", "c"], "h", "a");
      offWall(editor, "h");
      ok(editor, { type: "Disconnect", from: left("h"), to: right("a") });
      expect(along(editor, "a", "c")).toEqual([1, 1.6]);
      expect(neighbours(editor, "h")).toEqual(["perch>rail.line"]);
    });

    it("lets an end part holding its row leave it where the rest is held besides", () => {
      const editor = perchedRow(["h", "a", "b"], "h", "b");
      ok(editor, { type: "Disconnect", from: right("h"), to: left("a") });
      expect(along(editor, "a", "b")).toEqual([1.6, 2.2]);
    });

    it("refuses opening a row held in more than one place before a hold", () => {
      const editor = perchedRow(["a", "b", "h"], "h", "a");
      refused(editor, { type: "Connect", from: left("x"), to: right("a") });
    });

    it("refuses opening a row whose hold beyond the seam its part cannot take", () => {
      const editor = perchedRow(["a", "h"], "h");
      refused(editor, { type: "Connect", from: left("x"), to: right("a") });
    });
  });

  describe("deleted: a part leaves its row before it goes", () => {
    const del = (entity: EntityId): Command => ({
      type: "DeleteEntity",
      entity,
    });

    it("closes the row up behind a part deleted from its middle, the left side staying", () => {
      const editor = rowOn(["a", "b", "c", "d"], "a");
      ok(editor, del("b"));
      expect(editor.model.entities.has("b")).toBe(false);
      expect(along(editor, "a", "c", "d")).toEqual([1, 1.6, 2.2]);
      expect(neighbours(editor, "c")).toContain("left>a.right");
    });

    it("hands the hold of a part holding its row alone to its left neighbour", () => {
      const editor = rowOn(["a", "b", "c", "d"], "b");
      ok(editor, del("b"));
      expect(along(editor, "a", "c", "d")).toEqual([1, 1.6, 2.2]);
      expect(neighbours(editor, "a")).toContain("back>wall.base");
    });

    it("leaves the rest where it stood when the end part holding it is deleted", () => {
      const editor = rowOn(["a", "b", "c"], "a");
      ok(editor, del("a"));
      expect(along(editor, "b", "c")).toEqual([1.6, 2.2]);
      expect(neighbours(editor, "b")).toContain("back>wall.base");
    });

    it("closes up from the right wherever the row first stood", () => {
      const editor = rowOn(["a", "b", "c", "d"], "d");
      ok(editor, del("b"));
      expect(along(editor, "a", "c", "d")).toEqual([1, 1.6, 2.2]);
    });

    it("is one command, undone at once", () => {
      const editor = rowOn(["a", "b", "c"], "a");
      const before = editor.model;
      ok(editor, del("b"));
      editor.undo();
      expect(editor.model.entities).toEqual(before.entities);
    });
  });
});
