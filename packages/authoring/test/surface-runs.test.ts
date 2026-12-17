import type { Catalog, Command } from "@space-model/core";
import { worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  landingsOf,
  linesNear,
  needsALine,
  placeFree,
  placeInRun,
  placeInRunNear,
  removeRunPart,
  runOf,
  runPartUp,
  type Session,
  startSession,
  surfaceAimedAt,
} from "../src/index.js";
import { landAlong, landRowAlong } from "./land-along.js";

// A wall along x, facing +z, offering both its foot (a line) and its face above the foot
// (a surface, rising 3 m). Sections stand on the foot; cabinets 0.6 m wide, 0.7 m high and
// 0.4 m deep hang on the face by the top of their back, at 2.2 m unless placed otherwise.
// A short cabinet is 0.35 m high, hung by its top too.
const catalog: Catalog = {
  name: "surface-runs",
  connectorKinds: {
    foot: { matesWith: ["back"] },
    back: { matesWith: ["foot"] },
    face: { matesWith: ["hang"] },
    hang: { matesWith: ["face"] },
    side: { matesWith: ["side"] },
    "wall-side": { matesWith: ["wall-side"] },
  },
  types: [
    {
      id: "wall@1",
      connectors: [
        {
          name: "foot",
          kind: "foot",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0], ends: [0, 6] },
        },
        {
          name: "face",
          kind: "face",
          frame: { position: [0, 0, 0] },
          surface: {
            direction: [1, 0, 0],
            up: [0, 1, 0],
            ends: [0, 6],
            upEnds: [0, 3],
          },
        },
      ],
    },
    {
      id: "section@1",
      label: "Section",
      connectors: [
        {
          name: "back",
          kind: "back",
          frame: { position: [0, 0, -0.3] },
          required: "when-available",
        },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
      ],
      envelope: { size: [0.6, 0.9, 0.6], min: [-0.3, 0, -0.3] },
      behaviours: [{ type: "no-overlap" }],
      run: { back: "back", left: "left", right: "right" },
    },
    cabinet("cabinet@1", "Cabinet", 0.7),
    cabinet("short-cabinet@1", "Short cabinet", 0.35),
  ],
};

function cabinet(id: string, label: string, h: number) {
  return {
    id,
    label,
    connectors: [
      {
        name: "back",
        kind: "hang",
        frame: { position: [0, h, -0.2] as [number, number, number] },
        required: true,
      },
      {
        name: "left",
        kind: "wall-side",
        frame: { position: [-0.3, h, 0] as [number, number, number] },
      },
      {
        name: "right",
        kind: "wall-side",
        frame: { position: [0.3, h, 0] as [number, number, number] },
      },
    ],
    envelope: {
      size: [0.6, h, 0.4] as [number, number, number],
      min: [-0.3, 0, -0.2] as [number, number, number],
    },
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
    newId: () => `c${++n}`,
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

describe("runs on a surface", () => {
  it("hangs a part at its type's height, its top on that line", () => {
    const session = ok(placeInRun(start(), "cabinet@1", face, 1));
    // Its top at 2.2 m, so its bottom (its origin) at 1.5 m.
    expect(at(session, "c1")).toEqual([1, 1.5, 0.2]);
    expect(runPartUp(session.editor.model, "c1")).toBeCloseTo(2.2, 9);
  });

  it("hangs a part as high as it is told", () => {
    const session = ok(placeInRun(start(), "cabinet@1", face, 1, 2));
    expect(at(session, "c1")).toEqual([1, 1.3, 0.2]);
  });

  it("snaps a part near a row's end and about as high, taking the row's height", () => {
    let session = ok(placeInRun(start(), "cabinet@1", face, 1));
    session = ok(placeInRun(session, "cabinet@1", face, 1.7, 2.0));
    expect(runOf(session.editor.model, "c1")).toEqual(["c1", "c2"]);
    expect(at(session, "c2")).toEqual([1.6, 1.5, 0.2]);
  });

  it("keeps a part further off in height a row of its own", () => {
    let session = ok(placeInRun(start(), "cabinet@1", face, 1));
    session = ok(placeInRun(session, "cabinet@1", face, 1.6, 1.4));
    expect(runOf(session.editor.model, "c2")).toEqual(["c2"]);
    expect(at(session, "c2")).toEqual([1.6, 0.7, 0.2]);
  });

  it("lines up parts of different heights by their tops", () => {
    let session = ok(placeInRun(start(), "cabinet@1", face, 1));
    session = ok(placeInRun(session, "short-cabinet@1", face, 1.6));
    expect(runOf(session.editor.model, "c1")).toEqual(["c1", "c2"]);
    expect(at(session, "c2")).toEqual([1.6, 1.85, 0.2]);
  });

  it("slides a row along the wall at its height, and raises it as a whole", () => {
    let session = ok(placeInRun(start(), "cabinet@1", face, 1));
    session = ok(placeInRun(session, "cabinet@1", face, 1.6));
    session = ok(landRowAlong(session, "c2", 2.6));
    expect(at(session, "c1")).toEqual([2, 1.5, 0.2]);
    expect(at(session, "c2")).toEqual([2.6, 1.5, 0.2]);
    session = ok(landRowAlong(session, "c2", 2.6, undefined, 2.4));
    expect(at(session, "c1")).toEqual([2, 1.7, 0.2]);
    expect(at(session, "c2")).toEqual([2.6, 1.7, 0.2]);
  });

  it("takes a part out of its row when it is moved well up or down", () => {
    let session = ok(placeInRun(start(), "cabinet@1", face, 1));
    session = ok(placeInRun(session, "cabinet@1", face, 1.6));
    session = ok(landAlong(session, "c2", 1.6, undefined, 1.4));
    expect(runOf(session.editor.model, "c1")).toEqual(["c1"]);
    expect(at(session, "c2")).toEqual([1.6, 0.7, 0.2]);
    // Nudged a little, it stays in its row.
    expect(codes(landAlong(session, "c1", 1, undefined, 2.25))).toEqual([]);
  });

  it("inserts a part into a row about as high, at the row's height", () => {
    let session = ok(placeInRun(start(), "cabinet@1", face, 1));
    session = ok(placeInRun(session, "cabinet@1", face, 1.6));
    session = ok(placeInRun(session, "cabinet@1", face, 1.35, 2.1));
    expect(runOf(session.editor.model, "c1")).toEqual(["c1", "c3", "c2"]);
    expect(at(session, "c3")).toEqual([1.6, 1.5, 0.2]);
    expect(at(session, "c2")).toEqual([2.2, 1.5, 0.2]);
  });

  it("keeps hanging rows and the rows on the foot below apart", () => {
    let session = ok(placeInRun(start(), "section@1", foot, 1));
    session = ok(placeInRun(session, "cabinet@1", face, 1.2));
    session = ok(placeInRun(session, "section@1", foot, 1.6));
    expect(runOf(session.editor.model, "c1")).toEqual(["c1", "c3"]);
    expect(runOf(session.editor.model, "c2")).toEqual(["c2"]);
    // A cabinet hung low enough to meet the sections is refused by no-overlap.
    expect(codes(placeInRun(session, "cabinet@1", face, 3, 1.2))).toEqual([]);
    expect(codes(placeInRun(session, "cabinet@1", face, 1, 1.2))).toContain(
      "parts-overlap",
    );
  });

  it("closes up behind a deleted root, at the row's height", () => {
    let session = ok(placeInRun(start(), "cabinet@1", face, 1));
    session = ok(placeInRun(session, "cabinet@1", face, 1.6));
    session = ok(placeInRun(session, "cabinet@1", face, 0.4));
    session = ok(removeRunPart(session, "c1"));
    expect(at(session, "c3")).toEqual([0.4, 1.5, 0.2]);
    expect(at(session, "c2")).toEqual([1, 1.5, 0.2]);
  });

  it("finds the surface near a point, with how high the point is on it", () => {
    const session = start();
    const near = linesNear(session.editor.model, "cabinet@1", [2, 1.8, 0.5]);
    expect(near).toHaveLength(1);
    expect(near[0]?.line).toEqual(face);
    expect(near[0]?.along).toBeCloseTo(2, 9);
    expect(near[0]?.up).toBeCloseTo(1.8, 9);
    const placed = ok(
      placeInRunNear(session, "cabinet@1", [2, 0, 0.5], 1.5, 2.0),
    );
    expect(at(placed, "c1")).toEqual([2, 1.3, 0.2]);
  });

  it("tells how high a move in the world takes a part", () => {
    const session = ok(placeInRun(start(), "cabinet@1", face, 1));
    const target = landingsOf(session.editor.model, "c1", [0.5, -0.3, 0]).find(
      (l) => l.connector === "back",
    );
    expect(target?.along).toBeCloseTo(1.5, 9);
    expect(target?.up).toBeCloseTo(1.9, 9);
  });

  it("refuses to stand a part that must hang on the floor", () => {
    const session = start();
    expect(needsALine(session.editor.model, "cabinet@1")).toBe(true);
    expect(needsALine(session.editor.model, "section@1")).toBe(false);
    expect(codes(placeFree(session, "cabinet@1", [0, 0, 2]))).toEqual([
      "needs-a-line",
    ]);
  });

  it("refuses a surface part with no height when its type gives none", () => {
    const session = start();
    const plain = {
      ...catalog,
      name: "plain",
      types: [
        {
          ...cabinet("bare@1", "Bare", 0.7),
          run: { back: "back", left: "left", right: "right" },
        },
      ],
    };
    session.editor.install(plain);
    expect(codes(placeInRun(session, "bare@1", face, 1))).toEqual([
      "up-required",
    ]);
  });

  it("passes over the front of a section round the corner, which a section stops against", () => {
    // A second wall along z at x = 0, facing +x, running from z = 6 to the corner at z = 0,
    // with a section in the corner, its front facing along wall1.
    const corner = () => {
      const session = start();
      session.editor.dispatch({
        type: "CreateEntity",
        id: "wall2",
        instanceOf: "wall@1",
        transform: { position: [0, 0, 6], yaw: Math.PI / 2 },
      });
      return ok(
        placeInRun(
          session,
          "section@1",
          { entity: "wall2", connector: "foot" },
          5.7,
        ),
      );
    };
    // On wall1 a section stops against that front; a cabinet hangs over it.
    const section = ok(placeInRun(corner(), "section@1", foot, 0.3));
    expect(at(section, "c2")[0]).toBeCloseTo(0.9, 6);
    const cab = ok(placeInRun(corner(), "cabinet@1", face, 0.3));
    expect(at(cab, "c2")).toEqual([0.3, 1.5, 0.2]);
  });

  it("keeps its height going round a corner onto another wall", () => {
    let session = start();
    session.editor.dispatch({
      type: "CreateEntity",
      id: "wall2",
      instanceOf: "wall@1",
      transform: { position: [0, 0, 6], yaw: Math.PI / 2 },
    });
    const face2 = { entity: "wall2", connector: "face" };
    session = ok(placeInRun(session, "cabinet@1", face, 2, 2.0));
    session = ok(landAlong(session, "c1", 4, face2));
    // On wall2, 4 m from its start at z = 6: z = 2, facing +x.
    expect(at(session, "c1")).toEqual([0.2, 1.3, 2]);
    expect(worldTransform(session.editor.model, "c1").yaw).toBeCloseTo(
      Math.PI / 2,
      9,
    );
  });
});

describe("aiming at a surface", () => {
  const near = (v: number | undefined) =>
    v === undefined ? undefined : Number(v.toFixed(6));

  it("finds where the pointer's ray meets the wall, with the part's middle there", () => {
    const aim = surfaceAimedAt(
      start().editor.model,
      "cabinet@1",
      [1, 1.5, 3],
      [0, 0, -1],
    );
    expect(aim?.line).toEqual(face);
    expect(near(aim?.along)).toBe(1);
    // The cabinet hangs by its top, 0.35 m above its middle.
    expect(near(aim?.up)).toBe(1.85);
    expect(near(aim?.distance)).toBe(3);
  });

  it("takes a slanting ray where it meets the wall", () => {
    const aim = surfaceAimedAt(
      start().editor.model,
      "short-cabinet@1",
      [0, 3, 2],
      [1, -1, -2],
    );
    expect(near(aim?.along)).toBe(1);
    expect(near(aim?.up)).toBe(2 + 0.175);
  });

  it("meets nothing from behind the wall, past its ends, or parallel to it", () => {
    const model = start().editor.model;
    expect(
      surfaceAimedAt(model, "cabinet@1", [1, 1.5, -3], [0, 0, 1]),
    ).toBeUndefined();
    expect(
      surfaceAimedAt(model, "cabinet@1", [7, 1.5, 3], [0, 0, -1]),
    ).toBeUndefined();
    expect(
      surfaceAimedAt(model, "cabinet@1", [1, 3.5, 3], [0, 0, -1]),
    ).toBeUndefined();
    expect(
      surfaceAimedAt(model, "cabinet@1", [1, 1.5, 3], [1, 0, 0]),
    ).toBeUndefined();
    // A section stands on the foot, not the face: nothing to aim at.
    expect(
      surfaceAimedAt(model, "section@1", [1, 0.5, 3], [0, 0, -1]),
    ).toBeUndefined();
  });
});
