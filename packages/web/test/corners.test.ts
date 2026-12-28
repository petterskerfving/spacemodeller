// Corner sections in the web view (see "Seventh slice" under "Rows are entities" in the
// spec, decided with the owner 20 Dec 2026).

import {
  type ActionResult,
  type RemoveResult,
  remove,
  type Session,
  startSession,
  transform,
} from "@space-model/authoring";
import { incomplete, rowOfPart, worldTransform } from "@space-model/core";
import { kitchenCatalog } from "@space-model/kitchen";
import {
  addSpace,
  addWall,
  domainModules,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import { placeOnFloorAt, shift } from "../src/session.js";

function done(result: ActionResult | RemoveResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** w1 is z = -2 facing +z; w2 is x = -2 facing +x, meeting it at (-2, -2). */
function corner(): Session {
  let n = 0;
  let s = startSession(kitchenCatalog, [], {
    actor: "test",
    modules: domainModules,
    newId: () => `k${++n}`,
  });
  s = done(addSpace(s, { id: "room" }));
  s = done(
    addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
  );
  return done(
    addWall(s, {
      space: "room",
      id: "w2",
      through: [-2, 0],
      facing: [1, 0],
      meets: "w1",
    }),
  );
}

const at = (s: Session, id: string) =>
  worldTransform(s.editor.model, id).position.map(
    (v) => Math.round(v * 1e6) / 1e6 + 0,
  );

describe("a corner cabinet", () => {
  it("goes into the nearest corner when placed", () => {
    const s = done(placeOnFloorAt(corner(), "corner-cabinet@1", [-1, 0, -1]));
    expect(at(s, "k1")).toEqual([-1.54, 0, -1.54]);
    expect(rowOfPart(s.editor.model, "k1")).toBeDefined();
  });

  it("takes a base cabinet placed beside it on either wall into its row", () => {
    let s = done(placeOnFloorAt(corner(), "corner-cabinet@1", [-1, 0, -1]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-0.5, 0, -1.5]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-1.5, 0, -0.5]));
    const row = rowOfPart(s.editor.model, "k1");
    expect(rowOfPart(s.editor.model, "k2")).toBe(row);
    expect(rowOfPart(s.editor.model, "k3")).toBe(row);
    expect(at(s, "k2")).toEqual([-0.65, 0, -1.55]);
    expect(at(s, "k3")).toEqual([-1.55, 0, -0.65]);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("grows an L row at its open ends, on either wall", () => {
    let s = done(placeOnFloorAt(corner(), "corner-cabinet@1", [-1, 0, -1]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-0.5, 0, -1.5]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-1.5, 0, -0.5]));
    s = done(placeOnFloorAt(s, "sink-cabinet@3", [0.3, 0, -1.5]));
    s = done(placeOnFloorAt(s, "stove@5", [-1.5, 0, 0.3]));
    const row = rowOfPart(s.editor.model, "k1");
    for (const id of ["k2", "k3", "k4", "k5"])
      expect(rowOfPart(s.editor.model, id)).toBe(row);
    expect(at(s, "k4")).toEqual([0.21, 0, -1.55]);
    expect(at(s, "k5")).toEqual([-1.55, 0, 0.21]);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("closes up the stretch a part is deleted from, towards the corner", () => {
    let s = done(placeOnFloorAt(corner(), "corner-cabinet@1", [-1, 0, -1]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-0.5, 0, -1.5]));
    s = done(placeOnFloorAt(s, "sink-cabinet@3", [0.3, 0, -1.5]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-1.5, 0, -0.5]));
    s = done(remove(s, ["k2"]));
    const row = rowOfPart(s.editor.model, "k1");
    expect(rowOfPart(s.editor.model, "k3")).toBe(row);
    expect(rowOfPart(s.editor.model, "k4")).toBe(row);
    expect(at(s, "k1")).toEqual([-1.54, 0, -1.54]);
    expect(at(s, "k3")).toEqual([-0.65, 0, -1.55]);
    expect(at(s, "k4")).toEqual([-1.55, 0, -0.65]);
    expect(incomplete(s.editor.model)).toEqual([]);
  });
});

describe("an L row", () => {
  /** A corner cabinet k1, k2 and k3 beside it on w1, and k4 on w2. */
  function lRow(): Session {
    let s = done(placeOnFloorAt(corner(), "corner-cabinet@1", [-1, 0, -1]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-0.5, 0, -1.5]));
    s = done(placeOnFloorAt(s, "sink-cabinet@3", [0.3, 0, -1.5]));
    return done(placeOnFloorAt(s, "base-cabinet@4", [-1.5, 0, -0.5]));
  }

  it("reorders a part along its own wall, the corner and the other wall staying", () => {
    const before = lRow();
    expect(at(before, "k3")).toEqual([0.21, 0, -1.55]);
    // The sink dragged past the cabinet's middle towards the corner swaps with it.
    const s = done(shift(before, "k3", [-0.9, 0, 0]));
    expect(at(s, "k3")).toEqual([-0.65, 0, -1.55]);
    expect(at(s, "k2")).toEqual([0.21, 0, -1.55]);
    expect(at(s, "k1")).toEqual([-1.54, 0, -1.54]);
    expect(at(s, "k4")).toEqual([-1.55, 0, -0.65]);
    const row = rowOfPart(s.editor.model, "k1");
    for (const id of ["k2", "k3", "k4"])
      expect(rowOfPart(s.editor.model, id)).toBe(row);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("puts a part dragged onto the seam beside the corner in there, its wall's stretch yielding", () => {
    // The stove dragged over the seam between the corner and k2.
    let s = lRow();
    s = done(placeOnFloorAt(s, "stove@5", [3, 0, 0]));
    expect(at(s, "k5")).toEqual([3, 0, -1.55]);
    s = done(shift(s, "k5", [-4.05, 0, 0]));
    expect(at(s, "k5")).toEqual([-0.65, 0, -1.55]);
    expect(at(s, "k2")).toEqual([0.21, 0, -1.55]);
    expect(at(s, "k3")).toEqual([1.07, 0, -1.55]);
    expect(at(s, "k1")).toEqual([-1.54, 0, -1.54]);
    expect(at(s, "k4")).toEqual([-1.55, 0, -0.65]);
    const row = rowOfPart(s.editor.model, "k1");
    for (const id of ["k2", "k3", "k4", "k5"])
      expect(rowOfPart(s.editor.model, id)).toBe(row);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("takes a part dragged clear out of the row, its wall's stretch closing up", () => {
    const s = done(shift(lRow(), "k2", [2.5, 0, 0]));
    expect(rowOfPart(s.editor.model, "k2")).not.toBe(
      rowOfPart(s.editor.model, "k1"),
    );
    expect(at(s, "k3")).toEqual([-0.65, 0, -1.55]);
    expect(at(s, "k1")).toEqual([-1.54, 0, -1.54]);
    expect(at(s, "k4")).toEqual([-1.55, 0, -0.65]);
    expect(incomplete(s.editor.model)).toEqual([]);
  });
});

describe("an L row, closing up", () => {
  it("closes the stretch whose corner is at its right end up towards it", () => {
    // On w2 the corner cabinet is to the right of the sections, as they face the room.
    let s = done(placeOnFloorAt(corner(), "corner-cabinet@1", [-1, 0, -1]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-1.5, 0, -0.5]));
    s = done(placeOnFloorAt(s, "sink-cabinet@3", [-1.5, 0, 0.3]));
    expect(at(s, "k3")).toEqual([-1.55, 0, 0.21]);
    s = done(remove(s, ["k2"]));
    expect(at(s, "k3")).toEqual([-1.55, 0, -0.65]);
    expect(at(s, "k1")).toEqual([-1.54, 0, -1.54]);
    expect(rowOfPart(s.editor.model, "k3")).toBe(
      rowOfPart(s.editor.model, "k1"),
    );
    expect(incomplete(s.editor.model)).toEqual([]);
  });
});

describe("an L row, its corner wall moved", () => {
  it("keeps the stretch along the other wall against the corner part when the wall goes out", () => {
    let s = done(placeOnFloorAt(corner(), "corner-cabinet@1", [-1, 0, -1]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-0.5, 0, -1.5]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-1.5, 0, -0.5]));
    expect(at(s, "k2")).toEqual([-0.65, 0, -1.55]);
    s = done(transform(s, "w2", { by: [-0.1, 0, 0] }));
    // The corner part goes with its corner, k2 along w1 with it; k3 with w2.
    expect(at(s, "k1")).toEqual([-1.64, 0, -1.54]);
    expect(at(s, "k2")).toEqual([-0.75, 0, -1.55]);
    expect(at(s, "k3")).toEqual([-1.65, 0, -0.65]);
    for (const id of ["k2", "k3"])
      expect(rowOfPart(s.editor.model, id)).toBe(
        rowOfPart(s.editor.model, "k1"),
      );
    expect(incomplete(s.editor.model)).toEqual([]);
  });
});

describe("a corner wall cabinet", () => {
  it("hangs up the nearest corner, is raised up it, and takes wall cabinets beside it into its row", () => {
    // From the floor it hangs at the floor's height, as a wall cabinet does (the owner,
    // 18 Dec 2026): a wall section has no height of its own.
    let s = done(
      placeOnFloorAt(corner(), "wall-corner-cabinet@1", [-1.5, 0, -1.5]),
    );
    expect(at(s, "k1")).toEqual([-1.79, 0, -1.785]);
    s = done(shift(s, "k1", [0, 1.45, 0]));
    expect(at(s, "k1")).toEqual([-1.79, 1.45, -1.785]);
    // The pointer on w1 just past it, 1.84 m up: the cabinet's middle.
    s = done(
      placeOnFloorAt(s, "wall-cabinet@3", [-1, 0, -1.5], 0, {
        origin: [-1, 1.84, 0],
        direction: [0, 0, -1],
      }),
    );
    expect(rowOfPart(s.editor.model, "k2")).toBe(
      rowOfPart(s.editor.model, "k1"),
    );
    expect(at(s, "k2")).toEqual([-1.13, 1.45, -1.78]);
    expect(incomplete(s.editor.model)).toEqual([]);
  });
});

describe("a whole L row", () => {
  /**
   * `corner()` with w3 at x = 1.56 facing -x, meeting w1 at (1.56, -2): a second corner,
   * 3.56 m along w1 from the first, as long as two corner cabinets and two sections.
   */
  function twoCorners(): Session {
    return done(
      addWall(corner(), {
        space: "room",
        id: "w3",
        through: [1.56, 0],
        facing: [-1, 0],
        meets: "w1",
      }),
    );
  }

  it("lands in another corner it fits, turned", () => {
    let s = done(placeOnFloorAt(twoCorners(), "corner-cabinet@1", [-1, 0, -1]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-0.5, 0, -1.5]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-1.5, 0, -0.5]));
    const row = rowOfPart(s.editor.model, "k1") as string;
    s = done(shift(s, row, [2.64, 0, 0]));
    expect(at(s, "k1")).toEqual([1.1, 0, -1.54]);
    // Its stretch on w1 is now on w3, and its stretch on w2 on w1.
    expect(at(s, "k2")).toEqual([1.11, 0, -0.65]);
    expect(at(s, "k3")).toEqual([0.21, 0, -1.55]);
    for (const id of ["k2", "k3"])
      expect(rowOfPart(s.editor.model, id)).toBe(
        rowOfPart(s.editor.model, "k1"),
      );
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("is refused where it would not fit", () => {
    // Four sections on w2: turned into the w1/w3 corner, they would run along w1 past
    // its end at w2.
    let s = done(placeOnFloorAt(twoCorners(), "corner-cabinet@1", [-1, 0, -1]));
    for (const z of [-0.5, 0.3, 1.1, 1.9])
      s = done(placeOnFloorAt(s, "base-cabinet@4", [-1.5, 0, z]));
    const row = rowOfPart(s.editor.model, "k1") as string;
    expect(rowOfPart(s.editor.model, "k5")).toBe(row);
    // With no other corner it fits, it has nowhere to go, and says why.
    const moved = shift(s, row, [2.64, 0, 0]);
    expect(moved.ok).toBe(false);
    if (!moved.ok)
      expect(moved.violations.map((v) => v.code)).toEqual([
        "row-fits-no-corner",
      ]);
  });

  /** A corner wall cabinet up the w1/w2 corner, with a wall cabinet on either wall. */
  function wallL(): { s: Session; row: string } {
    let s = done(
      placeOnFloorAt(twoCorners(), "wall-corner-cabinet@1", [-1.5, 0, -1.5]),
    );
    s = done(shift(s, "k1", [0, 1.45, 0]));
    s = done(
      placeOnFloorAt(s, "wall-cabinet@3", [-1, 0, -1.5], 0, {
        origin: [-1, 1.84, 0],
        direction: [0, 0, -1],
      }),
    );
    s = done(
      placeOnFloorAt(s, "wall-cabinet@3", [-1.5, 0, -1], 0, {
        origin: [0, 1.84, -1],
        direction: [-1, 0, 0],
      }),
    );
    const row = rowOfPart(s.editor.model, "k1") as string;
    for (const id of ["k2", "k3"])
      expect(rowOfPart(s.editor.model, id)).toBe(row);
    return { s, row };
  }

  it("lands a wall row turning a corner in another corner, turned", () => {
    let { s, row } = wallL();
    const k2 = at(s, "k2");
    s = done(shift(s, row, [2.64, 0, 0]));
    // Up the w1/w3 corner at the same height, its stretch on w1 now on w3.
    expect(at(s, "k1")[0]).toBeGreaterThan(1);
    expect(at(s, "k1")[1]).toBe(1.45);
    expect(at(s, "k3")[2]).toBeCloseTo(k2[2] as number, 6);
    for (const id of ["k2", "k3"])
      expect(rowOfPart(s.editor.model, id)).toBe(
        rowOfPart(s.editor.model, "k1"),
      );
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("raises a wall row turning a corner up its corner as a whole", () => {
    let { s, row } = wallL();
    s = done(shift(s, row, [0, 0.1, 0]));
    for (const id of ["k1", "k2", "k3"]) expect(at(s, id)[1]).toBe(1.55);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("raises the whole wall row with any part of it raised alone, as by its arrow key", () => {
    // It hangs up its corner's edge, a line, not a wall's surface; raised straight up, it
    // still takes its row along (after review, 20 Dec 2026).
    let { s } = wallL();
    s = done(transform(s, "k1", { by: [0, 0.1, 0] }));
    for (const id of ["k1", "k2", "k3"]) expect(at(s, id)[1]).toBe(1.55);
    expect(incomplete(s.editor.model)).toEqual([]);
    // So does a wall cabinet of it, on a wall's surface.
    s = done(transform(s, "k2", { by: [0, 0.1, 0] }));
    for (const id of ["k1", "k2", "k3"]) expect(at(s, id)[1]).toBe(1.65);
  });

  it("refuses every part of an L moved together, but as its row", () => {
    let s = done(placeOnFloorAt(twoCorners(), "corner-cabinet@1", [-1, 0, -1]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-0.5, 0, -1.5]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-1.5, 0, -0.5]));
    for (const first of ["k1", "k2"]) {
      const ids = [first, ...["k1", "k2", "k3"].filter((id) => id !== first)];
      const moved = transform(s, ids, { by: [0.3, 0, 0] });
      expect(moved.ok).toBe(false);
      if (!moved.ok)
        expect(moved.violations.map((v) => v.code)).toEqual([
          "row-turns-a-corner",
        ]);
    }
  });

  it("refuses a U row moved as a whole", () => {
    let s = done(placeOnFloorAt(twoCorners(), "corner-cabinet@1", [-1, 0, -1]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [-0.5, 0, -1.5]));
    s = done(placeOnFloorAt(s, "base-cabinet@4", [0.3, 0, -1.5]));
    s = done(placeOnFloorAt(s, "corner-cabinet@1", [1.2, 0, -1.5]));
    expect(rowOfPart(s.editor.model, "k4")).toBe(
      rowOfPart(s.editor.model, "k1"),
    );
    const row = rowOfPart(s.editor.model, "k1") as string;
    const moved = shift(s, row, [0, 0, 1]);
    expect(moved.ok).toBe(false);
    if (!moved.ok) expect(moved.violations[0]?.code).toBe("row-turns-twice");
  });
});
