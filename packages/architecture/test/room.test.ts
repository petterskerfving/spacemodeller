import {
  type ActionResult,
  remove,
  type Session,
  startSession,
  undo,
} from "@space-model/authoring";
import {
  type Catalog,
  connectorDefinition,
  type DispatchResult,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  addPlane,
  addSpace,
  addWall,
  architectureCatalog,
  architectureModule,
  describeSpace,
  EDGE,
  edgeGeometry,
  FLOOR,
  FLOOR_SURFACE,
  joinPlanes,
  PLANE,
  reportSpace,
  WALL,
  WALL_SURFACE,
} from "../src/index.js";

function session(): Session {
  return startSession(architectureCatalog, [], {
    actor: "test",
    modules: [architectureModule],
  });
}

function done(result: ActionResult): Session {
  if (!result.ok) {
    throw new Error(result.violations.map((v) => v.message).join("; "));
  }
  return result.session;
}

const codes = (result: ActionResult | DispatchResult) =>
  result.ok ? [] : result.violations.map((v) => v.code);

/** A corner at the space's origin: w1 is x = 0 facing +x, w2 is z = 0 facing +z. */
function corner(at: readonly [number, number, number] = [0, 0, 0]): Session {
  let s = done(addSpace(session(), { id: "living", at }));
  s = done(
    addWall(s, { space: "living", id: "w1", through: [0, 0], facing: [1, 0] }),
  );
  return done(
    addWall(s, {
      space: "living",
      id: "w2",
      through: [0, 0],
      facing: [0, 1],
      meets: "w1",
    }),
  );
}

/** A 4 m by 3 m room: w3 is x = 4 facing -x, w4 is z = 3 facing -z. */
function room(fourth: "convex" | "concave" = "convex"): Session {
  let s = corner();
  s = done(
    addWall(s, {
      space: "living",
      id: "w3",
      through: [4, 0],
      facing: [-1, 0],
      meets: "w2",
    }),
  );
  s = done(
    addWall(s, {
      space: "living",
      id: "w4",
      through: [0, 3],
      facing: [0, -1],
      meets: "w3",
    }),
  );
  return done(
    joinPlanes(s, { space: "living", planes: ["w4", "w1"], corner: fourth }),
  );
}

describe("a space", () => {
  it("starts with a level floor, placed at the space's origin", () => {
    const s = done(addSpace(session(), { id: "living", at: [2, 0, 1] }));
    const model = s.editor.model;
    expect(model.entities.get("living-floor")?.components.ext?.[PLANE]).toEqual(
      {
        normal: [0, 1, 0],
        offset: 0,
        role: "floor",
      },
    );
    expect(worldTransform(model, "living-floor").position).toEqual([2, 0, 1]);
    expect(reportSpace(model, "living").status).toBe("open");
  });
});

describe("a corner", () => {
  it("is open, its walls running on without end", () => {
    const s = corner();
    const report = reportSpace(s.editor.model, "living");
    expect(report.status).toBe("open");
    expect(report.walls).toEqual([
      { wall: "w1", junction: "w1~living-floor" },
      { wall: "w2", junction: "w2~living-floor" },
    ]);
  });

  it("has a corner point where both walls meet the floor", () => {
    const geo = edgeGeometry(corner().editor.model, "living", "w2~w1");
    expect(geo?.ends).toHaveLength(1);
    const end = geo?.ends[0] as number;
    const line = geo?.line;
    const point = line?.point.map(
      (p, i) => p + (line?.direction[i] ?? 0) * end,
    );
    expect(point?.map((p) => Math.abs(p) < 1e-9)).toEqual([true, true, true]);
    expect(geo?.length).toBeUndefined();
  });

  it("is one step per wall, undone as one", () => {
    const s = corner();
    const back = undo(s);
    const model = back.editor.model;
    expect(model.entities.has("w2")).toBe(false);
    expect(model.entities.has("w2~w1")).toBe(false);
    expect(model.entities.has("w2~living-floor")).toBe(false);
    expect(model.entities.has("w1")).toBe(true);
  });
});

describe("a closed room", () => {
  it("has its walls' lengths and widths", () => {
    const report = reportSpace(room().editor.model, "living");
    expect(report.status).toBe("closed");
    const lengths = Object.fromEntries(
      report.walls.map((w) => [w.wall, Number(w.length?.toFixed(9))]),
    );
    expect(lengths).toEqual({ w1: 3, w2: 4, w3: 3, w4: 4 });
    expect(
      report.widths.map((w) => [...w.walls, Number(w.width.toFixed(9))]),
    ).toEqual([
      ["w1", "w3", 4],
      ["w2", "w4", 3],
    ]);
    expect(report.mismatches).toEqual([]);
  });

  it("warns where a corner flag disagrees with the walls", () => {
    const report = reportSpace(room("concave").editor.model, "living");
    expect(report.mismatches).toEqual([
      { edge: "w4~w1", stored: "concave", outline: "convex" },
    ]);
  });

  it("is described in words", () => {
    expect(describeSpace(room().editor.model, "living")).toBe(
      [
        "Space living: closed",
        "  wall w1: 3 m",
        "  wall w2: 4 m",
        "  wall w3: 3 m",
        "  wall w4: 4 m",
        "  width w1 to w3: 4 m",
        "  width w2 to w4: 3 m",
      ].join("\n"),
    );
  });
});

describe("planes of any orientation", () => {
  it("meet the floor where a leaning wall does", () => {
    let s = done(addSpace(session(), { id: "attic" }));
    s = done(
      addPlane(s, {
        space: "attic",
        id: "slope",
        normal: [1, 1, 0],
        offset: 0,
        role: "wall",
      }),
    );
    s = done(
      joinPlanes(s, {
        space: "attic",
        planes: ["slope", "attic-floor"],
        corner: "convex",
      }),
    );
    const geo = edgeGeometry(s.editor.model, "attic", "slope~attic-floor");
    expect(geo?.line.direction.map((d) => Math.round(d * 1e9) / 1e9)).toEqual([
      0, 0, 1,
    ]);
    expect(geo?.ends).toEqual([]);
  });
});

describe("the rules", () => {
  it("refuse joining parallel planes, or joining two planes twice", () => {
    const s = room();
    expect(
      codes(
        joinPlanes(s, {
          space: "living",
          planes: ["w1", "w3"],
          corner: "convex",
        }),
      ),
    ).toEqual(["edge-parallel"]);
    expect(
      codes(
        joinPlanes(s, {
          space: "living",
          planes: ["w1", "w2"],
          corner: "convex",
        }),
      ),
    ).toEqual(["edge-exists"]);
  });

  it("refuse joining planes of different spaces", () => {
    let s = corner();
    s = done(addSpace(s, { id: "hall", at: [10, 0, 0] }));
    s = done(
      addWall(s, { space: "hall", id: "h1", through: [0, 0], facing: [0, 1] }),
    );
    expect(
      codes(
        joinPlanes(s, {
          space: "living",
          planes: ["w1", "h1"],
          corner: "convex",
        }),
      ),
    ).toEqual(["edge-other-space"]);
  });

  it("refuse a plane or an edge outside a space", () => {
    const s = corner();
    expect(
      codes(
        s.editor.dispatch({
          type: "CreateEntity",
          id: "loose",
          transform: { position: [0, 0, 0] },
          ext: { [PLANE]: { normal: [0, 1, 0], offset: 0, role: "floor" } },
        }),
      ),
    ).toEqual(["plane-not-in-space"]);
    expect(
      codes(
        s.editor.dispatch({
          type: "CreateEntity",
          id: "e",
          transform: { position: [0, 0, 0] },
          ext: { [EDGE]: { planes: ["w1", "w2"], corner: "convex" } },
        }),
      ),
    ).toEqual(["edge-not-in-space"]);
  });

  it("take a deleted plane's edges along, and a deleted space's planes and edges", () => {
    // Its `deleted` lifecycle function, decided 17 Dec 2026: before, the plane and the
    // space were refused until those were removed first.
    const editor = corner().editor.fork();
    expect(editor.dispatch({ type: "DeleteEntity", entity: "w1" }).ok).toBe(
      true,
    );
    for (const id of ["w1", "w2~w1", "w1~living-floor"])
      expect(editor.model.entities.has(id)).toBe(false);
    expect(editor.model.entities.has("w2")).toBe(true);
    expect(editor.dispatch({ type: "DeleteEntity", entity: "living" }).ok).toBe(
      true,
    );
    expect(editor.model.entities.size).toBe(0);
  });

  it("refuse turning a plane parallel to one it is joined to", () => {
    const editor = corner().editor.fork();
    const turn = (normal: number[]) =>
      editor.dispatch({
        type: "SetDomainComponent",
        entity: "w2",
        component: PLANE,
        value: { normal, offset: 0, role: "wall" },
      });
    expect(codes(turn([1, 0, 0]))).toEqual(["edge-parallel"]);
    expect(turn([1, 0, 1]).ok).toBe(true);
  });
});

describe("the wall–floor junction", () => {
  const cabinets: Catalog = {
    name: "cabinets",
    connectorKinds: {},
    types: [
      {
        id: "cabinet@1",
        connectors: [
          {
            name: "back",
            kind: "wall-floor-back",
            frame: { position: [0, 0, -0.3] },
          },
        ],
      },
    ],
  };

  function mounted(wall: string, along: number): Session {
    const s = corner([10, 0, 5]);
    const editor = s.editor;
    expect(editor.install(cabinets).ok).toBe(true);
    expect(
      editor.dispatch({
        type: "CreateEntity",
        id: "cab",
        instanceOf: "cabinet@1",
      }).ok,
    ).toBe(true);
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "cab", connector: "back" },
      to: { entity: `${wall}~living-floor`, connector: "junction" },
      along,
    });
    expect(codes(result)).toEqual([]);
    return s;
  }

  const rounded = (v: readonly number[]) =>
    v.map((x) => Math.round(x * 1e9) / 1e9);

  it("ends at its corners once both are there, its start staying put", () => {
    const junction = (sess: Session, wall: string) =>
      connectorDefinition(sess.editor.model, {
        entity: `${wall}~living-floor`,
        connector: "junction",
      });
    // In the corner alone, w2 has one corner only: no ends yet.
    const open = junction(corner(), "w2");
    expect(open?.line?.ends).toBeUndefined();
    // In the 4 m by 3 m room, w2 (z = 0) ends at x = 0 and x = 4.
    const closed = junction(room(), "w2");
    const ends = closed?.line?.ends;
    expect(ends).toBeDefined();
    expect(closed?.frame.position).toEqual(open?.frame.position);
    const [dx, , dz] = closed?.line?.direction ?? [0, 0, 0];
    const at = (t: number) =>
      rounded([
        (closed?.frame.position[0] ?? 0) + dx * t,
        (closed?.frame.position[2] ?? 0) + dz * t,
      ]);
    expect([at(ends?.[0] ?? 0), at(ends?.[1] ?? 0)].sort()).toEqual([
      [0, 0],
      [4, 0],
    ]);
  });

  it("places a cabinet against the wall, facing into the room", () => {
    const placed = worldTransform(mounted("w2", 1).editor.model, "cab");
    expect(rounded(placed.position)).toEqual([11, 0, 5.3]);
    expect(Math.round((placed.yaw ?? 0) * 1e9) / 1e9).toBe(0);
  });

  it("runs left to right as you face the wall", () => {
    const placed = worldTransform(mounted("w1", 1).editor.model, "cab");
    expect(rounded(placed.position)).toEqual([10.3, 0, 4]);
    expect(Math.round((placed.yaw ?? 0) * 1e9) / 1e9).toBe(
      Math.round((Math.PI / 2) * 1e9) / 1e9,
    );
  });

  it("takes the cabinet along when the wall moves", () => {
    const editor = mounted("w2", 1).editor;
    const moved = editor.dispatch({
      type: "SetDomainComponent",
      entity: "w2",
      component: PLANE,
      value: { normal: [0, 0, 1], offset: 0.5, role: "wall" },
    });
    expect(moved.ok).toBe(true);
    expect(rounded(worldTransform(editor.model, "cab").position)).toEqual([
      11, 0, 5.8,
    ]);
  });
});

describe("the wall above the junction", () => {
  const cabinets: Catalog = {
    name: "wall-cabinets",
    connectorKinds: {},
    types: [
      {
        id: "wall-cabinet@1",
        connectors: [
          {
            name: "back",
            kind: "wall-surface-back",
            frame: { position: [0, 0.8, -0.2] },
          },
        ],
      },
    ],
  };

  function hung(sess: Session, wall: string, along: number, up: number) {
    const editor = sess.editor;
    expect(editor.install(cabinets).ok).toBe(true);
    editor.dispatch({
      type: "CreateEntity",
      id: "cab",
      instanceOf: "wall-cabinet@1",
    });
    return editor.dispatch({
      type: "Connect",
      from: { entity: "cab", connector: "back" },
      to: { entity: `${wall}~living-floor`, connector: WALL },
      along,
      up,
    });
  }

  const rounded = (v: readonly number[]) =>
    v.map((x) => Math.round(x * 1e9) / 1e9 + 0);

  it("is a surface sharing the junction's start, direction and ends, rising from the floor", () => {
    const model = room().editor.model;
    const edge = "w2~living-floor";
    const junction = connectorDefinition(model, {
      entity: edge,
      connector: "junction",
    });
    const wall = connectorDefinition(model, { entity: edge, connector: WALL });
    expect(wall?.kind).toBe(WALL_SURFACE);
    expect(wall?.frame).toEqual(junction?.frame);
    expect(wall?.surface?.direction).toEqual(junction?.line?.direction);
    expect(wall?.surface?.ends).toEqual(junction?.line?.ends);
    expect(rounded(wall?.surface?.up ?? [])).toEqual([0, 1, 0]);
    expect(wall?.surface?.upEnds).toEqual([0, Number.POSITIVE_INFINITY]);
  });

  it("hangs a cabinet anywhere on the wall, facing into the room", () => {
    const s = corner([10, 0, 5]);
    expect(codes(hung(s, "w2", 1, 2.2))).toEqual([]);
    const placed = worldTransform(s.editor.model, "cab");
    expect(rounded(placed.position)).toEqual([11, 1.4, 5.2]);
    expect(Math.round((placed.yaw ?? 0) * 1e9) / 1e9).toBe(0);
  });

  it("refuses a place below the floor", () => {
    expect(codes(hung(corner(), "w2", 1, -0.1))).toEqual(["off-the-surface"]);
  });

  it("takes the cabinet along when the wall moves, at the same height", () => {
    const s = corner([10, 0, 5]);
    hung(s, "w2", 1, 2.2);
    const moved = s.editor.dispatch({
      type: "SetDomainComponent",
      entity: "w2",
      component: PLANE,
      value: { normal: [0, 0, 1], offset: 0.5, role: "wall" },
    });
    expect(moved.ok).toBe(true);
    expect(rounded(worldTransform(s.editor.model, "cab").position)).toEqual([
      11, 1.4, 5.7,
    ]);
  });
});

describe("the floor's surface", () => {
  const chairs: Catalog = {
    name: "chairs",
    connectorKinds: {},
    types: [
      {
        id: "chair@1",
        connectors: [
          {
            name: "bottom",
            kind: "floor-surface-bottom",
            frame: { position: [0, 0, 0] },
          },
        ],
      },
    ],
  };
  const rounded = (v: readonly number[]) =>
    v.map((x) => Math.round(x * 1e9) / 1e9 + 0);

  /** A chair placed only by its mate with the floor of `living`. */
  function seated(sess: Session, along: number, up: number, yaw = 0) {
    const editor = sess.editor;
    expect(editor.install(chairs).ok).toBe(true);
    editor.dispatch({
      type: "CreateEntity",
      id: "chair",
      instanceOf: "chair@1",
    });
    return editor.dispatch({
      type: "Connect",
      from: { entity: "chair", connector: "bottom" },
      to: { entity: "living-floor", connector: FLOOR },
      along,
      up,
      ...(yaw ? { yaw } : {}),
    });
  }

  it("is a level surface without bounds, along x and up z from under the origin", () => {
    const floor = connectorDefinition(room().editor.model, {
      entity: "living-floor",
      connector: FLOOR,
    });
    expect(floor?.kind).toBe(FLOOR_SURFACE);
    expect(floor?.frame.position).toEqual([0, 0, 0]);
    expect(floor?.surface).toEqual({ direction: [1, 0, 0], up: [0, 0, 1] });
  });

  it("is offered on floors only", () => {
    const model = room().editor.model;
    expect(
      connectorDefinition(model, { entity: "w1", connector: FLOOR }),
    ).toBeUndefined();
  });

  it("stands a part anywhere on the floor, turned on it, and takes it along when the room moves", () => {
    const s = corner([10, 0, 5]);
    expect(codes(seated(s, 1, 2, Math.PI / 2))).toEqual([]);
    const placed = worldTransform(s.editor.model, "chair");
    expect(rounded(placed.position)).toEqual([11, 0, 7]);
    expect(placed.yaw).toBeCloseTo(Math.PI / 2, 9);
    const moved = s.editor.dispatch({
      type: "MoveEntity",
      entity: "living",
      transform: { position: [20, 0, 5] },
    });
    expect(moved.ok).toBe(true);
    expect(rounded(worldTransform(s.editor.model, "chair").position)).toEqual([
      21, 0, 7,
    ]);
  });
});

describe("removing", () => {
  it("takes a plane's edges with it, in one step", () => {
    const s = done(remove(room(), "w1"));
    const model = s.editor.model;
    for (const id of ["w1", "w1~living-floor", "w2~w1", "w4~w1"]) {
      expect(model.entities.has(id)).toBe(false);
    }
    expect(reportSpace(model, "living").status).toBe("open");
    expect(undo(s).editor.model.entities.has("w4~w1")).toBe(true);
  });

  it("takes a space's planes and edges with it", () => {
    const model = done(remove(room(), "living")).editor.model;
    expect(model.entities.size).toBe(0);
  });

  it("refuses what is not there", () => {
    // One delete takes a plane or a space alike, so neither is refused for being the
    // other any more.
    expect(codes(remove(room(), "ghost"))).toEqual(["unknown-entity"]);
  });
});
