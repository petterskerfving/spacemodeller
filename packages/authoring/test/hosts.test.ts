import {
  type Catalog,
  type Command,
  incomplete,
  type Model,
  parentOf,
  rowOfPart,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  heldOn,
  hostOf,
  isFreeRun,
  land,
  landingsOf,
  remove,
  runOf,
  type Session,
  startSession,
  transform,
  undo,
} from "../src/index.js";
import { landAlong, landRowAlong } from "./land-along.js";
import { placeAlong } from "./placing.js";

/** What `id` moves with, past the row it is in (see "Rows are entities" in the spec). */
function movesWith(model: Model, id: string): string | undefined {
  const row = rowOfPart(model, id);
  return row === undefined ? parentOf(model, id) : parentOf(model, row);
}

// A wall along x, facing +z: its foot (a line) and its face above it (a surface). Sections
// and stoves 0.6 m wide stand on the foot; a stove offers a line up the wall from the
// middle of its back, 1.4 to 1.9 m up. Cabinets and hoods 0.6 m wide, 0.7 m high and
// 0.4 m deep hang on the face by the top of their back, at 2.2 m unless placed otherwise;
// a hood can be held on a stove's line instead, by the bottom of its back.
const catalog: Catalog = {
  name: "hosts",
  connectorKinds: {
    foot: { matesWith: ["back"] },
    back: { matesWith: ["foot"] },
    face: { matesWith: ["hang"] },
    hang: { matesWith: ["face"] },
    side: { matesWith: ["side"] },
    "wall-side": { matesWith: ["wall-side"] },
    holder: { matesWith: ["held"] },
    held: { matesWith: ["holder"] },
  },
  types: [
    {
      id: "wall@1",
      connectors: [
        {
          name: "foot",
          kind: "foot",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0], ends: [0, 8] },
        },
        {
          name: "face",
          kind: "face",
          frame: { position: [0, 0, 0] },
          surface: {
            direction: [1, 0, 0],
            up: [0, 1, 0],
            ends: [0, 8],
            upEnds: [0, 3],
          },
        },
      ],
    },
    {
      // A foot as long as the wall's, but a face only 0.5 m long: too short for a hood.
      id: "stub@1",
      connectors: [
        {
          name: "foot",
          kind: "foot",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0], ends: [0, 8] },
        },
        {
          name: "face",
          kind: "face",
          frame: { position: [0, 0, 0] },
          surface: {
            direction: [1, 0, 0],
            up: [0, 1, 0],
            ends: [0, 0.5],
            upEnds: [0, 3],
          },
        },
      ],
    },
    section("section@1", "Section", false),
    section("stove@1", "Stove", true),
    hanging("cabinet@1", "Cabinet", false),
    hanging("hood@1", "Hood", true),
  ],
};

type V = [number, number, number];

function section(id: string, label: string, stove: boolean) {
  return {
    id,
    label,
    connectors: [
      ...(stove
        ? [
            {
              name: "hood",
              kind: "holder",
              frame: { position: [0, 0, -0.3] as V },
              line: { direction: [0, 1, 0] as V, ends: [1.4, 1.9] as const },
            },
          ]
        : []),
      {
        name: "back",
        kind: "back",
        frame: { position: [0, 0, -0.3] as V },
        required: "when-available" as const,
      },
      { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] as V } },
      { name: "right", kind: "side", frame: { position: [0.3, 0, 0] as V } },
    ],
    envelope: { size: [0.6, 0.9, 0.6] as V, min: [-0.3, 0, -0.3] as V },
    behaviours: [{ type: "no-overlap" }],
    run: { back: "back", left: "left", right: "right" },
  };
}

function hanging(id: string, label: string, hood: boolean) {
  const h = 0.7;
  return {
    id,
    label,
    connectors: [
      ...(hood
        ? [
            {
              name: "stove",
              kind: "held",
              frame: { position: [0, 0, -0.2] as V },
              instead: "back",
            },
          ]
        : []),
      {
        name: "back",
        kind: "hang",
        frame: { position: [0, h, -0.2] as V },
        required: true,
      },
      {
        name: "left",
        kind: "wall-side",
        frame: { position: [-0.3, h, 0] as V },
      },
      {
        name: "right",
        kind: "wall-side",
        frame: { position: [0.3, h, 0] as V },
      },
    ],
    envelope: { size: [0.6, h, 0.4] as V, min: [-0.3, 0, -0.2] as V },
    behaviours: [{ type: "no-overlap" }],
    run: { back: "back", left: "left", right: "right", up: 2.2 },
  };
}

const face = { entity: "wall", connector: "face" };
const foot = { entity: "wall", connector: "foot" };

function start(): Session {
  const seed: Command[] = [
    {
      type: "CreateEntity",
      id: "wall",
      instanceOf: "wall@1",
      transform: { position: [0, 0, 0] },
    },
  ];
  let n = 0;
  return startSession(catalog, seed, {
    actor: "test",
    newId: () => `p${++n}`,
  });
}

const side = { entity: "side", connector: "face" };

/** `start` with a second wall round the corner at x = 8, running along +z, facing -x. */
function cornered(): Session {
  const seed: Command[] = [
    {
      type: "CreateEntity",
      id: "wall",
      instanceOf: "wall@1",
      transform: { position: [0, 0, 0] },
    },
    {
      type: "CreateEntity",
      id: "side",
      instanceOf: "wall@1",
      transform: { position: [8, 0, 0], yaw: -Math.PI / 2 },
    },
  ];
  let n = 0;
  return startSession(catalog, seed, {
    actor: "test",
    newId: () => `p${++n}`,
  });
}

function ok(result: ActionResult): Session {
  if (!result.ok) {
    throw new Error(result.violations.map((v) => v.message).join("; "));
  }
  return result.session;
}

const codes = (result: ActionResult) =>
  result.ok ? [] : result.violations.map((v) => v.code);

const at = (session: Session, id: string) =>
  worldTransform(session.editor.model, id).position.map(
    (v) => Math.round(v * 1e6) / 1e6 + 0,
  );

const gaps = (session: Session) => incomplete(session.editor.model);

describe("a hood held over a stove", () => {
  it("goes onto a stove's line when placed over it, placed by that mate alone", () => {
    let session = ok(placeAlong(start(), "stove@1", foot, 2));
    session = ok(placeAlong(session, "hood@1", face, 2.1));
    const model = session.editor.model;
    // Over the stove's middle, at the height it was put (its top at 2.2 m).
    expect(at(session, "p2")).toEqual([2, 1.5, 0.2]);
    expect(hostOf(model, "p2")?.host).toBe("p1");
    expect(parentOf(model, "p2")).toBeUndefined();
    expect(hostOf(model, "p2")).toMatchObject({ host: "p1" });
    expect(hostOf(model, "p2")?.along).toBeCloseTo(1.5, 9);
    expect(heldOn(model, "p1")).toEqual(["p2"]);
    // Held by the stove, it needs no wall; and it is no row on the floor.
    expect(gaps(session)).toEqual([]);
    expect(isFreeRun(model, "p2")).toBe(false);
  });

  it("is taken by a stove placed under it later, keeping its height", () => {
    let session = ok(placeAlong(start(), "hood@1", face, 1.2, 2.4));
    session = ok(placeAlong(session, "stove@1", foot, 1));
    expect(at(session, "p1")).toEqual([1, 1.7, 0.2]);
    expect(hostOf(session.editor.model, "p1")?.host).toBe("p2");
    expect(parentOf(session.editor.model, "p1")).toBeUndefined();
    expect(gaps(session)).toEqual([]);
  });

  it("stays on the wall with no stove within 30 cm under it", () => {
    let session = ok(placeAlong(start(), "hood@1", face, 1.35));
    session = ok(placeAlong(session, "stove@1", foot, 1));
    expect(hostOf(session.editor.model, "p1")).toBeUndefined();
    expect(at(session, "p1")).toEqual([1.35, 1.5, 0.2]);
  });

  it("is held within the line's ends, 1.4 to 1.9 m up", () => {
    let session = ok(placeAlong(start(), "stove@1", foot, 2));
    session = ok(placeAlong(session, "hood@1", face, 2, 2.9));
    expect(at(session, "p2")).toEqual([2, 1.9, 0.2]);
  });

  it("goes onto a stove by the wall's end when placed past it", () => {
    // Put 40 cm from the stove's middle, the hood stops at the wall's end 20 cm from it.
    let session = ok(placeAlong(start(), "stove@1", foot, 7.5));
    session = ok(placeAlong(session, "hood@1", face, 7.9));
    expect(hostOf(session.editor.model, "p2")?.host).toBe("p1");
    expect(parentOf(session.editor.model, "p2")).toBeUndefined();
    expect(at(session, "p2")).toEqual([7.5, 1.5, 0.2]);
  });

  it("stays on the wall by its end with no stove within 30 cm of where it stops", () => {
    let session = ok(placeAlong(start(), "stove@1", foot, 7.3));
    session = ok(placeAlong(session, "hood@1", face, 7.9));
    expect(hostOf(session.editor.model, "p2")).toBeUndefined();
    expect(at(session, "p2")).toEqual([7.7, 1.5, 0.2]);
  });

  it("goes onto a stove when a front round the corner stops it within 30 cm", () => {
    // A cabinet on a wall round the corner (x = 8, facing -x) has its front at x = 7.6.
    // Put 40 cm from the stove's middle, the hood stops against it 20 cm from it.
    let session = ok(placeAlong(cornered(), "cabinet@1", side, 0.3));
    session = ok(placeAlong(session, "stove@1", foot, 7.1));
    session = ok(placeAlong(session, "hood@1", face, 7.5));
    expect(hostOf(session.editor.model, "p3")?.host).toBe("p2");
    expect(parentOf(session.editor.model, "p3")).toBeUndefined();
    expect(at(session, "p3")).toEqual([7.1, 1.5, 0.2]);
  });

  it("is held over its stove where it does not fit on the wall, as a moved one is", () => {
    const seed: Command[] = [
      {
        type: "CreateEntity",
        id: "stub",
        instanceOf: "stub@1",
        transform: { position: [0, 0, 0] },
      },
    ];
    let n = 0;
    let session = startSession(catalog, seed, {
      actor: "test",
      newId: () => `p${++n}`,
    });
    session = ok(
      placeAlong(
        session,
        "stove@1",
        { entity: "stub", connector: "foot" },
        0.3,
      ),
    );
    const placed = placeAlong(
      session,
      "hood@1",
      { entity: "stub", connector: "face" },
      0.3,
    );
    // Held by the stove, it needs no wall: as a moved one is, it is held there though
    // the wall ends under it (the old placeInRun refused it as past-line-end).
    const held = ok(placed);
    expect(hostOf(held.editor.model, "p2")?.host).toBe("p1");
    expect(at(held, "p2")).toEqual([0.3, 1.5, 0.2]);
  });

  it("does not make a stove need a hood", () => {
    const session = ok(placeAlong(start(), "stove@1", foot, 2));
    expect(gaps(session)).toEqual([]);
  });

  it("follows its stove however far the stove moves", () => {
    let session = ok(placeAlong(start(), "stove@1", foot, 1));
    session = ok(placeAlong(session, "hood@1", face, 1));
    session = ok(landRowAlong(session, "p1", 6));
    expect(at(session, "p1")).toEqual([6, 0, 0.3]);
    expect(at(session, "p2")).toEqual([6, 1.5, 0.2]);
    expect(gaps(session)).toEqual([]);
  });

  it("follows its stove moved alone out of its row", () => {
    let session = ok(placeAlong(start(), "section@1", foot, 1));
    session = ok(placeAlong(session, "stove@1", foot, 1.6));
    session = ok(placeAlong(session, "hood@1", face, 1.6));
    expect(hostOf(session.editor.model, "p3")?.host).toBe("p2");
    expect(parentOf(session.editor.model, "p3")).toBeUndefined();
    session = ok(landAlong(session, "p2", 5));
    expect(at(session, "p3")).toEqual([5, 1.5, 0.2]);
  });

  it("is taken out of the middle of its row by a stove under it, the row staying", () => {
    // Decided with the owner 21 Dec 2026: the row does not close up into its place.
    let session = ok(placeAlong(start(), "cabinet@1", face, 1));
    session = ok(placeAlong(session, "hood@1", face, 1.6));
    session = ok(placeAlong(session, "cabinet@1", face, 2.2));
    expect(runOf(session.editor.model, "p1")).toEqual(["p1", "p2", "p3"]);
    session = ok(placeAlong(session, "stove@1", foot, 1.6));
    const model = session.editor.model;
    expect(hostOf(model, "p2")?.host).toBe("p4");
    expect(runOf(model, "p1")).toEqual(["p1"]);
    expect(runOf(model, "p3")).toEqual(["p3"]);
    expect(at(session, "p1")).toEqual([1, 1.5, 0.2]);
    expect(at(session, "p3")).toEqual([2.2, 1.5, 0.2]);
    expect(gaps(session)).toEqual([]);
  });

  it("leaves the end of its row of wall cabinets for a stove under it", () => {
    let session = ok(placeAlong(start(), "cabinet@1", face, 1));
    session = ok(placeAlong(session, "hood@1", face, 1.6));
    session = ok(placeAlong(session, "stove@1", foot, 1.6));
    const model = session.editor.model;
    expect(hostOf(model, "p2")?.host).toBe("p3");
    expect(parentOf(model, "p2")).toBeUndefined();
    expect(runOf(model, "p1")).toEqual(["p1"]);
    expect(at(session, "p1")).toEqual([1, 1.5, 0.2]);
    expect(gaps(session)).toEqual([]);
  });

  it("is taken by a stove slid under it", () => {
    let session = ok(placeAlong(start(), "hood@1", face, 4));
    session = ok(placeAlong(session, "stove@1", foot, 1));
    expect(hostOf(session.editor.model, "p1")).toBeUndefined();
    session = ok(landRowAlong(session, "p2", 4.2));
    expect(hostOf(session.editor.model, "p1")?.host).toBe("p2");
    expect(parentOf(session.editor.model, "p1")).toBeUndefined();
    expect(at(session, "p1")).toEqual([4.2, 1.5, 0.2]);
  });

  it("is taken where a cabinet in its way can make way", () => {
    // A cabinet hung low beside where the hood goes shifts along.
    let session = ok(placeAlong(start(), "hood@1", face, 2, 2.9));
    session = ok(placeAlong(session, "cabinet@1", face, 2.6, 2.3));
    session = ok(placeAlong(session, "stove@1", foot, 2.3));
    expect(hostOf(session.editor.model, "p1")?.host).toBe("p3");
    expect(at(session, "p1")[0]).toBe(2.3);
    expect(at(session, "p2")[0]).toBeCloseTo(2.9, 9);
  });

  it("is not taken where a cabinet in its way has no room to make way", () => {
    // The wall is full but for 15 cm at its start and 5 cm at its end.
    let session = ok(placeAlong(start(), "hood@1", face, 7.05, 2.9));
    for (const along of [7.65, 6.45, 5.85, 5.25, 4.65, 4.05, 3.45, 2.85])
      session = ok(placeAlong(session, "cabinet@1", face, along, 2.3));
    for (const along of [2.25, 1.65, 1.05, 0.45])
      session = ok(placeAlong(session, "cabinet@1", face, along, 2.3));
    session = ok(placeAlong(session, "stove@1", foot, 7.25));
    expect(hostOf(session.editor.model, "p1")).toBeUndefined();
    expect(at(session, "p1")[0]).toBeCloseTo(7.05, 9);
    expect(at(session, "p2")[0]).toBeCloseTo(7.65, 9);
  });
});

describe("moving a held hood by the landing", () => {
  // Its hold stands in for its back, needed, so the landing looks for places for either
  // (decided with the owner 17 Dec 2026): over a stove within 30 cm of where the move
  // asks its hold to be, as `moveHeld` did; further, on the wall.
  function held(): Session {
    const session = ok(placeAlong(start(), "stove@1", foot, 2));
    return ok(placeAlong(session, "hood@1", face, 2));
  }

  it("raises and lowers it along the stove's line, within its ends, as one slide", () => {
    let session = ok(land(held(), "p2", [0, 0.1, 0]));
    expect(at(session, "p2")).toEqual([2, 1.6, 0.2]);
    expect(session.steps.at(-1)?.commands.map((c) => c.type)).toEqual([
      "Slide",
    ]);
    session = ok(land(session, "p2", [0, 1, 0]));
    expect(at(session, "p2")).toEqual([2, 1.9, 0.2]);
    const top = land(session, "p2", [0, 0.1, 0]);
    expect(codes(top)).toEqual(["in-place"]);
    expect(top.ok ? "" : top.violations[0]?.message).toBe(
      "Hood 1 is as high as it goes, held by Stove 1",
    );
  });

  it("keeps it over the stove when moved less than 30 cm aside", () => {
    const aside = land(held(), "p2", [0.2, 0, 0]);
    expect(codes(aside)).toEqual(["in-place"]);
    expect(aside.ok ? "" : aside.violations[0]?.message).toBe(
      "Hood 1 stays held by Stove 1; it comes off only when taken more than 30 cm aside",
    );
    expect(codes(land(held(), "p2", [0, 0, 0.29]))).toEqual(["in-place"]);
    const session = ok(land(held(), "p2", [0.2, 0.1, 0]));
    expect(hostOf(session.editor.model, "p2")?.host).toBe("p1");
    expect(at(session, "p2")).toEqual([2, 1.6, 0.2]);
  });

  it("keeps it over the stove where raising it there is refused", () => {
    // A cabinet hung above the hood's left half (x 1.2 to 1.8, its bottom at 2.3 m; the
    // hood spans x 1.7 to 2.3 up to 2.2 m): raised 20 cm over the stove it would run into
    // it, though on the wall 20 cm to the right it would not.
    const session = ok(placeAlong(held(), "cabinet@1", face, 1.5, 3));
    const raised = land(session, "p2", [0.2, 0.2, 0]);
    expect(codes(raised)).toEqual(["parts-overlap"]);
    // Taken further aside it still comes off.
    const off = ok(land(session, "p2", [0.6, 0, 0]));
    expect(hostOf(off.editor.model, "p2")).toBeUndefined();
  });

  it("looks for no place for its back when its stove moves with it", () => {
    // In one group with its stove, held by it, it needs nothing on the wall.
    const editor = held().editor.fork();
    for (const command of [
      { type: "CreateEntity", id: "g", transform: { position: [0, 0, 0] } },
      { type: "AddToGroup", group: "g", member: "p1" },
      { type: "AddToGroup", group: "g", member: "p2" },
    ] as Command[]) {
      const r = editor.dispatch(command);
      if (!r.ok) throw new Error(JSON.stringify(r.violations));
    }
    expect(
      landingsOf(editor.model, "g", [1, 0, 0]).filter((l) => l.part === "p2"),
    ).toEqual([]);
  });

  it("takes it off onto the wall when moved further", () => {
    const session = ok(land(held(), "p2", [0.5, 0, 0]));
    const model = session.editor.model;
    expect(hostOf(model, "p2")).toBeUndefined();
    expect(movesWith(model, "p2")).toBeUndefined();
    expect(at(session, "p2")[0]).toBeCloseTo(2.5, 6);
    expect(heldOn(model, "p1")).toEqual([]);
    expect(gaps(session)).toEqual([]);
  });

  it("takes it onto another stove it is moved over, however it was held", () => {
    let session = ok(placeAlong(held(), "stove@1", foot, 4));
    session = ok(land(session, "p2", [2, 0, 0]));
    expect(hostOf(session.editor.model, "p2")?.host).toBe("p3");
    expect(parentOf(session.editor.model, "p2")).toBeUndefined();
    expect(at(session, "p2")).toEqual([4, 1.5, 0.2]);
  });

  it("takes it onto a stove by the wall's end when moved past it", () => {
    let session = ok(placeAlong(held(), "stove@1", foot, 7.5));
    session = ok(land(session, "p2", [5.9, 0, 0]));
    expect(hostOf(session.editor.model, "p2")?.host).toBe("p3");
    expect(at(session, "p2")).toEqual([7.5, 1.5, 0.2]);
  });

  it("is taken onto a stove from the wall once moved within 30 cm of it", () => {
    let session = ok(placeAlong(start(), "stove@1", foot, 2));
    session = ok(placeAlong(session, "hood@1", face, 4));
    expect(hostOf(session.editor.model, "p2")).toBeUndefined();
    session = ok(land(session, "p2", [-1.8, 0, 0]));
    expect(hostOf(session.editor.model, "p2")?.host).toBe("p1");
    expect(at(session, "p2")[0]).toBeCloseTo(2, 6);
  });

  it("is taken onto a stove when dragged over it alone along the wall", () => {
    let session = ok(placeAlong(start(), "stove@1", foot, 2));
    session = ok(placeAlong(session, "hood@1", face, 4));
    session = ok(landAlong(session, "p2", 2.2));
    expect(hostOf(session.editor.model, "p2")?.host).toBe("p1");
    expect(movesWith(session.editor.model, "p2")).toBeUndefined();
    expect(at(session, "p2")).toEqual([2, 1.5, 0.2]);
  });

  it("is taken onto a stove by the wall's end when dragged past it", () => {
    let session = ok(placeAlong(start(), "stove@1", foot, 7.5));
    session = ok(placeAlong(session, "hood@1", face, 4));
    session = ok(landAlong(session, "p2", 7.9));
    expect(hostOf(session.editor.model, "p2")?.host).toBe("p1");
    expect(parentOf(session.editor.model, "p2")).toBeUndefined();
    expect(at(session, "p2")).toEqual([7.5, 1.5, 0.2]);
  });
  it("undoes as one step", () => {
    const before = held();
    const session = undo(ok(land(before, "p2", [0.5, 0, 0])));
    expect(hostOf(session.editor.model, "p2")?.host).toBe("p1");
    expect(at(session, "p2")).toEqual(at(before, "p2"));
  });
});

describe("transforming a wall cabinet in its row", () => {
  it("raises its whole row when raised straight up, and moves it alone along its wall", () => {
    // The row's `transformed` lifecycle function (the owner, 17 Dec 2026): every client
    // gets the same, the CLI's `sm move --by 0,0.1,0` as the web view's ↑.
    let session = ok(placeAlong(start(), "cabinet@1", face, 1));
    session = ok(placeAlong(session, "cabinet@1", face, 1.6));
    expect(runOf(session.editor.model, "p1")).toEqual(["p1", "p2"]);
    const raised = ok(transform(session, "p2", { by: [0, 0.1, 0] }));
    expect(at(raised, "p1")).toEqual([1, 1.6, 0.2]);
    expect(at(raised, "p2")).toEqual([1.6, 1.6, 0.2]);
    expect(runOf(raised.editor.model, "p1")).toEqual(["p1", "p2"]);
    // Along its wall, it leaves its row alone.
    const along = ok(transform(session, "p2", { by: [1, 0, 0] }));
    expect(at(along, "p1")).toEqual([1, 1.5, 0.2]);
    expect(runOf(along.editor.model, "p1")).toEqual(["p1"]);
  });

  it("refuses to turn it, its back on the wall setting its facing", () => {
    const session = ok(placeAlong(start(), "cabinet@1", face, 1));
    const result = transform(session, "p1", { turn: Math.PI / 2 });
    expect(codes(result)).toEqual(["not-turnable"]);
  });
});

describe("deleting a stove under a hood", () => {
  it("leaves the hood on the wall where it is", () => {
    let session = ok(placeAlong(start(), "stove@1", foot, 2));
    session = ok(placeAlong(session, "hood@1", face, 2, 2.5));
    session = ok(remove(session, "p1"));
    const model = session.editor.model;
    expect(model.entities.has("p1")).toBe(false);
    expect(at(session, "p2")).toEqual([2, 1.8, 0.2]);
    expect(movesWith(model, "p2")).toBeUndefined();
    expect(gaps(session)).toEqual([]);
  });

  it("leaves it on the wall when the stove's whole row is deleted", () => {
    let session = ok(placeAlong(start(), "section@1", foot, 1.4));
    session = ok(placeAlong(session, "stove@1", foot, 2));
    session = ok(placeAlong(session, "hood@1", face, 2));
    session = ok(remove(session, runOf(session.editor.model, "p1")));
    // The hood stays on the wall, in a row of its own.
    expect([...session.editor.model.entities.keys()]).toEqual([
      "wall",
      "p3",
      "p3.row",
    ]);
    expect(at(session, "p3")).toEqual([2, 1.5, 0.2]);
    expect(gaps(session)).toEqual([]);
  });

  it("undoes as one step", () => {
    let session = ok(placeAlong(start(), "stove@1", foot, 2));
    session = ok(placeAlong(session, "hood@1", face, 2));
    session = ok(remove(session, "p1"));
    session = undo(session);
    expect(hostOf(session.editor.model, "p2")?.host).toBe("p1");
    expect(movesWith(session.editor.model, "p2")).toBeUndefined();
    expect(at(session, "p2")).toEqual([2, 1.5, 0.2]);
  });
});
