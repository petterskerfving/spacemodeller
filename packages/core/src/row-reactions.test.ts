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
      expect(neighbours(editor, "c")).toEqual(["left>b.right"]);
    });

    it("closes up the same when the part's right side is the one cut", () => {
      const editor = rowOn(["a", "b", "c", "d"], "d");
      ok(editor, { type: "Disconnect", from: right("b"), to: left("c") });
      // The left side lost its hold: it stands where it stood; the right one lets go.
      expect(along(editor, "a", "c", "d")).toEqual([1, 1.6, 2.2]);
      expect(neighbours(editor, "a")).toContain("back>wall.base");
      expect(neighbours(editor, "d")).not.toContain("back>wall.base");
    });

    it("stands the left side on the line where it stood when the part held the row", () => {
      const editor = rowOn(["a", "b", "c", "d"], "b");
      ok(editor, { type: "Disconnect", from: left("b"), to: right("a") });
      expect(along(editor, "a", "c", "d")).toEqual([1, 1.6, 2.2]);
      expect(neighbours(editor, "a")).toContain("back>wall.base");
      expect(neighbours(editor, "c")).toEqual(["right>d.left", "left>a.right"]);
      // The part leaving keeps its own hold, for the action to deal with.
      expect(neighbours(editor, "b")).toEqual(["back>wall.base"]);
    });

    it("only stands the rest where it was when an end part holding the row leaves", () => {
      const editor = rowOn(["a", "b", "c"], "a");
      ok(editor, { type: "Disconnect", from: right("a"), to: left("b") });
      expect(along(editor, "a", "b", "c")).toEqual([1, 1.6, 2.2]);
      expect(neighbours(editor, "b")).toContain("back>wall.base");
    });

    it("leaves the rest alone when an end part not holding it leaves", () => {
      const editor = rowOn(["a", "b", "c"], "a");
      ok(editor, { type: "Disconnect", from: left("c"), to: right("b") });
      expect(along(editor, "a", "b", "c")).toEqual([1, 1.6, undefined]);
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
      expect(neighbours(editor, "c")).toEqual(["left>x.right"]);
    });

    it("opens either way, the parts beyond going the newcomer's way", () => {
      const editor = rowOn(["a", "b", "c"], "c");
      ok(editor, { type: "Connect", from: right("x"), to: left("b") });
      expect(along(editor, "b", "c", "x", "a")).toEqual([1.6, 2.2, 1, 0.4]);
    });

    it("stands the seam's part where it is when the parts beyond held the row", () => {
      const editor = rowOn(["a", "b", "c"], "c");
      ok(editor, { type: "Connect", from: left("x"), to: right("b") });
      expect(along(editor, "a", "b", "x", "c")).toEqual([1, 1.6, 2.2, 2.8]);
      expect(neighbours(editor, "b")).toContain("back>wall.base");
      expect(neighbours(editor, "c")).toEqual(["left>x.right"]);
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
      const result = editor.dispatch({
        type: "Slide",
        from: back("a"),
        to: line,
        along: 3,
      });
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.violations.map((v) => v.code)).toEqual(["past-line-end"]);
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

    it("refuses a part leaving when the parts before it cannot take the hold of those after", () => {
      const editor = perchedRow(["a", "b", "h"], "h");
      refused(editor, { type: "Disconnect", from: left("b"), to: right("a") });
    });

    it("refuses a part leaving a row held in more than one place between its holds", () => {
      const editor = perchedRow(["a", "b", "h", "c"], "h", "a");
      refused(editor, { type: "Disconnect", from: left("b"), to: right("a") });
      // Past both holds, a part leaves as ever.
      ok(editor, { type: "Disconnect", from: left("c"), to: right("h") });
      expect(neighbours(editor, "h").sort()).toEqual([
        "left>b.right",
        "perch>rail.line",
      ]);
    });

    it("lets the part holding the row in a place of its own leave it", () => {
      // The leaving part keeps its own hold; only the rest needs to close up.
      const editor = perchedRow(["a", "h", "c"], "h", "a");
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
});
