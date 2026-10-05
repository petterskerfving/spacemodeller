// Phase 1 exit criterion: a shelving unit is assembled with commands, validated
// and described in text. Written against the core API we want, not one that exists.
//
// Invented system "demo-shelf": 32 mm hole lattice, shelves rest on shelf pins.
// Lattice: column c is at z = 0.032 * c from the panel front, row r at
// y = 0.032 * r from the panel bottom. Panels are 0.8 m tall, 0.288 m deep (nine
// pitches) and 0.018 m thick; the interior between panels is 0.6 m. The right panel
// is the same part turned 180 degrees about its origin, so its front column is at
// the back of the unit and its pins use the columns the other way round.

import {
  billOfMaterials,
  createEditor,
  type EntityId,
  renderText,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import { demoShelfCatalog } from "../src/index.js";

const PITCH = 0.032;
const PIN_LEDGE = 0.002; // height of a pin's ledge above its hole centre
const PANEL_THICKNESS = 0.018;
const PANEL_DEPTH = 0.288;
const INTERIOR = 0.6;
const FRONT_COL = 2;
const BACK_COL = 7;

/** `spacing` is how far the right panel is from where the shelves fit, in metres. */
function newUnit(spacing = 0) {
  const editor = createEditor({ actor: "story" });
  editor.install(demoShelfCatalog); // types, connector kinds, behaviours

  editor.dispatch({ type: "CreateEntity", id: "unit", label: "Bookcase" });

  // Panels are anchored with an explicit transform; everything else follows from mates.
  editor.dispatch({
    type: "CreateEntity",
    id: "panel-left",
    instanceOf: "side-panel@1",
    transform: { position: [0, 0, 0] },
  });
  editor.dispatch({
    type: "CreateEntity",
    id: "panel-right",
    instanceOf: "side-panel@1",
    // The same part turned half a revolution, so its holes face the interior.
    transform: {
      position: [INTERIOR + 2 * PANEL_THICKNESS + spacing, 0, PANEL_DEPTH],
      yaw: Math.PI,
    },
  });
  for (const id of ["panel-left", "panel-right"]) {
    editor.dispatch({ type: "AddToGroup", group: "unit", member: id });
  }
  return editor;
}

/** Plugs four pins into the holes of both panels, at the given rows. */
function addPins(
  editor: ReturnType<typeof newUnit>,
  shelf: string,
  rows: { left: number; right: number },
) {
  const pins = {} as Record<string, EntityId>;
  for (const [side, panel, row] of [
    ["left", "panel-left", rows.left],
    ["right", "panel-right", rows.right],
  ] as const) {
    const mirrored = side === "right";
    for (const [pos, col] of [
      ["front", mirrored ? BACK_COL : FRONT_COL],
      ["back", mirrored ? FRONT_COL : BACK_COL],
    ] as const) {
      const id = `${shelf}-pin-${side}-${pos}`;
      editor.dispatch({ type: "CreateEntity", id, instanceOf: "shelf-pin@1" });
      const result = editor.dispatch({
        type: "Connect",
        from: { entity: id, connector: "peg" },
        to: { entity: panel, connector: "hole", at: [col, row] }, // lattice coordinates
      });
      expect(result.ok).toBe(true);
      editor.dispatch({ type: "AddToGroup", group: "unit", member: id });
      pins[`${side}-${pos}`] = id;
    }
  }
  return pins;
}

/** Rests a shelf on four pins. The first mate places it; the rest close loops. */
function addShelf(editor: ReturnType<typeof newUnit>, id: string, row: number) {
  const pins = addPins(editor, id, { left: row, right: row });
  editor.dispatch({ type: "CreateEntity", id, instanceOf: "shelf@1" });
  editor.dispatch({ type: "AddToGroup", group: "unit", member: id });
  const results = (
    ["left-front", "left-back", "right-front", "right-back"] as const
  ).map((seat) =>
    editor.dispatch({
      type: "Connect",
      from: { entity: id, connector: `seat-${seat}` },
      to: { entity: pins[seat] as EntityId, connector: "ledge" },
    }),
  );
  return results;
}

describe("assembling a shelving unit", () => {
  it("places shelves from their mates", () => {
    const editor = newUnit();
    for (const [id, row] of [
      ["shelf-1", 6],
      ["shelf-2", 12],
      ["shelf-3", 18],
    ] as const) {
      for (const r of addShelf(editor, id, row)) expect(r.ok).toBe(true);
    }

    for (const [id, row] of [
      ["shelf-1", 6],
      ["shelf-2", 12],
      ["shelf-3", 18],
    ] as const) {
      const { position } = worldTransform(editor.model, id);
      expect(position[0]).toBeCloseTo(PANEL_THICKNESS, 6); // against the left panel
      expect(position[1]).toBeCloseTo(row * PITCH + PIN_LEDGE, 6);
      expect(position[2]).toBeCloseTo(0, 6);
    }
  });

  it("rejects a lopsided shelf with a violation and leaves the model untouched", () => {
    const editor = newUnit();
    // Left pins in row 10, right pins in row 12: the shelf cannot rest on both.
    const left = addPins(editor, "bad", { left: 10, right: 12 });
    editor.dispatch({ type: "CreateEntity", id: "bad", instanceOf: "shelf@1" });
    const ok = editor.dispatch({
      type: "Connect",
      from: { entity: "bad", connector: "seat-left-front" },
      to: { entity: left["left-front"] as EntityId, connector: "ledge" },
    });
    expect(ok.ok).toBe(true);

    const before = editor.model;
    const logLength = editor.log.length;

    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "bad", connector: "seat-right-front" },
      to: { entity: left["right-front"] as EntityId, connector: "ledge" },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations).toContainEqual(
      expect.objectContaining({
        code: "mate-loop-inconsistent",
        entity: "bad",
      }),
    );
    expect(editor.model).toBe(before); // models are immutable values
    expect(editor.log).toHaveLength(logLength); // rejected commands are not logged
  });

  it("lets the panels be placed individually, and a shelf only fits where they are the right distance apart", () => {
    // The panels are independent: both are accepted wherever they are placed.
    const editor = newUnit(0.002); // the right panel is 2 mm too far out
    const results = addShelf(editor, "shelf-1", 6);

    // Seats on the left place the shelf; the right panel's pins cannot agree with it.
    expect(results.map((r) => r.ok)).toEqual([true, true, false, false]);
    const failed = results.find((r) => !r.ok);
    if (!failed || failed.ok) throw new Error("expected a violation");
    expect(failed.violations[0]).toMatchObject({
      code: "mate-loop-inconsistent",
    });
    // The message names the two anchored parts to check.
    expect(failed.violations[0]?.message).toContain("panel-left");
    expect(failed.violations[0]?.message).toContain("panel-right");
    expect(failed.violations[0]?.message).toContain("0.0020 m");

    // Moving the panel to where the shelf fits is a matter of placing it there:
    expect(addShelf(newUnit(0), "shelf-1", 6).every((r) => r.ok)).toBe(true);
  });

  it("counts the bill of materials by type", () => {
    const editor = newUnit();
    for (const [id, row] of [
      ["shelf-1", 6],
      ["shelf-2", 12],
      ["shelf-3", 18],
    ] as const) {
      addShelf(editor, id, row);
    }

    // Non-physical entities (the group) are not parts. Sorted by type id.
    expect(billOfMaterials(editor.model)).toEqual([
      { type: "shelf-pin@1", count: 12 },
      { type: "shelf@1", count: 3 },
      { type: "side-panel@1", count: 2 },
    ]);
  });

  it("describes the unit in text", () => {
    const editor = newUnit();
    for (const [id, row] of [
      ["shelf-1", 6],
      ["shelf-2", 12],
      ["shelf-3", 18],
    ] as const) {
      addShelf(editor, id, row);
    }

    const text = renderText(editor.model, { root: "unit" });

    expect(text).toContain("Bookcase");
    expect(text).toContain("2 × side-panel");
    expect(text).toContain("3 × shelf");
    expect(text).toContain("12 × shelf-pin");
    expect(text).toContain("shelf-1: 0.194 m above the floor");
    expect(text).toContain("shelf-2: 0.386 m above the floor");
    expect(text).toContain("shelf-3: 0.578 m above the floor");
    expect(text).toContain("Incomplete: nothing");
  });
});
