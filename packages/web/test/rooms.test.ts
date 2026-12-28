import {
  type ActionResult,
  type Session,
  startSession,
} from "@space-model/authoring";
import type { Vec3 } from "@space-model/core";
import { clickSelects, lastValid } from "@space-model/interaction";
import {
  addOpening,
  addSpace,
  addWall,
  architectureCatalog,
  connectDoors,
  DEFAULT_WINDOW,
  domainModules,
  joinPlanes,
  moveOpening,
  openingOf,
  windowGroupOf,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import {
  dragOpening,
  type OpeningDrag,
  startOpeningDrag,
} from "../src/drags.js";
import {
  floorMesh,
  type Mesh,
  nextRoomId,
  nextWallId,
  openingDragTo,
  openingSummary,
  paneQuad,
  parts,
  planeRole,
  planeSummary,
  roomBounds,
  rooms,
  unionBounds,
  WALL_HEIGHT,
  wallAimedAt,
  wallFacing,
  wallMesh,
  wallMoveSummary,
  windowGroupDragTo,
  windowGroupSummary,
} from "../src/scene.js";
import { moveOpeningTo, placeOnFloorAt, shift } from "../src/session.js";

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

/** The area its triangles cover. */
function area(m: Mesh): number {
  return normals(m).reduce((sum, n) => sum + Math.hypot(...n) / 2, 0);
}

describe("doors and windows in the 3D view", () => {
  const DOOR = 0.972 * 2.0191;
  const WINDOW = DEFAULT_WINDOW.width * DEFAULT_WINDOW.height;

  function withOpenings(): Session {
    const s = done(
      addOpening(room(), {
        wall: "w2",
        id: "d1",
        along: 1,
        kind: { door: "door@2" },
      }),
    );
    return done(
      addOpening(s, {
        wall: "w2",
        id: "win1",
        along: 3,
        kind: { window: true },
      }),
    );
  }

  it("cuts a wall's holes out of it, a door's from the floor", () => {
    const [view] = rooms(withOpenings().editor.model);
    const w2 = view?.walls.find((w) => w.wall === "w2");
    expect(w2?.holes).toEqual([
      expect.objectContaining({ opening: "d1", bottom: 0, window: false }),
      expect.objectContaining({ opening: "win1", bottom: 0.7, window: true }),
    ]);
    const mesh = wallMesh(w2 as NonNullable<typeof w2>, [1, 1, 1]);
    expect(area(mesh)).toBeCloseTo(4 * WALL_HEIGHT - DOOR - WINDOW, 9);
    expect(normals(mesh).every((n) => n[2] > 0)).toBe(true);
    expect(alphas(mesh).every((a) => a === 1)).toBe(true);
    // A wall without openings is drawn as before.
    const w4 = view?.walls.find((w) => w.wall === "w4");
    expect(area(wallMesh(w4 as NonNullable<typeof w4>, [1, 1, 1]))).toBeCloseTo(
      4 * WALL_HEIGHT,
      9,
    );
  });

  it("fills a window's hole with a pane, a hair inside the room", () => {
    const [view] = rooms(withOpenings().editor.model);
    const w2 = view?.walls.find((w) => w.wall === "w2");
    const hole = w2?.holes.find((h) => h.window);
    const quad = paneQuad(
      w2 as NonNullable<typeof w2>,
      hole as NonNullable<typeof hole>,
    );
    const half = DEFAULT_WINDOW.width / 2;
    expect(quad[0]?.[0]).toBeCloseTo(3 - half, 9);
    expect(quad[0]?.[1]).toBeCloseTo(0.7, 9);
    expect(quad[2]?.[0]).toBeCloseTo(3 + half, 9);
    expect(quad[2]?.[1]).toBeCloseTo(0.7 + DEFAULT_WINDOW.height, 9);
    expect(quad.every((p) => p[2] > 0)).toBe(true);
  });

  it("places a door or a window where the pointer's ray meets a wall", () => {
    // The room is at [10, 0, 5]: from its middle, at w2 (its z = 0) 1.5 m along. The
    // ray runs level, so it meets no floor.
    const ray = {
      origin: [12, 1.5, 6.5] as Vec3,
      direction: [-0.5, 0, -1.5] as Vec3,
    };
    const door = placeOnFloorAt(room(), "door@2", undefined, 0, ray);
    expect(door.ok).toBe(true);
    const d = door.ok ? door.step.entity : "";
    const m = door.ok ? door.session.editor.model : room().editor.model;
    expect(openingOf(m, d)).toMatchObject({ plane: "w2", sill: 0 });
    expect(openingOf(m, d)?.along).toBeCloseTo(1.5, 9);
    const window = placeOnFloorAt(
      door.ok ? door.session : room(),
      "window@1",
      undefined,
      0,
      { origin: [12, 1.5, 6.5], direction: [0.5, 0, -1.5] },
    );
    expect(window.ok).toBe(true);
    const w = window.ok ? window.step.entity : "";
    const after = window.ok ? window.session.editor.model : m;
    // It joins its room's window group, at the group's height.
    expect(after.entities.get(w)?.components.parent).toBe("living-windows");
    expect(openingOf(after, w)).toMatchObject({ plane: "w2", sill: 0.7 });
    expect(openingOf(after, w)?.along).toBeCloseTo(2.5, 9);
  });

  describe("a new door or window aimed where it does not fit", () => {
    // From the room's middle, level, at a point of w2 (z = 0), w3 (x = 4) or w4 (z = 3).
    const EYE: Vec3 = [12, 1.5, 6.5];
    const at = (x: number, z: number) => ({
      origin: EYE,
      direction: [10 + x - EYE[0], 0, 5 + z - EYE[2]] as Vec3,
    });
    const placed = (s: Session, item: string, ray: ReturnType<typeof at>) => {
      const r = placeOnFloorAt(s, item, undefined, 0, ray);
      if (!r.ok) return r.violations.map((v) => v.code);
      const o = openingOf(r.session.editor.model, r.step.entity);
      return `${o?.plane} at ${o?.along.toFixed(2)}`;
    };

    it("is refused there, not taken to another wall", () => {
      const s = withOpenings();
      // d1 is 1 m along w2 and win1 3 m along it.
      expect(placed(s, "window@2", at(1, 0))).toContain("openings-overlap");
      expect(placed(s, "window@2", at(3, 0))).toContain("openings-overlap");
      expect(placed(s, "door@2", at(1.3, 0))).toContain("openings-overlap");
      expect(placed(s, "door@2", at(3, 0))).toContain("openings-overlap");
    });

    it("is refused past its wall's end, as a dragged one is", () => {
      expect(placed(room(), "window@2", at(0.2, 0))).toEqual([
        "opening-off-wall",
      ]);
      expect(placed(room(), "door@2", at(4, 0.2))).toEqual([
        "opening-off-wall",
      ]);
    });

    it("goes where it is aimed on every wall where it fits", () => {
      const s = withOpenings();
      expect(placed(s, "window@2", at(2, 0))).toBe("w2 at 2.00");
      expect(placed(s, "window@2", at(4, 1))).toBe("w3 at 1.00");
      expect(placed(s, "door@2", at(1, 3))).toBe("w4 at -1.00");
    });

    it("asked for at a point, not aimed, goes to the nearest place it fits", () => {
      const r = placeOnFloorAt(withOpenings(), "window@2", [11, 0, 5.1]);
      expect(r.ok).toBe(true);
    });
  });

  it("draws a door as a part and a window only by its wall's pane", () => {
    const model = withOpenings().editor.model;
    const drawn = parts(model).map((p) => p.id);
    expect(drawn).toContain("d1");
    expect(drawn).not.toContain("win1");
  });

  it("drags a door along its wall, and a window up and down too, to 1 cm", () => {
    const model = withOpenings().editor.model;
    expect(openingDragTo(model, "d1", [0.333, 0.5, 0])).toEqual({
      along: 1.33,
    });
    const to = openingDragTo(model, "win1", [-0.2, 0.254, 0]);
    expect(to?.along).toBeCloseTo(2.8, 9);
    expect(to?.sill).toBeCloseTo(0.95, 9);
    // On w4, whose junction runs along -x, a drag towards +x goes back along it.
    const s = done(
      addOpening(withOpenings(), {
        wall: "w4",
        id: "win2",
        along: -2,
        kind: { window: true },
      }),
    );
    expect(openingDragTo(s.editor.model, "win2", [0.5, 0, 0])?.along).toBe(
      -2.5,
    );
  });

  describe("a dragged door stays at its last valid place", () => {
    // In the room, w2 runs 4 m, x 0 to 4, and the door d1, 0.972 wide, is 1 m along:
    // half a metre along is as near the wall's start as it goes.
    const along = (d: OpeningDrag) => {
      const shown = lastValid(d);
      return openingOf(
        (shown.result?.ok ? shown.result.session : shown.base).editor.model,
        "d1",
      )?.along;
    };
    const pointer = (x: number): Vec3 => [x, 0.5, 0];
    const inRoom = () => startOpeningDrag(withOpenings(), "d1", "d1");
    // On a lone wall, with nowhere else to go, the window 3 m along blocks the door
    // from 2.1 m to 3.9 m.
    const onLoneWall = () => {
      let s = startSession(architectureCatalog, [], {
        actor: "test",
        modules: domainModules,
      });
      s = done(addSpace(s, { id: "living", at: [10, 0, 5] }));
      s = done(
        addWall(s, {
          space: "living",
          id: "w2",
          through: [0, 0],
          facing: [0, 1],
        }),
      );
      s = done(
        addOpening(s, {
          wall: "w2",
          id: "d1",
          along: 1,
          kind: { door: "door@2" },
        }),
      );
      s = done(
        addOpening(s, {
          wall: "w2",
          id: "win1",
          along: 3,
          kind: { window: true },
        }),
      );
      return startOpeningDrag(s, "d1", "d1");
    };

    it("past its wall's end, stops flush against it, and says why", () => {
      let d = dragOpening(inRoom(), pointer(-0.4));
      expect(d.result?.ok).toBe(true);
      expect(along(d)).toBeCloseTo(0.6, 9);
      d = dragOpening(d, pointer(-0.8));
      expect(d.result?.ok).toBe(false);
      expect(d.result?.ok === false && d.result.violations.length).toBe(1);
      // Drawn and dropped flush against the wall's end, its middle half its width from
      // it: not 11 cm short, where the pointer was last accepted, nor back where it began.
      expect(along(d)).toBeCloseTo(0.49, 9);
      expect(lastValid(d).to?.along).toBeCloseTo(0.49, 9);
      // Further on it stays there.
      d = dragOpening(d, pointer(-1.5));
      expect(along(d)).toBeCloseTo(0.49, 9);
    });

    it("over another opening, stops flush against it", () => {
      let d = dragOpening(onLoneWall(), pointer(0.7));
      expect(along(d)).toBeCloseTo(1.7, 9);
      d = dragOpening(d, pointer(1.5));
      expect(d.result?.ok).toBe(false);
      expect(along(d)).toBeCloseTo(2.07, 9);
      // Past the window it fits again, and follows the pointer there.
      d = dragOpening(d, pointer(3));
      expect(d.result?.ok).toBe(true);
      expect(along(d)).toBeCloseTo(4, 9);
    });

    it("follows the pointer again once back where it fits", () => {
      let d = dragOpening(inRoom(), pointer(-0.4));
      d = dragOpening(d, pointer(-0.8));
      d = dragOpening(d, pointer(-0.2));
      expect(d.result?.ok).toBe(true);
      expect(along(d)).toBeCloseTo(0.8, 9);
    });

    it("thrown past the end in one move, still stops flush against it", () => {
      const d = dragOpening(inRoom(), pointer(-2));
      expect(d.result?.ok).toBe(false);
      expect(along(d)).toBeCloseTo(0.49, 9);
    });

    it("dragged back to where it began, is there, and drops nothing", () => {
      let d = dragOpening(inRoom(), pointer(0.5));
      d = dragOpening(d, pointer(0));
      expect(d.result).toBeUndefined();
      expect(along(d)).toBe(1);
    });

    it("hard against a blocker from the start, stays where it began", () => {
      // Dropped flush against the wall's start, then dragged further that way.
      const flush = lastValid(dragOpening(inRoom(), pointer(-2))).result;
      const at = done(flush as ActionResult);
      const d = dragOpening(startOpeningDrag(at, "d1", "d1"), pointer(-0.3));
      expect(d.result?.ok).toBe(false);
      expect(lastValid(d).result).toBeUndefined();
      expect(openingOf(at.editor.model, "d1")?.along).toBeCloseTo(0.49, 9);
    });
  });

  describe("a dragged door or window goes round a corner", () => {
    // In the room, w2 is z = 5 in the world, along it x - 10; w3, round the corner at
    // x = 14, runs on along z - 5. The pointer looks from inside the room.
    const EYE: Vec3 = [12, 1.2, 7.9];
    const ray = (at: Vec3) => ({
      origin: EYE,
      direction: [at[0] - EYE[0], at[1] - EYE[1], at[2] - EYE[2]] as Vec3,
    });
    // The pointer over `at`: where it is on w2's plane, as the view drags on it, from
    // where it was pressed, and its ray.
    const pointer = (from: Vec3, at: Vec3): [Vec3, ReturnType<typeof ray>] => {
      const r = ray(at);
      const t = (5 - EYE[2]) / r.direction[2];
      return [
        [
          EYE[0] + r.direction[0] * t - from[0],
          EYE[1] + r.direction[1] * t - from[1],
          5 - from[2],
        ],
        r,
      ];
    };
    const drag = (d: OpeningDrag, at: Vec3) =>
      dragOpening(d, ...pointer(d.from as Vec3, at));
    const shown = (d: OpeningDrag, id = "d1") => {
      const v = lastValid(d);
      return openingOf(
        (v.result?.ok ? v.result.session : v.base).editor.model,
        id,
      );
    };
    const withDoor = () =>
      done(
        addOpening(room(), {
          wall: "w2",
          id: "d1",
          along: 1,
          kind: { door: "door@2" },
        }),
      );

    it("finds the wall of its room under the pointer", () => {
      const m = withDoor().editor.model;
      const hit = wallAimedAt(m, "living", ray([14, 1, 7]));
      expect(hit?.wall).toBe("w3");
      expect(hit?.point[0]).toBeCloseTo(14, 9);
      expect(hit?.point[2]).toBeCloseTo(7, 9);
      expect(wallAimedAt(m, "living", ray([12, 1, 5]))?.wall).toBe("w2");
    });

    it("follows the pointer onto the wall round the corner, and drops there", () => {
      const from: Vec3 = [11, 1, 5];
      let d = drag(startOpeningDrag(withDoor(), "d1", "d1", from), [13, 1, 5]);
      expect(shown(d)).toMatchObject({ plane: "w2", along: 3 });
      d = drag(d, [14, 1, 7]);
      expect(d.result?.ok).toBe(true);
      expect(d.to).toEqual({ along: 2, wall: "w3" });
      expect(shown(d)).toMatchObject({ plane: "w3", along: 2 });
      // Dropped, it is moved there in one step, facing into the room from w3.
      const s = done(
        moveOpeningTo(d.base, "d1", d.to as NonNullable<typeof d.to>),
      );
      expect(openingOf(s.editor.model, "d1")).toMatchObject({
        plane: "w3",
        along: 2,
      });
      // And back again onto its own wall.
      d = drag(d, [12, 1, 5]);
      expect(d.to).toEqual({ along: 2 });
      expect(shown(d)).toMatchObject({ plane: "w2", along: 2 });
    });

    it("keeps the place under the pointer it was pressed at", () => {
      // Pressed 20 cm past its middle, its middle stays 20 cm short of the pointer.
      const from: Vec3 = [11.2, 1, 5];
      const d = drag(
        startOpeningDrag(withDoor(), "d1", "d1", from),
        [14, 1, 7],
      );
      expect(shown(d)).toMatchObject({ plane: "w3", along: 1.8 });
    });

    it("in the corner, stays flush at its wall's end until it fits round it", () => {
      const from: Vec3 = [11, 1, 5];
      let d = drag(startOpeningDrag(withDoor(), "d1", "d1", from), [13, 1, 5]);
      // On w3 20 cm from the corner it would reach past w3's start: refused, it stays
      // flush against w2's end, half its width from it, not on the wall across the room.
      d = drag(d, [14, 1, 5.2]);
      expect(d.result?.ok).toBe(false);
      expect(shown(d)?.plane).toBe("w2");
      expect(shown(d)?.along).toBeCloseTo(3.51, 9);
      // Far enough round, it fits there.
      d = drag(d, [14, 1, 5.6]);
      expect(d.result?.ok).toBe(true);
      expect(shown(d)).toMatchObject({ plane: "w3", along: 0.6 });
    });

    it("a window keeps its group and its height round the corner", () => {
      const s = done(
        addOpening(room(), {
          wall: "w2",
          id: "win1",
          along: 2,
          kind: { window: true },
        }),
      );
      const from: Vec3 = [12, 1.36, 5];
      const d = drag(startOpeningDrag(s, "win1", "win1", from), [14, 1.36, 7]);
      expect(d.result?.ok).toBe(true);
      expect(d.to).toEqual({ along: 2, wall: "w3" });
      const moved = d.result?.ok ? d.result.session.editor.model : undefined;
      expect(moved && openingOf(moved, "win1")).toMatchObject({
        plane: "w3",
        along: 2,
      });
      expect(moved && openingOf(moved, "win1")?.sill).toBeCloseTo(
        DEFAULT_WINDOW.sill,
        9,
      );
      expect(moved?.entities.get("win1")?.components.parent).toBe(
        "living-windows",
      );
    });

    it("blocked on the wall it is taken along, stops there rather than going elsewhere", () => {
      // A window 3 m along w2 blocks the door from 2.07 m on: it stops flush against
      // it, not on another wall that has room.
      const s = done(
        addOpening(withDoor(), {
          wall: "w2",
          id: "win1",
          along: 3,
          kind: { window: true },
        }),
      );
      const blocked = moveOpeningTo(s, "d1", { along: 3.4 });
      expect(blocked.ok).toBe(false);
      const from: Vec3 = [11, 1, 5];
      const d = drag(startOpeningDrag(s, "d1", "d1", from), [13.4, 1, 5]);
      expect(d.result?.ok).toBe(false);
      expect(shown(d)).toMatchObject({ plane: "w2" });
      expect(shown(d)?.along).toBeCloseTo(2.07, 9);
    });

    it("a door matched with another room's stops at its wall's end", () => {
      let s = withDoor();
      s = done(addSpace(s, { id: "hall", at: [10, 0, -5] }));
      s = done(
        addWall(s, {
          space: "hall",
          id: "h1",
          through: [0, 0],
          facing: [0, -1],
        }),
      );
      s = done(
        addOpening(s, {
          wall: "h1",
          id: "d2",
          along: -1,
          kind: { door: "door@2" },
        }),
      );
      s = done(connectDoors(s, { doors: ["d1", "d2"] }));
      const from: Vec3 = [11, 1, 5];
      const d = drag(startOpeningDrag(s, "d1", "d1", from), [14, 1, 7]);
      // Its other side cannot follow it onto another wall: it stops at w2's end.
      expect(d.result?.ok === false && d.result.violations[0]?.code).toBe(
        "nowhere-to-mate",
      );
      expect(shown(d)?.plane).toBe("w2");
      expect(shown(d)?.along).toBeCloseTo(3.51, 9);
    });

    it("moved along the floor, as the arrow keys move it, lands on the nearest wall", () => {
      const s = done(moveOpeningTo(withDoor(), "d1", { along: 3 }));
      // From 3 m along w2, 1.5 m into the room: nearer w3 than w2.
      const turned = done(shift(s, "d1", [0, 0, 1.5]));
      expect(openingOf(turned.editor.model, "d1")).toMatchObject({
        plane: "w3",
        along: 1.5,
      });
    });
  });

  it("selects a room's windows together first, then one of them", () => {
    const s = done(
      addOpening(withOpenings(), {
        wall: "w4",
        id: "win2",
        along: -2,
        kind: { window: true },
      }),
    );
    const m = s.editor.model;
    // The window group is marked to be selected first (see "Select a group first, then
    // drill down" in the spec), so the drill-down rule needs no case of its own.
    expect(clickSelects(m, undefined, "win1")).toBe("living-windows");
    expect(clickSelects(m, "d1", "win1")).toBe("living-windows");
    expect(clickSelects(m, "living-windows", "win1")).toBe("win1");
    expect(clickSelects(m, "win1", "win2")).toBe("win2");
    // A door, or a window on its own, is selected as it is.
    expect(clickSelects(m, "living-windows", "d1")).toBe("d1");
    expect(windowGroupSummary(m, "living-windows")).toBe(
      "all 2 windows of living, 0.88 m wide and 1.32 m high, 0.7 m above the floor.",
    );
  });

  it("drags a window group along its windows' walls and up or down, not below the floor", () => {
    const model = withOpenings().editor.model;
    // w2 runs along +x and up is +y; a push into the wall (z) counts for nothing.
    expect(
      windowGroupDragTo(model, "living-windows", "win1", [0.4, 0.236, 0.3]),
    ).toEqual({ by: 0.4, sill: 0.94 });
    expect(
      windowGroupDragTo(model, "living-windows", "win1", [-0.2, -1, 0]),
    ).toEqual({ by: -0.2, sill: 0 });
    // Straying less than 5 cm up or down keeps the group's height.
    expect(
      windowGroupDragTo(model, "living-windows", "win1", [0.4, 0.04, 0]),
    ).toEqual({ by: 0.4 });
    expect(
      windowGroupDragTo(model, "living-windows", "win1", [0, -0.049, 0]),
    ).toEqual({ by: 0 });
    expect(windowGroupDragTo(model, "win1", "win1", [0, 1, 0])).toBeUndefined();
    // The door is not one of the group's windows.
    expect(
      windowGroupDragTo(model, "living-windows", "d1", [0, 1, 0]),
    ).toBeUndefined();
  });

  it("slides the window group along its walls, as a drag would", () => {
    let s = withOpenings();
    s = done(
      addOpening(s, {
        wall: "w4",
        id: "win2",
        along: -2,
        kind: { window: true },
      }),
    );
    const to = windowGroupDragTo(
      s.editor.model,
      "living-windows",
      "win1",
      [0.5, 0, 0],
    );
    s = done(moveOpening(s, { opening: "living-windows", ...to }));
    expect(openingOf(s.editor.model, "win1")?.along).toBe(3.5);
    expect(openingOf(s.editor.model, "win2")?.along).toBe(-1.5);
  });

  it("keeps a window dragged a little up or down in its group", () => {
    const model = withOpenings().editor.model;
    expect(openingDragTo(model, "win1", [0.3, 0.04, 0])).toEqual({
      along: 3.3,
    });
    expect(openingDragTo(model, "win1", [0.3, 0.2, 0])?.sill).toBeCloseTo(
      0.9,
      9,
    );
  });

  it("moves the window group, and tells an opening in words", () => {
    let s = withOpenings();
    s = done(moveOpening(s, { opening: "living-windows", sill: 0.9 }));
    expect(windowGroupOf(s.editor.model, "living-windows")?.sill).toBe(0.9);
    expect(openingSummary(s.editor.model, "d1")).toBe(
      "Door d1 in wall w2, 0.97 m wide and 2.02 m high.",
    );
    expect(openingSummary(s.editor.model, "win1")).toBe(
      "Window win1 in wall w2, 0.88 m wide and 1.32 m high, 0.9 m above the floor, with the other windows of its room.",
    );
    expect(openingSummary(s.editor.model, "w2")).toBeUndefined();
  });
});
