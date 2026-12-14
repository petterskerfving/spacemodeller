import type { Catalog, Command, Transform } from "@space-model/core";
import { worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  linesNear,
  placeInRun,
  placeInRunNear,
  removeRun,
  removeRunPart,
  runMoveTarget,
  runOf,
  runPartAlong,
  runPartAlongAfter,
  runRootOf,
  type Session,
  slideRun,
  slideRunPart,
  startSession,
  undo,
} from "../src/index.js";

// A wall whose foot is a line without end along its x axis, and sections 0.6 m wide and
// deep that stand on it by their back and line up side by side.
const catalog: Catalog = {
  name: "runs",
  connectorKinds: {
    foot: { matesWith: ["back"] },
    back: { matesWith: ["foot"] },
    side: { matesWith: ["side"] },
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
      id: "section@1",
      label: "Section",
      categories: ["section"],
      connectors: [
        { name: "back", kind: "back", frame: { position: [0, 0, -0.3] } },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
      ],
      envelope: { size: [0.6, 0.9, 0.6], min: [-0.3, 0, -0.3] },
      behaviours: [{ type: "no-overlap" }],
      run: { back: "back", left: "left", right: "right" },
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
    newId: () => `s${++n}`,
  });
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
    session = ok(placeInRun(session, "section@1", foot, along));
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
    expect(runRootOf(model, "s2")?.root).toBe("s1");
    // Only the root stands on the line itself.
    const onLine = (id: string) =>
      model.entities
        .get(id)
        ?.components.mates?.some((m) => m.along !== undefined);
    expect([onLine("s1"), onLine("s2"), onLine("s3")]).toEqual([
      true,
      false,
      false,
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

  it("refuses a part that would overlap a run without snapping to it", () => {
    const session = withSections(1);
    const result = placeInRun(session, "section@1", foot, 1.2);
    expect(result.ok).toBe(false);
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

  it("slides a whole run, whichever part it is moved by", () => {
    const session = ok(slideRun(withSections(1, 1.6, 2.2), "s2", 2.1));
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

  it("snaps a slid run to another run's end", () => {
    let session = withSections(0, 2, 2.6);
    session = ok(slideRun(session, "s1", 1.35));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s2", "s3"]);
    expect(x(session, "s1")).toBeCloseTo(1.4, 9);
  });

  it("refuses to take a part out of the middle of its run", () => {
    const session = withSections(1, 1.6, 2.2);
    const result = slideRunPart(session, "s2", 5);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.violations.map((v) => v.code)).toEqual(["middle-of-run"]);
    }
  });

  it("takes an end part out of its run, keeping it on the line", () => {
    const session = ok(slideRunPart(withSections(1, 1.6, 2.2), "s3", 4));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s2"]);
    expect(runOf(model, "s3")).toEqual(["s3"]);
    expect(x(session, "s3")).toBeCloseTo(4, 9);
    expect(runPartAlong(model, "s3")).toBeCloseTo(4, 9);
    expect(x(session, "s2")).toBeCloseTo(1.6, 9);
  });

  it("takes the root out of its run, the rest standing on the line where it was", () => {
    const session = ok(slideRunPart(withSections(1, 1.6, 2.2), "s1", -2));
    const model = session.editor.model;
    expect(runOf(model, "s2")).toEqual(["s2", "s3"]);
    expect(runRootOf(model, "s3")?.root).toBe("s2");
    expect(
      [x(session, "s1"), x(session, "s2"), x(session, "s3")].map((v) =>
        Number(v.toFixed(9)),
      ),
    ).toEqual([-2, 1.6, 2.2]);
  });

  it("puts an end part back in its run when it is dropped near it", () => {
    const session = ok(slideRunPart(withSections(1, 1.6), "s2", 1.67));
    expect(runOf(session.editor.model, "s1")).toEqual(["s1", "s2"]);
    expect(x(session, "s2")).toBeCloseTo(1.6, 9);
  });

  it("deletes a part in the middle, the parts beside it staying where they are", () => {
    const session = ok(removeRunPart(withSections(1, 1.6, 2.2), "s2"));
    const model = session.editor.model;
    expect(model.entities.has("s2")).toBe(false);
    expect(runOf(model, "s1")).toEqual(["s1"]);
    expect(runOf(model, "s3")).toEqual(["s3"]);
    expect(x(session, "s3")).toBeCloseTo(2.2, 9);
    expect(runRootOf(model, "s3")?.root).toBe("s3");
  });

  it("deletes the root, both sides standing on the line", () => {
    const session = ok(removeRunPart(withSections(1, 1.6, 0.4), "s1"));
    const model = session.editor.model;
    expect(x(session, "s2")).toBeCloseTo(1.6, 9);
    expect(x(session, "s3")).toBeCloseTo(0.4, 9);
    expect(runRootOf(model, "s2")?.root).toBe("s2");
    expect(runRootOf(model, "s3")?.root).toBe("s3");
  });

  it("follows a turned line, the parts facing away from it", () => {
    // Turned a quarter anticlockwise: the line runs along -z, and parts face +x.
    let session = start({ position: [5, 0, 5], yaw: Math.PI / 2 });
    session = ok(placeInRun(session, "section@1", foot, 1));
    session = ok(placeInRun(session, "section@1", foot, 1.62));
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

  it("places a part against the nearest line within reach of a point", () => {
    const session = ok(placeInRunNear(start(), "section@1", [2, 0, 0.3], 1));
    expect(x(session, "s1")).toBeCloseTo(2, 9);
    const far = placeInRunNear(start(), "section@1", [2, 0, 3], 1);
    expect(far.ok).toBe(false);
    if (!far.ok) {
      expect(far.violations.map((v) => v.code)).toEqual(["no-line-near"]);
    }
  });

  it("tells where a part would be along its line after a move in the world", () => {
    const model = withSections(1, 1.6).editor.model;
    expect(runPartAlongAfter(model, "s2", [0.5, 0, 2])).toBeCloseTo(2.1, 9);
  });

  it("deletes a whole run in one step", () => {
    const session = ok(removeRun(withSections(1, 1.6, 2.2, 5), "s2"));
    const model = session.editor.model;
    expect([...model.entities.keys()].filter((id) => id !== "wall")).toEqual([
      "s4",
    ]);
    expect(session.steps.at(-1)?.label).toBe(
      "Delete the run of 3 with Section 2",
    );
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
    const model = ok(placeInRun(corner(), "section@1", foot, 2)).editor.model;
    // Its middle is at (2, 0.3). Moved to (1, 0.4), wall A is still nearer.
    expect(runMoveTarget(model, "s1", [-1, 0, 0.1], 1.5)).toEqual({
      line: foot,
      along: expect.closeTo(1, 9),
    });
    // Moved to (0.25, 1.5), wall B is nearer: 1.5 m along it from z = 5 is 3.5.
    expect(runMoveTarget(model, "s1", [-1.75, 0, 1.2], 1.5)).toEqual({
      line: wallB,
      along: expect.closeTo(3.5, 9),
    });
    // Out of reach, it stays on its own wall.
    expect(runMoveTarget(model, "s1", [-1.75, 0, 1.2], 0.1)?.line).toEqual(
      foot,
    );
  });

  it("turns a part onto the other wall, facing away from it", () => {
    let session = ok(placeInRun(corner(), "section@1", foot, 2));
    session = ok(slideRunPart(session, "s1", 3.5, wallB));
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
    let session = ok(placeInRun(corner(), "section@1", foot, 0.3));
    session = ok(placeInRun(session, "section@1", foot, 3));
    // Asked to stand 0.2 m from the corner on wall B, s2 would be in s1: it stops at
    // s1's front instead, its middle 0.9 m from the corner.
    session = ok(slideRunPart(session, "s2", 4.8, wallB));
    expect(at(session, "s2").slice(0, 2)).toEqual([0.3, 0.9]);
  });

  it("turns a whole row onto the other wall, keeping it together", () => {
    let session = ok(placeInRun(corner(), "section@1", foot, 2));
    session = ok(placeInRun(session, "section@1", foot, 2.6));
    session = ok(slideRun(session, "s1", 3, wallB));
    const model = session.editor.model;
    expect(runOf(model, "s1")).toEqual(["s1", "s2"]);
    expect(runRootOf(model, "s2")?.line).toEqual(wallB);
    // Along wall B, left to right as seen facing the parts, runs towards -z.
    expect(at(session, "s1").slice(0, 2)).toEqual([0.3, 2]);
    expect(at(session, "s2").slice(0, 2)).toEqual([0.3, 1.4]);
  });
});
