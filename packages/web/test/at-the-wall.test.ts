import {
  type ActionResult,
  place,
  remove,
  runOf,
  type Session,
  startSession,
  transform,
} from "@space-model/authoring";
import { rowOfPart, worldTransform } from "@space-model/core";
import { kitchenCatalog } from "@space-model/kitchen";
import {
  addSpace,
  addWall,
  domainModules,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";

const CABINET = "base-cabinet@4";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

function empty(): Session {
  let n = 0;
  return startSession(kitchenCatalog, [], {
    actor: "test",
    modules: domainModules,
    newId: () => `k${++n}`,
  });
}

/** `s` with a room drawn: wall w1 at z = -2 facing +z, and w2 at x = 3 facing -x. */
function drawnLater(before: Session): Session {
  let s = done(addSpace(before, { id: "room" }));
  s = done(
    addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
  );
  return done(
    addWall(s, {
      space: "room",
      id: "w2",
      through: [3, 0],
      facing: [-1, 0],
      meets: "w1",
    }),
  );
}

const room = () => drawnLater(empty());

/** A cabinet asked for with its middle at `x`, `z`: 0.45 m deep behind its middle. */
const put = (s: Session, x: number, z: number, yaw = 0) =>
  done(place(s, CABINET, { at: [x, 0, z], yaw }));

/** What `id` mates with besides its neighbours. */
const holds = (s: Session, id: string) =>
  (s.editor.model.entities.get(id)?.components.mates ?? [])
    .filter((m) => m.connector !== "left" && m.connector !== "right")
    .map((m) => m.connector);

const at = (s: Session, id: string) =>
  worldTransform(s.editor.model, id).position.map((v) => +v.toFixed(6) + 0);

/** Three cabinets side by side, asked for at `z`. */
function three(z: number): Session {
  let s = room();
  for (const x of [-0.86, 0, 0.86]) s = put(s, x, z);
  return s;
}

// Fixed 21 Dec 2026: a section put exactly where its back meets the wall stood on the
// floor as well, which froze its row (see "Standing is needed only while nothing else
// holds it" in the spec).
describe("a base section put exactly at its wall", () => {
  it("hangs on the wall only, as one put near it does", () => {
    for (const z of [-1.55, -1.5499, -1.45]) {
      const s = put(room(), 0, z);
      expect(holds(s, "k1")).toEqual(["back"]);
      expect(at(s, "k1")).toEqual([0, 0, -1.55]);
    }
  });

  it("stays on the wall it is put at, though another is as near", () => {
    // Its side is 0.02 m from w2, nearer its middle than w1 is.
    const s = put(room(), 2.55, -1.55);
    expect(holds(s, "k1")).toEqual(["back"]);
    expect(at(s, "k1")).toEqual([2.55, 0, -1.55]);
    expect(worldTransform(s.editor.model, "k1").yaw).toBeCloseTo(0, 6);
  });

  it("lines up in one row that can be reordered", () => {
    const s = three(-1.55);
    expect(runOf(s.editor.model, "k1")).toHaveLength(3);
    const ids = runOf(s.editor.model, "k1");
    expect(new Set(ids.map((i) => rowOfPart(s.editor.model, i))).size).toBe(1);
    const [first, middle, last] = ids as [string, string, string];
    expect(ids.map((i) => holds(s, i))).toEqual([["back"], ["back"], ["back"]]);
    const moved = done(transform(s, middle, { by: [0.9, 0, 0] }));
    expect(runOf(moved.editor.model, first)).toEqual([first, last, middle]);
    expect(at(moved, last)).toEqual([0, 0, -1.55]);
    expect(at(moved, middle)).toEqual([0.86, 0, -1.55]);
  });

  it("closes its row up when one in the middle is deleted", () => {
    const s = three(-1.55);
    const [first, middle, last] = runOf(s.editor.model, "k1") as [
      string,
      string,
      string,
    ];
    const gone = done(remove(s, middle) as ActionResult);
    expect(runOf(gone.editor.model, first)).toEqual([first, last]);
    expect(at(gone, last)).toEqual([0, 0, -1.55]);
  });

  it("leaves the floor when moved out of a floor row exactly onto a wall", () => {
    const s = drawnLater(put(put(empty(), 0, 0), 0.86, 0));
    const id = runOf(s.editor.model, "k1")[1] as string;
    expect(holds(s, id)).toEqual(["bottom"]);
    const moved = done(transform(s, id, { by: [0, 0, -1.55] }));
    expect(holds(moved, id)).toEqual(["back"]);
    expect(at(moved, id)).toEqual([0.86, 0, -1.55]);
  });

  it("leaves the floor as a whole row moved exactly onto a wall", () => {
    const s = drawnLater(put(put(empty(), 0, 0), 0.86, 0));
    const ids = runOf(s.editor.model, "k1");
    expect(ids).toHaveLength(2);
    const row = rowOfPart(s.editor.model, "k1") as string;
    const moved = done(transform(s, row, { by: [0, 0, -1.55] }));
    expect(ids.map((i) => holds(moved, i))).toEqual([["back"], ["back"]]);
    expect(ids.map((i) => at(moved, i)[2])).toEqual([-1.55, -1.55]);
  });
});
