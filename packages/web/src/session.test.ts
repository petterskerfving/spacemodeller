import {
  placement,
  startSession as startAuthoring,
} from "@space-model/authoring";
import {
  type Catalog,
  type Command,
  type ConnectorDef,
  type ConnectorRef,
  incomplete,
} from "@space-model/core";
import { demoShelfCatalog } from "@space-model/storage";
import { describe, expect, it } from "vitest";
import { parts, shifted, spots } from "./scene.js";
import {
  type ActionResult,
  type AttachResult,
  assemblyOf,
  attach,
  bookcaseSeed,
  DRAG_FLOOR_STEP,
  dragAxis,
  nudge,
  type RemoveResult,
  remove,
  rowPitch,
  type Session,
  snapDrag,
  snugSpots,
  startDemoSession as startSession,
} from "./session.js";

const hole = (entity: string, column: number, row: number): ConnectorRef => ({
  entity,
  connector: "hole",
  at: [column, row],
});

function ok(result: AttachResult | RemoveResult | ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** Four pins in row `row`: front and back on both panels (the right one is mirrored). */
function pins(session: Session, row: number): Session {
  let s = session;
  for (const ref of [
    hole("panel-left", 2, row),
    hole("panel-left", 7, row),
    hole("panel-right", 7, row),
    hole("panel-right", 2, row),
  ]) {
    s = ok(attach(s, "shelf-pin@1", ref));
  }
  return s;
}

describe("hints in the web view", () => {
  it("marks the holes where a pin would also meet a waiting shelf seat", () => {
    // A shelf with its pins, then one pin taken away: its seat waits over the hole.
    let s = ok(
      attach(
        startSession({ seed: bookcaseSeed }),
        "shelf@1",
        hole("panel-left", 2, 9),
      ),
    );
    s = ok(remove(s, "shelf-pin-2")); // the left back pin
    const all = spots(s.editor.model, "shelf-pin@1");
    expect([...snugSpots(s, "shelf-pin@1", all)]).toEqual([
      "panel-left/hole/7,9",
    ]);
    // With four pins in a row, every pin is a snug place for a shelf.
    const four = pins(startSession({ seed: bookcaseSeed }), 12);
    const forShelf = spots(four.editor.model, "shelf@1");
    expect(snugSpots(four, "shelf@1", forShelf).size).toBe(4);
    // Nothing waits on an empty unit: a shelf fits in any hole, but completes nothing.
    const empty = startSession({ seed: bookcaseSeed });
    expect(
      snugSpots(empty, "shelf@1", spots(empty.editor.model, "shelf@1")).size,
    ).toBe(0);
    expect(
      snugSpots(empty, "shelf-pin@1", spots(empty.editor.model, "shelf-pin@1"))
        .size,
    ).toBe(0);
  });

  it("stays quick with many loose pins: only spots near a waiting connector are tried", () => {
    let s = startSession({ seed: bookcaseSeed });
    for (const row of [2, 5, 8, 11, 14, 17, 20]) s = pins(s, row); // 28 pins, no shelves
    const forShelf = spots(s.editor.model, "shelf@1");
    expect(forShelf).toHaveLength(2 * 9 * 25); // 28 ledges and the 422 free holes
    const started = performance.now();
    expect(snugSpots(s, "shelf@1", forShelf).size).toBe(0);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

/** The row of the hole each of the part's pins sits in. */
function rows(session: Session, shelf: string): number[] {
  const model = session.editor.model;
  return [...model.entities.values()]
    .filter((e) => e.components.parent === shelf)
    .flatMap((e) => e.components.mates ?? [])
    .flatMap((m) => (m.other.at ? [m.other.at[1]] : []));
}

const y = (session: Session, id: string) =>
  placement(session.editor.model, id)?.position[1] ?? Number.NaN;

const codes = (result: ActionResult) =>
  result.ok ? [] : result.violations.map((v) => v.code);

describe("moving in the web view", () => {
  const withShelf = (row: number) =>
    ok(
      attach(
        startSession({ seed: bookcaseSeed }),
        "shelf@1",
        hole("panel-left", 2, row),
      ),
    );

  it("moves a shelf one hole row, its pins following into the holes there", () => {
    const s = withShelf(6);
    const model = s.editor.model;
    expect(rowPitch(model, "shelf-1")).toBe(0.032);
    expect(rowPitch(model, "panel-left")).toBeUndefined();
    // A pin sits in a hole itself, but moving it alone would pull it from under the shelf.
    expect(rowPitch(model, "shelf-pin-1")).toBeUndefined();
    expect(assemblyOf(model, "shelf-1")).toBe("unit");
    expect(assemblyOf(model, "shelf-pin-1")).toBe("unit");
    expect(assemblyOf(model, "unit")).toBeUndefined();

    const up = ok(nudge(s, "shelf-1", [0, 0.032, 0]));
    expect(y(up, "shelf-1")).toBeCloseTo(y(s, "shelf-1") + 0.032, 9);
    expect(rows(up, "shelf-1")).toEqual([7, 7, 7, 7]);
    expect(incomplete(up.editor.model)).toEqual([]);
    expect(up.steps.at(-1)?.label).toBe("Move shelf-1");
  });

  it("refuses a move into another shelf or off the panel, and changes nothing", () => {
    let s = withShelf(6);
    s = ok(attach(s, "shelf@1", hole("panel-left", 2, 7)));
    expect(codes(nudge(s, "shelf-1", [0, 0.032, 0]))).toContain(
      "parts-overlap",
    );
    const low = withShelf(0);
    expect(codes(nudge(low, "shelf-1", [0, -0.032, 0]))).toEqual([
      "support-not-held",
    ]);
  });

  it("moves the whole unit along the floor", () => {
    const s = withShelf(6);
    const moved = ok(nudge(s, "unit", [0.1, 0, 0]));
    const before = placement(s.editor.model, "shelf-pin-1")?.position ?? [];
    const after = placement(moved.editor.model, "shelf-pin-1")?.position ?? [];
    expect(after[0]).toBeCloseTo((before[0] ?? 0) + 0.1, 9);
    expect(after[1]).toBeCloseTo(before[1] ?? 0, 9);
    expect(incomplete(moved.editor.model)).toEqual([]);
  });

  it("moves along the world's axes when the unit's parent is turned", () => {
    // The bookcase in a room turned a quarter: the unit's own x points along the world's z.
    const s = startAuthoring(
      demoShelfCatalog,
      [
        {
          type: "CreateEntity",
          id: "room",
          transform: { position: [0, 0, 0], yaw: Math.PI / 2 },
        },
        ...bookcaseSeed.map((c) =>
          c.type === "CreateEntity" && c.id === "unit"
            ? { ...c, parent: "room" }
            : c,
        ),
      ],
      { actor: "test", group: "unit" },
    );
    const before = placement(s.editor.model, "unit")?.position ?? [];
    const moved = ok(nudge(s, "unit", [0.1, 0, 0]));
    const after = placement(moved.editor.model, "unit")?.position ?? [];
    expect(after[0]).toBeCloseTo((before[0] ?? 0) + 0.1, 9);
    expect(after[2]).toBeCloseTo(before[2] ?? 0, 9);
  });
});

describe("dragging in the web view", () => {
  const withShelf = (row: number) =>
    ok(
      attach(
        startSession({ seed: bookcaseSeed }),
        "shelf@1",
        hole("panel-left", 2, row),
      ),
    );

  it("drags a shelf along the hole rows and an assembly along the floor, nothing else", () => {
    const model = withShelf(6).editor.model;
    // Pins in row 6 of 0..rows-1: six rows down to the bottom, the rest up to the top.
    const axis = dragAxis(model, "shelf-1");
    const rows = model.types
      .get("side-panel@2")
      ?.connectors?.find((c) => c.name === "hole")?.grid?.rows;
    expect(axis).toEqual({
      along: "rows",
      pitch: 0.032,
      down: -6,
      up: (rows ?? 0) - 7,
    });
    expect(dragAxis(model, "unit")).toEqual({
      along: "floor",
      step: DRAG_FLOOR_STEP,
    });
    expect(dragAxis(model, "panel-left")).toBeUndefined();
    expect(dragAxis(model, "shelf-pin-1")).toBeUndefined();
    expect(dragAxis(model, "nothing")).toBeUndefined();
  });

  it("snaps the pointer's offset to whole rows, or whole floor steps", () => {
    const rows = { along: "rows", pitch: 0.032, down: -6, up: 20 } as const;
    expect(snapDrag(rows, [0.3, 0.05, -0.2])).toEqual([0, 0.064, 0]);
    expect(snapDrag(rows, [0, -0.047, 0])).toEqual([0, -0.032, 0]);
    // Within half a row of where it began, nothing moves, and no -0 sneaks in.
    expect(snapDrag(rows, [0, -0.01, 0])).toEqual([0, 0, 0]);
    // Past the ends of the panel the shelf stays at the last row it can reach.
    expect(snapDrag(rows, [0, 5, 0])[1]).toBeCloseTo(20 * 0.032, 9);
    expect(snapDrag(rows, [0, -5, 0])[1]).toBeCloseTo(-6 * 0.032, 9);
    const floor = { along: "floor", step: 0.01 } as const;
    const [x, y, z] = snapDrag(floor, [0.123, 0.4, -0.0449]);
    expect(x).toBeCloseTo(0.12, 9);
    expect(y).toBe(0);
    expect(z).toBeCloseTo(-0.04, 9);
    expect(snapDrag(floor, [0.004, 0, -0.004])).toEqual([0, 0, 0]);
  });

  it("drops a shelf three rows up in one step, stops at the panel's ends, and refuses another shelf's place", () => {
    const s = withShelf(6);
    const axis = dragAxis(s.editor.model, "shelf-1");
    if (!axis) throw new Error("shelf not draggable");
    const up = ok(nudge(s, "shelf-1", snapDrag(axis, [0, 0.1, 0])));
    expect(rows(up, "shelf-1")).toEqual([9, 9, 9, 9]);
    expect(up.steps.length).toBe(s.steps.length + 1);
    // Dragged far below the panel, it lands on the lowest row and is accepted.
    const low = ok(nudge(s, "shelf-1", snapDrag(axis, [0, -1, 0])));
    expect(rows(low, "shelf-1")).toEqual([0, 0, 0, 0]);
    // Another shelf in the way is still refused, and shows red.
    const two = ok(attach(s, "shelf@1", hole("panel-left", 2, 9)));
    expect(codes(nudge(two, "shelf-1", snapDrag(axis, [0, 0.1, 0])))).toContain(
      "parts-overlap",
    );
  });

  it("draws the dragged parts where the core puts them", () => {
    const s = withShelf(6);
    const by: [number, number, number] = [0, 0.064, 0];
    const moved = ok(nudge(s, "shelf-1", by));
    const ids = new Set(["shelf-1", "shelf-pin-1"]);
    const ghost = shifted(
      parts(s.editor.model).filter((p) => ids.has(p.id)),
      by,
    );
    const real = parts(moved.editor.model).filter((p) => ids.has(p.id));
    for (const [i, g] of ghost.entries()) {
      g.position.forEach((v, k) => {
        expect(v).toBeCloseTo(real[i]?.position[k] ?? Number.NaN, 9);
      });
    }
  });
});

describe("dragging reads the catalog, not the demo's numbers", () => {
  /**
   * The demo catalog with holes 10 cm apart, 3 columns by 8 rows, and the shelf's seats
   * moved over columns 0 and 2 (0 and 0.2 m back) so its pins still find holes.
   */
  const coarse: Catalog = {
    ...demoShelfCatalog,
    name: "demo-shelf-10cm",
    types: demoShelfCatalog.types.map((t) => ({
      ...t,
      connectors: (t.connectors ?? []).map((c): ConnectorDef => {
        if (c.grid) return { ...c, grid: { pitch: 0.1, columns: 3, rows: 8 } };
        if (t.id !== "shelf@1") return c;
        const [x, y] = c.frame.position;
        const z = c.name.endsWith("front") ? 0 : 0.2;
        return { ...c, frame: { ...c.frame, position: [x, y, z] } };
      }),
    })),
  };
  // The right panel mirrored as in the demo, and shifted so its holes line up.
  const seed: Command[] = bookcaseSeed.map((c) =>
    c.type === "CreateEntity" && c.id === "panel-right"
      ? { ...c, transform: { position: [0.636, 0, 0.2], yaw: Math.PI } }
      : c,
  );

  it("steps 10 cm at a time and stops at the top of an 8-row panel", () => {
    const start = startAuthoring(coarse, seed, {
      actor: "test",
      group: "unit",
    });
    const s = ok(attach(start, "shelf@1", hole("panel-left", 0, 3)));
    const axis = dragAxis(s.editor.model, "shelf-1");
    expect(axis).toEqual({ along: "rows", pitch: 0.1, down: -3, up: 4 });
    if (!axis) return;
    // Half a metre up would be five rows; four are left, and the core accepts them.
    const offset = snapDrag(axis, [0, 0.5, 0]);
    expect(offset[1]).toBeCloseTo(0.4, 9);
    const moved = ok(nudge(s, "shelf-1", offset));
    expect(rows(moved, "shelf-1")).toEqual([7, 7, 7, 7]);
    expect(incomplete(moved.editor.model)).toEqual([]);
  });
});
