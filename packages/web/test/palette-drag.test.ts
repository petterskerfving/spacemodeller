// Dragging from the palette onto the scene, through the interaction layer, as the web
// view does it (see "Dragging from the palette" in the spec): the same place intent as
// clicking, so it lands on the floor, on a top, or on a wall by the item's connectors,
// never by what the view knows of it.

import { accessoriesCatalog } from "@space-model/accessories";
import {
  type ActionResult,
  type Ray,
  type Session,
  startSession,
} from "@space-model/authoring";
import { placeAt } from "@space-model/authoring/testing";
import { type Catalog, worldTransform } from "@space-model/core";
import { diningCatalog } from "@space-model/dining";
import {
  createInteraction,
  initialState,
  type PaletteDrop,
} from "@space-model/interaction";
import { kitchenCatalog } from "@space-model/kitchen";
import {
  addSpace,
  addWall,
  architectureCatalog,
  domainModules,
  openingsOn,
} from "@space-model/products/modules";
import { VirtualTimeScheduler } from "rxjs";
import { describe, expect, it } from "vitest";
import {
  DRAG_FLOOR_STEP,
  placeAsked,
  placeOnFloorAt,
  topOf,
} from "../src/session.js";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** Drags `item` from the palette, aims it with `rays`, one a frame, and lets go. */
function dragged(
  s: Session,
  item: string,
  ...rays: (Ray | undefined)[]
): PaletteDrop | undefined {
  const frame = new VirtualTimeScheduler();
  const i = createInteraction(initialState(s), { frame });
  let told: PaletteDrop | undefined;
  const sub = i.drops$.subscribe((d) => {
    told = d;
  });
  i.dispatch({
    type: "drag",
    item,
    ask: { yaw: 0, step: DRAG_FLOOR_STEP, snap: true },
  });
  for (const ray of rays) {
    i.dispatch(ray ? { type: "aim", ray } : { type: "aim" });
    frame.flush();
  }
  i.dispatch({ type: "drop" });
  sub.unsubscribe();
  i.close();
  return told;
}

/** Commits a drop as the web view does. */
const commit = (s: Session, d: PaletteDrop | undefined) => {
  if (!d) throw new Error("nothing dropped");
  return done(placeAsked(s, d.item, d.ask));
};

const down = (x: number, z: number): Ray => ({
  origin: [x, 5, z],
  direction: [0, -1, 0],
});

const tops: Catalog = {
  name: "tops",
  connectorKinds: {
    ...diningCatalog.connectorKinds,
    ...accessoriesCatalog.connectorKinds,
  },
  types: [...diningCatalog.types, ...accessoriesCatalog.types],
  templates: diningCatalog.templates ?? [],
};

describe("dragging from the palette onto the scene", () => {
  it("drops on the floor where clicking would place it", () => {
    const s = startSession(tops, [], { actor: "test" });
    const d = dragged(s, "table@2", down(9, 9), down(1.234, -0.5));
    expect(d?.result.ok).toBe(true);
    const placed = commit(s, d);
    const clicked = done(
      placeOnFloorAt(s, "table@2", [1.234, 0, -0.5], 0, down(1.234, -0.5)),
    );
    expect(placed.editor.model).toEqual(clicked.editor.model);
  });

  it("drops an accessory on the table top it is aimed at", () => {
    let s = startSession(tops, [], { actor: "test" });
    s = done(placeAt(s, "table@2", { position: [0, 0, 0], yaw: 0 }));
    const placed = commit(s, dragged(s, "plant-small-1@1", down(0.3, 0.1)));
    const plant = [...placed.editor.model.entities.keys()].find((id) =>
      id.startsWith("plant"),
    ) as string;
    expect(topOf(placed.editor.model, plant)).toBeDefined();
    expect(worldTransform(placed.editor.model, plant).position[1]).toBeCloseTo(
      0.735,
      3,
    );
  });

  it("drops a wall cabinet on the wall it is aimed at", () => {
    let s = startSession(kitchenCatalog, [], {
      actor: "test",
      modules: domainModules,
    });
    s = done(addSpace(s, { id: "room" }));
    s = done(
      addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
    );
    const ray: Ray = { origin: [0.5, 1.84, 2], direction: [0, 0, -1] };
    const placed = commit(s, dragged(s, "wall-cabinet@1", ray));
    const clicked = done(
      placeOnFloorAt(s, "wall-cabinet@1", undefined, 0, ray),
    );
    expect(placed.editor.model).toEqual(clicked.editor.model);
  });

  it("keeps a window where it last fitted while aimed at another", () => {
    let s = startSession(architectureCatalog, [], {
      actor: "test",
      modules: domainModules,
    });
    // Two walls facing each other, 4 m apart.
    s = done(addSpace(s, { id: "room" }));
    s = done(
      addWall(s, { space: "room", id: "w1", through: [0, -2], facing: [0, 1] }),
    );
    s = done(
      addWall(s, { space: "room", id: "w2", through: [0, 2], facing: [0, -1] }),
    );
    const at = (x: number): Ray => ({
      origin: [x, 1.4, 0],
      direction: [0, 0, -1],
    });
    s = commit(s, dragged(s, "window@2", at(0)));
    const [first] = openingsOn(s.editor.model, "w1");
    // Over the first window, it stays at the last place it fitted, on the same wall.
    s = commit(s, dragged(s, "window@2", at(2), at(1.5), at(0.3)));
    expect(openingsOn(s.editor.model, "w2")).toEqual([]);
    const second = openingsOn(s.editor.model, "w1").find((o) => o !== first);
    expect(worldTransform(s.editor.model, second as string).position[0]).toBe(
      1.5,
    );
    // Aimed only there, it fits nowhere: refused, saying why.
    const d = dragged(s, "window@2", at(0.3));
    expect(d?.result).toMatchObject({
      ok: false,
      violations: [{ code: "openings-overlap" }],
    });
  });

  it("drops nothing when let go back over the palette", () => {
    const s = startSession(tops, [], { actor: "test" });
    expect(dragged(s, "table@2", down(1, 1), undefined)).toBeUndefined();
  });
});
