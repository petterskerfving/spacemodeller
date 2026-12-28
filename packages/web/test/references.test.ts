import {
  type ActionResult,
  copyOn,
  offeredConnectors,
  replaceWithReference,
  type Session,
  startSession,
} from "@space-model/authoring";
import { incomplete, worldTransform } from "@space-model/core";
import { kitchenCatalog } from "@space-model/kitchen";
import {
  addSpace,
  addWall,
  domainModules,
} from "@space-model/products/modules";
import { describe, expect, it } from "vitest";
import { referencedParts } from "../src/scene.js";
import { dragAxis, placeOnFloorAt, runOf, shift } from "../src/session.js";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/**
 * A room whose wall w1 is z = -2, with a kitchen against it: a base cabinet and a stove
 * in a row, a hood over the stove and a wall cabinet over the base cabinet.
 */
function room(): Session {
  let n = 0;
  let s = startSession(kitchenCatalog, [], {
    actor: "test",
    modules: domainModules,
    newId: () => `k${++n}`,
  });
  s = done(addSpace(s, { id: "room" }));
  s = done(
    addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
  );
  s = done(placeOnFloorAt(s, "base-cabinet@1", [0, 0, -1]));
  s = done(placeOnFloorAt(s, "stove@2", [0.86, 0, -1]));
  s = done(
    placeOnFloorAt(s, "hood-modern@1", [0, 0, 0], 0, {
      origin: [0.86, 2, 2],
      direction: [0, 0, -1],
    }),
  );
  // The pointer on the wall 1.84 m up: the cabinet's middle, its bottom 1.45 m up.
  return done(
    placeOnFloorAt(s, "wall-cabinet@1", undefined, 0, {
      origin: [0, 1.84, 2],
      direction: [0, 0, -1],
    }),
  );
}

describe("a kitchen made a model of its own and placed by reference", () => {
  it("stands where it stood, every back on the wall, with nothing missing", () => {
    const from = room();
    expect(runOf(from.editor.model, "k1")).toEqual(["k1", "k2"]);
    const selection = ["k1", "k2", "k3", "k4"];
    const kitchen = startSession(kitchenCatalog, [], {
      actor: "test",
      modules: domainModules,
    }).editor.fork();
    const copied = copyOn(
      kitchen,
      from.editor.model,
      selection,
      "kitchen",
      "Kitchen",
    );
    if (!copied.ok) throw new Error(copied.violations[0]?.message);
    const offered = offeredConnectors(kitchen.model, "kitchen");
    // The hood is held by its stove, so its back needs no wall.
    expect(offered.find((c) => c.name === "k3.back")?.required).toBeUndefined();

    let s = done(
      replaceWithReference(from, selection, "kitchen-1", {
        model: "kitchen-1",
        version: 2,
        group: "kitchen",
        connectors: offered,
      }),
    );
    const ref = s.steps.at(-1)?.entity as string;
    const model = s.editor.model;
    expect(
      (model.entities.get(ref)?.components.mates ?? [])
        .map((m) => m.connector)
        .sort(),
      // The hood's back is on the wall too, so it fits there as well.
    ).toEqual(["k1.back", "k2.back", "k3.back", "k4.back"]);
    expect(incomplete(model)).toEqual([]);

    // Dragged in the view, it lands where its backs mate: along its wall, in whole steps,
    // the wall cabinet too, wherever the pointer is off the wall.
    expect(dragAxis(model, ref)?.along).toBe("floor");
    s = done(shift(s, ref, [1, 0, 0.7]));
    expect(worldTransform(s.editor.model, ref).position[0]).toBeCloseTo(1);
    expect(worldTransform(s.editor.model, ref).position[2]).toBeCloseTo(0);
    expect(s.editor.model.entities.get(ref)?.components.mates).toHaveLength(4);
    expect(incomplete(s.editor.model)).toEqual([]);
    s = done(shift(s, ref, [-0.5, 0, 0.7]));
    expect(worldTransform(s.editor.model, ref).position[0]).toBeCloseTo(0.5);
    expect(worldTransform(s.editor.model, ref).position[2]).toBeCloseTo(0);

    // While dragged off the wall, the parts are drawn where the drop puts them: still on
    // the wall, moved along it only.
    const before = referencedParts(s.editor.model, () => kitchen.model);
    const preview = done(shift(s, ref, [0.5, 0, 0.9], undefined, true));
    const after = referencedParts(preview.editor.model, () => kitchen.model);
    expect(after.map((p) => p.key)).toEqual(before.map((p) => p.key));
    after.forEach((p, i) => {
      const was = before[i]?.position ?? [0, 0, 0];
      expect(p.position[0] - was[0]).toBeCloseTo(0.5);
      expect(p.position[2]).toBeCloseTo(was[2]);
    });
  });

  it("goes over to the opposite wall once dragged past the middle", () => {
    let s = room();
    const selection = ["k1", "k2", "k3", "k4"];
    const kitchen = startSession(kitchenCatalog, [], {
      actor: "test",
      modules: domainModules,
    }).editor.fork();
    const copied = copyOn(
      kitchen,
      s.editor.model,
      selection,
      "kitchen",
      "Kitchen",
    );
    if (!copied.ok) throw new Error(copied.violations[0]?.message);
    s = done(
      replaceWithReference(s, selection, "kitchen-1", {
        model: "kitchen-1",
        version: 2,
        connectors: offeredConnectors(kitchen.model),
      }),
    );
    const ref = s.steps.at(-1)?.entity as string;
    // A wall facing w1 across the room, 4 m away.
    s = done(
      addWall(s, { space: "room", id: "w2", through: [0, 2], facing: [0, -1] }),
    );
    const yaw = worldTransform(s.editor.model, ref).yaw ?? 0;
    // Short of the middle it stays on w1; past it, it turns round onto w2.
    const near = shift(s, ref, [0, 0, 1.9]);
    expect(near.ok).toBe(false);
    s = done(shift(s, ref, [0, 0, 2.3]));
    const mates = s.editor.model.entities.get(ref)?.components.mates ?? [];
    expect(mates.every((m) => !m.other.entity.startsWith("w1"))).toBe(true);
    expect(mates.filter((m) => m.connector.endsWith(".back")).length).toBe(4);
    expect(mates.some((m) => m.other.entity.startsWith("w2"))).toBe(true);
    expect(
      Math.abs(Math.cos((worldTransform(s.editor.model, ref).yaw ?? 0) - yaw)),
    ).toBeCloseTo(1);
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("moves a lone base cabinet the same way: across the room past the middle", () => {
    let n = 0;
    let s = startSession(kitchenCatalog, [], {
      actor: "test",
      modules: domainModules,
      newId: () => `k${++n}`,
    });
    s = done(addSpace(s, { id: "room" }));
    s = done(
      addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
    );
    s = done(
      addWall(s, { space: "room", id: "w2", through: [0, 2], facing: [0, -1] }),
    );
    s = done(placeOnFloorAt(s, "base-cabinet@1", [0, 0, -1]));
    const on = () =>
      s.editor.model.entities
        .get("k1")
        ?.components.mates?.find((m) => m.along !== undefined)?.other.entity;
    expect(on()).toBe("w1~room-floor");
    // Pulled 1.5 m straight out, further than walls were once reached: still on w1.
    s = done(shift(s, "k1", [0.2, 0, 1.5]));
    expect(on()).toBe("w1~room-floor");
    // Past the middle of the room, it goes over to w2.
    s = done(shift(s, "k1", [0, 0, 2.6]));
    expect(on()).toBe("w2~room-floor");
    expect(incomplete(s.editor.model)).toEqual([]);
  });
});
