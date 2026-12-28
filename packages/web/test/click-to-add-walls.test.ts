import {
  type ActionResult,
  addOptions,
  place,
  type Session,
  startSession,
} from "@space-model/authoring";
import { worldTransform } from "@space-model/core";
import { initialState, reduce } from "@space-model/interaction";
import { kitchenCatalog } from "@space-model/kitchen";
import {
  addSpace,
  addWall,
  architectureCatalog,
  domainModules,
  joinPlanes,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import { placeOnFloorAt } from "../src/session.js";

// Click to add for what hangs on a wall (see "What hangs on a wall" under "Click to add"
// in the spec): in a wall row first, then over a base section, then on a bare wall, at a
// height that makes sense, never on or below the floor.

const CABINET = "wall-cabinet@3";
const LOW = "wall-cabinet-low@3";
const HOOD = "hood-modern@3";
const CORNER = "wall-corner-cabinet@1";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** A closed room, x from -3 to 3 and z from -2 to 2; or only its back wall, z = -2. */
function room(closed = true): Session {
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
  if (!closed) return s;
  wall("right", [3, 0], [-1, 0], "back");
  wall("front", [0, 2], [0, -1], "right");
  wall("left", [-3, 0], [1, 0], "front");
  return done(
    joinPlanes(s, {
      space: "room",
      planes: ["left", "back"],
      corner: "convex",
    }),
  );
}

/** `types` side by side along the back wall, their middles from x = -1, 0.86 m apart. */
function base(s: Session, types: readonly string[]): Session {
  return types.reduce(
    (on, type, i) => done(placeOnFloorAt(on, type, [-1 + i * 0.86, 0, -1.4])),
    s,
  );
}

const KITCHEN = [
  "base-cabinet@5",
  "sink-cabinet@4",
  "stove@6",
  "fridge-built-in@3",
];

/** A wall cabinet hung on the back wall at `x`, its bottom at `y`. */
const hang = (s: Session, x: number, y = 1.45) =>
  done(place(s, CABINET, { at: [x, y, -1.78] }));

const r = (v: number) => Math.round(v * 1e3) / 1e3 + 0;

/** Where each option puts the item: its middle's x and z and its bottom's height. */
const places = (s: Session, item: string, selection: string[] = []) =>
  addOptions(s, item, { selection }).map((o) => {
    const at = worldTransform(o.preview.editor.model, o.entity).position;
    return [r(at[0]), r(at[1]), r(at[2])];
  });

const matesOf = (s: Session, id: string) =>
  (s.editor.model.entities.get(id)?.components.mates ?? []).map(
    (m) => m.connector,
  );

describe("click to add for what hangs on a wall", () => {
  it("offers the middle of each wall of an empty room, at the height it usually hangs", () => {
    const walls = (z: number, x: number, y: number) => [
      [0, y, -z],
      [0, y, z],
      [x, y, 0],
      [-x, y, 0],
    ];
    const sorted = (p: number[][]) => p.map((v) => v.join()).sort();
    expect(sorted(places(room(), CABINET))).toEqual(
      sorted(walls(1.78, 2.78, 1.45)),
    );
    expect(sorted(places(room(), HOOD))).toEqual(
      sorted(walls(1.715, 2.715, 1.43)),
    );
  });

  it("offers a wall of a room not yet closed, at the same height", () => {
    expect(places(room(false), CABINET)).toEqual([[0, 1.45, -1.78]]);
  });

  it("offers places over the base sections with a worktop, 55 cm over it, and no bare wall", () => {
    const s = base(room(), KITCHEN);
    // Not over the stove, which a hood goes over, nor the fridge, which has no worktop.
    for (const item of [CABINET, LOW]) {
      expect(places(s, item)).toEqual([
        [-0.14, 1.45, -1.78],
        [-1, 1.45, -1.78],
      ]);
    }
    const [first] = addOptions(s, CABINET);
    expect(first?.offered).toBe(true);
    // Picked, it lands there, hung on the wall.
    const picked = place(s, CABINET, first?.ask ?? {});
    if (!picked.ok) throw new Error("refused");
    expect(
      worldTransform(picked.session.editor.model, picked.step.entity).position,
    ).toEqual(first?.pose.position);
    expect(matesOf(picked.session, picked.step.entity)).toEqual(["back"]);
  });

  it("leaves out a base section with a wall cabinet over it", () => {
    const s = hang(base(room(), ["base-cabinet@5", "sink-cabinet@4"]), -1);
    // Over the other is the end of the row, offered once.
    expect(places(s, CABINET)).toEqual([
      [-0.14, 1.45, -1.78],
      [-1.86, 1.45, -1.78],
    ]);
  });

  it("offers a row's seams and ends before places over base sections, at the row's height", () => {
    // A row hung higher than usual, over nothing, and a base section away from it.
    let s = base(room(), ["base-cabinet@5"]);
    s = hang(hang(s, 1, 1.9), 1.86, 1.9);
    const at = places(s, CABINET);
    expect(at.slice(0, 2).every(([, y]) => y === 1.9)).toBe(true);
    expect(at.at(-1)).toEqual([-1, 1.45, -1.78]);
    // A row far from the height the item usually hangs at takes it in all the same.
    const options = addOptions(s, CABINET);
    const joined = options[0];
    expect(matesOf(joined?.preview as Session, joined?.entity ?? "")).toEqual(
      expect.arrayContaining(["back", "left"]),
    );
  });

  it("offers a hood only the stove without one, as low as the hob allows", () => {
    let s = base(room(), KITCHEN);
    expect(places(s, HOOD)).toEqual([[0.72, 1.65, -1.715]]);
    // Not in a wall row either, too low over the hob, nor with a part of it selected.
    s = hang(s, -1);
    const row = [...s.editor.model.entities.values()].find(
      (e) => e.components.instanceOf === CABINET,
    );
    expect(places(s, HOOD)).toEqual([[0.72, 1.65, -1.715]]);
    expect(places(s, HOOD, [row?.id ?? ""])).toEqual([[0.72, 1.65, -1.715]]);
  });

  it("offers a second hood no place over a stove that has one", () => {
    let s = base(room(), KITCHEN);
    s = done(place(s, HOOD, addOptions(s, HOOD)[0]?.ask ?? {}));
    const options = addOptions(s, HOOD);
    expect(options.length).toBeGreaterThan(0);
    for (const o of options) {
      expect(matesOf(o.preview, o.entity)).toContain("back");
      expect(matesOf(o.preview, o.entity)).not.toContain("stove");
      expect(r(o.pose.position[1])).toBe(1.43);
    }
  });

  it("offers a bare wall first when it is selected", () => {
    const s = base(room(), KITCHEN);
    expect(places(s, CABINET, ["right"])).toEqual([
      [2.78, 1.45, 0],
      [-0.14, 1.45, -1.78],
      [-1, 1.45, -1.78],
    ]);
    // As the web view selects it: the plane picked, beside no entity chosen.
    const picked = reduce(initialState(s), { type: "plane", plane: "right" });
    const { adding } = reduce(picked, { type: "offer", item: CABINET });
    const [first] = adding?.options ?? [];
    expect(first?.bySelection).toBe(true);
    expect(r(first?.pose.position[0] ?? 0)).toBe(2.78);
    // The floor picked is not every wall that meets it.
    expect(places(s, CABINET, ["room-floor"])).toEqual(places(s, CABINET));
  });

  it("offers no bare wall right over a stove or the fridge", () => {
    for (const type of ["stove@6", "fridge-built-in@3"]) {
      const s = done(placeOnFloorAt(room(), type, [0, 0, -1.4]));
      const back = places(s, CABINET).filter(([, , z]) => z === -1.78);
      expect(back).toEqual([[-1.5, 1.45, -1.78]]);
    }
  });

  it("offers a hood over its stove alone, the wall cabinet there making way", () => {
    let s = base(room(), ["base-cabinet@5", "stove@6"]);
    s = hang(hang(s, -0.14), -1);
    expect(places(s, HOOD)).toEqual([[-0.14, 1.65, -1.715]]);
  });

  it("offers a hood no bare wall while a wall row has room, where its stove has one", () => {
    let s = base(room(), ["base-cabinet@5", "stove@6"]);
    s = done(place(s, HOOD, { at: [-0.14, 1.65, -1.78] }));
    s = hang(s, -1);
    const options = addOptions(s, HOOD);
    expect(options.length).toBeGreaterThan(1);
    for (const o of options)
      expect(
        matesOf(o.preview, o.entity).some((c) => c === "left" || c === "right"),
      ).toBe(true);
  });

  it("offers a wall cabinet and a hood both sides of a corner cabinet", () => {
    const empty = room();
    let s = done(place(empty, CORNER, addOptions(empty, CORNER)[0]?.ask ?? {}));
    const [corner] = places(empty, CORNER);
    expect(corner).toEqual([2.785, 1.45, -1.79]);
    expect(places(s, CABINET)).toHaveLength(2);
    expect(places(s, CABINET)).toEqual(
      expect.arrayContaining([
        [2.14, 1.45, -1.78],
        [2.78, 1.45, -1.13],
      ]),
    );
    expect(places(s, HOOD)).toHaveLength(2);
    // Still both once one side is taken: the row's two ends, and its seam.
    s = done(place(s, CABINET, addOptions(s, CABINET)[0]?.ask ?? {}));
    const walls = new Set(places(s, CABINET).map(([, , z]) => z === -1.78));
    expect(walls.size).toBe(2);
  });

  it("offers a window a wall of a room not yet closed", () => {
    const editor = room(false).editor.fork();
    expect(editor.install(architectureCatalog).ok).toBe(true);
    const s = { ...room(false), editor };
    expect(places(s, "window@1")).toEqual([[0, 0.7, -2]]);
  });

  it("offers a corner wall cabinet each corner, at the height of a wall row", () => {
    const at = places(room(), CORNER);
    expect(at).toHaveLength(4);
    for (const [x, y, z] of at) {
      expect(y).toBe(1.45);
      expect(Math.abs(x as number)).toBeGreaterThan(2.7);
      expect(Math.abs(z as number)).toBeGreaterThan(1.7);
    }
  });

  it("offers a base section the middle of a bare wall, not its end", () => {
    const at = places(room(), "base-cabinet@5");
    expect(at).toHaveLength(4);
    for (const [x, , z] of at) expect(x === 0 || z === 0).toBe(true);
  });
});
