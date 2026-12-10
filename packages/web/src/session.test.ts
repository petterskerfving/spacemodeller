import type { ConnectorRef } from "@space-model/core";
import { describe, expect, it } from "vitest";
import { spots } from "./scene.js";
import {
  type AttachResult,
  attach,
  type RemoveResult,
  remove,
  type Session,
  snugSpots,
  startDemoSession as startSession,
} from "./session.js";

const hole = (entity: string, column: number, row: number): ConnectorRef => ({
  entity,
  connector: "hole",
  at: [column, row],
});

function ok(result: AttachResult | RemoveResult): Session {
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

const ledge = (entity: string): ConnectorRef => ({
  entity,
  connector: "ledge",
});

describe("hints in the web view", () => {
  it("marks the holes where a pin would also meet a waiting shelf seat", () => {
    // A shelf with its pins, then one pin taken away: its seat waits over the hole.
    let s = ok(attach(startSession(), "shelf@1", hole("panel-left", 2, 9)));
    s = ok(remove(s, "shelf-pin-2")); // the left back pin
    const all = spots(s.editor.model, "shelf-pin@1");
    expect([...snugSpots(s, "shelf-pin@1", all)]).toEqual([
      "panel-left/hole/7,9",
    ]);
    // With four pins in a row, every pin is a snug place for a shelf.
    const four = pins(startSession(), 12);
    const forShelf = spots(four.editor.model, "shelf@1");
    expect(snugSpots(four, "shelf@1", forShelf).size).toBe(4);
    // Nothing waits on an empty unit: a shelf fits in any hole, but completes nothing.
    const empty = startSession();
    expect(
      snugSpots(empty, "shelf@1", spots(empty.editor.model, "shelf@1")).size,
    ).toBe(0);
    expect(
      snugSpots(empty, "shelf-pin@1", spots(empty.editor.model, "shelf-pin@1"))
        .size,
    ).toBe(0);
  });

  it("stays quick with many loose pins: only spots near a waiting connector are tried", () => {
    let s = startSession();
    for (const row of [2, 5, 8, 11, 14, 17, 20]) s = pins(s, row); // 28 pins, no shelves
    const forShelf = spots(s.editor.model, "shelf@1");
    expect(forShelf).toHaveLength(2 * 9 * 25); // 28 ledges and the 422 free holes
    const started = performance.now();
    expect(snugSpots(s, "shelf@1", forShelf).size).toBe(0);
    expect(performance.now() - started).toBeLessThan(200);
  });
});
