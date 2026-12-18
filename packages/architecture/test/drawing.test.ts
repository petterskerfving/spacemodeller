import {
  type ActionResult,
  type Session,
  startSession,
  transform,
  undo,
} from "@space-model/authoring";
import { describe, expect, it } from "vitest";
import {
  addOpening,
  addSpace,
  addWall,
  architectureCatalog,
  architectureModule,
  type Corner,
  cornerOf,
  type FloorPoint,
  facingOf,
  PLANE,
  planeFacing,
  reportSpace,
} from "../src/index.js";

/** Moves `wall` `by` metres the way it faces, by the transform intent. */
const pushWall = (s: Session, wall: string, by: number) => {
  const f = planeFacing(s.editor.model, wall) ?? [0, 0, 0];
  return transform(s, wall, { by: [f[0] * by, f[1] * by, f[2] * by] });
};

function done(result: ActionResult): Session {
  if (!result.ok) {
    throw new Error(result.violations.map((v) => v.message).join("; "));
  }
  return result.session;
}

/** Draws walls through the points in turn, as the web view does click by click. */
function draw(points: readonly FloorPoint[], close = false): Session {
  let s = startSession(architectureCatalog, [], {
    actor: "test",
    modules: [architectureModule],
  });
  s = done(addSpace(s, { id: "r" }));
  const walls: string[] = [];
  const ring = close ? [...points, points[0] as FloorPoint] : points;
  for (let i = 1; i < ring.length; i++) {
    const from = ring[i - 1] as FloorPoint;
    const to = ring[i] as FloorPoint;
    const facing = facingOf(from, to) as FloorPoint;
    const id = `w${i}`;
    const before = ring[i - 2];
    const last = close && i === ring.length - 1;
    s = done(
      addWall(s, {
        space: "r",
        id,
        through: from,
        facing,
        ...(before && walls.length > 0
          ? {
              meets: walls[walls.length - 1],
              corner: cornerOf(before, from, to) as Corner,
            }
          : {}),
        ...(last
          ? {
              closes: walls[0],
              closingCorner: cornerOf(
                from,
                to,
                ring[1] as FloorPoint,
              ) as Corner,
            }
          : {}),
      }),
    );
    walls.push(id);
  }
  return s;
}

describe("drawing walls", () => {
  it("faces a wall to the left of the way it is drawn, seen from above", () => {
    expect(facingOf([0, 2], [0, 0])).toEqual([-1, 0]);
    expect(facingOf([0, 0], [2, 0])).toEqual([0, -1]);
    expect(facingOf([0, 0], [0.001, 0])).toBeUndefined();
  });

  it("tells a convex corner from a concave one by the turn", () => {
    // On a plan z grows downwards: [0, 0] to [2, 0] to [2, -2] turns left, up the plan.
    expect(cornerOf([0, 0], [2, 0], [2, -2])).toBe("convex");
    expect(cornerOf([0, 2], [0, 0], [2, 0])).toBe("concave");
    expect(cornerOf([0, 0], [1, 0], [2, 0])).toBeUndefined();
    expect(cornerOf([0, 0], [1, 0], [0, 0])).toBeUndefined();
  });

  it("draws a closed room counter-clockwise, all corners convex", () => {
    const s = draw(
      [
        [0, 0],
        [4, 0],
        [4, -3],
        [0, -3],
      ],
      true,
    );
    const report = reportSpace(s.editor.model, "r");
    expect(report.status).toBe("closed");
    expect(report.mismatches).toEqual([]);
    expect(report.walls.map((w) => w.length).sort()).toEqual([3, 3, 4, 4]);
  });

  it("leaves a room drawn without closing it open", () => {
    const s = draw([
      [0, 2],
      [0, 0],
      [2, 0],
    ]);
    const report = reportSpace(s.editor.model, "r");
    expect(report.status).toBe("open");
    expect(report.walls).toHaveLength(2);
  });

  it("refuses to close a wall on the wall it meets", () => {
    let s = draw([
      [0, 2],
      [0, 0],
    ]);
    const result = addWall(s, {
      space: "r",
      id: "w2",
      through: [0, 0],
      facing: [0, 1],
      meets: "w1",
      closes: "w1",
    });
    expect(result.ok).toBe(false);
    s = done(
      addWall(s, {
        space: "r",
        id: "w2",
        through: [0, 0],
        facing: [0, 1],
        meets: "w1",
      }),
    );
    expect(reportSpace(s.editor.model, "r").walls).toHaveLength(2);
  });
});

describe("moving a wall", () => {
  const room = () =>
    draw(
      [
        [0, 0],
        [4, 0],
        [4, -3],
        [0, -3],
      ],
      true,
    );

  it("moves it along its facing, stretching the walls it meets, in one step", () => {
    // Counter-clockwise on a plan: w2 is x = 4, facing -x, into the room.
    let s = room();
    const before = reportSpace(s.editor.model, "r");
    expect(before.status).toBe("closed");
    s = done(pushWall(s, "w2", -1));
    const report = reportSpace(s.editor.model, "r");
    const length = (w: string) =>
      report.walls.find((r) => r.wall === w)?.length;
    expect(length("w1")).toBeCloseTo(5, 9);
    expect(length("w3")).toBeCloseTo(5, 9);
    expect(length("w2")).toBeCloseTo(3, 9);
    expect(report.status).toBe("closed");
    s = undo(s);
    expect(
      reportSpace(s.editor.model, "r").walls.find((r) => r.wall === "w1")
        ?.length,
    ).toBeCloseTo(4, 9);
  });

  it("moves walls selected together, each along its own facing, and refuses a wall with a part", () => {
    const s = room();
    // w1 and w3 face each other: a move along w1's facing takes w1 in and w3 out.
    const f = planeFacing(s.editor.model, "w1") ?? [0, 0, 0];
    const both = done(
      transform(s, ["w1", "w3"], { by: [f[0] * 0.5, 0, f[2] * 0.5] }),
    );
    const length = (w: string) =>
      reportSpace(both.editor.model, "r").walls.find((r) => r.wall === w)
        ?.length;
    expect(length("w2")).toBeCloseTo(3, 9);
    expect(both.steps.at(-1)?.label).toBe("Move w1, w3");
    // A door moves by the landing, a wall by its plane: not together.
    const door = done(
      addOpening(s, {
        wall: "w1",
        id: "d1",
        along: -2,
        kind: { door: "door@2" },
      }),
    );
    const apart = transform(door, ["w1", "d1"], { by: [0, 0, 0.5] });
    expect(apart.ok ? [] : apart.violations.map((v) => v.code)).toEqual([
      "apart-from-selection",
    ]);
  });

  it("refuses a turn, a distance not finite, and a move with no part along its facing", () => {
    const s = room();
    const codes = (r: ReturnType<typeof transform>) =>
      r.ok ? [] : r.violations.map((v) => v.code);
    expect(codes(transform(s, "w1", { turn: 0.3 }))).toEqual(["not-turnable"]);
    expect(codes(pushWall(s, "w1", Number.NaN))).toEqual(["invalid-distance"]);
    // w1 runs along x: a move along x is across its facing, so no move.
    expect(codes(transform(s, "w1", { by: [1, 0, 0] }))).toEqual(["in-place"]);
    // Asked to move a little across it too, it moves only along its facing.
    const f = planeFacing(s.editor.model, "w1") ?? [0, 0, 0];
    const across = done(transform(s, "w1", { by: [0.4, 0, f[2] * 0.25] }));
    const offset = (m: Session) =>
      (
        m.editor.model.entities.get("w1")?.components.ext?.[PLANE] as
          | { offset: number }
          | undefined
      )?.offset ?? Number.NaN;
    expect(offset(across) - offset(s)).toBeCloseTo(0.25, 9);
    const moved = done(pushWall(s, "w1", 0.25));
    const plane = moved.editor.model.entities.get("w1")?.components.ext?.[
      PLANE
    ] as {
      offset: number;
    };
    const was = s.editor.model.entities.get("w1")?.components.ext?.[PLANE] as {
      offset: number;
    };
    expect(plane.offset - was.offset).toBeCloseTo(0.25, 9);
  });
});
