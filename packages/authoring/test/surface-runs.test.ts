import type { Catalog, Command, Vec3 } from "@space-model/core";
import { worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  landingsOf,
  linesNear,
  needsALine,
  place,
  remove,
  runOf,
  runPartUp,
  runRootOf,
  type Session,
  startSession,
} from "../src/index.js";
import { landAlong, landRowAlong } from "./land-along.js";
import { placeAlong, placeAt } from "./placing.js";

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
    const session = ok(placeAlong(start(), "cabinet@1", face, 1));
    // Its top at 2.2 m, so its bottom (its origin) at 1.5 m.
    expect(at(session, "c1")).toEqual([1, 1.5, 0.2]);
    expect(runPartUp(session.editor.model, "c1")).toBeCloseTo(2.2, 9);
  });

  it("hangs a part as high as it is told", () => {
    const session = ok(placeAlong(start(), "cabinet@1", face, 1, 2));
    expect(at(session, "c1")).toEqual([1, 1.3, 0.2]);
  });

  it("snaps a part near a row's end and about as high, taking the row's height", () => {
    let session = ok(placeAlong(start(), "cabinet@1", face, 1));
    session = ok(placeAlong(session, "cabinet@1", face, 1.7, 2.0));
    expect(runOf(session.editor.model, "c1")).toEqual(["c1", "c2"]);
    expect(at(session, "c2")).toEqual([1.6, 1.5, 0.2]);
  });

  it("keeps a part further off in height a row of its own", () => {
    let session = ok(placeAlong(start(), "cabinet@1", face, 1));
    session = ok(placeAlong(session, "cabinet@1", face, 1.6, 1.4));
    expect(runOf(session.editor.model, "c2")).toEqual(["c2"]);
    expect(at(session, "c2")).toEqual([1.6, 0.7, 0.2]);
  });

  it("lines up parts of different heights by their tops", () => {
    let session = ok(placeAlong(start(), "cabinet@1", face, 1));
    session = ok(placeAlong(session, "short-cabinet@1", face, 1.6));
    expect(runOf(session.editor.model, "c1")).toEqual(["c1", "c2"]);
    expect(at(session, "c2")).toEqual([1.6, 1.85, 0.2]);
  });

  it("slides a row along the wall at its height, and raises it as a whole", () => {
    let session = ok(placeAlong(start(), "cabinet@1", face, 1));
    session = ok(placeAlong(session, "cabinet@1", face, 1.6));
    session = ok(landRowAlong(session, "c2", 2.6));
    expect(at(session, "c1")).toEqual([2, 1.5, 0.2]);
    expect(at(session, "c2")).toEqual([2.6, 1.5, 0.2]);
    session = ok(landRowAlong(session, "c2", 2.6, undefined, 2.4));
    expect(at(session, "c1")).toEqual([2, 1.7, 0.2]);
    expect(at(session, "c2")).toEqual([2.6, 1.7, 0.2]);
  });

  it("takes a part out of its row when it is moved well up or down", () => {
    let session = ok(placeAlong(start(), "cabinet@1", face, 1));
    session = ok(placeAlong(session, "cabinet@1", face, 1.6));
    session = ok(landAlong(session, "c2", 1.6, undefined, 1.4));
    expect(runOf(session.editor.model, "c1")).toEqual(["c1"]);
    expect(at(session, "c2")).toEqual([1.6, 0.7, 0.2]);
    // Nudged a little, it stays in its row.
    expect(codes(landAlong(session, "c1", 1, undefined, 2.25))).toEqual([]);
  });

  it("inserts a part into a row about as high, at the row's height", () => {
    let session = ok(placeAlong(start(), "cabinet@1", face, 1));
    session = ok(placeAlong(session, "cabinet@1", face, 1.6));
    session = ok(placeAlong(session, "cabinet@1", face, 1.35, 2.1));
    expect(runOf(session.editor.model, "c1")).toEqual(["c1", "c3", "c2"]);
    expect(at(session, "c3")).toEqual([1.6, 1.5, 0.2]);
    expect(at(session, "c2")).toEqual([2.2, 1.5, 0.2]);
  });

  it("keeps hanging rows and the rows on the foot below apart", () => {
    let session = ok(placeAlong(start(), "section@1", foot, 1));
    session = ok(placeAlong(session, "cabinet@1", face, 1.2));
    session = ok(placeAlong(session, "section@1", foot, 1.6));
    expect(runOf(session.editor.model, "c1")).toEqual(["c1", "c3"]);
    expect(runOf(session.editor.model, "c2")).toEqual(["c2"]);
    // A cabinet hung low enough to meet the sections has nowhere to go there.
    expect(codes(placeAlong(session, "cabinet@1", face, 3, 1.2))).toEqual([]);
    expect(codes(placeAlong(session, "cabinet@1", face, 1, 1.2))).toEqual([
      "nowhere-to-mate",
    ]);
  });

  it("closes up behind a deleted root, at the row's height", () => {
    let session = ok(placeAlong(start(), "cabinet@1", face, 1));
    session = ok(placeAlong(session, "cabinet@1", face, 1.6));
    session = ok(placeAlong(session, "cabinet@1", face, 0.4));
    session = ok(remove(session, "c1"));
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
    // Placed by a point on the floor, it hangs as low as the surface goes: it has no
    // height of its own (the owner, 18 Dec 2026).
    const placed = ok(placeAt(session, "cabinet@1", { position: [2, 0, 0.5] }));
    expect(at(placed, "c1")).toEqual([2, 0, 0.2]);
  });

  it("tells how high a move in the world takes a part", () => {
    const session = ok(placeAlong(start(), "cabinet@1", face, 1));
    const target = landingsOf(session.editor.model, "c1", [0.5, -0.3, 0]).find(
      (l) => l.connector === "back",
    );
    expect(target?.along).toBeCloseTo(1.5, 9);
    expect(target?.up).toBeCloseTo(1.9, 9);
  });

  it("places a part that must hang on a surface where it is asked, incomplete away from one", () => {
    const session = start();
    expect(needsALine(session.editor.model, "cabinet@1")).toBe(true);
    expect(needsALine(session.editor.model, "section@1")).toBe(false);
    // Nothing here offers a surface it can hang on but the wall's face, which it goes to.
    const placed = ok(placeAt(session, "cabinet@1", { position: [0, 0, 2] }));
    expect(runRootOf(placed.editor.model, "c1")?.line).toEqual(face);
  });

  it("passes over the front of a section round the corner, where a section lands as a moved one does", () => {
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
        placeAlong(
          session,
          "section@1",
          { entity: "wall2", connector: "foot" },
          5.7,
        ),
      );
    };
    // On wall1 a section stops against that front; a cabinet hangs over it.
    // Asked there, a section lands as one moved there does.
    const section = ok(placeAlong(corner(), "section@1", foot, 0.3));
    const moved = ok(
      landAlong(ok(placeAlong(corner(), "section@1", foot, 3)), "c2", 0.3),
    );
    expect(at(section, "c2")).toEqual(at(moved, "c2"));
    const cab = ok(placeAlong(corner(), "cabinet@1", face, 0.3));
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
    session = ok(placeAlong(session, "cabinet@1", face, 2, 2.0));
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
  /** Where `type` goes, aimed at by the ray from `origin` along `direction`. */
  const aimed = (type: string, origin: Vec3, direction: Vec3) =>
    place(start(), type, { aim: { origin, direction } });
  /** Its middle, where it went. */
  const middle = (result: ActionResult) => {
    if (!result.ok) throw new Error(result.violations[0]?.message);
    const model = result.session.editor.model;
    const id = result.step.entity;
    const w = worldTransform(model, id);
    const type = model.types.get(
      model.entities.get(id)?.components.instanceOf ?? "",
    );
    const e = type?.envelope;
    if (!e) throw new Error("no envelope");
    const min = e.min ?? [0, 0, 0];
    return [0, 1, 2].map((i) =>
      Number(
        (
          (w.position[i] as number) +
          (min[i] as number) +
          (e.size[i] as number) / 2
        ).toFixed(6),
      ),
    );
  };

  it("places a part where the pointer's ray meets the wall, with its middle there", () => {
    const result = aimed("cabinet@1", [1, 1.5, 3], [0, 0, -1]);
    expect(
      result.ok &&
        runRootOf(result.session.editor.model, result.step.entity)?.line,
    ).toEqual(face);
    expect(middle(result).slice(0, 2)).toEqual([1, 1.5]);
  });

  it("takes a slanting ray where it meets the wall", () => {
    // Down and in, it meets the wall's face 1 m along, 2 m up.
    const result = aimed("short-cabinet@1", [0, 3, 2], [1, -1, -2]);
    expect(middle(result).slice(0, 2)).toEqual([1, 2]);
  });

  it("meets nothing from behind the wall, past its ends, or parallel to it", () => {
    const codes = (result: ActionResult) =>
      result.ok ? [] : result.violations.map((v) => v.code);
    for (const [origin, direction] of [
      [
        [1, 1.5, -3],
        [0, 0, 1],
      ],
      [
        [7, 1.5, 3],
        [0, 0, -1],
      ],
      [
        [1, 3.5, 3],
        [0, 0, -1],
      ],
      [
        [1, 1.5, 3],
        [1, 0, 0],
      ],
    ] as [Vec3, Vec3][])
      expect(codes(aimed("cabinet@1", origin, direction))).toEqual([
        "nowhere-asked",
      ]);
  });

  it("puts a part that stands on the wall's foot below where the ray meets the wall", () => {
    // A section mates the line along the floor, not the face: it is met through the
    // wall rising from it, its middle along the wall where the ray meets it.
    const result = aimed("section@1", [1, 0.5, 3], [0, 0, -1]);
    const at = middle(result);
    expect(at[0]).toBeCloseTo(1, 6);
    // On the floor, against the wall.
    const model = result.ok
      ? result.session.editor.model
      : start().editor.model;
    const id = result.ok ? result.step.entity : "";
    expect(worldTransform(model, id).position[1]).toBeCloseTo(0, 9);
  });
});
