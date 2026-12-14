import {
  type ActionResult,
  type Session,
  startSession,
} from "@space-model/authoring";
import type { Vec3 } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  addPlane,
  addSpace,
  addWall,
  architectureCatalog,
  architectureModule,
  crosses,
  joinPlanes,
  spaceView,
} from "../src/index.js";

const reach = { past: 2, lone: 3 };

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

function space(): Session {
  const s = startSession(architectureCatalog, [], {
    actor: "test",
    modules: [architectureModule],
  });
  return done(addSpace(s, { id: "living" }));
}

/** w1 is x = 0 facing +x, w2 is z = 0 facing +z, meeting at the origin. */
function corner(): Session {
  let s = done(
    addWall(space(), {
      space: "living",
      id: "w1",
      through: [0, 0],
      facing: [1, 0],
    }),
  );
  s = done(
    addWall(s, {
      space: "living",
      id: "w2",
      through: [0, 0],
      facing: [0, 1],
      meets: "w1",
    }),
  );
  return s;
}

/** A 4 m by 3 m room. */
function room(): Session {
  let s = corner();
  s = done(
    addWall(s, {
      space: "living",
      id: "w3",
      through: [4, 0],
      facing: [-1, 0],
      meets: "w2",
    }),
  );
  s = done(
    addWall(s, {
      space: "living",
      id: "w4",
      through: [0, 3],
      facing: [0, -1],
      meets: "w3",
    }),
  );
  return done(
    joinPlanes(s, { space: "living", planes: ["w4", "w1"], corner: "convex" }),
  );
}

const round = (v: Vec3) => v.map((x) => Math.round(x * 1e9) / 1e9 + 0);

/** Twice the area seen from above, positive when counter-clockwise. */
function area(points: readonly Vec3[]): number {
  let sum = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length] as Vec3;
    sum += p[2] * q[0] - p[0] * q[2];
  });
  return sum;
}

describe("what to draw for a space", () => {
  it("is a square of floor around the origin when there are no walls", () => {
    const view = spaceView(space().editor.model, "living", reach);
    expect(view.walls).toEqual([]);
    expect(view.floors).toHaveLength(1);
    const floor = view.floors[0];
    expect(floor?.open).toBe(true);
    expect(floor?.points.map(round)).toHaveLength(4);
    expect(area(floor?.points ?? [])).toBeCloseTo(2 * 36, 9);
  });

  it("runs a lone wall the lone reach each way, open at both ends", () => {
    const s = done(
      addWall(space(), {
        space: "living",
        id: "w2",
        through: [0, 0],
        facing: [0, 1],
      }),
    );
    const [wall] = spaceView(s.editor.model, "living", reach).walls;
    expect(round(wall?.from as Vec3)).toEqual([-3, 0, 0]);
    expect(round(wall?.to as Vec3)).toEqual([3, 0, 0]);
    expect([wall?.openFrom, wall?.openTo]).toEqual([true, true]);
    expect(round(wall?.up as Vec3)).toEqual([0, 1, 0]);
  });

  it("stops each wall of a corner there, reaching on the other way", () => {
    const view = spaceView(corner().editor.model, "living", reach);
    const w1 = view.walls.find((w) => w.wall === "w1");
    const w2 = view.walls.find((w) => w.wall === "w2");
    expect([round(w1?.from as Vec3), round(w1?.to as Vec3)]).toEqual([
      [0, 0, 2],
      [0, 0, 0],
    ]);
    expect([w1?.openFrom, w1?.openTo]).toEqual([true, false]);
    expect([round(w2?.from as Vec3), round(w2?.to as Vec3)]).toEqual([
      [0, 0, 0],
      [2, 0, 0],
    ]);
    expect([w2?.openFrom, w2?.openTo]).toEqual([false, true]);
    const [floor] = view.floors;
    expect(floor?.open).toBe(true);
    expect(area(floor?.points ?? [])).toBeCloseTo(2 * 4, 9);
  });

  it("outlines a closed room's floor with its corners, counter-clockwise from above", () => {
    const view = spaceView(room().editor.model, "living", reach);
    expect(view.walls.every((w) => !w.openFrom && !w.openTo)).toBe(true);
    const [floor] = view.floors;
    expect(floor?.open).toBe(false);
    expect(floor?.points.map(round)).toHaveLength(4);
    expect(new Set(floor?.points.map((p) => JSON.stringify(round(p))))).toEqual(
      new Set(
        ["[0,0,0]", "[4,0,0]", "[4,0,3]", "[0,0,3]"].map((p) =>
          JSON.stringify(JSON.parse(p)),
        ),
      ),
    );
    expect(area(floor?.points ?? [])).toBeCloseTo(2 * 12, 9);
  });

  it("outlines a closed room's floor once, even with another wall on it", () => {
    // A lone partition across the room, joined to the floor but to no wall.
    const s = done(
      addWall(room(), {
        space: "living",
        id: "w5",
        through: [2, 0],
        facing: [1, 0],
      }),
    );
    const view = spaceView(s.editor.model, "living", reach);
    expect(view.walls.some((w) => w.wall === "w5")).toBe(true);
    expect(view.floors).toHaveLength(1);
    const [floor] = view.floors;
    expect(floor?.open).toBe(false);
    expect(area(floor?.points ?? [])).toBeCloseTo(2 * 12, 9);
  });

  it("outlines an L-shaped room, with its inside corner", () => {
    // A 4 by 4 square without its 2 by 2 quarter at x > 2, z > 2.
    let s = space();
    const walls: [string, [number, number], [number, number]][] = [
      ["a", [0, 0], [0, 1]],
      ["b", [4, 0], [-1, 0]],
      ["c", [0, 2], [0, -1]],
      ["d", [2, 0], [-1, 0]],
      ["e", [0, 4], [0, -1]],
      ["f", [0, 0], [1, 0]],
    ];
    for (const [id, through, facing] of walls) {
      s = done(addWall(s, { space: "living", id, through, facing }));
    }
    const corners: [string, string, "convex" | "concave"][] = [
      ["a", "b", "convex"],
      ["b", "c", "convex"],
      ["c", "d", "concave"],
      ["d", "e", "convex"],
      ["e", "f", "convex"],
      ["f", "a", "convex"],
    ];
    for (const [p, q, corner] of corners) {
      s = done(joinPlanes(s, { space: "living", planes: [p, q], corner }));
    }
    const view = spaceView(s.editor.model, "living", reach);
    const [floor] = view.floors;
    expect(floor?.open).toBe(false);
    expect(floor?.points).toHaveLength(6);
    expect(area(floor?.points ?? [])).toBeCloseTo(2 * 12, 9);
  });

  it("gives a leaning wall's up vector in its plane", () => {
    let s = space();
    s = done(
      addPlane(s, {
        space: "living",
        id: "slope",
        normal: [0, 1, 1],
        offset: 0,
        role: "wall",
      }),
    );
    s = done(
      joinPlanes(s, {
        space: "living",
        planes: ["slope", "living-floor"],
        corner: "convex",
      }),
    );
    const [wall] = spaceView(s.editor.model, "living", reach).walls;
    const h = Math.SQRT1_2;
    expect(round(wall?.up as Vec3)).toEqual(round([0, h, -h]));
  });
});

describe("an open floor", () => {
  it("is closed straight across a narrow U, never crossing itself", () => {
    // A corridor 1 m wide, open at z > 0: walls x = 0, z = 0 and x = 1.
    let s = space();
    s = done(
      addWall(s, { space: "living", id: "a", through: [0, 0], facing: [1, 0] }),
    );
    s = done(
      addWall(s, {
        space: "living",
        id: "b",
        through: [0, 0],
        facing: [0, 1],
        meets: "a",
      }),
    );
    s = done(
      addWall(s, {
        space: "living",
        id: "c",
        through: [1, 0],
        facing: [-1, 0],
        meets: "b",
      }),
    );
    const [floor] = spaceView(s.editor.model, "living", reach).floors;
    expect(floor?.open).toBe(true);
    expect(crosses(floor?.points ?? [], [0, 1, 0])).toBe(false);
    expect(floor?.points).toHaveLength(4);
    expect(area(floor?.points ?? [])).toBeCloseTo(2 * 2, 9);
  });

  it("is stepped in where it can be, as in a wide U", () => {
    let s = space();
    s = done(
      addWall(s, { space: "living", id: "a", through: [0, 0], facing: [1, 0] }),
    );
    s = done(
      addWall(s, {
        space: "living",
        id: "b",
        through: [0, 0],
        facing: [0, 1],
        meets: "a",
      }),
    );
    s = done(
      addWall(s, {
        space: "living",
        id: "c",
        through: [4, 0],
        facing: [-1, 0],
        meets: "b",
      }),
    );
    const [floor] = spaceView(s.editor.model, "living", reach).floors;
    expect(floor?.points).toHaveLength(5);
    expect(crosses(floor?.points ?? [], [0, 1, 0])).toBe(false);
  });
});
