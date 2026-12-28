import { accessoriesCatalog } from "@space-model/accessories";
import {
  type ActionResult,
  type Session,
  startSession,
} from "@space-model/authoring";
import { placeAt } from "@space-model/authoring/testing";
import { type Catalog, worldTransform } from "@space-model/core";
import { diningCatalog } from "@space-model/dining";
import { describe, expect, it } from "vitest";
import {
  dragAxis,
  movesOnFloor,
  placeOnFloorAt,
  rotate,
  shift,
  topOf,
} from "../src/session.js";

const PLANT = "plant-small-1@1";

const catalog: Catalog = {
  name: "tops",
  connectorKinds: {
    ...diningCatalog.connectorKinds,
    ...accessoriesCatalog.connectorKinds,
  },
  types: [...diningCatalog.types, ...accessoriesCatalog.types],
};

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** A dining table at the origin, its top 0.735 m up, and one at x = 3. */
function tables(): Session {
  let n = 0;
  let s = startSession(catalog, [], {
    actor: "test",
    newId: (type) => `${type.split("@")[0]}-${++n}`,
  });
  s = done(placeAt(s, "table@2", { position: [0, 0, 0], yaw: 0 }));
  return done(placeAt(s, "table@2", { position: [3, 0, 0], yaw: 0 }));
}

/** Looking straight down at a point. */
const down = (x: number, z: number) => ({
  origin: [x, 5, z] as const,
  direction: [0, -1, 0] as const,
});

describe("accessories in the web view", () => {
  it("places an accessory on the top the pointer is on, at whole centimetres", () => {
    const s = done(
      placeOnFloorAt(tables(), PLANT, undefined, 0, down(0.304, 0.117)),
    );
    const at = worldTransform(s.editor.model, "plant-small-1-3");
    expect(at.position).toEqual([
      expect.closeTo(0.3, 9),
      expect.closeTo(0.735, 9),
      expect.closeTo(0.12, 9),
    ]);
    console.log(
      s.steps.at(-1)?.label,
      JSON.stringify(worldTransform(s.editor.model, "plant-small-1-3")),
      JSON.stringify(
        s.editor.model.entities.get("plant-small-1-3")?.components.mates,
      ),
    );
    expect(topOf(s.editor.model, "plant-small-1-3")?.host).toBe("table-1");
  });

  it("puts an accessory pointed at the floor on the nearest top", () => {
    // Placed as a moved one lands (since the place intent, 18 Dec 2026): one whose
    // bottom must stand on a top stands at the edge of the nearer table, where it used
    // to be refused as off the tops.
    const s = done(
      placeOnFloorAt(tables(), "plant-small-1@2", [1.2, 0, 0], 0, down(1.2, 0)),
    );
    expect(topOf(s.editor.model, "plant-small-1-3")?.host).toBe("table-1");
    const at = worldTransform(s.editor.model, "plant-small-1-3").position;
    expect(at[0]).toBeLessThan(0.95);
    expect(at[1]).toBeCloseTo(0.735, 9);
  });

  it("drags it across the floor's plane, moves it onto another table and turns it", () => {
    let s = done(placeOnFloorAt(tables(), PLANT, undefined, 0, down(0.5, 0)));
    const id = "plant-small-1-3";
    expect(movesOnFloor(s.editor.model, id)).toBe(true);
    expect(dragAxis(s.editor.model, id)).toEqual({
      along: "floor",
      step: 0.01,
    });
    s = done(shift(s, id, [0.2, 0.5, 0]));
    // Only across the floor counts: it stays on the top.
    expect(worldTransform(s.editor.model, id).position[1]).toBeCloseTo(
      0.735,
      9,
    );
    s = done(shift(s, id, [2.3, 0, 0]));
    expect(topOf(s.editor.model, id)?.host).toBe("table-2");
    // Pulled off between the tables it goes onto the closer top, at its edge, rather
    // than being refused (the owner, 17 Dec 2026): the first table's is 25 cm off,
    // the second's 85 cm.
    s = done(shift(s, id, [-1.8, 0, 0]));
    expect(topOf(s.editor.model, id)?.host).toBe("table-1");
    expect(worldTransform(s.editor.model, id).position[0]).toBeCloseTo(
      0.9465,
      9,
    );
    s = done(rotate(s, id, Math.PI / 2));
    expect(worldTransform(s.editor.model, id).yaw).toBeCloseTo(Math.PI / 2, 9);
  });
});

describe("an accessory that must stand on a top", () => {
  // The @2s' bottom is required (the owner, 16 Dec 2026): moved, it goes to the nearest
  // place on a top, however far, and never off the tops (see "One move for everything").
  const PLANT2 = "plant-small-1@2";
  const id = "plant-small-1-3";
  const x = (s: Session) => worldTransform(s.editor.model, id).position[0];
  const z = (s: Session) => worldTransform(s.editor.model, id).position[2];

  it("goes to the nearer table past the middle between them, and stays at the edge otherwise", () => {
    let s = done(placeOnFloorAt(tables(), PLANT2, undefined, 0, down(0.5, 0)));
    // Turned, so its facing is seen to be kept on the other table.
    s = done(rotate(s, id, Math.PI / 2));
    // Past the middle of the gap between the tables (x 1.5): onto the second, at its edge.
    s = done(shift(s, id, [1.5, 0, 0]));
    expect(topOf(s.editor.model, id)?.host).toBe("table-2");
    expect(x(s)).toBeCloseTo(2.0535, 6);
    expect(worldTransform(s.editor.model, id).yaw).toBeCloseTo(Math.PI / 2, 9);
    // Back short of the middle: onto the first, at its edge.
    s = done(shift(s, id, [-0.6, 0, 0]));
    expect(topOf(s.editor.model, id)?.host).toBe("table-1");
    expect(x(s)).toBeCloseTo(0.9465, 6);
    // Pulled off the front: it stays on the table, at its front edge.
    s = done(shift(s, id, [0, 0, 3]));
    expect(topOf(s.editor.model, id)?.host).toBe("table-1");
    expect(z(s)).toBeCloseTo(0.5035, 6);
    // Pulled further off the same way: it stays where it is.
    const again = shift(s, id, [0, 0, 1]);
    expect(again.ok ? [] : again.violations.map((v) => v.code)).toEqual([
      "in-place",
    ]);
  });

  it("goes to a table however far", () => {
    let s = done(placeOnFloorAt(tables(), PLANT2, undefined, 0, down(0.5, 0)));
    s = done(shift(s, id, [10, 0, 0]));
    expect(topOf(s.editor.model, id)?.host).toBe("table-2");
    expect(x(s)).toBeCloseTo(3.9465, 6);
  });
});
