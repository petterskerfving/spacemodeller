import {
  type ActionResult,
  type Session,
  startSession,
} from "@space-model/authoring";
import type { Vec3 } from "@space-model/core";
import {
  addSpace,
  addWall,
  architectureCatalog,
  domainModules,
  joinPlanes,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import {
  floorMesh,
  type Mesh,
  nextRoomId,
  nextWallId,
  planeRole,
  planeSummary,
  roomBounds,
  rooms,
  unionBounds,
  WALL_HEIGHT,
  wallFacing,
  wallMesh,
  wallMoveSummary,
} from "./scene.js";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** A corner of a space at [10, 0, 5]: w1 is x = 0 facing +x, w2 is z = 0 facing +z. */
function corner(): Session {
  let s = startSession(architectureCatalog, [], {
    actor: "test",
    modules: domainModules,
  });
  s = done(addSpace(s, { id: "living", at: [10, 0, 5] }));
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

function room(): Session {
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
    joinPlanes(s, { space: "living", planes: ["w4", "w1"], corner: "convex" }),
  );
}

const vertex = (m: Mesh, i: number): Vec3 => [
  m.positions[3 * i] as number,
  m.positions[3 * i + 1] as number,
  m.positions[3 * i + 2] as number,
];

/** Each triangle's normal, from its corners' order. */
function normals(m: Mesh): Vec3[] {
  const out: Vec3[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) =>
      vertex(m, m.indices[t + k] as number),
    ) as [Vec3, Vec3, Vec3];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    out.push([
      (u[1] as number) * (v[2] as number) - (u[2] as number) * (v[1] as number),
      (u[2] as number) * (v[0] as number) - (u[0] as number) * (v[2] as number),
      (u[0] as number) * (v[1] as number) - (u[1] as number) * (v[0] as number),
    ]);
  }
  return out;
}

const alphas = (m: Mesh) => m.colours.filter((_, i) => i % 4 === 3);

describe("rooms in the 3D view", () => {
  it("lists each space where it is, with its walls and floor", () => {
    const [view] = rooms(room().editor.model);
    expect(view?.space).toBe("living");
    expect(view?.position).toEqual([10, 0, 5]);
    expect(view?.walls.map((w) => w.wall).sort()).toEqual([
      "w1",
      "w2",
      "w3",
      "w4",
    ]);
    expect(view?.floors.map((f) => f.open)).toEqual([false]);
  });

  it("draws a wall from inside only, WALL_HEIGHT high, solid between corners", () => {
    const [view] = rooms(room().editor.model);
    const w2 = view?.walls.find((w) => w.wall === "w2");
    const mesh = wallMesh(w2 as NonNullable<typeof w2>, [1, 1, 1]);
    expect(
      Math.max(...mesh.positions.filter((_, i) => i % 3 === 1)),
    ).toBeCloseTo(WALL_HEIGHT, 9);
    expect(normals(mesh).every((n) => n[2] > 0)).toBe(true);
    expect(alphas(mesh)).toEqual([1, 1, 1, 1]);
  });

  it("fades an open wall out over its last metre", () => {
    const [view] = rooms(corner().editor.model);
    const w2 = view?.walls.find((w) => w.wall === "w2");
    const mesh = wallMesh(w2 as NonNullable<typeof w2>, [1, 1, 1]);
    expect(alphas(mesh)).toEqual([1, 1, 1, 1, 0, 0]);
    // The fade starts 1 m from the cut, at x = 1 of the 2 m drawn.
    expect(vertex(mesh, 2)[0]).toBeCloseTo(1, 9);
    expect(normals(mesh).every((n) => n[2] > 0)).toBe(true);
  });

  it("fades a lone wall out over a metre at each end, solid between", () => {
    let s = startSession(architectureCatalog, [], {
      actor: "test",
      modules: domainModules,
    });
    s = done(addSpace(s, { id: "hall" }));
    s = done(
      addWall(s, { space: "hall", id: "h", through: [0, 0], facing: [0, 1] }),
    );
    const [view] = rooms(s.editor.model);
    const mesh = wallMesh(
      view?.walls[0] as NonNullable<typeof view>["walls"][number],
      [1, 1, 1],
    );
    expect(alphas(mesh)).toEqual([0, 0, 1, 1, 1, 1, 0, 0]);
    expect(
      [0, 2, 4, 6].map((i) => Math.round(vertex(mesh, i)[0] * 1e9) / 1e9),
    ).toEqual([-3, -2, 2, 3]);
  });

  it("tells a picked wall's length and a floor's room", () => {
    const model = room().editor.model;
    expect(planeSummary(model, "w2")).toBe("Wall w2 of living: 4 m.");
    expect(planeSummary(model, "living-floor")).toBe(
      "Floor living-floor of living, which is closed.",
    );
    expect(planeSummary(corner().editor.model, "w1")).toBe(
      "Wall w1 of living: open, running on without end.",
    );
    expect(planeSummary(model, "living")).toBeUndefined();
  });

  it("tells a plane's role, and nothing for what is not a plane", () => {
    const model = room().editor.model;
    expect(planeRole(model, "w2")).toBe("wall");
    expect(planeRole(model, "living-floor")).toBe("floor");
    expect(planeRole(model, "living")).toBeUndefined();
    expect(planeRole(model, "gone")).toBeUndefined();
  });

  it("draws a floor from above only, over the whole outline", () => {
    const [view] = rooms(room().editor.model);
    const mesh = floorMesh(
      view?.floors[0] as NonNullable<typeof view>["floors"][number],
      [1, 1, 1, 1],
    );
    expect(mesh.indices).toHaveLength(6);
    expect(normals(mesh).every((n) => n[1] > 0)).toBe(true);
    const area = normals(mesh).reduce((sum, n) => sum + n[1] / 2, 0);
    expect(area).toBeCloseTo(12, 9);
  });

  it("frames rooms with the parts", () => {
    const bounds = roomBounds(rooms(room().editor.model));
    expect(bounds?.min.map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([
      10, 0, 5,
    ]);
    expect(bounds?.max.map((v) => Math.round(v * 1e9) / 1e9)).toEqual([
      14,
      WALL_HEIGHT,
      8,
    ]);
    expect(
      unionBounds(bounds, { min: [0, 0, 0], max: [1, 1, 1] })?.min,
    ).toEqual([0, 0, 0]);
    expect(unionBounds(undefined, bounds)).toBe(bounds);
  });
});

describe("editing walls in the view", () => {
  it("finds a wall's facing in the world, turned with its space", () => {
    let s = startSession(architectureCatalog, [], {
      actor: "test",
      modules: domainModules,
    });
    s = done(addSpace(s, { id: "turned", at: [1, 0, 1], yaw: Math.PI / 2 }));
    s = done(
      addWall(s, { space: "turned", id: "t", through: [0, 0], facing: [1, 0] }),
    );
    const facing = wallFacing(s.editor.model, "t") as Vec3;
    expect(facing[0]).toBeCloseTo(0, 9);
    expect(facing[2]).toBeCloseTo(-1, 9);
    expect(wallFacing(s.editor.model, "turned-floor")).toBeUndefined();
  });

  it("names new rooms and walls by the first free number", () => {
    const model = room().editor.model;
    expect(nextRoomId(model)).toBe("room-1");
    expect(nextWallId(model, "living")).toBe("living-w1");
  });

  it("tells how far a wall moved and the room's width across it", () => {
    const model = room().editor.model;
    expect(wallMoveSummary(model, "w2", 0.3)).toMatch(
      /^Wall w2 moved in 30 cm; the room is \d/,
    );
    expect(wallMoveSummary(model, "w2", -0.05)).toMatch(
      /^Wall w2 moved out 5 cm/,
    );
    expect(wallMoveSummary(corner().editor.model, "w1", 0)).toBe(
      "Wall w1 where it was.",
    );
  });
});
