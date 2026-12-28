// Walls keep furniture out (see "Walls keep furniture out" in the spec, decided with the
// owner 19 Dec 2026): a part may touch a wall but not cross it; a move into a wall stops
// against it, a new part placed across one goes to the side its origin is asked to be,
// a wall moved into furniture is refused, and parts already through a wall are listed
// under Checks.

import {
  type ActionResult,
  pushSlotType,
  type Session,
  transform,
} from "@space-model/authoring";
import {
  applyChanges,
  crossedObstacles,
  type EntityId,
  type Model,
  type Vec3,
  worldTransform,
} from "@space-model/core";
import {
  addOpening,
  addSpace,
  addWall,
  joinPlanes,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import { storeyWarnings } from "../src/scene.js";
import {
  placeOnFloorAt,
  pushWall,
  rotate,
  shift,
  startDemoSession,
} from "../src/session.js";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** The installed version of a type, such as `chair@2`. */
function installed(model: Model, name: string): string {
  const id = [...model.types.keys()]
    .filter((t) => t.startsWith(`${name}@`))
    .sort()
    .at(-1);
  if (!id) throw new Error(`${name} is not installed`);
  return id;
}

/** A closed room: w1 is z = -2 from x = -2 to 1, w2 x = -2, w3 x = 1, w4 z = 1. */
function room(): Session {
  return closedRoom(startDemoSession({ seed: [] }), "room");
}

/**
 * A closed room `space` at `at`, its walls named `w1` to `w4` after the room's id but
 * for the first room's, as `room` draws it: 3 m by 3 m, from -2 to 1 each way.
 */
function closedRoom(
  start: Session,
  space: string,
  at?: Vec3,
  name = (n: number) => `w${n}`,
): Session {
  let s = start;
  s = done(addSpace(s, at ? { id: space, at } : { id: space }));
  s = done(
    addWall(s, { space, id: name(1), through: [0, -2], facing: [0, 1] }),
  );
  s = done(
    addWall(s, {
      space,
      id: name(2),
      through: [-2, 0],
      facing: [1, 0],
      meets: name(1),
    }),
  );
  s = done(
    addWall(s, {
      space,
      id: name(3),
      through: [1, 0],
      facing: [-1, 0],
      meets: name(1),
    }),
  );
  s = done(
    addWall(s, {
      space,
      id: name(4),
      through: [0, 1],
      facing: [0, -1],
      meets: name(3),
    }),
  );
  return done(
    joinPlanes(s, { space, planes: [name(4), name(2)], corner: "convex" }),
  );
}

const at = (s: Session, id: EntityId): Vec3 =>
  worldTransform(s.editor.model, id).position;

/** The new part a step made. */
function added(result: ActionResult): { s: Session; id: EntityId } {
  const s = done(result);
  return { s, id: result.ok ? result.step.entity : "" };
}

/** How far a part's box reaches past its origin towards +x, -x, +z and -z. */
function reach(s: Session, id: EntityId) {
  const type = s.editor.model.entities.get(id)?.components.instanceOf ?? "";
  const e = s.editor.model.types.get(type)?.envelope;
  const min = e?.min ?? [0, 0, 0];
  const size = e?.size ?? [0, 0, 0];
  return {
    px: min[0] + size[0],
    nx: -min[0],
    pz: min[2] + size[2],
    nz: -min[2],
  };
}

describe("walls keep furniture out", () => {
  it("stop a chair moved into a wall against it, touching it", () => {
    const placed = added(
      placeOnFloorAt(
        room(),
        installed(room().editor.model, "chair"),
        [-0.5, 0, -0.5],
      ),
    );
    let s = placed.s;
    const chair = placed.id;
    // Asked to x = 0.8, where its box would reach past w3 at x = 1.
    s = done(shift(s, chair, [1.3, 0, 0]));
    // It went as far as w3, and no further; z is as it was.
    expect(at(s, chair)[0] + reach(s, chair).px).toBeCloseTo(1, 3);
    expect(at(s, chair)[0] + reach(s, chair).px).toBeLessThanOrEqual(1 + 1e-6);
    expect(at(s, chair)[2]).toBeCloseTo(-0.5, 6);
  });

  it("never move a part through a wall, however far it is moved, but through a doorway", () => {
    const placed = added(
      placeOnFloorAt(
        room(),
        installed(room().editor.model, "chair"),
        [-0.5, 0, -0.5],
      ),
    );
    // Asked to stand wholly outside, past w3, it stops against w3.
    const out = done(shift(placed.s, placed.id, [3, 0, 0]));
    expect(at(out, placed.id)[0] + reach(out, placed.id).px).toBeCloseTo(1, 3);
    // Through a doorway in w3 on its way, it goes out.
    const s = done(
      addOpening(placed.s, {
        wall: "w3",
        id: "way-out",
        along: -0.5,
        kind: { door: installed(placed.s.editor.model, "doorway") },
      }),
    );
    const through = done(shift(s, placed.id, [3, 0, 0]));
    expect(at(through, placed.id)[0]).toBeCloseTo(2.5, 6);
  });

  it("refuse a turn that would take a part into a wall", () => {
    const model = room().editor.model;
    const placed = added(
      placeOnFloorAt(room(), installed(model, "table"), [-0.5, 0, -1.5]),
    );
    // Placed there, the table, 1 m deep, touches w1; turned a quarter, its 1.9 m length
    // would reach past it.
    const r = reach(placed.s, placed.id);
    let s = placed.s;
    expect(at(s, placed.id)[2] - r.nz).toBeCloseTo(-2, 3);
    const turned = rotate(s, placed.id, Math.PI / 2);
    expect(turned.ok).toBe(false);
    s = done(shift(s, placed.id, [0, 0, 1]));
    expect(rotate(s, placed.id, Math.PI / 2).ok).toBe(true);
  });

  it("put a chair placed across a wall on the side it was asked to be, touching it", () => {
    const s = room();
    // Its origin inside the room, 5 cm from w3: its box reaches past the wall.
    const placed = added(
      placeOnFloorAt(s, installed(s.editor.model, "chair"), [0.95, 0, 0]),
    );
    const x = at(placed.s, placed.id)[0];
    expect(x + reach(placed.s, placed.id).px).toBeCloseTo(1, 3);
    expect(x + reach(placed.s, placed.id).px).toBeLessThanOrEqual(1 + 1e-6);
    // Asked with its origin just outside, it goes outside.
    const outside = added(
      placeOnFloorAt(s, installed(s.editor.model, "chair"), [1.05, 0, 0]),
    );
    expect(
      at(outside.s, outside.id)[0] - reach(outside.s, outside.id).nx,
    ).toBeGreaterThanOrEqual(1 - 1e-6);
  });

  it("let a part mated with the wall touch it, as a kitchen section does", () => {
    const s = room();
    const placed = added(
      placeOnFloorAt(
        s,
        installed(s.editor.model, "base-cabinet"),
        [-0.5, 0, -1.9],
      ),
    );
    expect(placed.s.editor.model.entities.get(placed.id)).toBeDefined();
  });

  it("refuse a wall moved into furniture, and move what is mated with it", () => {
    let s = room();
    const chair = added(
      placeOnFloorAt(s, installed(s.editor.model, "chair"), [0.5, 0, -0.5]),
    );
    s = chair.s;
    // w3 moved 0.4 m in would cross the chair, whose box reaches 0.75 m.
    const refused = pushWall(s, "w3", 0.4);
    expect(refused.ok).toBe(false);
    expect(refused.ok ? [] : refused.violations.map((v) => v.code)).toContain(
      "crosses-obstacle",
    );
    // A section on w3 is mated with it, so it moves with it rather than in its way.
    const section = added(
      placeOnFloorAt(
        s,
        installed(s.editor.model, "base-cabinet"),
        [0.9, 0, -1],
      ),
    );
    s = section.s;
    const before = at(s, section.id)[0];
    s = done(pushWall(s, "w3", 0.05));
    expect(at(s, section.id)[0]).toBeCloseTo(before - 0.05, 6);
  });

  it("block as far as an open room's wall is drawn", () => {
    let s = startDemoSession({ seed: [] });
    s = done(addSpace(s, { id: "room" }));
    s = done(
      addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
    );
    // A lone wall is drawn 3 m each way along its line: within that it blocks.
    const chair = installed(s.editor.model, "chair");
    const near = added(placeOnFloorAt(s, chair, [1, 0, -2]));
    expect(at(near.s, near.id)[2]).not.toBeCloseTo(-2, 2);
    const far = added(placeOnFloorAt(s, chair, [4, 0, -2]));
    expect(at(far.s, far.id)[2]).toBeCloseTo(-2, 6);
  });

  it("block only up to the floor of a room above, so furniture upstairs stands over them", () => {
    // A room upstairs, 2.7 m up and 1.5 m along x: the room below's w3 (x = 1) runs
    // under the middle of its floor.
    let s = closedRoom(room(), "upstairs", [1.5, 2.7, 0], (n) => `u${n}`);
    const chair = installed(s.editor.model, "chair");
    const aim = {
      origin: [1, 10, -0.5] as Vec3,
      direction: [0, -1, 0] as Vec3,
    };
    const placed = added(placeOnFloorAt(s, chair, [1, 2.7, -0.5], 0, aim));
    s = placed.s;
    expect(at(s, placed.id)[0]).toBeCloseTo(1, 6);
    expect(at(s, placed.id)[1]).toBeCloseTo(2.7, 6);
    // Downstairs, w3 still keeps it out.
    const below = added(
      placeOnFloorAt(s, chair, [1, 0, -0.5], 0, {
        origin: [1, 1.5, -0.5],
        direction: [0, -1, 0],
      }),
    );
    expect(at(below.s, below.id)[0]).not.toBeCloseTo(1, 2);
  });

  it("stop a base section slid into a sharp corner on its own wall, not on another", () => {
    // w3 meets w1 at 63°: slid along w1 towards it, the section stops where its front
    // corner touches w3, rather than being taken off onto the wall across the room.
    let s = startDemoSession({ seed: [] });
    s = done(addSpace(s, { id: "room" }));
    s = done(
      addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
    );
    s = done(
      addWall(s, {
        space: "room",
        id: "w2",
        through: [-2, 0],
        facing: [1, 0],
        meets: "w1",
      }),
    );
    const n = Math.hypot(1, 0.5);
    s = done(
      addWall(s, {
        space: "room",
        id: "w3",
        through: [1, -2],
        facing: [-1 / n, -0.5 / n],
        meets: "w1",
      }),
    );
    s = done(
      addWall(s, {
        space: "room",
        id: "w4",
        through: [0, 1],
        facing: [0, -1],
        meets: "w3",
      }),
    );
    s = done(
      joinPlanes(s, { space: "room", planes: ["w4", "w2"], corner: "convex" }),
    );
    const placed = added(
      placeOnFloorAt(
        s,
        installed(s.editor.model, "base-cabinet"),
        [-1, 0, -1.9],
      ),
    );
    const mates = (t: Session) =>
      (t.editor.model.entities.get(placed.id)?.components.mates ?? []).map(
        (m) => m.other.entity,
      );
    expect(mates(placed.s)).toEqual(["w1~room-floor"]);
    for (const by of [1.2, 2]) {
      const moved = done(shift(placed.s, placed.id, [by, 0, 0], false, true));
      expect(mates(moved)).toEqual(["w1~room-floor"]);
      // Its front right corner, 0.43 m right of its middle and 0.9 m out from w1, is on
      // w3, which runs from (1, -2) half a metre left for every metre out.
      expect(at(moved, placed.id)[0] + 0.43).toBeCloseTo(1 - 0.9 / 2, 3);
    }
  });

  it("never land a part past a wall, even where the landing takes it elsewhere", () => {
    // Two rooms back to back along x = 1. A wall cabinet on w1, dragged along it and out
    // past it, is held by w1 and so not stopped on the way it was asked; the nearest wall
    // it can hang on is then room b's, past the wall between them. The way there is
    // through that wall, so it stays in room a, against it.
    let s = closedRoom(room(), "b", [3, 0, 0], (n) => `b${n}`);
    const placed = added(
      placeOnFloorAt(
        s,
        installed(s.editor.model, "wall-cabinet"),
        [0, 0, -1.5],
      ),
    );
    s = placed.s;
    for (const by of [
      [2.25, 0, -1.5],
      [3, 0, -1],
    ] as Vec3[]) {
      const moved = done(shift(s, placed.id, by, false, true));
      expect(at(moved, placed.id)[0]).toBeLessThan(1);
    }
  });

  it("list parts already through a wall under Checks", () => {
    let s = room();
    const placed = added(
      placeOnFloorAt(s, installed(s.editor.model, "chair"), [0, 0, -0.5]),
    );
    s = placed.s;
    expect(storeyWarnings(s.editor.model)).toEqual([]);
    // As a model saved before walls kept furniture out could hold it: through w3.
    const through = applyChanges(s.editor.model, [
      {
        kind: "set",
        entity: placed.id,
        set: { transform: { position: [1, 0, -0.5], yaw: 0 } },
      },
    ]);
    const warnings = storeyWarnings(through);
    expect(warnings.map((w) => w.entities)).toEqual([[placed.id]]);
    expect(warnings[0]?.text).toMatch(/goes through wall w3/);
  });

  it("refuse a move straight into a wall it already touches", () => {
    const placed = added(
      placeOnFloorAt(
        room(),
        installed(room().editor.model, "chair"),
        [-0.5, 0, -0.5],
      ),
    );
    const s = done(shift(placed.s, placed.id, [1.3, 0, 0]));
    // Touching w3, it can go no way further: the refusal says why.
    const again = transform(s, placed.id, { by: [0.2, 0, 0] });
    expect(again.ok).toBe(false);
    expect(again.ok ? [] : again.violations.map((v) => v.message)).toEqual([
      `${s.editor.model.entities.get(placed.id)?.components.label ?? placed.id} would go through w3`,
    ]);
  });

  it("stop a set's chairs pulled back into a wall against it, never through it", () => {
    const placed = added(
      placeOnFloorAt(room(), "dining-set@7", [-0.5, 0, -0.5], 0),
    );
    const set = placed.id;
    const chairs = Object.entries(
      placed.s.editor.model.entities.get(set)?.components.slots ?? {},
    )
      .filter(([slot]) => slot.startsWith("chair-"))
      .map(([, id]) => id);
    expect(chairs.length).toBeGreaterThan(0);
    // Pulled back 3 m, the chairs would end wholly outside the 3 m room.
    const s = done(pushSlotType(placed.s, set, "chair", -3));
    expect(s.steps.at(-1)?.label).toMatch(/^Pull back Chair/);
    // They went back, but each stayed in the room, the first to meet a wall touching it.
    const inside = (id: EntityId) => {
      const p = at(s, id);
      return p[0] > -2 && p[0] < 1 && p[2] > -2 && p[2] < 1;
    };
    expect(chairs.every(inside)).toBe(true);
    expect(crossedObstacles(s.editor.model)).toEqual([]);
    const moved = chairs.some(
      (id) =>
        Math.hypot(
          at(s, id)[0] - at(placed.s, id)[0],
          at(s, id)[2] - at(placed.s, id)[2],
        ) > 0.01,
    );
    expect(moved).toBe(true);
    // Against a wall already, a pull that way goes nowhere: refused.
    const again = pushSlotType(s, set, "chair", -0.5);
    expect(again.ok ? [] : again.violations.map((v) => v.code)).toEqual([
      "crosses-obstacle",
    ]);
  });
});

describe("what stands on the floor", () => {
  it("is refused on a wall by the core, whoever sends the command", () => {
    const { editor } = room();
    editor.dispatch({
      type: "CreateEntity",
      id: "chair",
      instanceOf: installed(editor.model, "chair"),
    });
    const connect = (
      entity: EntityId,
      connector: string,
      [along, up]: readonly [number, number],
    ) =>
      editor.dispatch({
        type: "Connect",
        from: { entity: "chair", connector: "bottom" },
        to: { entity, connector },
        along,
        up,
      });
    const hung = connect("w2~room-floor", "wall", [1, 1.5]);
    expect(hung.ok ? [] : hung.violations.map((v) => v.code)).toEqual([
      "connector-incompatible",
    ]);
    // The same chair, on the open floor.
    expect(connect("room-floor", "floor", [0, 0]).ok).toBe(true);
  });
});
