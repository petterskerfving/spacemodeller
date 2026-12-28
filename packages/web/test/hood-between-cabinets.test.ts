import {
  type ActionResult,
  addOptions,
  exchange,
  hostOf,
  place,
  remove,
  runOf,
  type Session,
  startSession,
  transform,
  undo,
} from "@space-model/authoring";
import { type EntityId, worldTransform } from "@space-model/core";
import { kitchenCatalog } from "@space-model/kitchen";
import {
  addSpace,
  addWall,
  domainModules,
  joinPlanes,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import { placeOnFloorAt } from "../src/session.js";

// A stove with a hood between wall cabinets (see "A held part and the row beside it" in
// the spec): the wall cabinets make way for the hood as its stove moves along its row.

const HOOD = "hood-modern@3";
const BASE = "base-cabinet@5";
const STOVE = "stove@6";
/** The width of every base section, wall cabinet and hood here. */
const W = 0.86;

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** A closed room, x from `-half` to `half` and z from -2 to 2. */
function room(half = 5): Session {
  let n = 0;
  let s = startSession(kitchenCatalog, [], {
    actor: "test",
    modules: domainModules,
    newId: () => `k${++n}`,
  });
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
  wall("right", [half, 0], [-1, 0], "back");
  wall("front", [0, 2], [0, -1], "right");
  wall("left", [-half, 0], [1, 0], "front");
  return done(
    joinPlanes(s, {
      space: "room",
      planes: ["left", "back"],
      corner: "convex",
    }),
  );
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

/** `item` hung on the back wall at `x`, its bottom at `y`. */
const hang = (s: Session, x: number, y = 1.45, item = "wall-cabinet@3") =>
  adding(s, (on) => place(on, item, { at: [x, y, -1.78] }));

/** Wall cabinets at `xs`. */
function hangAll(s: Session, xs: readonly number[]) {
  const ids: EntityId[] = [];
  for (const x of xs) {
    const added = hang(s, x);
    s = added.session;
    ids.push(added.id);
  }
  return { session: s, ids };
}

const r = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
const at = (s: Session, id: EntityId) =>
  worldTransform(s.editor.model, id).position.map(r);
const xs = (s: Session, ids: readonly EntityId[]) =>
  ids.map((id) => at(s, id)[0]);
const move = (s: Session, id: EntityId, x: number) =>
  transform(s, [id], { by: [x, 0, 0] });

/** A stove with a hood second of four base sections, wall cabinets over the other three. */
function kitchen(half?: number, over: readonly number[] = [-1, 0.72, 1.58]) {
  const row = base(room(half), [BASE, STOVE, BASE, BASE]);
  const [left, stove, right, last] = row.ids as [
    string,
    string,
    string,
    string,
  ];
  const hood = hang(row.session, -0.14, 1.65, HOOD);
  expect(hostOf(hood.session.editor.model, hood.id)?.host).toBe(stove);
  const cabinets = hangAll(hood.session, over);
  expect(xs(cabinets.session, cabinets.ids)).toEqual(over);
  return {
    s: cabinets.session,
    base: row.ids,
    left,
    stove,
    right,
    last,
    hood: hood.id,
    wall: cabinets.ids,
  };
}

/** The hood is over its stove, on the back wall, and nothing is left incomplete. */
function whole(s: Session, k: { stove: EntityId; hood: EntityId }) {
  expect(hostOf(s.editor.model, k.hood)?.host).toBe(k.stove);
  expect(at(s, k.hood)[0]).toBe(at(s, k.stove)[0]);
  expect(at(s, k.stove)[2] as number).toBeLessThan(0);
}

/** The parts of the row `id` is in, from the left. */
const row = (s: Session, id: EntityId) => runOf(s.editor.model, id);

describe("a stove with a hood between wall cabinets, moved along its row", () => {
  it("swaps with the base cabinet beside it, its hood with the wall cabinet", () => {
    const k = kitchen();
    const right = done(move(k.s, k.stove, 0.9));
    expect(xs(right, k.base)).toEqual([-1, 0.72, -0.14, 1.58]);
    expect(xs(right, k.wall)).toEqual([-1, -0.14, 1.58]);
    whole(right, k);
    // The cabinet it passed is in the row on that side now, the last one alone.
    const [a, b, c] = k.wall as [string, string, string];
    expect(row(right, a)).toEqual([a, b]);
    expect(row(right, c)).toEqual([c]);

    const left = done(move(k.s, k.stove, -0.9));
    expect(xs(left, k.base)).toEqual([-0.14, -1, 0.72, 1.58]);
    expect(xs(left, k.wall)).toEqual([-0.14, 0.72, 1.58]);
    whole(left, k);
    expect(row(left, a)).toEqual([a, b, c]);
  });

  it("shifts every wall cabinet it passes into the place it left", () => {
    const k = kitchen();
    const s = done(move(k.s, k.stove, 1.8));
    expect(xs(s, k.base)).toEqual([-1, 1.58, -0.14, 0.72]);
    expect(xs(s, k.wall)).toEqual([-1, -0.14, 0.72]);
    whole(s, k);
    expect(row(s, k.wall[0] as string)).toEqual(k.wall);
  });

  it("shifts those it passes with nothing in its way where it goes, too", () => {
    const k = kitchen(5, [-1, 0.72]);
    const s = done(move(k.s, k.stove, 1.8));
    expect(xs(s, k.wall)).toEqual([-1, -0.14]);
    whole(s, k);
    expect(row(s, k.wall[0] as string)).toEqual(k.wall);
  });

  it("keeps the hood's height, and is undone as one step", () => {
    const k = kitchen();
    const raised = done(transform(k.s, [k.hood], { by: [0, 0.15, 0] }));
    const s = done(move(raised, k.stove, 0.9));
    expect(at(s, k.hood)[1]).toBe(1.8);
    const back = undo(s);
    expect(xs(back, k.base)).toEqual(xs(k.s, k.base));
    expect(xs(back, k.wall)).toEqual(xs(k.s, k.wall));
    expect(xs(back, [k.hood])).toEqual([-0.14]);
  });

  it("makes way as well when another part moved in the row takes the stove along", () => {
    const k = kitchen();
    const past = done(move(k.s, k.right, -0.9));
    expect(xs(past, k.base)).toEqual([-1, 0.72, -0.14, 1.58]);
    expect(xs(past, k.wall)).toEqual([-1, -0.14, 1.58]);
    whole(past, k);
    // The first cabinet past two: the row closes up behind it.
    const first = done(move(k.s, k.left, 1.8));
    expect(xs(first, k.base)).toEqual([0.72, -1, -0.14, 1.58]);
    expect(xs(first, k.wall)).toEqual([-0.14, 0.72, 1.58]);
    whole(first, k);
  });

  it("makes way when its whole row slides, pushing the cabinets it meets", () => {
    const k = kitchen();
    const base = k.s.editor.model.entities.get(k.stove)?.components
      .parent as string;
    const s = done(move(k.s, base, 0.1));
    expect(xs(s, k.wall)).toEqual([-1, 0.82, 1.68]);
    whole(s, k);
  });

  it("stays where it was with no room for its hood, never on the wall across", () => {
    // On a wall 3 m long, wall cabinets at both its ends leave the hood 21 cm each way.
    let { session: s, ids } = base(room(1.5), [STOVE], 0);
    const stove = ids[0] as string;
    const hood = hang(s, 0, 1.65, HOOD);
    s = hangAll(hood.session, [-1.07, 1.07]).session;
    expect(xs(s, [stove])).toEqual([0]);
    const ok = done(move(s, stove, 0.2));
    expect(at(ok, stove)).toEqual([0.2, 0, -1.55]);
    const refused = move(s, stove, 0.3);
    expect(refused.ok ? [] : refused.violations.map((v) => v.code)).toEqual([
      "held-no-room",
    ]);
    expect(refused.ok ? "" : refused.violations[0]?.message).toBe(
      "There is no room for Hood 1 over Stove 1 there",
    );
  });

  it("leaves a corner wall cabinet in its corner, the row coming away from it", () => {
    const corner = adding(room(3), (s) =>
      place(s, "wall-corner-cabinet@1", { at: [-2.7, 1.45, -1.7] }),
    );
    const from = at(corner.session, corner.id);
    // Side by side from beside it: the corner cabinet, a wall cabinet, the hood, one more.
    const next = hang(corner.session, -2.1);
    const x = at(next.session, next.id)[0] as number;
    expect(row(next.session, next.id)).toHaveLength(2);
    const below = base(next.session, [BASE, STOVE], x);
    const [cabinet, stove] = below.ids as [string, string];
    const hood = hang(below.session, x + W, 1.65, HOOD);
    const last = hang(hood.session, x + 2 * W);
    const s = done(move(last.session, stove, -0.9));
    expect(xs(s, [stove, cabinet])).toEqual([r(x), r(x + W)]);
    whole(s, { stove, hood: hood.id });
    expect(xs(s, [next.id, last.id])).toEqual([r(x + W), r(x + 2 * W)]);
    expect(at(s, corner.id)).toEqual(from);
    expect(row(s, next.id)).toEqual([next.id, last.id]);
  });

  it("swaps two stoves with a hood each, their hoods with them", () => {
    const below = base(room(), [BASE, STOVE, STOVE, BASE]);
    const [, one, two] = below.ids as [string, string, string, string];
    const a = hang(below.session, -0.14, 1.65, HOOD);
    const b = hang(a.session, 0.72, 1.65, HOOD);
    const wall = hangAll(b.session, [-1, 1.58]);
    const s = done(move(wall.session, one, 0.9));
    expect(xs(s, [one, two])).toEqual([0.72, -0.14]);
    whole(s, { stove: one, hood: a.id });
    whole(s, { stove: two, hood: b.id });
    expect(xs(s, wall.ids)).toEqual([-1, 1.58]);
    // One past the other and the cabinet after it.
    const far = done(move(wall.session, one, 1.8));
    expect(xs(far, [one, two])).toEqual([1.58, -0.14]);
    whole(far, { stove: one, hood: a.id });
    whole(far, { stove: two, hood: b.id });
    expect(xs(far, wall.ids)).toEqual([-1, 0.72]);
  });
});

describe("two stoves side by side with a hood each, their row changed", () => {
  /** Stove, stove, cabinet, cabinet from the left, the second stove made first or last. */
  const pair = (secondFirst = false) => {
    let s = room();
    const ids: EntityId[] = [];
    const order = secondFirst ? [1, 0, 2, 3] : [0, 1, 2, 3];
    for (const i of order) {
      const added = base(s, [i < 2 ? STOVE : BASE], -1 + i * W);
      s = added.session;
      ids[i] = added.ids[0] as string;
    }
    const [one, two, third, fourth] = ids as [string, string, string, string];
    const a = hang(s, -1, 1.65, HOOD);
    const b = hang(a.session, -0.14, 1.65, HOOD);
    const wall = hangAll(b.session, [0.72, 1.58]);
    const pairs = [
      { stove: one, hood: a.id },
      { stove: two, hood: b.id },
    ];
    for (const p of pairs) whole(wall.session, p);
    return {
      s: wall.session,
      ids,
      one,
      two,
      third,
      fourth,
      pairs,
      wall: wall.ids,
    };
  };

  it.each([false, true])(
    "moves both hoods past a wall cabinet together (second stove made first: %s)",
    (secondFirst) => {
      const k = pair(secondFirst);
      // The third section before both stoves: its wall cabinet goes along.
      const third = done(move(k.s, k.third, -1.8));
      expect(xs(third, k.ids)).toEqual([-0.14, 0.72, -1, 1.58]);
      expect(xs(third, k.wall)).toEqual([-1, 1.58]);
      for (const p of k.pairs) whole(third, p);
      // The fourth to the front.
      const fourth = done(move(k.s, k.fourth, -2.7));
      expect(xs(fourth, k.ids)).toEqual([-0.14, 0.72, 1.58, -1]);
      expect(xs(fourth, k.wall)).toEqual([-1, 1.58]);
      for (const p of k.pairs) whole(fourth, p);
    },
  );

  it("slides the whole row along with both", () => {
    const k = pair();
    const parent = k.s.editor.model.entities.get(k.one)?.components
      .parent as string;
    const s = done(move(k.s, parent, 0.9));
    expect(xs(s, k.ids)).toEqual([-0.1, 0.76, 1.62, 2.48]);
    for (const p of k.pairs) whole(s, p);
    const [a, b] = xs(s, k.wall) as [number, number];
    expect(a).toBeLessThanOrEqual(r(-0.1 - W));
    expect(b).toBeGreaterThanOrEqual(r(0.76 + W));
  });

  it("closes up with both when a base cabinet before them is deleted", () => {
    // The further stove made first.
    const cabinets = base(room(), [BASE, BASE]);
    const far = base(cabinets.session, [STOVE], -1 + 3 * W);
    const near = base(far.session, [STOVE], -1 + 2 * W);
    const b = hang(near.session, -1 + 3 * W, 1.65, HOOD);
    const a = hang(b.session, -1 + 2 * W, 1.65, HOOD);
    const wall = hangAll(a.session, [-1, -0.14]);
    const s = done(remove(wall.session, cabinets.ids[1] as string));
    whole(s, { stove: near.ids[0] as string, hood: a.id });
    whole(s, { stove: far.ids[0] as string, hood: b.id });
    expect(xs(s, [a.id, b.id])).toEqual([-0.14, 0.72]);
    expect(xs(s, wall.ids)).toEqual([-1, 1.58]);
  });
});

describe("a wall cabinet hanging a little off the hood", () => {
  it.each([0.05, 0.1, 0.25])(
    "goes into the place the hood left, too, %s m off it",
    (gap) => {
      const k = kitchen(5, [-1]);
      const beside = hang(k.s, 3);
      const near = done(
        transform(beside.session, [beside.id], { by: [0.72 - 3, 0, 0] }),
      );
      let s = near;
      if (gap <= 0.1) s = done(move(s, beside.id, gap));
      else for (const by of [0.1, 0.1, 0.05]) s = done(move(s, beside.id, by));
      expect(xs(s, [beside.id])).toEqual([r(0.72 + gap)]);
      const swapped = done(move(s, k.stove, 0.9));
      whole(swapped, k);
      expect(xs(swapped, [k.hood, beside.id, ...k.wall])).toEqual([
        0.72, -0.14, -1,
      ]);
    },
  );
});

describe("a stove with a hood between wall cabinets, its row changed", () => {
  it("closes up with its hood when a base cabinet before it is deleted", () => {
    const below = base(room(), [BASE, BASE, STOVE, BASE]);
    const [, second, stove] = below.ids as [string, string, string, string];
    const hood = hang(below.session, 0.72, 1.65, HOOD);
    const wall = hangAll(hood.session, [-1, -0.14, 1.58]);
    const s = done(remove(wall.session, second));
    expect(xs(s, [stove])).toEqual([-0.14]);
    whole(s, { stove, hood: hood.id });
    expect(xs(s, wall.ids)).toEqual([-1, 0.72, 1.58]);
  });

  it("leaves the wall as it hangs when the stove goes with the cabinet before it", () => {
    const below = base(room(), [BASE, BASE, STOVE, BASE]);
    const [, second, stove] = below.ids as [string, string, string, string];
    const hood = hang(below.session, 0.72, 1.65, HOOD);
    const wall = hangAll(hood.session, [-1, -0.14, 1.58]);
    for (const both of [
      [second, stove],
      [stove, second],
    ]) {
      const s = done(remove(wall.session, both));
      expect(xs(s, [hood.id, ...wall.ids])).toEqual([0.72, -1, -0.14, 1.58]);
    }
    // With the hood too, it leaves its place on the wall open.
    const all = done(remove(wall.session, [second, stove, hood.id]));
    expect(all.editor.model.entities.has(hood.id)).toBe(false);
    expect(xs(all, wall.ids)).toEqual([-1, -0.14, 1.58]);
  });

  it("yields with its hood when a base cabinet is put in before it", () => {
    const k = kitchen();
    const s = done(place(k.s, BASE, { at: [-0.57, 0, -1.5] }));
    expect(xs(s, k.base)).toEqual([-1, 0.72, 1.58, 2.44]);
    whole(s, k);
    expect(xs(s, k.wall)).toEqual([-1, -0.14, 1.58]);
  });

  it("keeps its hood when exchanged for another stove", () => {
    const k = kitchen();
    const s = done(exchange(k.s, [k.stove], "stove-electric@6"));
    const stove = s.steps.at(-1)?.entity as string;
    whole(s, { stove, hood: k.hood });
    expect(xs(s, k.wall)).toEqual([-1, 0.72, 1.58]);
  });

  it("gives its hood to the wall row when deleted", () => {
    const k = kitchen();
    const s = done(remove(k.s, k.stove));
    const [a, b, c] = k.wall as [string, string, string];
    expect(row(s, k.hood)).toEqual([a, k.hood, b, c]);
  });
});

describe("a hood put over a stove where wall cabinets hang", () => {
  /** Three base sections, a stove in the middle, and wall cabinets over them all. */
  const full = (half?: number, from = -1) => {
    const below = base(room(half), [BASE, STOVE, BASE], from);
    const wall = hangAll(below.session, [from, from + W, from + 2 * W]);
    return { s: wall.session, stove: below.ids[1] as string, wall: wall.ids };
  };

  it("opens their row, the cabinets after it shifting along", () => {
    const k = full();
    const hood = hang(k.s, -0.14, 1.65, HOOD);
    whole(hood.session, { stove: k.stove, hood: hood.id });
    expect(xs(hood.session, k.wall)).toEqual([-1, 0.72, 1.58]);
    // So does click to add's first place.
    const [first] = addOptions(k.s, HOOD);
    expect(first && at(first.preview, first.entity)).toEqual([
      -0.14, 1.65, -1.715,
    ]);
  });

  it("shifts those before it where those after it have no room", () => {
    // The wall ends 20 cm after the last cabinet.
    const k = full(2, 0.65 - W);
    expect(xs(k.s, k.wall)).toEqual([-0.21, 0.65, 1.51]);
    const hood = hang(k.s, 0.65, 1.65, HOOD);
    whole(hood.session, { stove: k.stove, hood: hood.id });
    expect(xs(hood.session, k.wall)).toEqual([-1.07, -0.21, 1.51]);
  });

  it("opens it for a hood dragged there from further along the wall", () => {
    const k = full();
    const hood = hang(k.s, 3, 1.65, HOOD);
    const s = done(move(hood.session, hood.id, -3.1));
    whole(s, { stove: k.stove, hood: hood.id });
    expect(xs(s, k.wall)).toEqual([-1, 0.72, 1.58]);
  });

  it("does not go there where neither side has room, and deletes nothing", () => {
    // Four on a wall with room for no fifth: 3.6 m, less 3.44 m.
    const from = -1.29;
    const below = base(room(1.8), [BASE, STOVE, BASE, BASE], from);
    const stove = below.ids[1] as string;
    const wall = hangAll(
      below.session,
      [0, 1, 2, 3].map((i) => from + i * W),
    );
    expect(row(wall.session, wall.ids[0] as string)).toHaveLength(4);
    const hood = place(wall.session, HOOD, { at: [from + W, 1.65, -1.78] });
    // It hangs on another wall instead, as anything placed where it does not fit.
    const s = done(hood);
    const id = s.steps.at(-1)?.entity as string;
    expect(hostOf(s.editor.model, id)).toBeUndefined();
    expect(xs(s, wall.ids)).toEqual(xs(wall.session, wall.ids));
    expect(xs(s, [stove])).toEqual([r(from + W)]);
  });
});

describe("a stove put under a hood in a row of wall cabinets", () => {
  const hung = () => {
    const a = hang(room(), -1);
    const hood = hang(a.session, -0.14, 1.43, HOOD);
    const b = hang(hood.session, 0.72);
    expect(row(b.session, hood.id)).toEqual([a.id, hood.id, b.id]);
    return { s: b.session, hood: hood.id, wall: [a.id, b.id] };
  };

  it("takes it, raised to the lowest its hob allows, the cabinets staying", () => {
    const k = hung();
    const under = adding(k.s, (s) =>
      placeOnFloorAt(s, STOVE, [-0.14, 0, -1.4]),
    );
    const s = under.session;
    whole(s, { stove: under.id, hood: k.hood });
    expect(at(s, k.hood)[1]).toBe(1.65);
    expect(xs(s, k.wall)).toEqual([-1, 0.72]);
    for (const id of k.wall) expect(row(s, id)).toEqual([id]);
    // And then follows it.
    const next = done(placeOnFloorAt(s, BASE, [0.72, 0, -1.4]));
    const moved = done(move(next, under.id, 0.9));
    whole(moved, { stove: under.id, hood: k.hood });
    expect(xs(moved, k.wall)).toEqual([-1, -0.14]);
  });

  it("takes it from a little beside it, pushing the cabinet it comes to", () => {
    const k = hung();
    const under = adding(k.s, (s) => placeOnFloorAt(s, STOVE, [0.06, 0, -1.4]));
    whole(under.session, { stove: under.id, hood: k.hood });
    expect(xs(under.session, k.wall)).toEqual([-1, 0.92]);
  });
});
