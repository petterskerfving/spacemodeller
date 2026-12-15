import { type Catalog, worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  breakTemplate,
  exchange,
  exchangeSlotType,
  matingSlotOf,
  moveOnTop,
  placeArticle,
  placeOnTop,
  placeTemplate,
  remove,
  type Session,
  startSession,
  templateGroupOf,
  topOf,
  undo,
} from "../src/index.js";

// Mating slots (see "Mating slots" in the spec): a set of a table and a vase standing on
// its top, with a second, empty place on the top for another vase. Generic data only.
const surface = (w: number, d: number) => ({
  direction: [1, 0, 0] as const,
  up: [0, 0, 1] as const,
  ends: [-w / 2, w / 2] as const,
  upEnds: [-d / 2, d / 2] as const,
});

const table = (id: string, w: number, d: number, high = 0.75) => ({
  id,
  label: id.split("@")[0],
  categories: ["table"],
  connectors: [
    {
      name: "top",
      kind: "top",
      frame: { position: [0, 0.75, 0] as const },
      surface: surface(w, d),
    },
  ],
  envelope: {
    size: [w, high, d] as const,
    min: [-w / 2, 0, -d / 2] as const,
  },
  behaviours: [{ type: "no-overlap" }],
});

const catalog = {
  name: "test",
  connectorKinds: {
    top: { matesWith: [] },
    foot: { matesWith: ["top"] },
  },
  types: [
    table("table@1", 1.6, 0.8),
    table("desk@1", 1.6, 0.8),
    table("small@1", 0.6, 0.4),
    // Its envelope reaches above its top, as the glass table's does: where a vase stood
    // on the old table, it would overlap the new one until it stands on its top.
    table("tall@1", 1.6, 0.8, 0.9),
    {
      id: "vase@1",
      label: "Vase",
      categories: ["accessory", "vase"],
      connectors: [
        { name: "bottom", kind: "foot", frame: { position: [0, 0, 0] } },
      ],
      envelope: { size: [0.2, 0.3, 0.2], min: [-0.1, 0, -0.1] },
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "lamp@1",
      label: "Lamp",
      categories: ["accessory", "lamp"],
      connectors: [
        { name: "bottom", kind: "foot", frame: { position: [0, 0, 0] } },
      ],
      envelope: { size: [0.2, 0.5, 0.2], min: [-0.1, 0, -0.1] },
      behaviours: [{ type: "no-overlap" }],
    },
  ],
  templates: [
    {
      id: "set@1",
      label: "Set",
      anchor: "table",
      joinDistance: 1,
      slots: [
        {
          id: "table",
          categories: ["table"],
          fill: "table@1",
          transform: { position: [0, 0, 0] },
        },
        {
          id: "vase",
          categories: ["vase"],
          fill: "vase@1",
          on: { slot: "table", along: 0.5, up: 0.1, yaw: 0.3 },
        },
        {
          id: "spare",
          categories: ["vase"],
          on: { slot: "table", along: -0.5, up: 0 },
        },
      ],
    },
    {
      // Fills from a catalog not installed: a plant on the table, a chair beside it.
      id: "elsewhere@1",
      label: "Elsewhere",
      slots: [
        {
          id: "table",
          categories: ["table"],
          fill: "table@1",
          transform: { position: [0, 0, 0] },
        },
        {
          id: "plant",
          categories: ["plant"],
          fill: "plant@1",
          on: { slot: "table", along: 0, up: 0 },
        },
        {
          id: "chair",
          categories: ["chair"],
          fill: "chair@1",
          transform: { position: [0, 0, 1] },
        },
      ],
    },
    {
      id: "bare@1",
      label: "Bare",
      slots: [
        {
          id: "table",
          categories: ["table"],
          transform: { position: [0, 0, 0] },
        },
        {
          id: "vase",
          categories: ["vase"],
          fill: "vase@1",
          on: { slot: "table", along: 0, up: 0 },
        },
      ],
    },
  ],
  exchangeGroups: [
    {
      id: "tables@1",
      label: "Tables",
      types: ["table@1", "desk@1", "small@1", "tall@1"],
    },
  ],
} as unknown as Catalog;

function ok(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

function codes(result: ActionResult): string[] {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.violations.map((v) => v.code);
}

/** A set at the origin (set-1, table-2, vase-3) and a free table 3 m along x (table-4). */
function room(): Session {
  let n = 0;
  const session = startSession(catalog, [], {
    actor: "test",
    newId: (type) => `${type.split("@")[0]}-${++n}`,
  });
  const placed = ok(placeTemplate(session, "set@1", { position: [0, 0, 0] }));
  return ok(placeArticle(placed, "table@1", { position: [3, 0, 0] }));
}

const slots = (session: Session, group = "set-1") =>
  session.editor.model.entities.get(group)?.components.slots ?? {};
const top = (entity: string) => ({ entity, connector: "top" });

describe("mating slots", () => {
  it("stands a slot's article on its host's top, a member of the set with its host as parent", () => {
    const session = room();
    const model = session.editor.model;
    expect(slots(session)).toEqual({ table: "table-2", vase: "vase-3" });
    expect(model.entities.get("vase-3")?.components.parent).toBe("table-2");
    expect(topOf(model, "vase-3")).toMatchObject({
      host: "table-2",
      along: 0.5,
      up: 0.1,
      yaw: 0.3,
    });
    expect(templateGroupOf(model, "vase-3")).toBe("set-1");
    expect(matingSlotOf(model, "vase-3")?.slot.id).toBe("vase");
    const at = worldTransform(model, "vase-3");
    expect(at.position).toEqual([
      expect.closeTo(0.5, 9),
      expect.closeTo(0.75, 9),
      expect.closeTo(0.1, 9),
    ]);
    expect(session.steps.at(-2)?.label).toBe("Add Set 1");
  });

  it("leaves a slot empty whose fill is not installed", () => {
    const session = ok(
      placeTemplate(room(), "elsewhere@1", { position: [0, 0, 5] }),
    );
    const group = session.steps.at(-1)?.entity ?? "";
    expect(Object.keys(slots(session, group))).toEqual(["table"]);
  });

  it("leaves a mating slot empty when its host slot is", () => {
    const session = ok(
      placeTemplate(room(), "bare@1", { position: [0, 0, 5] }),
    );
    const group = session.steps.at(-1)?.entity ?? "";
    expect(slots(session, group)).toEqual({});
  });

  it("stays in its slot moved along its host, and leaves it moved onto another top", () => {
    let session = ok(moveOnTop(room(), "vase-3", [-0.2, 0, 0]));
    expect(slots(session).vase).toBe("vase-3");
    session = ok(moveOnTop(session, "vase-3", [2.7, 0, 0]));
    const model = session.editor.model;
    expect(topOf(model, "vase-3")?.host).toBe("table-4");
    expect(slots(session).vase).toBeUndefined();
    expect(templateGroupOf(model, "vase-3")).toBeUndefined();
    expect(
      model.entities.get("set-1")?.components.members?.includes("vase-3"),
    ).toBe(false);
  });

  it("joins the nearest empty slot it fits when it comes onto its host's top", () => {
    // Off to the free table, then back onto the set's table near the spare place.
    let session = ok(moveOnTop(room(), "vase-3", [2.5, 0, -0.1]));
    session = ok(moveOnTop(session, "vase-3", [-3.4, 0, 0]));
    expect(slots(session)).toMatchObject({ spare: "vase-3" });
    expect(slots(session).vase).toBeUndefined();
    // A new vase placed on the set's table takes the other empty place.
    session = ok(
      placeOnTop(session, "vase@1", { top: top("table-2"), along: 0, up: 0 }),
    );
    const added = session.steps.at(-1)?.entity ?? "";
    expect(slots(session)).toMatchObject({ spare: "vase-3", vase: added });
    // A lamp fits no slot: it stands free on the set's table.
    session = ok(
      placeOnTop(session, "lamp@1", { top: top("table-2"), along: 0, up: 0.3 }),
    );
    const lamp = session.steps.at(-1)?.entity ?? "";
    expect(templateGroupOf(session.editor.model, lamp)).toBeUndefined();
  });

  it("stays free on a table that is in no set", () => {
    const session = ok(
      placeOnTop(room(), "vase@1", { top: top("table-4"), along: 0, up: 0 }),
    );
    const vase = session.steps.at(-1)?.entity ?? "";
    expect(templateGroupOf(session.editor.model, vase)).toBeUndefined();
  });

  it("stands again on the new article when its host is exchanged, kept within the new top", () => {
    const exchanged = exchange(room(), ["table-2"], "small@1");
    const session = ok(exchanged);
    const model = session.editor.model;
    const small = slots(session).table ?? "";
    expect(model.entities.get(small)?.components.instanceOf).toBe("small@1");
    expect(slots(session).vase).toBe("vase-3");
    expect(model.entities.get("vase-3")?.components.parent).toBe(small);
    // The small top is 0.6 × 0.4 m: 0.5 along is kept within it, at its end.
    expect(topOf(model, "vase-3")).toMatchObject({
      host: small,
      along: 0.3,
      up: 0.1,
      yaw: 0.3,
    });
    expect(session.steps).toHaveLength(3);
    const back = undo(session).editor.model;
    expect(topOf(back, "vase-3")).toMatchObject({
      host: "table-2",
      along: 0.5,
    });
  });

  it("re-seats on a new article whose envelope reaches above its top", () => {
    const session = ok(exchange(room(), ["table-2"], "tall@1"));
    const tall = slots(session).table ?? "";
    expect(topOf(session.editor.model, "vase-3")).toMatchObject({
      host: tall,
      along: 0.5,
    });
  });

  it("re-seats through a slot type's exchange too", () => {
    const session = ok(exchangeSlotType(room(), "set-1", "table", "desk@1"));
    const desk = slots(session).table ?? "";
    expect(topOf(session.editor.model, "vase-3")).toMatchObject({
      host: desk,
      along: 0.5,
      up: 0.1,
    });
  });

  it("still refuses to exchange a host with something on it in no mating slot", () => {
    const session = ok(
      placeOnTop(room(), "lamp@1", { top: top("table-2"), along: 0, up: 0.3 }),
    );
    expect(codes(exchange(session, ["table-2"], "desk@1"))).toEqual([
      "has-parts-on-top",
    ]);
    expect(
      codes(exchangeSlotType(session, "set-1", "table", "desk@1")),
    ).toEqual(["has-parts-on-top"]);
  });

  it("deletes it with its host, emptying its slot", () => {
    const removed = remove(room(), "table-2");
    const session = ok(removed);
    expect(session.editor.model.entities.has("vase-3")).toBe(false);
    expect(slots(session)).toEqual({});
  });

  it("leaves it standing on its host, free, when the set is broken up", () => {
    const session = ok(breakTemplate(room(), "set-1"));
    const model = session.editor.model;
    expect(model.entities.has("set-1")).toBe(false);
    expect(topOf(model, "vase-3")?.host).toBe("table-2");
    expect(model.entities.get("vase-3")?.components.parent).toBe("table-2");
  });
});
