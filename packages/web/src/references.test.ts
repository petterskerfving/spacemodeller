import {
  type ActionResult,
  copyOn,
  offeredConnectors,
  primaryMateOf,
  replaceWithReference,
  type Session,
  slideReference,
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
import { referencedParts } from "./scene.js";
import {
  dragAxis,
  placeOnFloorAt,
  referenceStep,
  runOf,
  shift,
} from "./session.js";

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
  return done(placeOnFloorAt(s, "wall-cabinet@1", [0, 0, -1]));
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

    // Moved along the wall, it takes all of it, the wall cabinet too.
    const along = primaryMateOf(model, ref)?.along as number;
    s = done(slideReference(s, ref, along + 1));
    expect(worldTransform(s.editor.model, ref).position[0]).toBeCloseTo(1);
    expect(s.editor.model.entities.get(ref)?.components.mates).toHaveLength(4);
    expect(incomplete(s.editor.model)).toEqual([]);

    // Dragged in the view: along its wall only, in whole steps.
    expect(dragAxis(s.editor.model, ref)?.along).toBe("floor");
    s = done(shift(s, ref, [-0.5, 0, 0.7]));
    expect(worldTransform(s.editor.model, ref).position[0]).toBeCloseTo(0.5);
    expect(worldTransform(s.editor.model, ref).position[2]).toBeCloseTo(0);

    // While dragged off the wall, the parts are drawn where the drop puts them: still on
    // the wall, moved along it only.
    // How far that is along the wall, as the view reports it: the drag's part along it.
    expect(referenceStep(s.editor.model, ref, [0.5, 0, 0.9])).toBeCloseTo(0.5);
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
});
