import type { Catalog, Command, Transform } from "@space-model/core";
import { incomplete, rowOfPart, worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  attachingConnectors,
  isFreeRun,
  type Landing,
  land,
  landingsOf,
  linesNear,
  place,
  remove,
  requiredConnectors,
  runOf,
  runPartAlong,
  runRootOf,
  type Session,
  startSession,
  transform,
  undo,
} from "../src/index.js";
import { byTo, landAlong, landRow, landRowAlong } from "./land-along.js";
import { placeAlong, placeAt } from "./placing.js";
import { bottom, floorKinds, world } from "./world.js";

// A wall whose foot is a line without end along its x axis, and sections 0.6 m wide and
// deep that stand on it by their back and line up side by side.
const catalog: Catalog = {
  name: "runs",
  connectorKinds: {
    ...floorKinds,
    foot: { matesWith: ["back"] },
    back: { matesWith: ["foot"] },
    side: { matesWith: ["side"] },
    "table-end": { matesWith: ["table-end"] },
    rest: { matesWith: ["rest"] },
    plug: { matesWith: ["socket"] },
    socket: { matesWith: ["plug"] },
  },
  types: [
    {
      id: "wall@1",
      connectors: [
        {
          name: "foot",
          kind: "foot",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0] },
        },
      ],
    },
    {
      // A wall 2.4 m long whose foot starts 0.6 m in from its left end.
      id: "short-wall@1",
      connectors: [
        {
          name: "foot",
          kind: "foot",
          frame: { position: [0.6, 0, 0] },
          line: { direction: [1, 0, 0], ends: [-0.6, 1.8] },
        },
      ],
    },
    {
      id: "section@1",
      label: "Section",
      categories: ["section"],
      connectors: [
        {
          name: "back",
          kind: "back",
          frame: { position: [0, 0, -0.3] },
          required: "when-available",
        },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
        bottom,
      ],
      envelope: { size: [0.6, 0.9, 0.6], min: [-0.3, 0, -0.3] },
      behaviours: [{ type: "no-overlap" }],
      run: { back: "back", left: "left", right: "right" },
    },
    {
      // As a section, but 0.9 m deep, so it joins rows on the floor from 45 cm off.
      id: "deep-section@1",
      label: "Deep section",
      connectors: [
        {
          name: "back",
          kind: "back",
          frame: { position: [0, 0, -0.45] },
          required: "when-available",
        },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
        bottom,
      ],
      envelope: { size: [0.6, 0.9, 0.9], min: [-0.3, 0, -0.45] },
      behaviours: [{ type: "no-overlap" }],
      run: { back: "back", left: "left", right: "right" },
    },
    {
      // As a section, with a plug it always needs, which nothing in these models offers:
      // it shows under Incomplete wherever it stands.
      id: "plugged-section@1",
      label: "Plugged section",
      connectors: [
        {
          name: "back",
          kind: "back",
          frame: { position: [0, 0, -0.3] },
          required: "when-available",
        },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
        {
          name: "plug",
          kind: "plug",
          frame: { position: [0, 0.9, 0] },
          required: true,
        },
        bottom,
      ],
      envelope: { size: [0.6, 0.9, 0.6], min: [-0.3, 0, -0.3] },
      behaviours: [{ type: "no-overlap" }],
      run: { back: "back", left: "left", right: "right" },
    },
    {
      // A conference table 1.2 m long that joins others end to end. Its row's back mates
      // nothing a wall offers, so it stands on the floor even in a room.
      id: "table@1",
      label: "Table",
      connectors: [
        { name: "rest", kind: "rest", frame: { position: [0, 0, -0.4] } },
        { name: "left", kind: "table-end", frame: { position: [-0.6, 0, 0] } },
        { name: "right", kind: "table-end", frame: { position: [0.6, 0, 0] } },
        bottom,
      ],
      envelope: { size: [1.2, 0.75, 0.8], min: [-0.6, 0, -0.4] },
      behaviours: [{ type: "no-overlap" }],
      run: { back: "rest", left: "left", right: "right" },
    },
  ],
};

const foot = { entity: "wall", connector: "foot" };

function start(wall: Transform = { position: [0, 0, 0] }): Session {
  const seed: Command[] = [
    { type: "CreateEntity", id: "wall", instanceOf: "wall@1", transform: wall },
  ];
  let n = 0;
  return startSession(catalog, seed, {
    actor: "test",
    modules: [world],
    newId: () => `s${++n}`,
  });
}

/**
 * A row of sections at each x on the floor, and then a wall at `wall` drawn behind it:
 * placed with the wall there, they would go onto it.
 */
function freeRowThenWall(wall: Transform, ...xs: number[]): Session {
  let n = 0;
  let session = startSession(catalog, [], {
    actor: "test",
    newId: () => `s${++n}`,
  });
  for (const x of xs)
    session = ok(placeAt(session, "section@1", { position: [x, 0, 0] }));
  const drawn = session.editor.dispatch({
    type: "CreateEntity",
    id: "wall",
    instanceOf: "wall@1",
    transform: wall,
  });
  if (!drawn.ok) throw new Error("the wall is not drawn");
  return session;
}

function ok(result: ActionResult): Session {
  if (!result.ok) {
    throw new Error(result.violations.map((v) => v.message).join("; "));
  }
  return result.session;
}

/** Places sections at each `along` in turn. */
function withSections(...alongs: number[]): Session {
  let session = start();
  for (const along of alongs) {
    session = ok(placeAlong(session, "section@1", foot, along));
  }
  return session;
}

const x = (session: Session, id: string) =>
  worldTransform(session.editor.model, id).position[0];

describe("runs along a line", () => {
  it("places a part on the line, its back against it", () => {
    const session = withSections(1);
    expect(worldTransform(session.editor.model, "s1")).toEqual({
      position: [1, 0, 0.3],
      yaw: 0,
    });
    expect(runRootOf(session.editor.model, "s1")).toEqual({
      root: "s1",
      line: foot,
    });
    expect(session.steps.at(-1)?.label).toBe("Add Section 1");
  });

  it("snaps a part placed near the end of a run to it, hanging on its side", () => {
    const session = withSections(1, 1.65, 0.38);
    const model = session.editor.model;
    expect(x(session, "s2")).toBeCloseTo(1.6, 9);
    expect(x(session, "s3")).toBeCloseTo(0.4, 9);
    expect(runOf(model, "s1")).toEqual(["s3", "s1", "s2"]);
    // Every part stands on the line by its back (the owner, 20 Dec 2026), so the run's
    // root is its first part on it.
    expect(runRootOf(model, "s2")?.root).toBe("s3");
    const onLine = (id: string) =>
      model.entities
        .get(id)
        ?.components.mates?.some((m) => m.along !== undefined);
    expect([onLine("s1"), onLine("s2"), onLine("s3")]).toEqual([
      true,
      true,
      true,
    ]);
  });

  it("leaves a part placed further than the snap distance on its own", () => {
    const session = withSections(1, 2);
    expect(x(session, "s2")).toBeCloseTo(2, 9);
    expect(runOf(session.editor.model, "s2")).toEqual(["s2"]);
  });

  it("snaps a part dropped overlapping the end of a run back out to it", () => {
    // Its left side at 1.15 is 15 cm into the run, which ends at 1.3.
    const session = withSections(1, 1.45);
    expect(x(session, "s2")).toBeCloseTo(1.6, 9);
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2"]);
  });

  it("puts a part placed over a run's end in front of it or behind it", () => {
    // s1 spans 0.7..1.3. Placed at 0.9, before s1's back, s2 goes in front of it.
    let session = ok(placeAlong(withSections(1), "section@1", foot, 0.9));
    expect(runOf(session.editor.model, "s1")).toEqual(["s2", "s1"]);
    expect(x(session, "s2")).toBeCloseTo(0.4, 9);
    expect(x(session, "s1")).toBeCloseTo(1, 9);
    // Placed at 1.2, past s1's back, it goes behind it.
    session = ok(placeAlong(withSections(1), "section@1", foot, 1.2));
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2"]);
    expect(x(session, "s2")).toBeCloseTo(1.6, 9);
  });

  it("inserts a part dropped in the middle of a row, the parts after it yielding", () => {
    // A row of three at 1, 1.6 and 2.2, and s4 alone at 4, dragged in at 1.5.
    let session = withSections(1, 1.6, 2.2, 4);
    session = ok(landAlong(session, "s4", 1.5));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s4", "s2", "s3"]);
    expect(["s1", "s4", "s2", "s3"].map((id) => x(session, id))).toEqual([
      expect.closeTo(1, 9),
      expect.closeTo(1.6, 9),
      expect.closeTo(2.2, 9),
      expect.closeTo(2.8, 9),
    ]);
    // A new part placed in the middle yields the same way.
    session = ok(placeAlong(withSections(1, 1.6), "section@1", foot, 1.35));
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s3", "s2"]);
    expect(x(session, "s2")).toBeCloseTo(2.2, 9);
  });

  it("takes an end part of one row into the middle of another", () => {
    // Rows s1–s2 (1, 1.6) and s3–s4 (4, 4.6); s4 dragged into the first at 1.4.
    let session = withSections(1, 1.6, 4, 4.6);
    session = ok(landAlong(session, "s4", 1.4));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s4", "s2"]);
    expect(runOf(model, "s3")).toEqual(["s3"]);
    expect(x(session, "s3")).toBeCloseTo(4, 9);
    expect(x(session, "s2")).toBeCloseTo(2.2, 9);
  });

  it("joins two runs when a part fills the gap between them", () => {
    // A run ends at 0.3 and another starts at 0.95: a part snapped to the first ends at
    // 0.9, within the snap distance of the second, which moves 5 cm to meet it.
    const session = withSections(0, 1.25, 0.62);
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s3", "s2"]);
    expect(x(session, "s3")).toBeCloseTo(0.6, 9);
    expect(x(session, "s2")).toBeCloseTo(1.2, 9);
    expect(runRootOf(model, "s2")?.root).toBe("s1");
  });

  it("stands every part of two runs joined by a part filling the gap on the line", () => {
    // The larger run, taken off the line to be joined, stands on it again (fixed after a
    // review, 20 Dec 2026).
    const session = withSections(1, 2.2, 2.8, 3.4, 1.6);
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s5", "s2", "s3", "s4"]);
    for (const [id, along] of [
      ["s1", 1],
      ["s5", 1.6],
      ["s2", 2.2],
      ["s3", 2.8],
      ["s4", 3.4],
    ] as const) {
      expect(x(session, id)).toBeCloseTo(along, 9);
      expect(
        model.entities
          .get(id)
          ?.components.mates?.find((m) => m.connector === "back")?.along,
      ).toBeCloseTo(along, 9);
    }
  });

  it("slides the row itself along its wall, its parts' backs with it", () => {
    const session = withSections(1, 1.6, 2.2);
    const row = rowOfPart(session.editor.model, "s1") as string;
    const moved = ok(land(session, row, byTo(session, "s1", 2)));
    const model = moved.editor.model;
    expect(["s1", "s2", "s3"].map((id) => x(moved, id))).toEqual([2, 2.6, 3.2]);
    for (const [id, along] of [
      ["s1", 2],
      ["s2", 2.6],
      ["s3", 3.2],
    ] as const)
      expect(
        model.entities
          .get(id)
          ?.components.mates?.find((m) => m.connector === "back")?.along,
      ).toBeCloseTo(along, 9);
    // The row stands where its first part does.
    expect(worldTransform(model, row)).toEqual(worldTransform(model, "s1"));
  });

  it("deletes the row itself with its parts, as one step", () => {
    const session = withSections(1, 1.6, 2.2);
    const row = rowOfPart(session.editor.model, "s1") as string;
    const done = ok(remove(session, row));
    const model = done.editor.model;
    for (const id of [row, "s1", "s2", "s3"])
      expect(model.entities.has(id)).toBe(false);
    expect(undo(done).editor.model).toEqual(session.editor.model);
  });

  it("slides a whole run, whichever part it is moved by", () => {
    const session = ok(landRowAlong(withSections(1, 1.6, 2.2), "s2", 2.1));
    expect(
      [x(session, "s1"), x(session, "s2"), x(session, "s3")].map((v) =>
        Number(v.toFixed(9)),
      ),
    ).toEqual([1.5, 2.1, 2.7]);
    expect(session.steps.at(-1)?.label).toBe(
      "Move the run of 3 with Section 2",
    );
    const back = undo(session);
    expect(x(back, "s1")).toBeCloseTo(1, 9);
  });

  it("slides a whole run with a part that needs what nothing offers, by any part", () => {
    // The plugged section shows under Incomplete before and after: the landing does not
    // ask the move to meet what nothing could meet, nor another part's need.
    let session = withSections(1);
    session = ok(placeAlong(session, "plugged-section@1", foot, 1.6));
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2"]);
    const plugged = (s: Session) =>
      incomplete(s.editor.model).map((g) => g.entity);
    expect(plugged(session)).toEqual(["s2"]);
    for (const by of ["s1", "s2"]) {
      const moved = ok(landRowAlong(session, by, by === "s1" ? 2 : 2.6));
      expect(x(moved, "s1")).toBeCloseTo(2, 9);
      expect(x(moved, "s2")).toBeCloseTo(2.6, 9);
      expect(plugged(moved)).toEqual(["s2"]);
    }
    // Moved alone, out of the row along the wall, too.
    const alone = ok(landAlong(session, "s2", 3));
    expect(x(alone, "s2")).toBeCloseTo(3, 9);
  });

  it("snaps a slid run to another run's end", () => {
    let session = withSections(0, 2, 2.6);
    session = ok(landRowAlong(session, "s1", 1.35));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s2", "s3"]);
    expect(x(session, "s1")).toBeCloseTo(1.4, 9);
  });

  it("takes a part out of the middle of its run, the rest closing up", () => {
    const session = ok(landAlong(withSections(1, 1.6, 2.2), "s2", 5));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s3"]);
    expect(runOf(model, "s2")).toEqual(["s2"]);
    expect(x(session, "s1")).toBeCloseTo(1, 9);
    expect(x(session, "s3")).toBeCloseTo(1.6, 9);
    expect(x(session, "s2")).toBeCloseTo(5, 9);
  });

  it("reorders a row once a part's back passes a neighbour's", () => {
    // s1 dragged right: just short of s2's back it keeps its place; past it, it swaps.
    const short = landAlong(withSections(1, 1.6, 2.2), "s1", 1.55);
    expect(short.ok).toBe(false);
    if (!short.ok) {
      expect(short.violations.map((v) => v.code)).toEqual(["in-place"]);
    }
    let session = ok(landAlong(withSections(1, 1.6, 2.2), "s1", 1.65));
    expect(runOf(session.editor.model, "s1")).toEqual(["s2", "s1", "s3"]);
    expect([x(session, "s2"), x(session, "s1"), x(session, "s3")]).toEqual([
      expect.closeTo(1, 9),
      expect.closeTo(1.6, 9),
      expect.closeTo(2.2, 9),
    ]);
    // Past s3's back too, it goes to the end; dragged back to the front, it is first again.
    session = ok(landAlong(withSections(1, 1.6, 2.2), "s1", 2.25));
    expect(runOf(session.editor.model, "s1")).toEqual(["s2", "s3", "s1"]);
    session = ok(landAlong(session, "s1", 0.9));
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2", "s3"]);
    expect(x(session, "s1")).toBeCloseTo(1, 9);
    expect(x(session, "s3")).toBeCloseTo(2.2, 9);
  });

  it("moves a part in the middle to the front of its row", () => {
    const session = ok(landAlong(withSections(1, 1.6, 2.2), "s3", 0.8));
    expect(runOf(session.editor.model, "s1")).toEqual(["s3", "s1", "s2"]);
    expect(x(session, "s3")).toBeCloseTo(1, 9);
    expect(x(session, "s2")).toBeCloseTo(2.2, 9);
  });

  it("takes an end part out of its run, keeping it on the line", () => {
    const session = ok(landAlong(withSections(1, 1.6, 2.2), "s3", 4));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s2"]);
    expect(runOf(model, "s3")).toEqual(["s3"]);
    expect(x(session, "s3")).toBeCloseTo(4, 9);
    expect(runPartAlong(model, "s3")).toBeCloseTo(4, 9);
    expect(x(session, "s2")).toBeCloseTo(1.6, 9);
  });

  it("takes the root out of its run, the rest standing on the line where it was", () => {
    const session = ok(landAlong(withSections(1, 1.6, 2.2), "s1", -2));
    const model = session.editor.model;
    expect(runOf(model, "s2")).toEqual(["s2", "s3"]);
    expect(runRootOf(model, "s3")?.root).toBe("s2");
    expect(
      [x(session, "s1"), x(session, "s2"), x(session, "s3")].map((v) =>
        Number(v.toFixed(9)),
      ),
    ).toEqual([-2, 1.6, 2.2]);
  });

  it("leaves an end part in its row when it is dropped near it", () => {
    const result = landAlong(withSections(1, 1.6), "s2", 1.67);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.violations.map((v) => v.code)).toEqual(["in-place"]);
    }
  });

  it("deletes a part in the middle, the row closing up behind it", () => {
    // A row always closes up when a part leaves it (the owner, 16 Dec 2026).
    const session = ok(remove(withSections(1, 1.6, 2.2), "s2"));
    const model = session.editor.model;
    expect(model.entities.has("s2")).toBe(false);
    expect(runOf(model, "s1")).toEqual(["s1", "s3"]);
    expect(x(session, "s1")).toBeCloseTo(1, 9);
    expect(x(session, "s3")).toBeCloseTo(1.6, 9);
    expect(runRootOf(model, "s3")?.root).toBe("s1");
  });

  it("deletes the root, the row closing up and keeping its first part", () => {
    const session = ok(remove(withSections(1, 1.6, 0.4), "s1"));
    const model = session.editor.model;
    expect(runOf(model, "s3")).toEqual(["s3", "s2"]);
    expect(x(session, "s3")).toBeCloseTo(0.4, 9);
    expect(x(session, "s2")).toBeCloseTo(1, 9);
    expect(runRootOf(model, "s2")?.root).toBe("s3");
  });

  describe("a row with a part held in a place of its own", () => {
    // Sections, one of which also perches on a rail along the wall's foot.
    const perching: Catalog = {
      ...catalog,
      connectorKinds: {
        ...catalog.connectorKinds,
        perch: { matesWith: ["rail"] },
        rail: { matesWith: ["perch"] },
      },
      types: [
        ...catalog.types,
        {
          id: "rail@1",
          connectors: [
            {
              name: "line",
              kind: "rail",
              frame: { position: [0, 0, 0] },
              line: { direction: [1, 0, 0] },
            },
          ],
        },
        {
          id: "perched@1",
          label: "Perched",
          connectors: [
            { name: "back", kind: "back", frame: { position: [0, 0, -0.3] } },
            { name: "perch", kind: "perch", frame: { position: [0, 0, -0.3] } },
            { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
            { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
          ],
          run: { back: "back", left: "left", right: "right" },
        },
      ],
    };

    /**
     * s1, p and s3 side by side from 1 m, p perched on the rail, then the parts `onWall`
     * on the wall by their backs.
     */
    function perched(...onWall: ("s1" | "p" | "s3")[]): Session {
      const at = { s1: 1, p: 1.6, s3: 2.2 };
      const seed: Command[] = [
        {
          type: "CreateEntity",
          id: "wall",
          instanceOf: "wall@1",
          transform: { position: [0, 0, 0] },
        },
        {
          type: "CreateEntity",
          id: "rail",
          instanceOf: "rail@1",
          transform: { position: [0, 0, 0] },
        },
        { type: "CreateEntity", id: "s1", instanceOf: "section@1" },
        { type: "CreateEntity", id: "p", instanceOf: "perched@1" },
        { type: "CreateEntity", id: "s3", instanceOf: "section@1" },
        {
          type: "Connect",
          from: { entity: "p", connector: "perch" },
          to: { entity: "rail", connector: "line" },
          along: 1.6,
        },
        {
          type: "Connect",
          from: { entity: "s1", connector: "right" },
          to: { entity: "p", connector: "left" },
        },
        {
          type: "Connect",
          from: { entity: "s3", connector: "left" },
          to: { entity: "p", connector: "right" },
        },
        ...onWall.map(
          (id): Command => ({
            type: "Connect",
            from: { entity: id, connector: "back" },
            to: foot,
            along: at[id],
          }),
        ),
      ];
      return startSession(perching, seed, { actor: "test" });
    }

    it("deletes the part, the row closing up, where its hold is not the row's", () => {
      const session = ok(remove(perched("s1"), "p"));
      const model = session.editor.model;
      expect(runOf(model, "s1")).toEqual(["s1", "s3"]);
      expect(x(session, "s1")).toBeCloseTo(1, 9);
      expect(x(session, "s3")).toBeCloseTo(1.6, 9);
    });

    it("deletes it where it stood the row on the wall, as no hold is handed over", () => {
      // Its back on the wall stood the others on it too (the owner, 20 Dec 2026), so they
      // close up behind it on their own backs.
      const session = ok(remove(perched("p"), "p"));
      const model = session.editor.model;
      expect(runOf(model, "s1")).toEqual(["s1", "s3"]);
      expect(x(session, "s1")).toBeCloseTo(1, 9);
      expect(x(session, "s3")).toBeCloseTo(1.6, 9);
    });
  });

  it("follows a turned line, the parts facing away from it", () => {
    // Turned a quarter anticlockwise: the line runs along -z, and parts face +x.
    let session = start({ position: [5, 0, 5], yaw: Math.PI / 2 });
    session = ok(placeAlong(session, "section@1", foot, 1));
    session = ok(placeAlong(session, "section@1", foot, 1.62));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s2"]);
    const at = worldTransform(model, "s2");
    expect(at.position[0]).toBeCloseTo(5.3, 9);
    expect(at.position[2]).toBeCloseTo(5 - 1.6, 9);
    expect(at.yaw).toBeCloseTo(Math.PI / 2, 9);
  });

  it("finds the lines a part can stand on, nearest first", () => {
    const session = start();
    expect(linesNear(session.editor.model, "section@1", [2, 0, 0.7])).toEqual([
      { line: foot, along: 2, distance: expect.closeTo(0.7, 9) },
    ]);
  });

  it("places a part against the nearest line however far from it", () => {
    const session = ok(
      placeAt(start(), "section@1", { position: [2, 0, 0.3] }),
    );
    expect(x(session, "s1")).toBeCloseTo(2, 9);
    // As a moved one goes (the place intent, 18 Dec 2026): no reach.
    const far = ok(placeAt(start(), "section@1", { position: [2, 0, 3] }));
    expect(runRootOf(far.editor.model, "s1")?.line).toEqual(foot);
    expect(x(far, "s1")).toBeCloseTo(2, 9);
  });

  it("deletes a whole run in one step", () => {
    const before = withSections(1, 1.6, 2.2, 5);
    const session = ok(remove(before, runOf(before.editor.model, "s2")));
    const model = session.editor.model;
    // s4 stays, in its row.
    expect([...model.entities.keys()].filter((id) => id !== "wall")).toEqual([
      "s4",
      "s4.row",
    ]);
    expect(session.steps.at(-1)?.label).toBe(
      "Delete Section 1, Section 2 and Section 3",
    );
  });

  it("names a selection of more than three by its first and how many more", () => {
    const before = withSections(1, 1.6, 2.2, 2.8);
    const session = ok(remove(before, runOf(before.editor.model, "s1")));
    expect(session.steps.at(-1)?.label).toBe("Delete Section 1 and 3 more");
  });
});

describe("runs round a corner", () => {
  // Wall A's foot runs along +x from the origin, its parts facing +z. Wall B's runs from
  // (0, 0, 5) along -z, its parts facing +x: they meet at the origin.
  const wallB = { entity: "wallB", connector: "foot" };
  function corner(): Session {
    const seed: Command[] = [
      {
        type: "CreateEntity",
        id: "wall",
        instanceOf: "wall@1",
        transform: { position: [0, 0, 0] },
      },
      {
        type: "CreateEntity",
        id: "wallB",
        instanceOf: "wall@1",
        transform: { position: [0, 0, 5], yaw: Math.PI / 2 },
      },
    ];
    let n = 0;
    return startSession(catalog, seed, {
      actor: "test",
      newId: () => `s${++n}`,
    });
  }
  const at = (session: Session, id: string) => {
    const t = worldTransform(session.editor.model, id);
    return [
      Number(t.position[0].toFixed(9)),
      Number(t.position[2].toFixed(9)),
      Number((t.yaw ?? 0).toFixed(9)),
    ];
  };

  it("targets the other wall once the part's middle is nearer to it", () => {
    const model = ok(placeAlong(corner(), "section@1", foot, 2)).editor.model;
    // The first line its back lands on, and where along it, as the landing lists them.
    const first = (by: [number, number, number]) => {
      const l = landingsOf(model, "s1", by).find((l) => l.connector === "back");
      return { line: l?.target, along: l?.along };
    };
    // Its middle is at (2, 0.3). Moved to (1, 0.4), wall A is still nearer.
    expect(first([-1, 0, 0.1])).toEqual({
      line: foot,
      along: expect.closeTo(1, 9),
    });
    // Moved to (0.25, 1.5), wall B is nearer: 1.5 m along it from z = 5 is 3.5.
    expect(first([-1.75, 0, 1.2])).toEqual({
      line: wallB,
      along: expect.closeTo(3.5, 9),
    });
  });

  it("turns a part onto the other wall, facing away from it", () => {
    let session = ok(placeAlong(corner(), "section@1", foot, 2));
    session = ok(landAlong(session, "s1", 3.5, wallB));
    expect(at(session, "s1")).toEqual([
      0.3,
      1.5,
      Number((Math.PI / 2).toFixed(9)),
    ]);
    expect(runRootOf(session.editor.model, "s1")).toEqual({
      root: "s1",
      line: wallB,
    });
  });

  it("stops against the front of a part on the other wall", () => {
    // s1 stands in the corner on wall A, over x 0..0.6 and z 0..0.6, facing +z.
    let session = ok(placeAlong(corner(), "section@1", foot, 0.3));
    session = ok(placeAlong(session, "section@1", foot, 3));
    // Asked to stand 0.4 m from the corner on wall B, nearer to it than to wall A, s2
    // would be in s1: it stops at s1's front instead, its middle 0.9 m from the corner.
    session = ok(landAlong(session, "s2", 4.6, wallB));
    expect(at(session, "s2").slice(0, 2)).toEqual([0.3, 0.9]);
  });

  it("turns the row itself onto the other wall, it standing where its first part does", () => {
    let session = ok(placeAlong(corner(), "section@1", foot, 2));
    session = ok(placeAlong(session, "section@1", foot, 2.6));
    const row = rowOfPart(session.editor.model, "s1") as string;
    session = ok(land(session, row, byTo(session, "s1", 3, wallB)));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s2"]);
    expect(rowOfPart(model, "s2")).toBe(row);
    for (const id of ["s1", "s2"])
      expect(
        model.entities
          .get(id)
          ?.components.mates?.find((m) => m.connector === "back")?.other,
      ).toEqual(wallB);
    // Along wall B, left to right as seen facing the parts, runs towards -z; the row is
    // moved from its own origin, its first part's, not from its first part's middle.
    const [s1x, s1z] = at(session, "s1");
    const [s2x, s2z] = at(session, "s2");
    expect([s1x, s2x]).toEqual([0.3, 0.3]);
    expect((s1z as number) - (s2z as number)).toBeCloseTo(0.6, 9);
    expect(worldTransform(model, row)).toEqual(worldTransform(model, "s1"));
  });

  it("turns a whole row onto the other wall, keeping it together", () => {
    let session = ok(placeAlong(corner(), "section@1", foot, 2));
    session = ok(placeAlong(session, "section@1", foot, 2.6));
    session = ok(landRowAlong(session, "s1", 3, wallB));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s2"]);
    expect(runRootOf(model, "s2")?.line).toEqual(wallB);
    // Along wall B, left to right as seen facing the parts, runs towards -z.
    expect(at(session, "s1").slice(0, 2)).toEqual([0.3, 2]);
    expect(at(session, "s2").slice(0, 2)).toEqual([0.3, 1.4]);
  });
});

// The short wall's foot runs from x = 0 to 2.4, four sections long.
function short(...alongs: number[]): Session {
  const seed: Command[] = [
    {
      type: "CreateEntity",
      id: "wall",
      instanceOf: "short-wall@1",
      transform: { position: [0, 0, 0] },
    },
  ];
  let n = 0;
  let session = startSession(catalog, seed, {
    actor: "test",
    newId: () => `s${++n}`,
  });
  for (const along of alongs) {
    session = ok(placeAlong(session, "section@1", foot, along));
  }
  return session;
}

describe("moving a part by the landing", () => {
  const sides = (landings: readonly Landing[]) =>
    landings
      .filter((l) => l.target?.connector !== "foot")
      .map((l) => `${l.connector}>${l.target?.entity}.${l.target?.connector}`);

  it("offers the seams of the rows on its line as landings, after the place asked for", () => {
    // A row of three at 1, 1.6 and 2.2, and s4 alone at 4, moved to stand at 1.5.
    const model = withSections(1, 1.6, 2.2, 4).editor.model;
    const landings = landingsOf(model, "s4", [-2.5, 0, 0]);
    expect(landings[0]?.target).toEqual(foot);
    expect(landings[0]?.along).toBeCloseTo(1.5, 9);
    // Nearest its middle first: the seam after s1 at 1.3, then after s2 at 1.9; each
    // with the parts after it yielding first, then those before it.
    expect(sides(landings).slice(0, 4)).toEqual([
      "left>s1.right",
      "left>s1.right",
      "left>s2.right",
      "left>s2.right",
    ]);
    expect(sides(landings)).toContain("right>s1.left");
    expect(sides(landings)).toContain("left>s3.right");
  });

  it("takes a part out of its row and into a seam of another in one move", () => {
    // Rows s1–s2 (1, 1.6) and s3–s4 (4, 4.6); s3, which holds its row, moved to 1.4.
    const session = ok(land(withSections(1, 1.6, 4, 4.6), "s3", [-2.6, 0, 0]));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s3", "s2"]);
    expect(runOf(model, "s4")).toEqual(["s4"]);
    expect(x(session, "s3")).toBeCloseTo(1.6, 9);
    expect(x(session, "s2")).toBeCloseTo(2.2, 9);
    expect(x(session, "s4")).toBeCloseTo(4.6, 9);
    expect(session.steps.at(-1)?.label).toBe("Move Section 3");
  });

  it("snaps a part to a row's end, and stays in its row when taken no further", () => {
    // s4 alone at 3.2, moved to 2.9: within 30 cm of the row's end at 2.5, it joins it.
    let session = withSections(1, 1.6, 2.2, 3.2);
    expect(runOf(session.editor.model, "s4")).toEqual(["s4"]);
    session = ok(land(session, "s4", [-0.3, 0, 0]));
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2", "s3", "s4"]);
    expect(x(session, "s4")).toBeCloseTo(2.8, 9);
    // Pulled 20 cm off the row's end, it stays where it is.
    const near = land(session, "s4", [0.2, 0, 0]);
    expect(near.ok).toBe(false);
    if (!near.ok)
      expect(near.violations.map((v) => v.code)).toEqual(["in-place"]);
    // Pulled 40 cm off, it stands on its own, the row as it was.
    session = ok(land(session, "s4", [0.4, 0, 0]));
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2", "s3"]);
    expect(x(session, "s4")).toBeCloseTo(3.2, 9);
  });

  it("goes to the next line where no seam on the nearest has room", () => {
    // The short wall is full; another wall stands 3 m in front of it, facing it.
    let session = short(0.3, 0.9, 1.5, -0.3);
    session.editor.dispatch({
      type: "CreateEntity",
      id: "far",
      instanceOf: "wall@1",
      transform: { position: [0, 0, 3], yaw: Math.PI },
    });
    const far = { entity: "far", connector: "foot" };
    session = ok(placeAlong(session, "section@1", far, -1.2));
    expect(x(session, "s5")).toBeCloseTo(1.2, 9);
    // Moved to the middle of the full row's seam at x = 1.2, it would fit nowhere there:
    // it stays on its own wall, as near to there as it can be.
    const result = land(session, "s5", [0, 0, -2.3]);
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.violations.map((v) => v.code)).toEqual(["in-place"]);
    session = ok(land(session, "s5", [0.3, 0, -2.3]));
    expect(runRootOf(session.editor.model, "s5")?.line).toEqual(far);
    expect(x(session, "s5")).toBeCloseTo(1.5, 9);
  });
});

describe("runs at the ends of a line", () => {
  it("stops a part placed or moved past an end at that end", () => {
    // Placed with its back at x = 2.3 (along 1.7), it would end at 2.6: it stops at 2.4.
    let session = short(1.7);
    expect(x(session, "s1")).toBeCloseTo(2.1, 9);
    session = ok(landAlong(session, "s1", -1));
    expect(x(session, "s1")).toBeCloseTo(0.3, 9);
  });

  it("stops a whole row at an end", () => {
    let session = short(0, 0.6);
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2"]);
    session = ok(landRowAlong(session, "s1", 5));
    expect(x(session, "s1")).toBeCloseTo(1.5, 9);
    expect(x(session, "s2")).toBeCloseTo(2.1, 9);
  });

  it("makes room before an inserted part where there is none after it", () => {
    // Three sections fill x = 0.6..2.4, leaving 0.6 m at the start: one more in the
    // middle goes in, the section before it yielding towards the start.
    const session = short(0.3, 0.9, 1.5);
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2", "s3"]);
    const result = ok(placeAlong(session, "section@1", foot, 0.8));
    const model = result.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s4", "s2", "s3"]);
    expect(worldTransform(model, "s1").position[0]).toBeCloseTo(0.3, 6);
    expect(worldTransform(model, "s4").position[0]).toBeCloseTo(0.9, 6);
    expect(worldTransform(model, "s2").position[0]).toBeCloseTo(1.5, 6);
    expect(worldTransform(model, "s3").position[0]).toBeCloseTo(2.1, 6);
  });

  it("makes room after an inserted part where it can, the parts before it staying", () => {
    // Three sections from x = 0 leave 0.6 m at the end: the later ones yield there.
    const session = short(-0.3, 0.3, 0.9);
    const result = ok(placeAlong(session, "section@1", foot, 0.2));
    const model = result.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s4", "s2", "s3"]);
    expect(worldTransform(model, "s1").position[0]).toBeCloseTo(0.3, 6);
    expect(worldTransform(model, "s3").position[0]).toBeCloseTo(2.1, 6);
  });

  it("refuses an insertion where neither side has room", () => {
    // Four sections fill the whole wall.
    const session = short(0.3, 0.9, 1.5, -0.3);
    expect(runOf(session.editor.model, "s1")).toHaveLength(4);
    const result = placeAlong(session, "section@1", foot, 0.8);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      // As a moved one is: there is nowhere on the wall for it.
      expect(result.violations.map((v) => v.code)).toEqual(["nowhere-to-mate"]);
    }
  });
});

describe("runs standing free on the floor", () => {
  // No wall: sections stand on the floor and line up with each other.
  function floor(): Session {
    let n = 0;
    return startSession(catalog, [], {
      actor: "test",
      modules: [world],
      newId: () => `s${++n}`,
    });
  }
  const at = (session: Session, id: string) =>
    worldTransform(session.editor.model, id);
  /** Whether `id` stands on the floor by its bottom, as every part of a row there does. */
  const own = (session: Session, id: string) =>
    (session.editor.model.entities.get(id)?.components.mates ?? []).some(
      (m) => m.connector === "bottom" && m.other.entity === "world",
    );
  /** Sections placed at x = each value, on z = 0, facing +z. */
  function row(...xs: number[]): Session {
    let session = floor();
    for (const v of xs)
      session = ok(placeAt(session, "section@1", { position: [v, 0, 0] }));
    return session;
  }

  it("places a part where it is put, and the next one beside it joins it", () => {
    const session = row(1, 1.75);
    const model = session.editor.model;
    expect(at(session, "s1")).toEqual({ position: [1, 0, 0], yaw: 0 });
    expect(at(session, "s2").position[0]).toBeCloseTo(1.6, 9);
    expect(runOf(model, "s1")).toEqual(["s1", "s2"]);
    expect(isFreeRun(model, "s1")).toBe(true);
    // Each stands on the floor by its bottom (the owner, 20 Dec 2026, see "Rows are
    // entities" in the spec), and they are one row.
    expect([own(session, "s1"), own(session, "s2")]).toEqual([true, true]);
    expect(rowOfPart(model, "s2")).toBe(rowOfPart(model, "s1"));
    // With nothing to stand against, its back is not missing.
    expect(incomplete(model)).toEqual([]);
  });

  it("joins a part placed by the left end, which then stands on the floor too", () => {
    const session = row(1, 0.3);
    expect(runOf(session.editor.model, "s1")).toEqual(["s2", "s1"]);
    expect(at(session, "s2").position[0]).toBeCloseTo(0.4, 9);
    expect([own(session, "s2"), own(session, "s1")]).toEqual([true, true]);
  });

  it("turns a part placed by a row's end to face the row's way", () => {
    let session = row(1);
    session = ok(
      placeAt(session, "section@1", { position: [1.7, 0, 0.05], yaw: 0.3 }),
    );
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2"]);
    expect(at(session, "s2").yaw).toBeCloseTo(0, 9);
    expect(at(session, "s2").position[2]).toBeCloseTo(0, 9);
  });

  it("does not count a back required only when available as always needed", () => {
    // Attached by hand, a section may use its sides as well as its back.
    const model = floor().editor.model;
    expect(requiredConnectors(model, "section@1")).toEqual([]);
    expect(attachingConnectors(model, "section@1").map((c) => c.name)).toEqual([
      "back",
      "left",
      "right",
      "bottom",
    ]);
  });

  it("stands a part apart where it is not near a row", () => {
    const session = row(1, 2.5);
    expect(runOf(session.editor.model, "s2")).toEqual(["s2"]);
    expect(own(session, "s2")).toBe(true);
  });

  it("puts a part dropped into a row in at the seam nearest its middle", () => {
    // Sections at 1, 1.6 and 2.2; a fourth on the seam at 1.3 goes in after the first.
    const session = ok(
      placeAt(row(1, 1.6, 2.2), "section@1", { position: [1.35, 0, 0] }),
    );
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s4", "s2", "s3"]);
    expect(at(session, "s1").position[0]).toBeCloseTo(1, 9);
    expect(at(session, "s4").position[0]).toBeCloseTo(1.6, 9);
    expect(at(session, "s3").position[0]).toBeCloseTo(2.8, 9);
  });

  it("makes room before an inserted part where there is none after it", () => {
    // A loose section just past the row's right end leaves no room after.
    let session = row(1, 1.6);
    session = ok(placeAt(session, "section@1", { position: [2.6, 0, 0] }));
    expect(runOf(session.editor.model, "s3")).toEqual(["s3"]);
    session = ok(placeAt(session, "section@1", { position: [1.3, 0, 0] }));
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s4", "s2"]);
    expect(at(session, "s1").position[0]).toBeCloseTo(0.4, 9);
    expect(at(session, "s2").position[0]).toBeCloseTo(1.6, 9);
    expect(own(session, "s1")).toBe(true);
  });

  it("tries a row it is dropped onto before a nearer one that has no room", () => {
    // Row s1, s2 along z = 0, hemmed in by loose s3 and s4 at either end; s5 stands
    // apart in front of it at z = 0.65.
    let session = row(1, 1.6, 2.6, 0);
    session = ok(placeAt(session, "section@1", { position: [1.3, 0, 0.65] }));
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2"]);
    expect(runOf(session.editor.model, "s5")).toEqual(["s5"]);
    // Dropped between the two rows, within reach of the first's line and overlapping
    // both: the first has no room, so it goes into the second, which makes room.
    session = ok(placeAt(session, "section@1", { position: [1.3, 0, 0.3] }));
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2"]);
    expect(runOf(session.editor.model, "s5")).toEqual(["s6", "s5"]);
    expect(at(session, "s6").position[2]).toBeCloseTo(0.65, 9);
  });

  it("moves a whole row, which keeps together", () => {
    const session = ok(landRow(row(1, 1.6), "s2", [0.5, 0, 1]));
    expect(at(session, "s1").position).toEqual([1.5, 0, 1]);
    expect(at(session, "s2").position[0]).toBeCloseTo(2.1, 9);
    expect(session.steps.at(-1)?.label).toBe(
      "Move the run of 2 with Section 2",
    );
  });

  it("joins a whole row dropped deep onto another at the end it is nearer", () => {
    // s3, s4 far off; moved as one onto s1, s2, overlapping it by 0.9 m (more than half
    // its own width), they join on the right.
    const session = ok(landRow(row(1, 1.6, 5, 5.6), "s3", [-3.7, 0, 0.2]));
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2", "s3", "s4"]);
    expect(at(session, "s4").position[0]).toBeCloseTo(2.8, 9);
    expect(at(session, "s4").position[2]).toBeCloseTo(0, 9);
  });

  it("keeps a part's place in its row as far off the line as it would join one", () => {
    // Deep sections join from 45 cm off their row's line, so 40 cm off, a part nudged
    // back along its row keeps its place, rather than being taken out and put back.
    let session = floor();
    for (const v of [1, 1.6, 2.2]) {
      session = ok(placeAt(session, "deep-section@1", { position: [v, 0, 0] }));
    }
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2", "s3"]);
    const moved = land(session, "s2", [-0.1, 0, 0.4]);
    expect(moved.ok ? [] : moved.violations.map((v) => v.code)).toEqual([
      "in-place",
    ]);
  });

  it("takes a part out of its row, the rest closing up and keeping its first part", () => {
    // The first of three dragged away: the second becomes the first, where it was.
    const session = ok(land(row(1, 1.6, 2.2), "s1", [0, 0, 1.5]));
    const model = session.editor.model;
    expect(runOf(model, "s2")).toEqual(["s2", "s3"]);
    expect(runOf(model, "s1")).toEqual(["s1"]);
    expect(at(session, "s2").position[0]).toBeCloseTo(1.6, 9);
    expect(at(session, "s3").position[0]).toBeCloseTo(2.2, 9);
    expect(at(session, "s1").position).toEqual([1, 0, 1.5]);
    expect([
      own(session, "s1"),
      own(session, "s2"),
      own(session, "s3"),
    ]).toEqual([true, true, true]);
  });

  it("reorders a part dragged along its row, the row staying put", () => {
    const base = row(1, 1.6, 2.2);
    const r = land(base, "s1", [0.7, 0, 0]);
    console.log(
      "PROBE",
      JSON.stringify(
        r.ok
          ? [...r.session.editor.model.entities.values()].map((e) => [
              e.id,
              e.components.parent,
              e.components.mates,
              e.components.transform,
            ])
          : r.violations,
      ),
    );
    const session = ok(r);
    expect(runOf(session.editor.model, "s1")).toEqual(["s2", "s1", "s3"]);
    expect(at(session, "s2").position[0]).toBeCloseTo(1, 9);
    expect(at(session, "s3").position[0]).toBeCloseTo(2.2, 9);
    const still = land(base, "s1", [0.2, 0, 0]);
    expect(still.ok ? "" : still.violations[0]?.code).toBe("in-place");
  });

  it("puts a part dragged onto another row in at the seam nearest its middle", () => {
    // s4 stands apart at x = 4; dragged onto the seam at 1.3, it goes in after s1.
    let session = row(1, 1.6, 2.2, 4);
    expect(runOf(session.editor.model, "s4")).toEqual(["s4"]);
    session = ok(land(session, "s4", [-2.65, 0, 0]));
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s4", "s2", "s3"]);
    expect(at(session, "s4").position[0]).toBeCloseTo(1.6, 9);
    expect(at(session, "s3").position[0]).toBeCloseTo(2.8, 9);
  });

  it("moves a part alone as one step, which undoes", () => {
    const base = row(1, 1.6, 2.2);
    const moved = ok(land(base, "s1", [0, 0, 1.5]));
    expect(moved.steps.length).toBe(base.steps.length + 1);
    expect(moved.steps.at(-1)?.label).toBe("Move Section 1");
    const back = undo(moved);
    expect(runOf(back.editor.model, "s1")).toEqual(["s1", "s2", "s3"]);
    expect(at(back, "s1").position).toEqual([1, 0, 0]);
  });

  it("takes a part onto the nearest wall however far, once the model has one", () => {
    // A wall 2 m behind, drawn after the row: its back is needed, so a part moved
    // alone, even away from the wall, goes onto it (the owner, 17 Dec 2026).
    const walled = freeRowThenWall({ position: [0, 0, -2] }, 1, 1.6);
    const session = ok(land(walled, "s2", [0, 0, 1]));
    const model = session.editor.model;
    expect(runRootOf(model, "s2")).toEqual({ root: "s2", line: foot });
    expect(at(session, "s2").position[2]).toBeCloseTo(-1.7, 9);
    expect(isFreeRun(model, "s1")).toBe(true);
    expect(incomplete(model).map((g) => g.entity)).toEqual(["s1"]);
  });

  it("keeps a row of tables on the floor with a wall in the model, a short one going into it", () => {
    // Nothing on a wall holds a table's row, so the row behaviour alone moves them: two
    // tables end to end, and a third dragged onto the seam between them goes in there.
    let session = start({ position: [0, 0, -2] });
    for (const v of [1, 2.2, 5]) {
      session = ok(placeAt(session, "table@1", { position: [v, 0, 0] }));
    }
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2"]);
    session = ok(land(session, "s3", [-3.4, 0, 0.1]));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s3", "s2"]);
    expect(isFreeRun(model, "s3")).toBe(true);
    expect(at(session, "s3").position).toEqual([2.2, 0, 0]);
    expect(at(session, "s2").position[0]).toBeCloseTo(3.4, 9);
    expect(incomplete(model)).toEqual([]);
  });

  it("takes a whole row onto the nearest wall however far, as one step", () => {
    // A wall 2 m behind, drawn after the row: the whole row selected and moved away
    // from it still goes onto it, its parts together (the owner, 17 Dec 2026).
    const walled = freeRowThenWall({ position: [0, 0, -2] }, 1, 1.6);
    const session = ok(landRow(walled, "s1", [0.2, 0, 1]));
    const model = session.editor.model;
    expect(runRootOf(model, "s2")).toEqual({ root: "s1", line: foot });
    expect(at(session, "s1").position).toEqual([1.2, 0, -1.7]);
    expect(at(session, "s2").position[0]).toBeCloseTo(1.8, 9);
    expect(incomplete(model)).toEqual([]);
    expect(session.steps.length).toBe(walled.steps.length + 1);
    expect(session.steps.at(-1)?.label).toBe(
      "Move the run of 2 with Section 1",
    );
    const back = undo(session);
    expect(isFreeRun(back.editor.model, "s1")).toBe(true);
    expect(at(back, "s1").position).toEqual([1, 0, 0]);
  });

  it("moves a whole row of tables on the floor with a wall in the model, joining a row it meets", () => {
    // Nothing on a wall holds a table's row, so a whole row of them moves where it is
    // taken, and joins another row at the end it comes to.
    let session = start({ position: [0, 0, -2] });
    for (const v of [1, 2.2, 5]) {
      session = ok(placeAt(session, "table@1", { position: [v, 0, 0] }));
    }
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2"]);
    session = ok(landRow(session, "s1", [1.55, 0, 0.1]));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s2", "s3"]);
    expect(isFreeRun(model, "s1")).toBe(true);
    expect(at(session, "s3").position).toEqual([5, 0, 0]);
    expect(at(session, "s2").position[0]).toBeCloseTo(3.8, 9);
    expect(at(session, "s1").position[0]).toBeCloseTo(2.6, 9);
    expect(incomplete(model)).toEqual([]);
  });

  it("moves a whole row on the floor where no wall has room for it, and a part of it", () => {
    // Four sections fill the short wall; a row of two stands on the floor 3 m off it.
    let session = short(0.3, 0.9, 1.5, -0.3);
    session = ok(placeAt(session, "section@1", { position: [1, 0, 3] }));
    session = ok(placeAt(session, "section@1", { position: [1.6, 0, 3] }));
    expect(runOf(session.editor.model, "s5")).toEqual(["s5", "s6"]);
    // Where a wall had room it would go there (see above); here it stays on the floor,
    // its back still open (the owner, 17 Dec 2026).
    const whole = ok(landRow(session, "s5", [0.5, 0, 0.5]));
    expect(at(whole, "s5").position).toEqual([1.5, 0, 3.5]);
    expect(at(whole, "s6").position[0]).toBeCloseTo(2.1, 9);
    expect(isFreeRun(whole.editor.model, "s5")).toBe(true);
    const alone = ok(land(session, "s6", [0, 0, 1]));
    expect(runOf(alone.editor.model, "s5")).toEqual(["s5"]);
    expect(at(alone, "s6").position).toEqual([1.6, 0, 4]);
    expect(isFreeRun(alone.editor.model, "s6")).toBe(true);
  });

  it("refuses to move a thing with others selected where no landing moves them all", () => {
    let session = row(1, 1.6, 2.2);
    session = ok(placeAt(session, "table@1", { position: [1, 0, 3] }));
    for (const others of [["s2"], ["s4"]]) {
      const result = land(session, "s1", [0.5, 0, 0], undefined, false, {
        with: others,
      });
      expect(result.ok ? "" : result.violations[0]?.code).toBe(
        "apart-from-selection",
      );
    }
  });

  it("turns a whole row about its middle, and not one part of it alone", () => {
    const base = row(1, 1.6);
    const turned = ok(
      transform(base, runOf(base.editor.model, "s1"), { turn: Math.PI / 2 }),
    );
    expect(turned.steps.at(-1)?.label).toBe("Turn the run of 2 with Section 1");
    // The row's middle, x = 1.3, stays; it now runs along -z.
    expect(at(turned, "s1").position[0]).toBeCloseTo(1.3, 9);
    expect(at(turned, "s1").position[2]).toBeCloseTo(0.3, 9);
    expect(at(turned, "s2").position[2]).toBeCloseTo(-0.3, 9);
    expect(at(turned, "s2").yaw).toBeCloseTo(Math.PI / 2, 9);
    // One part alone does not turn: its row's other parts are not turned with it.
    const alone = transform(base, "s1", { turn: Math.PI / 2 });
    expect(alone.ok ? "" : alone.violations[0]?.code).toBe("not-turnable");
  });

  it("places a part by the place intent where something is in the way, as a moved one lands", () => {
    // Asked for at 1.2, over s1, it cannot be made there: it is made past everything and
    // landed, so it joins the row it is dropped overlapping (18 Dec 2026), with the next
    // id, none used up by the try.
    const placed = ok(place(row(1, 1.6), "section@1", { at: [1.2, 0, 0] }));
    const model = placed.editor.model;
    expect(placed.steps.at(-1)?.label).toBe("Add Section 3");
    expect(runOf(model, "s3")).toHaveLength(3);
    expect(at(placed, "s3").position[1]).toBe(0);
    // Besides the world's floor and the row, made with the first part.
    expect([...model.entities.keys()]).toEqual([
      "s1",
      "world",
      "s1.row",
      "s2",
      "s3",
    ]);
    // Where nothing is in the way it is made where asked, exactly.
    const free = ok(place(row(1, 1.6), "section@1", { at: [5.13, 0, 2.07] }));
    expect(at(free, "s3").position).toEqual([5.13, 0, 2.07]);
    // Undone, the whole place goes in one step.
    expect(free.steps.at(-1)?.created).toEqual(["s3"]);
  });

  it("turns a row, or a part alone, where it stands, joining no row it comes near", () => {
    // A part alone at z = 0.95, off the row's line; turned, the row's end comes within
    // reach of it, and a turn only turns (after review, 17 Dec 2026).
    const base = ok(
      placeAt(row(1, 1.6), "section@1", { position: [1.3, 0, 0.95] }),
    );
    expect(runOf(base.editor.model, "s3")).toEqual(["s3"]);
    const turned = ok(
      transform(base, runOf(base.editor.model, "s1"), { turn: Math.PI / 2 }),
    );
    expect(runOf(turned.editor.model, "s1")).toEqual(["s1", "s2"]);
    expect(runOf(turned.editor.model, "s3")).toEqual(["s3"]);
    expect(at(turned, "s1").position[2]).toBeCloseTo(0.3, 9);
    // The part alone turns where it stands too, near the turned row as it now is.
    const alone = ok(transform(turned, "s3", { turn: Math.PI / 2 }));
    expect(runOf(alone.editor.model, "s3")).toEqual(["s3"]);
    expect(at(alone, "s3").position[0]).toBeCloseTo(1.3, 9);
    expect(at(alone, "s3").yaw).toBeCloseTo(Math.PI / 2, 9);
  });

  it("closes up behind a deleted part, keeping its first part where it is", () => {
    const session = ok(remove(row(1, 1.6, 2.2), "s2"));
    const model = session.editor.model;
    expect(model.entities.has("s2")).toBe(false);
    expect(runOf(model, "s1")).toEqual(["s1", "s3"]);
    expect(at(session, "s1").position[0]).toBeCloseTo(1, 9);
    expect(at(session, "s3").position[0]).toBeCloseTo(1.6, 9);
    expect(own(session, "s3")).toBe(true);
  });

  it("stands a row from the floor on a line it is taken to", () => {
    // A wall 2 m behind, drawn after the row: its backs are missing until it is on it.
    const walled = freeRowThenWall({ position: [0, 0, -2] }, 1, 1.6);
    expect(runOf(walled.editor.model, "s1")).toEqual(["s1", "s2"]);
    expect(incomplete(walled.editor.model).map((g) => g.entity)).toEqual([
      "s1",
      "s2",
    ]);
    const onWall = ok(landRow(walled, "s1", [0, 0, -1.7]));
    expect(runRootOf(onWall.editor.model, "s2")).toEqual({
      root: "s1",
      line: foot,
    });
    expect(at(onWall, "s1").position).toEqual([1, 0, -1.7]);
    expect(at(onWall, "s2").position[0]).toBeCloseTo(1.6, 9);
    // On the line, the whole row's backs count as met.
    expect(incomplete(onWall.editor.model)).toEqual([]);
  });
});
