// Wall cabinets on legs in the web view (see "Furniture domain: legs" in the spec): how
// one is dragged where it stands, and swapping its legs from the palette's list.

import {
  type ActionResult,
  exchange,
  type Session,
} from "@space-model/authoring";
import { addSpace, addWall } from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import {
  dragAxis,
  onlyExchanged,
  placeOnFloorAt,
  shift,
  startDemoSession,
} from "../src/session.js";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** A room with one wall, 2 m behind the origin and facing +z. */
function room(): Session {
  const s = done(addSpace(startDemoSession({ seed: [] }), { id: "room" }));
  return done(
    addWall(s, { space: "room", id: "w", through: [0, -2], facing: [0, 1] }),
  );
}

/** `type` pointed at on the floor by the wall: its id and the session. */
function stood(s: Session, type: string) {
  const placed = placeOnFloorAt(s, type, [0, 0, -1.5]);
  return { s: done(placed), id: placed.ok ? placed.step.entity : "" };
}

const legsIn = (s: Session) =>
  [...s.editor.model.entities.values()]
    .filter((e) => e.components.instanceOf?.startsWith("leg-"))
    .map((e) => e.id);

describe("a wall cabinet on legs in the web view", () => {
  it("is dragged on the wall's plane, up until it hangs and down to stand again", () => {
    const { s, id } = stood(room(), "wall-cabinet@3");
    expect(legsIn(s)).toHaveLength(4);
    expect(dragAxis(s.editor.model, id)?.along).toBe("wall");
    const hung = done(shift(s, id, [0, 1.3, 0]));
    expect(legsIn(hung)).toEqual([]);
    expect(dragAxis(hung.editor.model, id)?.along).toBe("wall");
    expect(legsIn(done(shift(hung, id, [0, -1.3, 0])))).toHaveLength(4);
  });

  it("leaves a base section dragged along its wall only", () => {
    const { s, id } = stood(room(), "base-cabinet@6");
    expect(dragAxis(s.editor.model, id)?.along).not.toBe("wall");
  });

  it("says of legs alone that they are only exchanged", () => {
    const { model } = startDemoSession({ seed: [] }).editor;
    const held = [...model.types.keys()].filter((t) => onlyExchanged(model, t));
    expect(held).toEqual(["leg-10@1", "leg-15@1"]);
  });

  it("swaps every leg of the row for one chosen", () => {
    const { s } = stood(room(), "wall-cabinet@3");
    const after = done(exchange(s, [legsIn(s)[0] ?? ""], "leg-10@1"));
    expect(
      legsIn(after).map(
        (id) => after.editor.model.entities.get(id)?.components.instanceOf,
      ),
    ).toEqual(Array(4).fill("leg-10@1"));
  });
});
