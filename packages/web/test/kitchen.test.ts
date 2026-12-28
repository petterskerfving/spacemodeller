import {
  type ActionResult,
  checkFindings,
  hostOf,
  type RemoveResult,
  remove,
  type Session,
  startSession,
  undo,
} from "@space-model/authoring";
import {
  incomplete,
  parentOf,
  rowOfPart,
  type Vec3,
  worldTransform,
} from "@space-model/core";
import { kitchenCatalog } from "@space-model/kitchen";
import {
  addSpace,
  addWall,
  domainModules,
  joinPlanes,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import {
  adviceIn,
  describeFinding,
  dragAxis,
  heldStatus,
  isFreeRun,
  isRunPart,
  movesOnFloor,
  placeOnFloorAt,
  pushWall,
  rotate,
  rowPartsInOrder,
  rowToChoose,
  runOf,
  shift,
} from "../src/session.js";

function done(result: ActionResult | RemoveResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** A room whose wall w1 is z = -2, facing +z: its junction runs along +x. */
function kitchen(): Session {
  let n = 0;
  let s = startSession(kitchenCatalog, [], {
    actor: "test",
    modules: domainModules,
    newId: () => `k${++n}`,
  });
  s = done(addSpace(s, { id: "room" }));
  return done(
    addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
  );
}

const x = (s: Session, id: string) =>
  Number(worldTransform(s.editor.model, id).position[0].toFixed(6));

/** A closed room: w1 is z = -2 from x = -2 to 1, w3 is x = 1 facing -x. */
function closed(): Session {
  let s = kitchen();
  s = done(
    addWall(s, {
      space: "room",
      id: "w2",
      through: [-2, 0],
      facing: [1, 0],
      meets: "w1",
    }),
  );
  s = done(
    addWall(s, {
      space: "room",
      id: "w3",
      through: [1, 0],
      facing: [-1, 0],
      meets: "w1",
    }),
  );
  s = done(
    addWall(s, {
      space: "room",
      id: "w4",
      through: [0, 1],
      facing: [0, -1],
      meets: "w3",
    }),
  );
  s = done(
    joinPlanes(s, {
      space: "room",
      planes: ["w4", "w2"],
      corner: "convex",
    }),
  );
  return s;
}

describe("kitchen sections in the web view", () => {
  it("are placed against the nearest wall, not where the pointer is", () => {
    const s = done(placeOnFloorAt(kitchen(), "stove@1", [1, 0, -1]));
    const at = worldTransform(s.editor.model, "k1");
    expect(at.position[0]).toBeCloseTo(1, 6);
    expect(at.position[2]).toBeCloseTo(-1.55, 6);
    expect(isRunPart(s.editor.model, "k1")).toBe(true);
  });

  it("go to the nearest wall however far, as a moved one does", () => {
    // Placing is creating, then landing (decided with the owner 17 Dec 2026): 3 m out
    // into the room it goes back to w1, where it used to be refused.
    const s = done(placeOnFloorAt(kitchen(), "stove@1", [1, 0, 3]));
    expect(worldTransform(s.editor.model, "k1").position).toEqual([
      1,
      0,
      expect.closeTo(-1.55, 9),
    ]);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("are chosen as their row entity by a second click, dragged as its first part", () => {
    let s = done(placeOnFloorAt(kitchen(), "base-cabinet@1", [0, 0, -1.5]));
    s = done(placeOnFloorAt(s, "sink-cabinet@1", [0.9, 0, -1.5]));
    const model = s.editor.model;
    const row = rowToChoose(model, "k2");
    expect(row).toBe(rowOfPart(model, "k2"));
    expect(rowPartsInOrder(model, row as string)).toEqual(["k1", "k2"]);
    expect(dragAxis(model, row as string)).toEqual(dragAxis(model, "k1"));
    // The row moves as one, by its parts' backs.
    const moved = done(shift(s, row as string, [0.5, 0, 0]));
    for (const id of ["k1", "k2"])
      expect(x(moved, id)).toBeCloseTo(x(s, id) + 0.5, 6);
    // A lone part has no row to choose.
    const one = done(placeOnFloorAt(kitchen(), "base-cabinet@1", [0, 0, -1.5]));
    expect(rowToChoose(one.editor.model, "k1")).toBeUndefined();
  });

  it("drag along the floor, one alone or the whole row, along the wall only", () => {
    let s = done(placeOnFloorAt(kitchen(), "base-cabinet@1", [0, 0, -1.5]));
    s = done(placeOnFloorAt(s, "sink-cabinet@1", [0.9, 0, -1.5]));
    s = done(placeOnFloorAt(s, "stove@1", [1.7, 0, -1.5]));
    const model = s.editor.model;
    expect(runOf(model, "k1")).toEqual(["k1", "k2", "k3"]);
    expect(movesOnFloor(model, "k2")).toBe(true);
    expect(dragAxis(model, "k2")).toEqual({ along: "floor", step: 0.01 });

    // The whole row moves 0.5 m along the wall; the 1 m into the room is left out.
    const row = done(shift(s, "k2", [0.5, 0, 1], true));
    expect(["k1", "k2", "k3"].map((id) => x(row, id))).toEqual([
      0.5, 1.36, 2.22,
    ]);

    // The end part leaves its row.
    const alone = done(shift(s, "k3", [2, 0, 0]));
    expect(runOf(alone.editor.model, "k1")).toEqual(["k1", "k2"]);
    expect(x(alone, "k3")).toBe(3.72);

    // The middle one, dragged past the stove's middle, swaps with it; a little way, it
    // keeps its place.
    const swapped = done(shift(s, "k2", [0.9, 0, 0]));
    expect(runOf(swapped.editor.model, "k1")).toEqual(["k1", "k3", "k2"]);
    expect(["k1", "k3", "k2"].map((id) => x(swapped, id))).toEqual([
      0, 0.86, 1.72,
    ]);
    const kept = shift(s, "k2", [0.3, 0, 0]);
    expect(kept.ok ? [] : kept.violations.map((v) => v.code)).toEqual([
      "in-place",
    ]);

    // Dragged clear of the row, it leaves and the row closes up behind it.
    const out = done(shift(s, "k2", [3, 0, 0]));
    expect(runOf(out.editor.model, "k1")).toEqual(["k1", "k3"]);
    expect(x(out, "k3")).toBe(0.86);
    expect(x(out, "k2")).toBe(3.86);
  });

  it("turn round a corner onto the wall they are dragged nearer to", () => {
    // w1 is z = -2 facing +z; w2 is x = -2 facing +x, meeting it at (-2, -2).
    let s = kitchen();
    s = done(
      addWall(s, {
        space: "room",
        id: "w2",
        through: [-2, 0],
        facing: [1, 0],
        meets: "w1",
      }),
    );
    s = done(placeOnFloorAt(s, "stove@1", [0, 0, -1.5]));
    // Its middle is at (0, -1.55); dragged to (-1.5, -0.5), nearer to w2.
    const turned = done(shift(s, "k1", [-1.5, 0, 1.05]));
    const at = worldTransform(turned.editor.model, "k1");
    expect(at.position[0]).toBeCloseTo(-1.55, 6);
    expect(at.position[2]).toBeCloseTo(-0.5, 6);
    expect(at.yaw).toBeCloseTo(Math.PI / 2, 6);
  });

  it("join a row round the corner, stopping clear of the corner section's front", () => {
    let s = kitchen();
    s = done(
      addWall(s, {
        space: "room",
        id: "w2",
        through: [-2, 0],
        facing: [1, 0],
        meets: "w1",
      }),
    );
    // k1 stands in the corner on w2, facing +x; k2 on w1 stops against k1's front.
    s = done(placeOnFloorAt(s, "base-cabinet@1", [-1.7, 0, -1.5]));
    s = done(placeOnFloorAt(s, "base-cabinet@1", [-1, 0, -1.7]));
    expect(x(s, "k2")).toBeCloseTo(-0.67, 6);
    // Dragged near w2, k2 turns onto it and joins k1's row there.
    const at = worldTransform(s.editor.model, "k2").position;
    s = done(shift(s, "k2", [-1.6 - at[0], 0, -0.4 - at[2]]));
    expect(runOf(s.editor.model, "k1")).toEqual(["k2", "k1"]);
    const k2 = worldTransform(s.editor.model, "k2");
    expect(k2.position[0]).toBeCloseTo(-1.55, 6);
    expect(k2.position[2]).toBeCloseTo(-0.64, 6);
    expect(k2.yaw).toBeCloseTo(Math.PI / 2, 6);
  });

  it("stop at the end of their wall, and are refused where a row has no room", () => {
    // A closed room 3 m wide along w1 (z = -2, from x = -2 to 1).
    let s = closed();
    s = done(placeOnFloorAt(s, "base-cabinet@1", [-1, 0, -1.5]));
    // Dragged towards the corner close along w1, it stops with its right side at the
    // corner, x = 1.
    const stopped = done(shift(s, "k1", [1.7, 0, -0.3]));
    expect(x(stopped, "k1")).toBeCloseTo(0.57, 6);
    expect(worldTransform(stopped.editor.model, "k1").yaw ?? 0).toBeCloseTo(
      0,
      6,
    );
    // Dragged on past the corner it is nearer w3, and turns onto it.
    const turned = done(shift(s, "k1", [3, 0, 0]));
    expect(worldTransform(turned.editor.model, "k1").yaw).toBeCloseTo(
      -Math.PI / 2,
      6,
    );
    // Three in a row from near the left corner leave 0.35 m: a fourth in the middle has no room.
    let row = done(placeOnFloorAt(closed(), "base-cabinet@1", [-1.5, 0, -1.9]));
    row = done(placeOnFloorAt(row, "base-cabinet@1", [-0.7, 0, -1.9]));
    row = done(placeOnFloorAt(row, "base-cabinet@1", [0.2, 0, -1.9]));
    const [first] = [...row.editor.model.entities]
      .filter(([, e]) => e.components.instanceOf === "base-cabinet@1")
      .map(([id]) => id);
    expect(runOf(row.editor.model, first as string)).toHaveLength(3);
    expect(x(row, first as string)).toBeCloseTo(-1.5, 6);
    // A fourth in the middle has no room on w1, so it goes round the corner onto w2,
    // the nearest place with room, as a moved one does (since the place intent).
    const fourth = done(placeOnFloorAt(row, "base-cabinet@1", [-0.9, 0, -1.9]));
    const k4 = worldTransform(fourth.editor.model, "k4");
    expect(k4.position[0]).toBeCloseTo(-1.55, 6);
    expect(k4.yaw).toBeCloseTo(Math.PI / 2, 6);
    expect(runOf(fourth.editor.model, first as string)).toHaveLength(3);
  });

  it("follow the end of a wall that gets shorter, and refuse it where they no longer fit", () => {
    // A row of two flush with the right corner (x = 1), and one alone further left.
    // Placed at x = 0.8 it stops at the corner.
    let s = done(placeOnFloorAt(closed(), "base-cabinet@1", [0.8, 0, -1.95]));
    s = done(placeOnFloorAt(s, "base-cabinet@1", [-0.4, 0, -1.9]));
    s = done(placeOnFloorAt(s, "stove@1", [-1.5, 0, -1.9]));
    const ids = [...s.editor.model.entities]
      .filter(([, e]) => e.components.instanceOf !== undefined)
      .map(([id]) => id)
      .filter((id) => isRunPart(s.editor.model, id));
    const [a, b, stove] = ids as [string, string, string];
    expect(runOf(s.editor.model, a)).toEqual([b, a]);
    expect(x(s, a)).toBeCloseTo(0.57, 6);
    expect(x(s, stove)).toBeCloseTo(-1.5, 6);
    // w3 moves 0.4 m in: the row follows its end, and pushes the stove along by 5 cm.
    const shorter = done(pushWall(s, "w3", 0.4));
    expect(x(shorter, a)).toBeCloseTo(0.17, 6);
    expect(x(shorter, b)).toBeCloseTo(-0.69, 6);
    expect(x(shorter, stove)).toBeCloseTo(-1.55, 6);
    // One step: undone, all three are back.
    const back = undo(shorter);
    expect(x(back, a)).toBeCloseTo(0.57, 6);
    expect(x(back, stove)).toBeCloseTo(-1.5, 6);
    // 3 x 0.86 = 2.58 m no longer fits in 2.55 m: the wall does not move.
    const refused = pushWall(s, "w3", 0.45);
    expect(refused.ok).toBe(false);
  });

  it("put a section going in between two at the seam nearest its middle, and at a row's end", () => {
    const cabinets = (t: Session) =>
      [...t.editor.model.entities]
        .filter(([, e]) => e.components.instanceOf !== undefined)
        .map(([id]) => id)
        .filter((id) => isRunPart(t.editor.model, id));
    // A row of three along w1, 0.86 m each: seams at x -1.43, -0.57, 0.29 and 1.15.
    let s = done(placeOnFloorAt(kitchen(), "base-cabinet@1", [-1, 0, -1.9]));
    s = done(placeOnFloorAt(s, "base-cabinet@1", [-0.1, 0, -1.9]));
    s = done(placeOnFloorAt(s, "base-cabinet@1", [0.75, 0, -1.9]));
    const [a, b, c] = cabinets(s) as [string, string, string];
    expect(runOf(s.editor.model, a)).toEqual([a, b, c]);
    expect(x(s, b)).toBeCloseTo(-0.14, 6);
    // Placed with its middle nearest the seam between the first two, it goes in there
    // and the two after it yield; it is shown where it lands, in the gap they open.
    const placed = done(placeOnFloorAt(s, "stove@1", [-0.45, 0, -1.9]));
    const stove = cabinets(placed).find(
      (id) => !s.editor.model.entities.has(id),
    );
    expect(runOf(placed.editor.model, a)).toEqual([a, stove, b, c]);
    expect(x(placed, stove as string)).toBeCloseTo(-0.14, 6);
    expect(x(placed, b)).toBeCloseTo(0.72, 6);
    // Nearest the row's far end it goes on the end.
    const atEnd = done(placeOnFloorAt(s, "stove@1", [1.0, 0, -1.9]));
    const last = cabinets(atEnd).find((id) => !s.editor.model.entities.has(id));
    expect(runOf(atEnd.editor.model, a).at(-1)).toBe(last);
    // Dragged in from further along the wall, the same: it goes in where b stood.
    const loose = done(placeOnFloorAt(s, "stove@1", [-3, 0, -1.9]));
    const d = cabinets(loose).find(
      (id) => !s.editor.model.entities.has(id),
    ) as string;
    const dragged = done(shift(loose, d, [x(s, b) - x(loose, d) + 0.05, 0, 0]));
    expect(runOf(dragged.editor.model, a)).toEqual([a, b, d, c]);
    expect(x(dragged, d)).toBeCloseTo(x(dragged, b) + 0.86, 6);
  });

  it("make room on the side that has it when a section goes in", () => {
    const ids = (t: Session) =>
      [...t.editor.model.entities]
        .filter(([, e]) => e.components.instanceOf !== undefined)
        .map(([id]) => id)
        .filter((id) => isRunPart(t.editor.model, id));
    // A row of two, and a loose cabinet just clear of its far end (a 38 cm gap).
    let s = done(placeOnFloorAt(kitchen(), "base-cabinet@1", [-1, 0, -1.9]));
    s = done(placeOnFloorAt(s, "base-cabinet@1", [-0.1, 0, -1.9]));
    s = done(placeOnFloorAt(s, "base-cabinet@1", [1.1, 0, -1.9]));
    const [a, b, loose] = ids(s) as [string, string, string];
    expect(runOf(s.editor.model, a)).toEqual([a, b]);
    expect(runOf(s.editor.model, loose)).toEqual([loose]);
    // A stove on the seam between them: the far side has no room, so the first yields.
    const placed = done(placeOnFloorAt(s, "stove@1", [-0.55, 0, -1.9]));
    const stove = ids(placed).find((id) => !s.editor.model.entities.has(id));
    expect(runOf(placed.editor.model, a)).toEqual([a, stove, b]);
    expect(x(placed, a)).toBeCloseTo(-1.86, 6);
    expect(x(placed, b)).toBeCloseTo(-0.14, 6);
    expect(x(placed, loose)).toBeCloseTo(1.1, 6);
  });
});

// The newest base section: older ones have no bottom, so on the floor they stand in no row
// and only mate side by side (the owner, 20 Dec 2026, the eighth slice of "Rows are
// entities").
const CABINET = "base-cabinet@4";

describe("kitchen sections with no room", () => {
  function empty(): Session {
    let n = 0;
    return startSession(kitchenCatalog, [], {
      actor: "test",
      modules: domainModules,
      newId: () => `k${++n}`,
    });
  }
  const at = (s: Session, id: string) => worldTransform(s.editor.model, id);

  it("stand on the floor where they are put, line up, and are not incomplete", () => {
    let s = done(placeOnFloorAt(empty(), CABINET, [0, 0, 0]));
    // The next, put just beyond the first's right side, snaps flush against it.
    s = done(placeOnFloorAt(s, CABINET, [1, 0, 0.1]));
    expect(isFreeRun(s.editor.model, "k1")).toBe(true);
    expect(runOf(s.editor.model, "k1")).toEqual(["k1", "k2"]);
    expect(at(s, "k2").position[0]).toBeCloseTo(0.86, 6);
    expect(at(s, "k2").position[2]).toBeCloseTo(0, 6);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("join a row when put within half their depth of its line, front to back", () => {
    const first = done(placeOnFloorAt(empty(), CABINET, [0, 0, 0]));
    // 45 cm in front of the row's line: it joins, lined up with it.
    const joined = done(placeOnFloorAt(first, CABINET, [0.9, 0, 0.45]));
    expect(runOf(joined.editor.model, "k1")).toEqual(["k1", "k2"]);
    expect(at(joined, "k2").position[2]).toBeCloseTo(0, 6);
    // 50 cm off, it stands on its own.
    const apart = done(placeOnFloorAt(first, CABINET, [0.9, 0, -0.5]));
    expect(runOf(apart.editor.model, "k1")).toEqual(["k1"]);
  });

  it("join a row they are dropped overlapping, however far off its line", () => {
    let row = done(placeOnFloorAt(empty(), CABINET, [0, 0, 0]));
    row = done(placeOnFloorAt(row, CABINET, [0.86, 0, 0]));
    // 60 cm in front of the line, overlapping the right end by 20 cm: it joins there.
    const onEnd = done(placeOnFloorAt(row, CABINET, [1.52, 0, 0.6]));
    expect(runOf(onEnd.editor.model, "k1")).toEqual(["k1", "k2", "k3"]);
    expect(at(onEnd, "k3").position[0]).toBeCloseTo(1.72, 6);
    expect(at(onEnd, "k3").position[2]).toBeCloseTo(0, 6);
    // 60 cm behind it, over the seam between the two: it goes in there.
    const between = done(placeOnFloorAt(row, CABINET, [0.4, 0, -0.6]));
    expect(runOf(between.editor.model, "k1")).toEqual(["k1", "k4", "k2"]);
    // Clear of the row, 60 cm off, it still stands on its own.
    const clear = done(placeOnFloorAt(row, CABINET, [2.2, 0, 0.6]));
    expect(runOf(clear.editor.model, "k1")).toEqual(["k1", "k2"]);
  });

  it("close up behind a middle section dragged out of the row", () => {
    let s = done(placeOnFloorAt(empty(), CABINET, [0, 0, 0]));
    s = done(placeOnFloorAt(s, CABINET, [0.86, 0, 0]));
    s = done(placeOnFloorAt(s, CABINET, [1.72, 0, 0]));
    expect(runOf(s.editor.model, "k1")).toEqual(["k1", "k2", "k3"]);
    // What a drag shows before the drop: the middle one 1.5 m out, the rest closed up.
    const dragged = done(shift(s, "k2", [0, 0, 1.5]));
    const model = dragged.editor.model;
    expect(runOf(model, "k1")).toEqual(["k1", "k3"]);
    expect(at(dragged, "k1").position[0]).toBeCloseTo(0, 6);
    expect(at(dragged, "k3").position[0]).toBeCloseTo(0.86, 6);
    expect(at(dragged, "k2").position[2]).toBeCloseTo(1.5, 6);
  });

  it("take the way they are put facing, and a row turns as a whole", () => {
    let s = done(placeOnFloorAt(empty(), CABINET, [0, 0, 0], Math.PI / 2));
    expect(at(s, "k1").yaw).toBeCloseTo(Math.PI / 2, 9);
    s = done(placeOnFloorAt(s, CABINET, [0, 0, -0.9], 0));
    // It joined the row and faces its way.
    expect(runOf(s.editor.model, "k1")).toEqual(["k1", "k2"]);
    expect(at(s, "k2").yaw).toBeCloseTo(Math.PI / 2, 9);
    const turned = done(rotate(s, runOf(s.editor.model, "k2"), -Math.PI / 2));
    expect(at(turned, "k1").yaw).toBeCloseTo(0, 9);
    expect(at(turned, "k2").yaw).toBeCloseTo(0, 9);
  });

  it("of an older version have no row entity, so a second click selects their run with the part", () => {
    // Older sections have no bottom, so on the floor they stand in no row (the owner,
    // 20 Dec 2026): the web view keeps its whole-run flag for them, and moves, turns and
    // deletes the run through it.
    let s = done(placeOnFloorAt(empty(), "base-cabinet@1", [0, 0, 0]));
    s = done(placeOnFloorAt(s, "base-cabinet@1", [0.9, 0, 0]));
    const model = s.editor.model;
    expect(rowOfPart(model, "k1")).toBeUndefined();
    expect(rowToChoose(model, "k1")).toBeUndefined();
    expect(rowPartsInOrder(model, "k1")).toEqual([]);
    expect(runOf(model, "k1")).toEqual(["k1", "k2"]);
  });

  it("drag anywhere on the floor, alone or as a whole row", () => {
    let s = done(placeOnFloorAt(empty(), CABINET, [0, 0, 0]));
    s = done(placeOnFloorAt(s, CABINET, [0.9, 0, 0]));
    const whole = done(shift(s, "k1", [1, 0, 2], true));
    expect(at(whole, "k1").position).toEqual([1, 0, 2]);
    expect(at(whole, "k2").position[0]).toBeCloseTo(1.86, 6);
    const alone = done(shift(s, "k2", [0, 0, 2]));
    expect(runOf(alone.editor.model, "k1")).toEqual(["k1"]);
    expect(at(alone, "k2").position[2]).toBeCloseTo(2, 6);
    const gone = done(remove(s, "k1"));
    expect(at(gone, "k2").position[0]).toBeCloseTo(0.86, 6);
  });

  it("must stand on a wall once there is a room, and go onto one when dragged to it", () => {
    let s = done(placeOnFloorAt(empty(), CABINET, [0, 0, 0]));
    s = done(placeOnFloorAt(s, CABINET, [0.9, 0, 0]));
    s = done(addSpace(s, { id: "room" }));
    s = done(
      addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
    );
    // Now that there is a wall, their backs are missing.
    expect(
      incomplete(s.editor.model)
        .filter((g) => g.kind === "unconnected")
        .map((g) => g.entity),
    ).toEqual(["k1", "k2"]);
    // A new section goes against the wall, not onto the floor.
    const placed = done(placeOnFloorAt(s, CABINET, [3, 0, -1.5]));
    expect(isFreeRun(placed.editor.model, "k3")).toBe(false);
    // Dragged near the wall, the row stands on it and nothing is missing.
    const onWall = done(shift(s, "k1", [0, 0, -1.2], true));
    expect(isFreeRun(onWall.editor.model, "k1")).toBe(false);
    expect(runOf(onWall.editor.model, "k1")).toEqual(["k1", "k2"]);
    expect(at(onWall, "k1").position[2]).toBeCloseTo(-1.55, 6);
    expect(at(onWall, "k1").position[0]).toBeCloseTo(0, 6);
    expect(
      incomplete(onWall.editor.model).filter((g) => g.kind === "unconnected"),
    ).toEqual([]);
    // A section moved alone goes onto the wall however far, even moved away from it:
    // it needs the wall now (the owner, 17 Dec 2026).
    const alone = done(shift(s, "k2", [0, 0, 1]));
    expect(isFreeRun(alone.editor.model, "k2")).toBe(false);
    expect(at(alone, "k2").position[2]).toBeCloseTo(-1.55, 6);
    expect(isFreeRun(alone.editor.model, "k1")).toBe(true);
  });

  it("reorder a section dragged along its row with no room", () => {
    let s = done(placeOnFloorAt(empty(), CABINET, [0, 0, 0]));
    s = done(placeOnFloorAt(s, CABINET, [0.86, 0, 0]));
    s = done(placeOnFloorAt(s, CABINET, [1.72, 0, 0]));
    const moved = done(shift(s, "k1", [1, 0, 0]));
    expect(runOf(moved.editor.model, "k2")).toEqual(["k2", "k1", "k3"]);
    expect(at(moved, "k2").position[0]).toBeCloseTo(0, 6);
    expect(at(moved, "k1").position[0]).toBeCloseTo(0.86, 6);
    const still = shift(s, "k1", [0.2, 0, 0]);
    expect(still.ok ? "" : still.violations[0]?.code).toBe("in-place");
  });
});

describe("wall cabinets in the web view", () => {
  const y = (s: Session, id: string) =>
    Number(worldTransform(s.editor.model, id).position[1].toFixed(6));
  /** The pointer on w1 at `along`, 1.84 m up: a wall cabinet's middle, its bottom 1.45 m up. */
  const onWall = (along: number) => ({
    origin: [along, 1.84, 2] as Vec3,
    direction: [0, 0, -1] as Vec3,
  });

  it("places a wall cabinet with no room drawn on the floor, incomplete", () => {
    // Placed as a moved one lands (the owner, 18 Dec 2026); it used to be refused.
    const s = startSession(kitchenCatalog, [], {
      actor: "test",
      modules: domainModules,
    });
    const placed = done(placeOnFloorAt(s, "wall-cabinet@1", [0, 0, 0]));
    expect(incomplete(placed.editor.model).map((g) => g.entity)).toEqual([
      "wall-cabinet-1",
    ]);
  });

  it("drags a wall cabinet placed with no room onto a wall drawn later, and up it", () => {
    // A wall cabinet has no height of its own: the user drags it where it goes (the
    // owner, 18 Dec 2026).
    let s = startSession(kitchenCatalog, [], {
      actor: "test",
      modules: domainModules,
      newId: (() => {
        let n = 0;
        return () => `k${++n}`;
      })(),
    });
    s = done(placeOnFloorAt(s, "wall-cabinet@1", [0, 0, 0]));
    const id = s.steps.at(-1)?.entity as string;
    s = done(addSpace(s, { id: "room" }));
    s = done(
      addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
    );
    expect(incomplete(s.editor.model).map((g) => g.entity)).toEqual([id]);
    s = done(shift(s, id, [0, 0, -1.5]));
    expect(incomplete(s.editor.model)).toEqual([]);
    expect(dragAxis(s.editor.model, id)?.along).toBe("wall");
    s = done(shift(s, id, [0, 1.45, 0]));
    expect([x(s, id), y(s, id)]).toEqual([0, 1.45]);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("hangs a wall cabinet on the nearest wall at the pointer, as high as asked", () => {
    // With the pointer on the floor, it hangs at the floor's height: a wall cabinet has
    // no height of its own (the owner, 18 Dec 2026).
    const s = done(placeOnFloorAt(kitchen(), "wall-cabinet@1", [0.5, 0, -1]));
    expect(x(s, "k1")).toBe(0.5);
    expect(y(s, "k1")).toBe(0);
    expect(dragAxis(s.editor.model, "k1")).toEqual({
      along: "wall",
      step: 0.01,
      facing: [0, 0, 1],
    });
  });

  it("raises a whole row straight up, and drags a cabinet along and up the wall", () => {
    let s = done(
      placeOnFloorAt(kitchen(), "wall-cabinet@1", undefined, 0, onWall(0)),
    );
    s = done(placeOnFloorAt(s, "wall-cabinet@1", undefined, 0, onWall(0.9)));
    expect(runOf(s.editor.model, "k1")).toEqual(["k1", "k2"]);
    // ↑ on one cabinet raises its row by 10 cm.
    s = done(shift(s, "k2", [0, 0.1, 0]));
    expect([y(s, "k1"), y(s, "k2")]).toEqual([1.55, 1.55]);
    // Dragged 50 cm down and 1 m along, the cabinet leaves its row.
    s = done(shift(s, "k2", [1, -0.5, 0]));
    expect(runOf(s.editor.model, "k1")).toEqual(["k1"]);
    expect([x(s, "k2"), y(s, "k2")]).toEqual([1.86, 1.05]);
  });

  it("hangs a wall cabinet where the pointer meets the wall, round the pointer", () => {
    // The pointer's ray runs level towards w1 at 1.6 m: the cabinet's middle goes there.
    const aim = {
      origin: [0.5, 1.6, 2] as Vec3,
      direction: [0, 0, -1] as Vec3,
    };
    const s = done(
      placeOnFloorAt(kitchen(), "wall-cabinet@1", [3, 0, 5], 0, aim),
    );
    expect(x(s, "k1")).toBe(0.5);
    expect(y(s, "k1")).toBe(1.21);
  });

  it("joins a row near the pointer at the row's height", () => {
    let s = done(
      placeOnFloorAt(kitchen(), "wall-cabinet@1", undefined, 0, onWall(0)),
    );
    const aim = {
      origin: [0.9, 1.75, 2] as Vec3,
      direction: [0, 0, -1] as Vec3,
    };
    s = done(placeOnFloorAt(s, "wall-cabinet@1", [0, 0, 0], 0, aim));
    expect(runOf(s.editor.model, "k1")).toEqual(["k1", "k2"]);
    expect(y(s, "k2")).toBe(1.45);
  });

  it("falls back to the nearest wall when the pointer meets none", () => {
    // Aimed away from every wall: the floor point decides, at its height (since 18 Dec
    // 2026; it used to be the row's height).
    const aim = { origin: [0.5, 1.6, 2] as Vec3, direction: [0, 0, 1] as Vec3 };
    const s = done(
      placeOnFloorAt(kitchen(), "wall-cabinet@1", [0.5, 0, -1], 0, aim),
    );
    expect(x(s, "k1")).toBe(0.5);
    expect(y(s, "k1")).toBe(0);
  });
});

describe("kitchen checks", () => {
  /** The checks not kept, each with its parts by type, and the distance in cm. */
  const advice = (s: Session) =>
    checkFindings(s.editor.model).map((f) => {
      const types = f.entities.map(
        (e) => s.editor.model.entities.get(e)?.components.instanceOf,
      );
      return `${f.check}: ${types.join(" ")} ${Math.round(f.distance * 100)}`;
    });

  it("advises worktop between a sink and a stove side by side", () => {
    let s = done(placeOnFloorAt(closed(), "sink-cabinet@1", [-1, 0, -1.9]));
    s = done(placeOnFloorAt(s, "stove@1", [-0.14, 0, -1.9]));
    expect(advice(s)).toEqual([
      "sink-stove-worktop@1: sink-cabinet@1 stove@1 0",
    ]);
  });

  it("advises keeping a fridge from a stove, and a stove from a wall at its side", () => {
    let s = done(
      placeOnFloorAt(closed(), "fridge-built-in@1", [-1.57, 0, -1.9]),
    );
    s = done(placeOnFloorAt(s, "stove-electric@1", [-0.71, 0, -1.9]));
    expect(advice(s)).toEqual([
      "fridge-stove-apart@1: fridge-built-in@1 stove-electric@1 0",
    ]);
    // Against the wall at the other end: 2 cm from it.
    s = done(placeOnFloorAt(s, "stove@1", [0.57, 0, -1.9]));
    expect(advice(s)).toEqual([
      "fridge-stove-apart@1: fridge-built-in@1 stove-electric@1 0",
      "stove-side-wall@1: stove@1 0",
    ]);
  });

  it("has no advice for a fridge, a cabinet and a stove clear of the wall", () => {
    let s = done(
      placeOnFloorAt(closed(), "fridge-built-in@1", [-1.57, 0, -1.9]),
    );
    s = done(placeOnFloorAt(s, "base-cabinet@1", [-0.71, 0, -1.9]));
    s = done(placeOnFloorAt(s, "stove@1", [0.15, 0, -1.9]));
    expect(advice(s)).toEqual([]);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("says in words which parts, how far, and what to do", () => {
    // The sink from -1.14 to -0.28 m, the stove against the wall at 1 m: 42 cm between.
    let s = done(placeOnFloorAt(closed(), "sink-cabinet@1", [-0.71, 0, -1.9]));
    s = done(placeOnFloorAt(s, "stove@1", [0.57, 0, -1.9]));
    const model = s.editor.model;
    expect(adviceIn(model).map((f) => describeFinding(model, f))).toEqual([
      "Sink cabinet 1 and Stove 1 are 42 cm apart. Keep at least 60 cm of worktop between a sink and a stove.",
      "Stove 1 is 0 cm from the end of its wall. Keep a stove at least 30 cm from a wall at its side.",
    ]);
  });

  // The corner of w1 (z = -2) and w2 (x = -2): both rows' fronts are 0.9 m out, so they
  // meet at (-1.1, -1.1).
  it("advises round the corner, along the worktop's front", () => {
    // The sink from x = -0.9 to -0.04 on w1, its front corner 20 cm from where the fronts
    // meet; the stove on w2 from z = -1.1, its front corner where they meet.
    let s = done(placeOnFloorAt(closed(), "sink-cabinet@1", [-0.47, 0, -1.9]));
    s = done(placeOnFloorAt(s, "stove@2", [-1.9, 0, -0.67]));
    expect(advice(s)).toEqual([
      "sink-stove-worktop@1: sink-cabinet@1 stove@2 20",
    ]);
    // A cabinet's width further along w1, and the advice is kept.
    s = done(placeOnFloorAt(closed(), "sink-cabinet@1", [0.39, 0, -1.9]));
    s = done(placeOnFloorAt(s, "stove@2", [-1.9, 0, -0.67]));
    expect(advice(s)).toEqual([]);
  });

  it("finds a fridge in the corner touching a stove round it", () => {
    let s = done(
      placeOnFloorAt(closed(), "fridge-built-in@1", [-1.57, 0, -1.9]),
    );
    s = done(placeOnFloorAt(s, "stove@2", [-1.9, 0, -0.67]));
    expect(advice(s)).toEqual([
      "fridge-stove-apart@1: fridge-built-in@1 stove@2 0",
    ]);
  });

  it("compares no parts on walls facing each other", () => {
    // w2 and w3 meet at no corner, whatever stands on them.
    let s = done(placeOnFloorAt(closed(), "sink-cabinet@1", [-1.9, 0, 0]));
    s = done(placeOnFloorAt(s, "stove@2", [0.9, 0, 0]));
    expect(advice(s)).toEqual([]);
  });
});

describe("a hood over a stove in the web view", () => {
  const y = (s: Session, id: string) =>
    Number(worldTransform(s.editor.model, id).position[1].toFixed(6));
  const aim = (along: number, height: number) => ({
    origin: [along, height, 2] as Vec3,
    direction: [0, 0, -1] as Vec3,
  });

  it("hangs a hood aimed near a stove over it, and drags it up and down over it", () => {
    let s = done(placeOnFloorAt(kitchen(), "stove@2", [1, 0, -1]));
    // Aimed 20 cm beside the stove's middle, with the hood's middle at 2 m: its bottom
    // would be 1.60 m up, so it goes up to 1.65 m, 75 cm over the gas hob.
    s = done(placeOnFloorAt(s, "hood-modern@1", [0, 0, 0], 0, aim(1.2, 2)));
    expect([x(s, "k2"), y(s, "k2")]).toEqual([1, 1.65]);
    expect(isRunPart(s.editor.model, "k2")).toBe(true);
    expect(isFreeRun(s.editor.model, "k2")).toBe(false);
    expect(dragAxis(s.editor.model, "k2")).toEqual({
      along: "wall",
      step: 0.01,
      facing: [0, 0, 1],
    });
    // ↑ raises it 10 cm; ← 10 cm keeps it over the stove.
    s = done(shift(s, "k2", [0, 0.1, 0]));
    expect(y(s, "k2")).toBe(1.75);
    // ↓ twice: no lower than the stove allows.
    s = done(shift(s, "k2", [0, -0.2, 0]));
    expect(y(s, "k2")).toBe(1.65);
    s = done(shift(s, "k2", [0, 0.1, 0]));
    const aside = shift(s, "k2", [-0.1, 0, 0]);
    expect(aside.ok ? [] : aside.violations.map((v) => v.code)).toEqual([
      "in-place",
    ]);
    // The stove moved along the wall takes the hood with it.
    s = done(shift(s, "k1", [2, 0, 0]));
    expect([x(s, "k2"), y(s, "k2")]).toEqual([3, 1.75]);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("takes a hood dragged well aside off the stove, onto the wall", () => {
    let s = done(placeOnFloorAt(kitchen(), "stove@2", [1, 0, -1]));
    s = done(placeOnFloorAt(s, "hood-modern@1", [0, 0, 0], 0, aim(1, 2)));
    s = done(shift(s, "k2", [-1, 0, 0]));
    expect([x(s, "k2"), y(s, "k2")]).toEqual([0, 1.65]);
    expect(dragAxis(s.editor.model, "k2")?.along).toBe("wall");
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("hangs a hood aimed past a wall's end over a stove standing at it", () => {
    // The stove's middle is 50 cm from the corner with w3 (x = 1). Aimed 45 cm beside it,
    // the hood stops at the corner with its middle 7 cm beside it: it goes over the stove.
    let s = done(placeOnFloorAt(closed(), "stove@2", [0.5, 0, -1.8]));
    expect(x(s, "k1")).toBe(0.5);
    s = done(placeOnFloorAt(s, "hood-modern@1", [0, 0, 0], 0, aim(0.95, 2)));
    expect(hostOf(s.editor.model, "k2")?.host).toBe("k1");
    expect(parentOf(s.editor.model, "k2")).toBeUndefined();
    expect(x(s, "k2")).toBe(0.5);
    expect(dragAxis(s.editor.model, "k2")?.along).toBe("wall");
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("puts a hood placed first over a stove placed under it later", () => {
    let s = done(
      placeOnFloorAt(kitchen(), "hood-large@1", [0, 0, 0], 0, aim(0.5, 2)),
    );
    s = done(placeOnFloorAt(s, "stove-electric@2", [0.4, 0, -1]));
    expect(x(s, "k1")).toBe(0.4);
    expect(incomplete(s.editor.model)).toEqual([]);
  });
});

describe("a hood that needs a stove while there is one", () => {
  // From the @2s on, a hood's hold on a stove is required while the model has a stove
  // (the owner, 16 Dec 2026), so it goes only where it is met: see "One move for
  // everything" in the spec.
  const y = (s: Session, id: string) =>
    Number(worldTransform(s.editor.model, id).position[1].toFixed(6));
  const aim = (along: number, height: number) => ({
    origin: [along, height, 2] as Vec3,
    direction: [0, 0, -1] as Vec3,
  });
  /** Two stoves 2 m apart on w1, k1 at x 1 and k2 at x 3, and a hood k3 over k1. */
  function twoStoves(): Session {
    let s = done(placeOnFloorAt(kitchen(), "stove@4", [1, 0, -1]));
    s = done(placeOnFloorAt(s, "stove@4", [3, 0, -1]));
    s = done(placeOnFloorAt(s, "hood-modern@2", [0, 0, 0], 0, aim(1, 2)));
    expect(hostOf(s.editor.model, "k3")?.host).toBe("k1");
    return s;
  }

  it("goes up and down over its stove, and stays over it when moved a little aside", () => {
    let s = twoStoves();
    expect(y(s, "k3")).toBe(1.65);
    s = done(shift(s, "k3", [0, 0.1, 0]));
    expect(y(s, "k3")).toBe(1.75);
    // No lower than the stove's line starts.
    s = done(shift(s, "k3", [0, -0.5, 0]));
    expect(y(s, "k3")).toBe(1.65);
    const aside = shift(s, "k3", [-0.6, 0, 0]);
    expect(aside.ok ? [] : aside.violations.map((v) => v.code)).toEqual([
      "in-place",
    ]);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("goes over the other stove once moved nearer to it, never onto the wall", () => {
    let s = twoStoves();
    s = done(shift(s, "k3", [1.2, 0, 0]));
    expect(hostOf(s.editor.model, "k3")?.host).toBe("k2");
    expect(x(s, "k3")).toBe(3);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("goes over a stove from the wall, however far", () => {
    // Placed before there is a stove, it hangs on the wall, and needs nothing more.
    let s = done(
      placeOnFloorAt(kitchen(), "hood-modern@2", [0, 0, 0], 0, aim(0.5, 2)),
    );
    expect(incomplete(s.editor.model)).toEqual([]);
    s = done(placeOnFloorAt(s, "stove@4", [3, 0, -1]));
    // Now there is a stove, so it needs one; moved along the wall, it goes over it.
    s = done(shift(s, "k1", [0.1, 0, 0]));
    expect(hostOf(s.editor.model, "k1")?.host).toBe("k2");
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("stays on the wall while every stove has its hood", () => {
    let s = done(placeOnFloorAt(kitchen(), "stove@4", [3, 0, -1]));
    s = done(placeOnFloorAt(s, "hood-modern@2", [0, 0, 0], 0, aim(3, 2)));
    expect(hostOf(s.editor.model, "k2")?.host).toBe("k1");
    s = done(placeOnFloorAt(s, "hood-modern@2", [0, 0, 0], 0, aim(0.6, 2)));
    expect(hostOf(s.editor.model, "k3")).toBeUndefined();
    const before = x(s, "k3");
    s = done(shift(s, "k3", [0.2, 0, 0]));
    expect(hostOf(s.editor.model, "k3")).toBeUndefined();
    expect(x(s, "k3")).toBeCloseTo(before + 0.2, 6);
    // Its stove's line holds one hood, so the one on the wall needs no stove (the
    // owner, 16 Dec 2026).
    expect(incomplete(s.editor.model)).toEqual([]);
    // Once the stove's hood is gone, the one on the wall needs it again, and goes over it
    // when moved.
    s = done(remove(s, "k2"));
    expect(incomplete(s.editor.model)).toEqual([
      { entity: "k3", kind: "unconnected", connector: "stove" },
    ]);
    s = done(shift(s, "k3", [0.1, 0, 0]));
    expect(hostOf(s.editor.model, "k3")?.host).toBe("k1");
    expect(incomplete(s.editor.model)).toEqual([]);
  });
});

describe("a hood in a row of wall cabinets", () => {
  const aim = (along: number, height: number) => ({
    origin: [along, height, 2] as Vec3,
    direction: [0, 0, -1] as Vec3,
  });

  it("is placed over a stove however far along the wall, as a moved one goes", () => {
    // Placing is creating, then landing (decided with the owner 17 Dec 2026): aimed at
    // the wall 2 m from the stove, the hood goes over it, where it used to need 30 cm.
    let s = done(placeOnFloorAt(kitchen(), "stove@4", [-1, 0, -1]));
    s = done(placeOnFloorAt(s, "hood-modern@2", [0, 0, 0], 0, aim(1, 2)));
    expect(hostOf(s.editor.model, "k2")?.host).toBe("k1");
    expect(x(s, "k2")).toBeCloseTo(x(s, "k1"), 6);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("is taken by a stove placed under it later", () => {
    // As a stove moved under it takes it (decided with the owner 14 Dec 2026): placed
    // there from the palette, the stove takes the hood too.
    // Clicked where it stands against the wall, so the landing leaves it there.
    const against = worldTransform(
      done(placeOnFloorAt(kitchen(), "stove@4", [1, 0, -1])).editor.model,
      "k1",
    ).position;
    let s = done(
      placeOnFloorAt(kitchen(), "hood-modern@2", [0, 0, 0], 0, aim(1, 2)),
    );
    s = done(placeOnFloorAt(s, "stove@4", against));
    expect(hostOf(s.editor.model, "k1")?.host).toBe("k2");
    expect(x(s, "k1")).toBeCloseTo(x(s, "k2"), 6);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("leaves its row for a stove with room, the row closing up behind it", () => {
    // On the wall a row of a cabinet, a hood and a cabinet, and then a stove at x 3:
    // placed with a stove there, the hood would go over it (since the place intent).
    let s = done(
      placeOnFloorAt(kitchen(), "wall-cabinet@1", [0, 0, 0], 0, aim(0.5, 2)),
    );
    s = done(placeOnFloorAt(s, "hood-modern@2", [0, 0, 0], 0, aim(1.36, 2)));
    s = done(placeOnFloorAt(s, "wall-cabinet@1", [0, 0, 0], 0, aim(2.22, 2)));
    s = done(placeOnFloorAt(s, "stove@4", [3, 0, -1]));
    expect(runOf(s.editor.model, "k1")).toEqual(["k1", "k2", "k3"]);
    const hoodAt = x(s, "k2");
    // Moved along the wall by a little, it goes over the stove, which has room for it.
    s = done(shift(s, "k2", [0.1, 0, 0]));
    expect(hostOf(s.editor.model, "k2")?.host).toBe("k4");
    expect(runOf(s.editor.model, "k1")).toEqual(["k1", "k3"]);
    expect(x(s, "k3")).toBeCloseTo(hoodAt, 6);
    expect(incomplete(s.editor.model)).toEqual([]);
  });
});

describe("wall cabinets lined up over base sections in the web view", () => {
  const aim = (along: number, height: number) => ({
    origin: [along, height, 2] as Vec3,
    direction: [0, 0, -1] as Vec3,
  });

  it("hangs a wall cabinet aimed at a wall whose ray misses the floor, as from a low camera", () => {
    // Aimed slightly upwards at the wall: the ray never meets the floor.
    const up = {
      origin: [1, 1.5, 2] as Vec3,
      direction: [0, 0.2, -1] as Vec3,
    };
    const s = done(
      placeOnFloorAt(kitchen(), "wall-cabinet@1", undefined, 0, up),
    );
    expect(x(s, "k1")).toBe(1);
    // Aimed at no wall, nothing goes.
    const away = {
      origin: [1, 1.5, 2] as Vec3,
      direction: [0, 0.2, 1] as Vec3,
    };
    const codes = (r: ActionResult) =>
      r.ok ? [] : r.violations.map((v) => v.code);
    expect(
      codes(placeOnFloorAt(kitchen(), "wall-cabinet@1", undefined, 0, away)),
    ).toEqual(["nowhere-asked"]);
    // A base section, which stands on the wall's foot, goes there below the pointer.
    const base = done(
      placeOnFloorAt(kitchen(), "base-cabinet@1", undefined, 0, up),
    );
    const id = [...base.editor.model.entities.keys()].find(
      (e) => !kitchen().editor.model.entities.has(e),
    ) as string;
    expect(x(base, id)).toBe(1);
  });

  it("hangs a wall cabinet aimed beside a base section over it, and steps it off with ←/→", () => {
    let s = done(placeOnFloorAt(kitchen(), "base-cabinet@1", [1, 0, -1]));
    s = done(placeOnFloorAt(s, "base-cabinet@1", [1.86, 0, -1]));
    // Aimed 20 cm beside the first section's middle.
    s = done(placeOnFloorAt(s, "wall-cabinet@1", [0, 0, 0], 0, aim(1.2, 1.8)));
    expect(x(s, "k3")).toBe(1);
    // ← and → 10 cm at a time, as the arrow keys do, step it off its section…
    s = done(shift(s, "k3", [0.1, 0, 0]));
    expect(x(s, "k3")).toBe(1.1);
    s = done(shift(s, "k3", [0.1, 0, 0]));
    expect(x(s, "k3")).toBe(1.2);
    s = done(shift(s, "k3", [0.1, 0, 0]));
    expect(x(s, "k3")).toBe(1.3);
    // …until it comes within 30 cm of the next one's middle, and hangs over that.
    s = done(shift(s, "k3", [0.3, 0, 0]));
    expect(x(s, "k3")).toBe(1.86);
    // Back towards the first, it is drawn onto it once within 30 cm.
    s = done(shift(s, "k3", [-0.6, 0, 0]));
    expect(x(s, "k3")).toBe(1);
  });
});

describe("a wall moved into a kitchen with wall cabinets", () => {
  const aim = (along: number, height: number) => ({
    origin: [along, height, 2] as Vec3,
    direction: [0, 0, -1] as Vec3,
  });

  it("pushes a wall cabinet along with the tall part that would run into it", () => {
    // Along w1 (x from -2 to 1): a base cabinet, then the fridge flush with w3.
    let s = done(
      placeOnFloorAt(closed(), "fridge-built-in@1", [0.57, 0, -1.9]),
    );
    s = done(placeOnFloorAt(s, "base-cabinet@1", [-0.29, 0, -1.9]));
    // A wall cabinet over the base cabinet, beside the fridge.
    s = done(
      placeOnFloorAt(s, "wall-cabinet@1", [0, 0, 0], 0, aim(-0.29, 1.8)),
    );
    // w3 comes 0.4 m in: the base row moves along by 0.4 m, and the fridge pushes the
    // wall cabinet beside it along too.
    const moved = done(pushWall(s, "w3", 0.4));
    expect(x(moved, "k1")).toBeCloseTo(0.17, 6);
    expect(x(moved, "k3")).toBeCloseTo(-0.69, 6);
  });

  it("pushes a wall cabinet round the corner out of the way of a fridge its wall brings out", () => {
    // The fridge flush with w3 on w1; a wall cabinet on w3 just clear of its front.
    let s = done(
      placeOnFloorAt(closed(), "fridge-built-in@1", [0.57, 0, -1.9]),
    );
    s = done(
      placeOnFloorAt(s, "wall-cabinet@1", [0, 0, 0], 0, {
        origin: [-2, 1.8, -0.6],
        direction: [1, 0, 0],
      }),
    );
    const z = (t: Session, id: string) =>
      worldTransform(t.editor.model, id).position[2];
    expect(z(s, "k2")).toBeCloseTo(-0.6, 6);
    // w1 comes 0.3 m in: the fridge comes with it, and pushes the cabinet along w3.
    const moved = done(pushWall(s, "w1", 0.3));
    expect(z(moved, "k1")).toBeCloseTo(-1.25, 6);
    expect(x(moved, "k1")).toBeCloseTo(0.57, 6);
    expect(z(moved, "k2")).toBeCloseTo(-0.37, 6);
    // w1 goes back out: nothing in the way, the cabinet stays.
    const out = done(pushWall(s, "w1", -0.3));
    expect(z(out, "k2")).toBeCloseTo(-0.6, 6);
  });

  it("pushes a wall cabinet along whichever row ends further on", () => {
    // Along w1, from w2 (x = -2): the fridge, then two base cabinets, and a wall cabinet
    // over the first, beside the fridge. The base row ends further on than the wall row.
    let s = done(
      placeOnFloorAt(closed(), "fridge-built-in@1", [-1.57, 0, -1.9]),
    );
    s = done(placeOnFloorAt(s, "base-cabinet@1", [-0.71, 0, -1.9]));
    s = done(placeOnFloorAt(s, "base-cabinet@1", [0.15, 0, -1.9]));
    s = done(
      placeOnFloorAt(s, "wall-cabinet@1", [0, 0, 0], 0, aim(-0.71, 1.8)),
    );
    expect(x(s, "k4")).toBeCloseTo(-0.71, 6);
    // w2 comes 0.1 m in: everything on w1 moves along by 0.1 m.
    const moved = done(pushWall(s, "w2", 0.1));
    expect(x(moved, "k1")).toBeCloseTo(-1.47, 6);
    expect(x(moved, "k3")).toBeCloseTo(0.25, 6);
    expect(x(moved, "k4")).toBeCloseTo(-0.61, 6);
  });

  it("moves a wall row held between a fridge and a hood along with them", () => {
    // Along w1, from w2: the fridge, a base cabinet with a wall cabinet over it, and a
    // stove with a hood over it: the wall cabinet touches the fridge and the hood.
    let s = done(
      placeOnFloorAt(closed(), "fridge-built-in@1", [-1.57, 0, -1.9]),
    );
    s = done(placeOnFloorAt(s, "base-cabinet@1", [-0.71, 0, -1.9]));
    s = done(placeOnFloorAt(s, "stove@1", [0.15, 0, -1.9]));
    s = done(
      placeOnFloorAt(s, "wall-cabinet@1", [0, 0, 0], 0, aim(-0.71, 1.8)),
    );
    s = done(placeOnFloorAt(s, "hood-modern@1", [0, 0, 0], 0, aim(0.15, 1.8)));
    expect(x(s, "k4")).toBeCloseTo(-0.71, 6);
    expect(x(s, "k5")).toBeCloseTo(0.15, 6);
    // w2 comes 0.1 m in: everything on w1 moves along by 0.1 m.
    const moved = done(pushWall(s, "w2", 0.1));
    expect(x(moved, "k1")).toBeCloseTo(-1.47, 6);
    expect(x(moved, "k4")).toBeCloseTo(-0.61, 6);
    expect(x(moved, "k5")).toBeCloseTo(0.25, 6);
  });

  it("leaves a wall cabinet where it is when only low parts pass under it", () => {
    let s = done(placeOnFloorAt(closed(), "base-cabinet@1", [0.57, 0, -1.9]));
    s = done(placeOnFloorAt(s, "base-cabinet@1", [-0.29, 0, -1.9]));
    s = done(
      placeOnFloorAt(s, "wall-cabinet@1", [0, 0, 0], 0, aim(-0.29, 1.8)),
    );
    const moved = done(pushWall(s, "w3", 0.4));
    // The base row moves along by 0.4 m, under the wall cabinet, which stays.
    expect(x(moved, "k1")).toBeCloseTo(0.17, 6);
    expect(x(moved, "k3")).toBeCloseTo(-0.29, 6);
  });
});

describe("the status after moving a held part", () => {
  it("says up, down or onto, unless the step names what it went onto", () => {
    expect(heldStatus("Move h1", "s1", [0, 0.1, 0])).toBe(
      "Move h1 up over s1; it stays over it wherever s1 goes.",
    );
    expect(heldStatus("Move h1", "s1", [0, -0.1, 0])).toBe(
      "Move h1 down over s1; it stays over it wherever s1 goes.",
    );
    expect(heldStatus("Move h1", "s1", [0.4, 0, 0])).toBe(
      "Move h1 onto s1; it stays over it wherever s1 goes.",
    );
    expect(heldStatus("Move h1 onto s1", "s1", [1, 0, 0])).toBe(
      "Move h1 onto s1; it stays over it wherever s1 goes.",
    );
  });
});
