import {
  type ActionResult,
  addOptions,
  hostOf,
  place,
  remove,
  type Session,
  startSession,
  transform,
} from "@space-model/authoring";
import { coveredHoles, type EntityId, worldTransform } from "@space-model/core";
import { kitchenCatalog } from "@space-model/kitchen";
import {
  addSpace,
  addWall,
  architectureCatalog,
  domainModules,
  joinPlanes,
  moveOpening,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import { storeyWarnings } from "../src/scene.js";
import { placeOnFloorAt } from "../src/session.js";

// Wall furniture leaves windows clear (see "Wall furniture leaves windows clear" in the
// spec): what hangs on a wall may not cover a window in it; what stands on the floor in
// front of one is allowed, and listed under Checks.

const HOOD = "hood-modern@3";
const BASE = "base-cabinet@5";
const STOVE = "stove@6";
const WALL_CABINET = "wall-cabinet@3";
/** The width of every base section, wall cabinet and hood here. */
const W = 0.86;
/** Half the width of the window: its middle at 2, it runs from 1.56 to 2.44. */
const HALF = 0.4397;

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** Why `result` was refused, or nothing if it was not. */
const refusal = (result: ActionResult) =>
  result.ok ? [] : result.violations.map((v) => `${v.code}: ${v.message}`);

/**
 * A closed room, x from -5 to 5 and z from -2 to 2, with a window in the back wall with
 * its middle at x = 2: 0.88 m wide, from 0.7 m to 2.02 m up.
 */
function room(): { s: Session; window: EntityId } {
  let n = 0;
  let s = startSession(kitchenCatalog, [], {
    actor: "test",
    modules: domainModules,
    newId: () => `k${++n}`,
  });
  expect(s.editor.install(architectureCatalog).ok).toBe(true);
  const wall = (
    id: string,
    through: [number, number],
    facing: [number, number],
    meets?: string,
  ) => {
    s = done(
      addWall(s, {
        space: "room",
        id,
        through,
        facing,
        ...(meets ? { meets } : {}),
      }),
    );
  };
  s = done(addSpace(s, { id: "room" }));
  wall("back", [0, -2], [0, 1]);
  wall("right", [5, 0], [-1, 0], "back");
  wall("front", [0, 2], [0, -1], "right");
  wall("left", [-5, 0], [1, 0], "front");
  s = done(
    joinPlanes(s, {
      space: "room",
      planes: ["left", "back"],
      corner: "convex",
    }),
  );
  const added = adding(s, (on) => place(on, "window@2", { at: [2, 1, -2] }));
  expect(at(added.session, added.id)).toEqual([2, 0.7, -2]);
  return { s: added.session, window: added.id };
}

/** Adds what `add` makes to `s`, and says which entity it made. */
function adding(s: Session, add: (s: Session) => ActionResult) {
  const session = done(add(s));
  const id = session.steps.at(-1)?.entity as EntityId;
  return { session, id };
}

/** `types` side by side along the back wall from the middle at `from`, by their ids. */
function base(s: Session, types: readonly string[], from = -1) {
  const ids: EntityId[] = [];
  types.forEach((type, i) => {
    const added = adding(s, (on) =>
      placeOnFloorAt(on, type, [from + i * W, 0, -1.4]),
    );
    s = added.session;
    ids.push(added.id);
  });
  return { session: s, ids };
}

/** Asks for `item` hung on the back wall with its middle at `x`, its bottom at `y`. */
const hanging = (s: Session, x: number, y = 1.45, item = WALL_CABINET) =>
  place(s, item, { at: [x, y, -1.78] });

/** `item` hung on the back wall at `x`, its bottom at `y`. */
const hang = (s: Session, x: number, y = 1.45, item = WALL_CABINET) =>
  adding(s, (on) => hanging(on, x, y, item));

const r = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
const at = (s: Session, id: EntityId) =>
  worldTransform(s.editor.model, id).position.map(r);
const move = (s: Session, id: EntityId, x: number, y = 0) =>
  transform(s, [id], { by: [x, y, 0] });
/** What the panel's Checks list says of the model. */
const checks = (s: Session) =>
  storeyWarnings(s.editor.model).map((w) => w.text);

describe("a wall cabinet and a window in its wall", () => {
  it("cannot be placed over the window, nor goes onto another wall instead", () => {
    const k = room();
    const over = hanging(k.s, 2);
    expect(refusal(over)).toEqual([
      "covers-hole: Wall cabinet 1 would cover Window 1",
    ]);
  });

  it("may touch the window's edges, and hang above or beside it", () => {
    const k = room();
    // Its right side, 43 cm from its middle, on the window's left edge.
    const beside = hang(k.s, r(2 - HALF - 0.43));
    expect(at(beside.session, beside.id)[0]).toBe(r(2 - HALF - 0.43));
    // Its bottom above the window's top, at 2.02 m.
    const above = hang(k.s, 2, 2.05);
    expect(at(above.session, above.id)).toEqual([2, 2.05, -1.78]);
  });

  it("is refused where a move would cover the window, and passes over it", () => {
    const k = room();
    const c = hang(k.s, 0.5);
    expect(refusal(move(c.session, c.id, 1.2))).toEqual([
      "covers-hole: Wall cabinet 1 would cover Window 1",
    ]);
    // Moved past it in one step, only where it ends counts.
    const past = done(move(c.session, c.id, 2.5));
    expect(at(past, c.id)[0]).toBe(3);
    // Up to it, touching.
    const touching = done(move(c.session, c.id, r(2 - HALF - 0.43 - 0.5)));
    expect(at(touching, c.id)[0]).toBe(r(2 - HALF - 0.43));
  });

  it("refuses the window moved onto it, alone or with its group", () => {
    const k = room();
    const c = hang(k.s, 0.5);
    expect(refusal(move(c.session, k.window, -1.5))).toEqual([
      "covers-hole: Wall cabinet 1 would cover Window 1",
    ]);
    const group = c.session.editor.model.entities.get(k.window)?.components
      .parent as EntityId;
    expect(refusal(moveOpening(c.session, { opening: group, by: -1 }))).toEqual(
      ["covers-hole: Wall cabinet 1 would cover Window 1"],
    );
    // Away from it, the window moves.
    const away = done(move(c.session, k.window, 1));
    expect(at(away, k.window)[0]).toBe(3);
  });

  it("is not offered over the window by click to add", () => {
    const k = room();
    const row = base(k.s, [BASE, BASE, BASE, BASE], 0.3);
    // Over the first and the last of the four base cabinets, not the two under it.
    expect(
      addOptions(row.session, WALL_CABINET).map((o) => r(o.pose.position[0])),
    ).toEqual([2.88, 0.3]);
  });

  it("in a corner, up the corner's edge, hangs: refused over a window there", () => {
    const k = room();
    const near = done(move(k.s, k.window, 2.3));
    expect(at(near, k.window)[0]).toBe(4.3);
    expect(
      refusal(place(near, "wall-corner-cabinet@1", { at: [4.7, 1.45, -1.7] })),
    ).toEqual(["covers-hole: Corner wall cabinet 1 would cover Window 1"]);
    // Above it, it hangs in the corner.
    done(place(near, "wall-corner-cabinet@1", { at: [4.7, 2.1, -1.7] }));
  });
});

describe("a hood and a window in its wall", () => {
  it("cannot be hung over its stove in front of the window", () => {
    const k = room();
    const stove = base(k.s, [STOVE], 2);
    expect(refusal(hanging(stove.session, 2, 1.65, HOOD))).toEqual([
      "covers-hole: Hood 1 would cover Window 1",
    ]);
  });

  it("keeps its stove from being moved under the window, saying why", () => {
    const k = room();
    const stove = base(k.s, [STOVE], 0.5);
    const hood = hang(stove.session, 0.5, 1.65, HOOD);
    expect(hostOf(hood.session.editor.model, hood.id)?.host).toBe(stove.ids[0]);
    expect(refusal(move(hood.session, stove.ids[0] as EntityId, 1.5))).toEqual([
      "covers-hole: Hood 1 would cover Window 1",
    ]);
    // A stove with no hood goes there, and is listed under Checks.
    const bare = done(move(stove.session, stove.ids[0] as EntityId, 1.5));
    expect(at(bare, stove.ids[0] as EntityId)[0]).toBe(2);
    expect(checks(bare)).toEqual([
      "Stove 1 stands in front of Window 1. Keep doors and windows clear of the furniture along their wall.",
    ]);
  });
});

describe("what stands on the floor in front of a window", () => {
  it("is placed there, and listed under Checks", () => {
    const k = room();
    const row = base(k.s, [BASE], 2);
    const [cabinet] = row.ids as [EntityId];
    // Its top, 90 cm up, covers the window, from 70 cm: allowed, and advised against.
    expect(at(row.session, cabinet)).toEqual([2, 0, -1.55]);
    expect(coveredHoles(row.session.editor.model)).toEqual([
      { entity: cabinet, obstacle: "back", hole: k.window, refused: false },
    ]);
    expect(checks(row.session)).toEqual([
      "Base cabinet 1 stands in front of Window 1. Keep doors and windows clear of the furniture along their wall.",
    ]);
  });

  it("lets the window be moved in front of it, and lists it", () => {
    const k = room();
    const row = base(k.s, [BASE], 0.4);
    const moved = done(move(row.session, k.window, -1.6));
    expect(at(moved, k.window)[0]).toBe(0.4);
    expect(checks(moved)).toHaveLength(1);
  });

  it("in a corner, on the corner's point on the floor, stands: only listed", () => {
    const k = room();
    const near = done(move(k.s, k.window, 2.3));
    const corner = adding(near, (on) =>
      placeOnFloorAt(on, "corner-cabinet@1", [4.5, 0, -1.5]),
    );
    expect(coveredHoles(corner.session.editor.model)).toEqual([
      { entity: corner.id, obstacle: "back", hole: k.window, refused: false },
    ]);
  });

  it("is not listed once deleted, nor what is not on the wall", () => {
    const k = room();
    const row = base(k.s, [BASE], 2);
    const gone = done(remove(row.session, row.ids[0] as EntityId));
    expect(checks(gone)).toEqual([]);
  });
});
