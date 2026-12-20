import {
  type Catalog,
  type Transform,
  type Vec3,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  articlesOf,
  breakTemplate,
  deleteSlotType,
  exchange,
  exchangeSlotType,
  followSlotType,
  follows,
  footprintDistance,
  land,
  move,
  moveMember,
  movesAlone,
  place,
  pushSlotType,
  remove,
  type Session,
  SLOT_SNAP,
  slotOf,
  slotTypeArticle,
  slotTypeMembers,
  startSession,
  templateGroupOf,
  transform,
  turnSlotType,
  undo,
} from "../src/index.js";
import { arrangements } from "./arrangements.js";
import { placeAt } from "./placing.js";

// A nook: a table anchoring it, a seat on each long side, and a spare seat slot at the
// +x end that starts empty. Generic data; no domain package.
const centred = (w: number, h: number, d: number) => ({
  size: [w, h, d] as [number, number, number],
  min: [-w / 2, 0, -d / 2] as [number, number, number],
});
const catalog: Catalog = {
  name: "test",
  connectorKinds: {},
  types: [
    {
      id: "table@1",
      label: "Table",
      categories: ["table"],
      envelope: centred(2, 0.7, 1),
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "seat@1",
      label: "Seat",
      categories: ["seat"],
      envelope: centred(0.4, 0.5, 0.4),
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "stool@1",
      label: "Stool",
      categories: ["seat"],
      envelope: centred(0.3, 0.5, 0.3),
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "lounger@1",
      label: "Lounger",
      categories: ["seat"],
      envelope: centred(0.4, 0.5, 0.8),
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "round-table@1",
      label: "Round table",
      categories: ["table"],
      envelope: centred(1.8, 0.7, 1),
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "crate@1",
      label: "Crate",
      envelope: centred(0.4, 0.4, 0.4),
      behaviours: [{ type: "no-overlap" }],
    },
  ],
  exchangeGroups: [
    // The crate is among the seats only so that the slot, not the group, refuses it.
    { id: "seats@1", types: ["seat@1", "stool@1", "lounger@1", "crate@1"] },
    { id: "tables@1", types: ["table@1", "round-table@1"] },
  ],
  templates: [
    {
      id: "nook@1",
      label: "Nook",
      categories: ["nook"],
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
          id: "front",
          categories: ["seat"],
          fill: "seat@1",
          transform: { position: [0, 0, 0.8], yaw: Math.PI },
          slotType: "seats",
        },
        {
          id: "back",
          categories: ["seat"],
          fill: "seat@1",
          transform: { position: [0, 0, -0.8] },
          slotType: "seats",
        },
        {
          id: "end",
          categories: ["seat"],
          transform: { position: [1.3, 0, 0], yaw: -Math.PI / 2 },
          slotType: "seats",
        },
      ],
      // Its seats move round the table, by the test module's arrangement.
      slotTypes: { seats: { arrangement: "around-anchor" } },
    },
    {
      // Slots that all start empty.
      id: "bare@1",
      label: "Bare",
      slots: [
        {
          id: "seat",
          categories: ["seat"],
          transform: { position: [0, 0, 0] },
        },
      ],
    },
    {
      // A nook in one slot, and room for another nook beside it.
      id: "corner@1",
      label: "Corner",
      slots: [
        {
          id: "nook",
          categories: ["nook"],
          fill: "nook@1",
          transform: { position: [2, 0, 0] },
        },
        {
          id: "spare",
          categories: ["nook"],
          transform: { position: [6, 0, 0] },
        },
      ],
    },
  ],
};

// Without a source of ids the session numbers them: nook-1, table-1, seat-1 (front)
// and seat-2 (back).

function ok(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

function codes(result: ActionResult): string[] {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.violations.map((v) => v.code);
}

const start = () =>
  startSession(catalog, [], { actor: "test", modules: [arrangements] });

const withNook = (transform: Transform = { position: [0, 0, 0] }) =>
  ok(placeAt(start(), "nook@1", transform));

function expectAt(session: Session, id: string, world: Transform) {
  const at = worldTransform(session.editor.model, id);
  at.position.forEach((c, k) => {
    expect(c, `${id} position[${k}]`).toBeCloseTo(world.position[k] ?? 0, 9);
  });
  expect(at.yaw).toBeCloseTo(world.yaw ?? 0, 9);
}

const group = (s: Session, id: string) =>
  s.editor.model.entities.get(id)?.components;

describe("placeTemplate", () => {
  it("adds the group and an article in each filled slot, in one step", () => {
    const result = placeAt(start(), "nook@1", {
      position: [3, 0, 2],
      yaw: Math.PI / 2,
    });
    const s = ok(result);
    expect(result.ok && result.step).toMatchObject({
      label: "Add Nook 1",
      entity: "nook-1",
      created: ["nook-1", "table-1", "seat-1", "seat-2"],
    });
    expect(group(s, "nook-1")).toMatchObject({
      template: "nook@1",
      members: ["nook-1.seats", "table-1"],
      slots: { table: "table-1", front: "seat-1", back: "seat-2" },
    });
    // The seats, one slot type of three slots, are in its slot group, as its children.
    expect(group(s, "nook-1.seats")).toMatchObject({
      parent: "nook-1",
      members: ["seat-1", "seat-2"],
      article: "seat@1",
    });
    expect(group(s, "seat-1")?.parent).toBe("nook-1.seats");
    // The front seat, turned with the group: +z becomes +x.
    expectAt(s, "seat-1", { position: [3.8, 0, 2], yaw: -Math.PI / 2 });
    expect(undo(s).editor.model.entities.size).toBe(0);
  });

  it("refuses an unknown template, and one that would overlap", () => {
    expect(codes(placeAt(start(), "booth@1", { position: [0, 0, 0] }))).toEqual(
      ["unknown-type"],
    );
    const s = withNook();
    expect(codes(placeAt(s, "nook@1", { position: [1, 0, 0] }))).toContain(
      "parts-overlap",
    );
  });
});

describe("moveMember", () => {
  it("keeps an article near the anchor in its group and its slot", () => {
    const s = withNook({ position: [5, 0, 5], yaw: Math.PI / 2 });
    const target: Transform = { position: [6.5, 0, 5.5], yaw: 0.3 };
    const result = moveMember(s, "seat-1", target);
    const after = ok(result);
    expect(result.ok && result.step.label).toBe("Move seat-1");
    expect(templateGroupOf(after.editor.model, "seat-1")).toBe("nook-1");
    expect(slotOf(after.editor.model, "nook-1", "seat-1")).toBe("front");
    expectAt(after, "seat-1", target);
  });

  it("lets an article leave beyond the join distance, emptying its slot", () => {
    const s = withNook();
    // Exactly 1 m from the table's long side still counts as near.
    const near = ok(moveMember(s, "seat-1", { position: [0, 0, 1.5] }));
    expect(templateGroupOf(near.editor.model, "seat-1")).toBe("nook-1");

    const result = moveMember(s, "seat-1", { position: [0, 0, 1.51], yaw: 1 });
    const away = ok(result);
    expect(result.ok && result.step.label).toBe("Move seat-1 out of Nook 1");
    expect(group(away, "seat-1")?.parent).toBeUndefined();
    expect(group(away, "nook-1")?.slots).toEqual({
      table: "table-1",
      back: "seat-2",
    });
    expectAt(away, "seat-1", { position: [0, 0, 1.51], yaw: 1 });
    expect(undo(away).editor.model).toEqual(s.editor.model);
  });

  it("puts a returning article in the empty slot nearest where it is dropped", () => {
    const s = ok(moveMember(withNook(), "seat-1", { position: [0, 0, 4] }));
    // Two slots are empty now: front and end. Dropped near the end, it takes the end.
    const result = moveMember(s, "seat-1", {
      position: [1.6, 0, 0.3],
      yaw: -1.5,
    });
    const back = ok(result);
    expect(result.ok && result.step.label).toBe("Move seat-1 to Nook 1");
    expect(slotOf(back.editor.model, "nook-1", "seat-1")).toBe("end");
    expectAt(back, "seat-1", { position: [1.6, 0, 0.3], yaw: -1.5 });
  });

  it("joins at the top level, holding no slot, when no slot it fits is empty", () => {
    const s = withNook();
    s.editor.dispatch({
      type: "CreateEntity",
      id: "extra",
      instanceOf: "seat@1",
      transform: { position: [5, 0, 5] },
    });
    // Fill the spare slot first, then add one more.
    const full = ok(moveMember(s, "extra", { position: [1.4, 0, 0] }));
    expect(slotOf(full.editor.model, "nook-1", "extra")).toBe("end");
    full.editor.dispatch({
      type: "CreateEntity",
      id: "extra-2",
      instanceOf: "seat@1",
      transform: { position: [5, 0, 5] },
    });
    const joined = ok(moveMember(full, "extra-2", { position: [-1.5, 0, 0] }));
    expect(templateGroupOf(joined.editor.model, "extra-2")).toBe("nook-1");
    expect(slotOf(joined.editor.model, "nook-1", "extra-2")).toBeUndefined();
  });

  it("never lets an article join a group with no slot for its categories", () => {
    const s = withNook();
    s.editor.dispatch({
      type: "CreateEntity",
      id: "crate",
      instanceOf: "crate@1",
      transform: { position: [5, 0, 5] },
    });
    const moved = ok(moveMember(s, "crate", { position: [-1.5, 0, 0] }));
    expect(templateGroupOf(moved.editor.model, "crate")).toBeUndefined();
  });

  it("moves an article from one group straight to another", () => {
    const two = ok(placeAt(withNook(), "nook@1", { position: [6, 0, 0] }));
    const result = moveMember(two, "seat-1", { position: [4.5, 0, 0.3] });
    const moved = ok(result);
    expect(result.ok && result.step.label).toBe("Move seat-1 to Nook 2");
    expect(templateGroupOf(moved.editor.model, "seat-1")).toBe("nook-2");
    expect(slotOf(moved.editor.model, "nook-2", "seat-1")).toBe("end");
  });

  it("keeps an article with its own group while near it, even if another is nearer", () => {
    const two = ok(placeAt(withNook(), "nook@1", { position: [0, 0, 2.6] }));
    // 0.85 m from its own table's side and 0.75 m from the other's.
    const moved = ok(moveMember(two, "seat-1", { position: [0.5, 0, 1.35] }));
    expect(templateGroupOf(moved.editor.model, "seat-1")).toBe("nook-1");
  });

  it("refuses an overlap, an entity without a type and an unknown one", () => {
    const s = withNook();
    expect(codes(moveMember(s, "seat-1", { position: [0.5, 0, 0] }))).toEqual([
      "parts-overlap",
    ]);
    expect(codes(moveMember(s, "nook-1", { position: [9, 0, 0] }))).toEqual([
      "not-an-article",
    ]);
    expect(codes(moveMember(s, "ghost", { position: [9, 0, 0] }))).toEqual([
      "unknown-entity",
    ]);
  });
});

describe("placeArticle", () => {
  it("places an article free on the floor, as one step", () => {
    const result = placeAt(start(), "seat@1", {
      position: [5, 0, 5],
      yaw: 1,
    });
    const s = ok(result);
    expect(result.ok && result.step).toMatchObject({
      label: "Add seat-1",
      created: ["seat-1"],
    });
    expect(templateGroupOf(s.editor.model, "seat-1")).toBeUndefined();
    expectAt(s, "seat-1", { position: [5, 0, 5], yaw: 1 });
  });

  it("puts an article dropped near a group into the nearest empty slot it fits", () => {
    const result = placeAt(withNook(), "seat@1", {
      position: [1.4, 0, 0],
    });
    const s = ok(result);
    expect(result.ok && result.step.label).toBe("Add seat-3 to Nook 1");
    expect(slotOf(s.editor.model, "nook-1", "seat-3")).toBe("end");
    expectAt(s, "seat-3", { position: [1.4, 0, 0], yaw: 0 });
  });

  it("leaves an article no slot accepts free, and refuses an unknown type", () => {
    const s = ok(placeAt(withNook(), "crate@1", { position: [1.4, 0, 0] }));
    expect(templateGroupOf(s.editor.model, "crate-1")).toBeUndefined();
    expect(codes(placeAt(start(), "sofa@1", { position: [0, 0, 0] }))).toEqual([
      "unknown-type",
    ]);
  });
});

describe("placing by the place intent", () => {
  it("places a set as placeTemplate does, and lands it where the floor is", () => {
    const result = place(start(), "nook@1", {
      at: [3, 0, 2],
      yaw: Math.PI / 2,
    });
    const s = ok(result);
    expect(result.ok && result.step).toMatchObject({
      label: "Add Nook 1",
      entity: "nook-1",
      created: ["nook-1", "table-1", "seat-1", "seat-2"],
    });
    expectAt(s, "seat-1", { position: [3.8, 0, 2], yaw: -Math.PI / 2 });
    expect(undo(s).editor.model.entities.size).toBe(0);
  });

  it("puts an article near a set into its empty slot, by the set's offer", () => {
    // The set's offer draws it in where the client asks to snap, as the web view's palette
    // does: no client finds the slot itself any more (18 Dec 2026).
    const result = place(withNook(), "seat@1", { at: [1.4, 0, 0], snap: true });
    const s = ok(result);
    expect(result.ok && result.step.label).toBe("Add seat-3 to Nook 1");
    expect(slotOf(s.editor.model, "nook-1", "seat-3")).toBe("end");
    // An article no slot takes stands free where asked; a template that is not
    // installed is refused.
    const crate = ok(place(withNook(), "crate@1", { at: [1.4, 0, 0] }));
    expect(templateGroupOf(crate.editor.model, "crate-1")).toBeUndefined();
    expect(codes(place(start(), "booth@1", { at: [0, 0, 0] }))).toEqual([
      "unknown-type",
    ]);
  });
});

describe("footprintDistance", () => {
  it("is zero over the part and measured to its nearest edge or corner", () => {
    const model = withNook().editor.model;
    expect(footprintDistance(model, "table-1", [0.3, 0, 0.2])).toBe(0);
    expect(footprintDistance(model, "table-1", [2, 0, 0])).toBeCloseTo(1, 9);
    expect(footprintDistance(model, "table-1", [1.3, 0, 0.9])).toBeCloseTo(
      0.5,
      9,
    );
  });
});

describe("a group whose anchor is gone", () => {
  // The table's footprint, 2 by 1 m at the nook's origin, is measured from where the
  // table stood, and the join distance is 1 m.
  const withoutTable = (transform?: Transform) => {
    const s = withNook(transform);
    expect(
      s.editor.dispatch({ type: "DeleteEntity", entity: "table-1" }).ok,
    ).toBe(true);
    return s;
  };

  it("keeps a member dropped near where its anchor's article would stand", () => {
    const moved = ok(
      moveMember(withoutTable(), "seat-1", { position: [0, 0, 1.2] }),
    );
    expect(templateGroupOf(moved.editor.model, "seat-1")).toBe("nook-1");
    expectAt(moved, "seat-1", { position: [0, 0, 1.2] });
  });

  it("lets a member dropped beyond the join distance leave", () => {
    const result = moveMember(withoutTable(), "seat-1", {
      position: [0, 0, 2],
    });
    const moved = ok(result);
    expect(result.ok && result.step.label).toBe("Move seat-1 out of Nook 1");
    expect(templateGroupOf(moved.editor.model, "seat-1")).toBeUndefined();
  });

  it("measures from where the set stands, turned", () => {
    // Turned a quarter, the table's long side runs along z: 1.9 m along z is 0.9 m off
    // its end, within; unturned it would be 1.4 m off its side, beyond.
    const s = withoutTable({ position: [3, 0, 0], yaw: Math.PI / 2 });
    const moved = ok(moveMember(s, "seat-1", { position: [3, 0, 1.9] }));
    expect(templateGroupOf(moved.editor.model, "seat-1")).toBe("nook-1");
  });

  it("is filled again by a table dropped within the join distance", () => {
    const s = ok(
      placeAt(withoutTable(), "round-table@1", { position: [0.3, 0, 0] }),
    );
    const table = s.steps.at(-1)?.entity ?? "";
    expect(slotOf(s.editor.model, "nook-1", table)).toBe("table");
    expect(group(s, table)?.parent).toBe("nook-1");
    expectAt(s, table, { position: [0.3, 0, 0] });
  });

  it("takes a free article into a slot it fits, measured the same way", () => {
    const s = ok(placeAt(withoutTable(), "stool@1", { position: [1.4, 0, 0] }));
    const stool = s.steps.at(-1)?.entity ?? "";
    expect(slotOf(s.editor.model, "nook-1", stool)).toBe("end");
  });

  it("takes no second table while its anchor slot is filled", () => {
    const s = ok(
      placeAt(withNook(), "round-table@1", { position: [0, 0, 2.2] }),
    );
    const table = s.steps.at(-1)?.entity ?? "";
    expect(templateGroupOf(s.editor.model, table)).toBeUndefined();
  });
});

describe("exchanging", () => {
  const model = (s: Session) => s.editor.model;
  const typeOf = (s: Session, id: string | undefined) =>
    id ? model(s).entities.get(id)?.components.instanceOf : undefined;
  const slotted = (s: Session, slot: string) =>
    model(s).entities.get("nook-1")?.components.slots?.[slot];

  it("exchanges every following article of a slot type, where each stood", () => {
    const s = withNook({ position: [2, 0, 2], yaw: 0.5 });
    const before = worldTransform(model(s), "seat-1");
    const result = exchangeSlotType(s, "nook-1", "seats", "stool@1");
    const after = ok(result);
    expect(result.ok && result.step.label).toBe(
      "Exchange 2 articles in Nook 1 for Stool",
    );
    expect(typeOf(after, slotted(after, "front"))).toBe("stool@1");
    expect(typeOf(after, slotted(after, "back"))).toBe("stool@1");
    expect(slotted(after, "end")).toBeUndefined();
    expect(slotTypeArticle(model(after), "nook-1", "seats")).toBe("stool@1");
    expectAt(after, slotted(after, "front") ?? "", before);
    expect(undo(after).editor.model).toEqual(s.editor.model);
  });

  it("exchanges one article, turning its slot's flag off", () => {
    const s = withNook();
    const result = exchange(s, ["seat-1"], "stool@1");
    const after = ok(result);
    expect(result.ok && result.step.label).toBe("Exchange seat-1 for Stool");
    expect(typeOf(after, slotted(after, "front"))).toBe("stool@1");
    expect(follows(model(after), "nook-1", "front")).toBe(false);
    // A later slot type replacement passes it by.
    const all = ok(exchangeSlotType(after, "nook-1", "seats", "seat@1"));
    expect(typeOf(all, slotted(all, "front"))).toBe("stool@1");
  });

  it("turns the flag on when one is replaced with its slot type's own article", () => {
    const s = ok(exchange(withNook(), ["seat-1"], "stool@1"));
    const back = ok(exchange(s, [slotted(s, "front") ?? ""], "seat@1"));
    expect(follows(model(back), "nook-1", "front")).toBe(true);
  });

  it("makes a slot follow again, taking its slot type's article", () => {
    const s = ok(exchange(withNook(), ["seat-1"], "stool@1"));
    const result = followSlotType(s, slotted(s, "front") ?? "");
    const after = ok(result);
    expect(result.ok && result.step.label).toMatch(
      /^Make stool-1 follow Nook 1 again$/,
    );
    expect(follows(model(after), "nook-1", "front")).toBe(true);
    expect(typeOf(after, slotted(after, "front"))).toBe("seat@1");
    expect(codes(followSlotType(after, slotted(after, "front") ?? ""))).toEqual(
      ["already-follows"],
    );
    expect(codes(followSlotType(after, "table-1"))).toEqual([
      "already-follows",
    ]);
  });

  it("refuses the whole step if any new article would overlap", () => {
    const s = withNook();
    expect(
      codes(exchangeSlotType(s, "nook-1", "seats", "lounger@1")),
    ).toContain("parts-overlap");
    expect(codes(exchange(s, ["seat-1"], "lounger@1"))).toContain(
      "parts-overlap",
    );
  });

  it("refuses an article the slot does not allow", () => {
    const s = withNook();
    expect(codes(exchangeSlotType(s, "nook-1", "seats", "crate@1"))).toEqual([
      "slot-category",
    ]);
    expect(codes(exchange(s, ["seat-1"], "crate@1"))).toEqual([
      "slot-category",
    ]);
  });

  it("exchanges a free article in place", () => {
    const s = ok(
      moveMember(withNook(), "seat-1", { position: [5, 0, 5], yaw: 1 }),
    );
    const after = ok(exchange(s, ["seat-1"], "stool@1"));
    const stool = [...model(after).entities.keys()].find(
      (id) => typeOf(after, id) === "stool@1",
    );
    expectAt(after, stool ?? "", { position: [5, 0, 5], yaw: 1 });
    expect(templateGroupOf(model(after), stool ?? "")).toBeUndefined();
  });
});

describe("the anchor slot", () => {
  it("takes no extra member, so a second table dropped near stays free", () => {
    const s = ok(placeAt(withNook(), "table@1", { position: [0, 0, 2.2] }));
    expect(templateGroupOf(s.editor.model, "table-2")).toBeUndefined();
  });

  it("leaves a group nothing to join by once it is empty", () => {
    const s = withNook();
    s.editor.dispatch({ type: "DeleteEntity", entity: "table-1" });
    // With no table the nook has no anchor to measure from, so nothing joins by distance.
    const after = ok(placeAt(s, "table@1", { position: [0, 0, 0] }));
    expect(templateGroupOf(after.editor.model, "table-2")).toBeUndefined();
  });
});

describe("exchanging, after review", () => {
  const model = (s: Session) => s.editor.model;
  const slotted = (s: Session, slot: string) =>
    model(s).entities.get("nook-1")?.components.slots?.[slot];
  const typeOf = (s: Session, id: string | undefined) =>
    id ? model(s).entities.get(id)?.components.instanceOf : undefined;

  it("exchanges the article of a slot alone in its slot type, which keeps following", () => {
    const after = ok(exchange(withNook(), ["table-1"], "round-table@1"));
    expect(typeOf(after, slotted(after, "table"))).toBe("round-table@1");
    expect(follows(model(after), "nook-1", "table")).toBe(true);
    expect(slotTypeArticle(model(after), "nook-1", "table")).toBe(
      "round-table@1",
    );
  });

  it("leaves members already of the new type alone", () => {
    const s = withNook();
    const before = slotted(s, "front");
    const result = exchangeSlotType(s, "nook-1", "seats", "seat@1");
    expect(result.ok && result.step.label).toBe(
      "Exchange 0 articles in Nook 1 for Seat",
    );
    expect(slotted(ok(result), "front")).toBe(before);
  });

  it("deletes every old article before placing the new ones", () => {
    const result = exchangeSlotType(withNook(), "nook-1", "seats", "stool@1");
    const kinds = result.ok ? result.step.commands.map((c) => c.type) : [];
    const lastDelete = kinds.lastIndexOf("DeleteEntity");
    expect(lastDelete).toBeGreaterThan(0);
    expect(kinds.indexOf("CreateEntity")).toBeGreaterThan(lastDelete);
  });

  it("detaches an article of another type joining a slot, so replacing all passes it by", () => {
    const s = ok(moveMember(withNook(), "seat-1", { position: [5, 0, 5] }));
    const joined = ok(
      placeAt(s, "stool@1", { position: [0, 0, 0.8], yaw: Math.PI }),
    );
    expect(typeOf(joined, slotted(joined, "front"))).toBe("stool@1");
    expect(follows(model(joined), "nook-1", "front")).toBe(false);
    expect(slotTypeMembers(model(joined), "nook-1", "seats")).toEqual([
      slotted(joined, "back"),
    ]);
  });
});

describe("membersMoveAlone", () => {
  /** The nook's data with `membersMoveAlone` set, or left out without an anchor. */
  const variant = (change: Record<string, unknown>) =>
    startSession(
      {
        ...catalog,
        templates: (catalog.templates ?? []).map((t) => ({ ...t, ...change })),
      },
      [],
      { actor: "test" },
    );

  it("lets articles move alone when left out, with or without an anchor", () => {
    expect(movesAlone(withNook().editor.model, "seat-1")).toBe(true);
    const anchorless = ok(
      placeAt(
        variant({ anchor: undefined, joinDistance: undefined }),
        "nook@1",
        { position: [0, 0, 0] },
      ),
    );
    expect(movesAlone(anchorless.editor.model, "seat-1")).toBe(true);
  });

  it("holds the members when false: they neither move nor turn alone", () => {
    const s = ok(
      placeAt(variant({ membersMoveAlone: false }), "nook@1", {
        position: [0, 0, 0],
      }),
    );
    expect(movesAlone(s.editor.model, "seat-1")).toBe(false);
    expect(codes(transform(s, "seat-1", { turn: Math.PI / 2 }))).toEqual([
      "held-by-template",
    ]);
    expect(
      codes(moveMember(s, "seat-1", { position: [0, 0, 1.2], yaw: Math.PI })),
    ).toEqual(["held-by-template"]);
    // The table is held too; the nook turns as a whole when it is turned itself.
    expect(codes(transform(s, "table-1", { turn: Math.PI / 2 }))).toEqual([
      "held-by-template",
    ]);
    expect(transform(s, "nook-1", { turn: Math.PI / 2 }).ok).toBe(true);
  });
});

describe("turn", () => {
  it("turns a group about its origin, carrying its members, as one step", () => {
    const result = transform(withNook({ position: [2, 0, 0] }), "nook-1", {
      turn: Math.PI / 2,
    });
    const s = ok(result);
    expect(result.ok && result.step).toMatchObject({
      label: "Turn Nook 1",
      entity: "nook-1",
    });
    expectAt(s, "table-1", { position: [2, 0, 0], yaw: Math.PI / 2 });
    // The front seat at +0.8 z, facing -z, goes round to +0.8 x, facing -x.
    expectAt(s, "seat-1", { position: [2.8, 0, 0], yaw: -Math.PI / 2 });
    expect(templateGroupOf(s.editor.model, "seat-1")).toBe("nook-1");
    expectAt(undo(s), "seat-1", { position: [2, 0, 0.8], yaw: Math.PI });
  });

  it("turns an article where it stands, keeping its group and slot", () => {
    const s = ok(transform(withNook(), "seat-2", { turn: -Math.PI / 12 }));
    expectAt(s, "seat-2", { position: [0, 0, -0.8], yaw: -Math.PI / 12 });
    expect(slotOf(s.editor.model, "nook-1", "seat-2")).toBe("back");
  });

  it("moves an article forward along its own front", () => {
    // The front seat at +0.8 z faces -z: back 0.1 m takes it to +0.9 z.
    const s = ok(transform(withNook(), "seat-1", { forward: -0.1 }));
    expectAt(s, "seat-1", { position: [0, 0, 0.9], yaw: Math.PI });
    expect(slotOf(s.editor.model, "nook-1", "seat-1")).toBe("front");
  });

  it("adds to the facing, keeping yaw in (-π, π]", () => {
    let s = withNook();
    for (let i = 0; i < 3; i++)
      s = ok(transform(s, "nook-1", { turn: Math.PI / 2 }));
    expect(group(s, "nook-1")?.transform?.yaw).toBeCloseTo(-Math.PI / 2, 9);
  });

  it("refuses an overlap and an unknown entity, and turns a part in no set", () => {
    let s = ok(placeAt(start(), "lounger@1", { position: [3, 0, 0] }));
    s = ok(placeAt(s, "seat@1", { position: [3.5, 0, 0] }));
    const lounger = [...s.editor.model.entities.keys()].find((id) =>
      id.startsWith("lounger"),
    );
    expect(codes(transform(s, lounger ?? "", { turn: Math.PI / 2 }))).toContain(
      "parts-overlap",
    );
    s = ok(placeAt(s, "crate@1", { position: [6, 0, 0] }));
    const crate = [...s.editor.model.entities.keys()].find((id) =>
      id.startsWith("crate"),
    );
    // A part in no set turns where it stands, as anything does that nothing sets the
    // facing of (the transform intent, 17 Dec 2026; it used to be refused).
    expect(transform(s, crate ?? "", { turn: Math.PI / 2 }).ok).toBe(true);
    expect(codes(transform(s, "ghost", { turn: 1 }))).toEqual([
      "unknown-entity",
    ]);
  });
});

describe("moving a whole slot type", () => {
  it("pulls each article back along its own facing, as one step, keeping them in the group", () => {
    const result = pushSlotType(
      withNook({ position: [2, 0, 0] }),
      "nook-1",
      "seats",
      -1,
    );
    const s = ok(result);
    expect(result.ok && result.step).toMatchObject({
      label: "Pull back Seat ×2 in Nook 1",
      entity: "nook-1",
    });
    // The front seat faces -z, so pulling it back moves it to +z; the back one the other way.
    expectAt(s, "seat-1", { position: [2, 0, 1.8], yaw: Math.PI });
    expectAt(s, "seat-2", { position: [2, 0, -1.8], yaw: 0 });
    // Beyond the join distance, still in the group and their slots.
    expect(slotOf(s.editor.model, "nook-1", "seat-1")).toBe("front");
    expect(slotOf(s.editor.model, "nook-1", "seat-2")).toBe("back");
    expectAt(undo(s), "seat-2", { position: [2, 0, -0.8], yaw: 0 });
  });

  it("pushes them in, follows the group's own turn, and refuses an overlap", () => {
    let s = ok(transform(withNook(), "nook-1", { turn: Math.PI / 2 }));
    s = ok(pushSlotType(s, "nook-1", "seats", 0.05));
    // The front seat, at +0.8 x facing -x after the turn, moves in to +0.75 x.
    expectAt(s, "seat-1", { position: [0.75, 0, 0], yaw: -Math.PI / 2 });
    expect(codes(pushSlotType(s, "nook-1", "seats", 0.1))).toContain(
      "parts-overlap",
    );
  });

  it("moves only the articles following the slot type", () => {
    let s = ok(exchange(withNook(), ["seat-1"], "stool@1"));
    const stool = slotTypeMembers(s.editor.model, "nook-1", "seats");
    expect(stool).toEqual(["seat-2"]);
    const front = [...s.editor.model.entities.keys()].find((id) =>
      id.startsWith("stool"),
    );
    s = ok(pushSlotType(s, "nook-1", "seats", -0.5));
    expectAt(s, "seat-2", { position: [0, 0, -1.3], yaw: 0 });
    expectAt(s, front ?? "", { position: [0, 0, 0.8], yaw: Math.PI });
  });

  it("turns each where it stands, as one step", () => {
    const result = turnSlotType(withNook(), "nook-1", "seats", Math.PI / 12);
    const s = ok(result);
    expect(result.ok && result.step.label).toBe("Turn Seat ×2 in Nook 1");
    expectAt(s, "seat-1", {
      position: [0, 0, 0.8],
      yaw: -Math.PI + Math.PI / 12,
    });
    expectAt(s, "seat-2", { position: [0, 0, -0.8], yaw: Math.PI / 12 });
  });

  it("deletes them all, leaving their slots empty and the group standing", () => {
    const result = deleteSlotType(withNook(), "nook-1", "seats");
    const s = ok(result);
    expect(result.ok && result.step.label).toBe("Delete Seat ×2 in Nook 1");
    const model = s.editor.model;
    expect(model.entities.has("seat-1")).toBe(false);
    expect(model.entities.has("seat-2")).toBe(false);
    expect(model.entities.has("table-1")).toBe(true);
    expect(group(s, "nook-1")?.slots).toEqual({ table: "table-1" });
    expect(undo(s).editor.model.entities.has("seat-1")).toBe(true);
  });

  it("refuses an empty slot type, a group not from a template and an unknown group", () => {
    const s = ok(deleteSlotType(withNook(), "nook-1", "seats"));
    expect(codes(pushSlotType(s, "nook-1", "seats", 0.1))).toEqual([
      "empty-slot-type",
    ]);
    expect(codes(turnSlotType(s, "table-1", "seats", 1))).toEqual([
      "not-a-template-group",
    ]);
    expect(codes(deleteSlotType(s, "nope", "seats"))).toEqual([
      "unknown-entity",
    ]);
  });
});

describe("breaking a template", () => {
  it("leaves the articles standing free where they stood, and the group gone, as one step", () => {
    let s = ok(
      transform(withNook({ position: [2, 0, 1] }), "nook-1", {
        turn: Math.PI / 2,
      }),
    );
    const result = breakTemplate(s, "nook-1");
    s = ok(result);
    expect(result.ok && result.step.label).toBe("Break up Nook 1");
    const model = s.editor.model;
    expect(model.entities.has("nook-1")).toBe(false);
    for (const id of ["table-1", "seat-1", "seat-2"]) {
      expect(model.entities.get(id)?.components.parent).toBeUndefined();
      expect(templateGroupOf(model, id)).toBeUndefined();
    }
    expectAt(s, "table-1", { position: [2, 0, 1], yaw: Math.PI / 2 });
    expectAt(s, "seat-1", { position: [2.8, 0, 1], yaw: -Math.PI / 2 });
    // Undone as one: the set is back with its slots.
    const back = undo(s);
    expect(slotOf(back.editor.model, "nook-1", "seat-1")).toBe("front");
  });

  it("refuses an article, a group not from a template and an unknown entity", () => {
    const s = withNook();
    expect(codes(breakTemplate(s, "seat-1"))).toEqual(["not-a-template-group"]);
    expect(codes(breakTemplate(s, "nope"))).toEqual(["unknown-entity"]);
  });
});

describe("a member that is not its set's child", () => {
  const near: Transform = { position: [1.3, 0, 0.3], yaw: -Math.PI / 2 };

  /** The nook, and a stool by its end added to its end slot by AddToGroup alone. */
  function withLooseMember(): Session {
    const s = withNook();
    const editor = s.editor.fork();
    for (const command of [
      {
        type: "CreateEntity",
        id: "stool-9",
        instanceOf: "stool@1",
        transform: near,
      },
      { type: "AddToGroup", group: "nook-1", member: "stool-9", slot: "end" },
    ] as const)
      expect(editor.dispatch(command).ok).toBe(true);
    const out = { ...s, editor };
    expect(group(out, "stool-9")?.parent).toBeUndefined();
    return out;
  }

  it("is in its set", () => {
    expect(templateGroupOf(withLooseMember().editor.model, "stool-9")).toBe(
      "nook-1",
    );
  });

  it("becomes its child where it is dropped when moved within the set", () => {
    const s = ok(
      moveMember(withLooseMember(), "stool-9", {
        position: [1.3, 0, 0.2],
        yaw: -Math.PI / 2,
      }),
    );
    expect(group(s, "stool-9")?.parent).toBe("nook-1");
    expect(slotOf(s.editor.model, "nook-1", "stool-9")).toBe("end");
    expectAt(s, "stool-9", { position: [1.3, 0, 0.2], yaw: -Math.PI / 2 });
  });

  it("becomes its child where it stands when turned", () => {
    const s = ok(
      transform(withLooseMember(), "stool-9", { turn: Math.PI / 2 }),
    );
    expect(group(s, "stool-9")?.parent).toBe("nook-1");
    expect(slotOf(s.editor.model, "nook-1", "stool-9")).toBe("end");
    expectAt(s, "stool-9", { position: [1.3, 0, 0.3], yaw: 0 });
  });

  it("is exchanged for an article that is the set's child, in its slot", () => {
    const s = ok(exchange(withLooseMember(), ["stool-9"], "seat@1"));
    const added = s.editor.model.entities.get("nook-1")?.components.slots?.end;
    expect(added).toBeDefined();
    expect(group(s, added ?? "")?.parent).toBe("nook-1.seats");
    expectAt(s, added ?? "", near);
  });

  it("leaves its set when moved beyond the join distance, as any member does", () => {
    const s = ok(
      moveMember(withLooseMember(), "stool-9", { position: [5, 0, 5] }),
    );
    expect(templateGroupOf(s.editor.model, "stool-9")).toBeUndefined();
    expect(slotOf(s.editor.model, "nook-1", "stool-9")).toBeUndefined();
  });
});

describe("a set nested in a set", () => {
  const withCorner = () =>
    ok(
      placeAt(start(), "corner@1", {
        position: [3, 0, 2],
        yaw: Math.PI / 2,
      }),
    );

  it("places the inner set in its slot, filled, in one step", () => {
    const result = placeAt(start(), "corner@1", {
      position: [3, 0, 2],
      yaw: Math.PI / 2,
    });
    const s = ok(result);
    expect(result.ok && result.step).toMatchObject({
      label: "Add Corner 1",
      entity: "corner-1",
      created: ["corner-1", "nook-1", "table-1", "seat-1", "seat-2"],
    });
    expect(group(s, "corner-1")?.slots).toEqual({ nook: "nook-1" });
    expect(group(s, "nook-1")).toMatchObject({
      parent: "corner-1",
      template: "nook@1",
      slots: { table: "table-1", front: "seat-1", back: "seat-2" },
    });
    // The nook stands 2 m along the corner's x, turned with it.
    expectAt(s, "nook-1", { position: [3, 0, 0], yaw: Math.PI / 2 });
    expectAt(s, "table-1", { position: [3, 0, 0], yaw: Math.PI / 2 });
    expect(templateGroupOf(s.editor.model, "nook-1")).toBe("corner-1");
    expect(slotOf(s.editor.model, "corner-1", "nook-1")).toBe("nook");
  });

  it("moves alone in the outer set", () => {
    const s = withCorner();
    // Its transform is in the corner's frame: 1 m further along the corner's z.
    const moved = ok(move(s, "nook-1", { position: [2, 0, 1], yaw: 0 }));
    expectAt(moved, "nook-1", { position: [4, 0, 0], yaw: Math.PI / 2 });
    expectAt(moved, "seat-1", { position: [4.8, 0, 0], yaw: -Math.PI / 2 });
    expectAt(moved, "corner-1", { position: [3, 0, 2], yaw: Math.PI / 2 });
  });

  it("stands free as a set of its own when the outer set is broken up", () => {
    const s = withCorner();
    const broken = ok(breakTemplate(s, "corner-1"));
    expect(broken.editor.model.entities.has("corner-1")).toBe(false);
    expect(group(broken, "nook-1")?.parent).toBeUndefined();
    expect(group(broken, "nook-1")?.slots).toEqual({
      table: "table-1",
      front: "seat-1",
      back: "seat-2",
    });
    expectAt(broken, "table-1", { position: [3, 0, 0], yaw: Math.PI / 2 });
  });
});

describe("a set with no members left", () => {
  const gone = (s: Session, id: string) =>
    expect(s.editor.model.entities.has(id), id).toBe(false);

  /** The nook with its table and back seat deleted: only seat-1 is left in it. */
  const lastSeat = () => {
    let s = withNook();
    for (const id of ["table-1", "seat-2"]) {
      const r = remove(s, id);
      if (!r.ok) throw new Error(r.violations[0]?.message);
      s = r.session;
    }
    expect(articlesOf(s.editor.model, "nook-1")).toEqual(["seat-1"]);
    return s;
  };

  it("is deleted with its last article, in the same step, and undo brings both back", () => {
    const s = lastSeat();
    const r = remove(s, "seat-1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    gone(r.session, "nook-1");
    expect(r.step.commands.at(-1)).toEqual({
      type: "DeleteEntity",
      entity: "nook-1",
    });
    const back = undo(r.session);
    expect(articlesOf(back.editor.model, "nook-1")).toEqual(["seat-1"]);
  });

  it("is deleted when its last article is moved out", () => {
    const s = ok(moveMember(lastSeat(), "seat-1", { position: [6, 0, 6] }));
    gone(s, "nook-1");
    expect(templateGroupOf(s.editor.model, "seat-1")).toBeUndefined();
    expectAt(s, "seat-1", { position: [6, 0, 6] });
  });

  it("takes the set it is nested in along when that one is left empty too", () => {
    let s = ok(placeAt(start(), "corner@1", { position: [0, 0, 0] }));
    for (const id of ["table-1", "seat-1", "seat-2"]) {
      const r = remove(s, id);
      if (!r.ok) throw new Error(r.violations[0]?.message);
      s = r.session;
    }
    gone(s, "nook-1");
    gone(s, "corner-1");
  });

  it("stays when placed with nothing in its slots", () => {
    const s = ok(placeAt(start(), "bare@1", { position: [0, 0, 0] }));
    expect(s.editor.model.entities.has("bare-1")).toBe(true);
  });
});

describe("snapping into a slot", () => {
  /** The nook's end slot, with the nook at the origin. */
  const end = {
    group: "nook-1",
    slot: "end",
    transform: { position: [1.3, 0, 0] as Vec3, yaw: -Math.PI / 2 },
  };

  it("draws a new article into the empty slot it fits within half a metre, at the slot's place and facing", () => {
    expect(SLOT_SNAP).toBe(0.5);
    const near = ok(
      placeAt(
        withNook({ position: [2, 0, 0] }),
        "stool@1",
        { position: [3.1, 0, 0.2] },
        true,
      ),
    );
    const stool = near.steps.at(-1)?.entity ?? "";
    expect(slotOf(near.editor.model, "nook-1", stool)).toBe("end");
    expectAt(near, stool, { position: [3.3, 0, 0], yaw: -Math.PI / 2 });
    const far = ok(
      placeAt(
        withNook({ position: [2, 0, 0] }),
        "stool@1",
        { position: [4.5, 0, 0] },
        true,
      ),
    );
    expect(
      slotOf(far.editor.model, "nook-1", far.steps.at(-1)?.entity ?? ""),
    ).toBeUndefined();
  });

  it("moves an article into another slot of its own set", () => {
    const moved = ok(moveMember(withNook(), "seat-1", end.transform, end));
    expect(group(moved, "nook-1")?.slots).toEqual({
      table: "table-1",
      back: "seat-2",
      end: "seat-1",
    });
    expect(group(moved, "seat-1")?.parent).toBe("nook-1.seats");
    expectAt(moved, "seat-1", { position: [1.3, 0, 0], yaw: -Math.PI / 2 });
  });

  it("moves a free article into the slot, and places a new one there", () => {
    const s = ok(placeAt(withNook(), "stool@1", { position: [4, 0, 4] }));
    const stool = s.steps.at(-1)?.entity ?? "";
    const moved = ok(moveMember(s, stool, end.transform, end));
    expect(slotOf(moved.editor.model, "nook-1", stool)).toBe("end");
    expectAt(moved, stool, { position: [1.3, 0, 0], yaw: -Math.PI / 2 });

    const placed = ok(placeAt(withNook(), "stool@1", end.transform, true));
    const added = placed.steps.at(-1)?.entity ?? "";
    expect(slotOf(placed.editor.model, "nook-1", added)).toBe("end");
  });
});

describe("moving an article by the landing", () => {
  // Its set offers it places (see "One move for everything" in the spec): its slots near
  // where it is dragged, then where it is asked, carried out by the template move.
  const label = (result: ActionResult) =>
    result.ok ? result.step.label : result.violations[0]?.code;
  const drag = { snap: true };

  it("stays in its set and slot while within the join distance", () => {
    const result = land(withNook(), "seat-1", [0.2, 0, 0]);
    const s = ok(result);
    expect(label(result)).toBe("Move seat-1");
    expect(slotOf(s.editor.model, "nook-1", "seat-1")).toBe("front");
    expectAt(s, "seat-1", { position: [0.2, 0, 0.8], yaw: Math.PI });
  });

  it("leaves its set beyond the join distance, standing free where it is asked", () => {
    const result = land(withNook(), "seat-1", [0, 0, 2]);
    const s = ok(result);
    expect(label(result)).toBe("Move seat-1 out of Nook 1");
    expect(templateGroupOf(s.editor.model, "seat-1")).toBeUndefined();
    expect(group(s, "nook-1")?.slots?.front).toBeUndefined();
    expectAt(s, "seat-1", { position: [0, 0, 2.8], yaw: Math.PI });
  });

  it("snaps into a slot near it only while dragging", () => {
    // Asked to stand at [1.3, 0, 0.3], 0.3 m from the empty end slot.
    const dragged = ok(
      land(withNook(), "seat-1", [1.3, 0, -0.5], undefined, false, drag),
    );
    expect(slotOf(dragged.editor.model, "nook-1", "seat-1")).toBe("end");
    expectAt(dragged, "seat-1", { position: [1.3, 0, 0], yaw: -Math.PI / 2 });
    // The arrow keys never snap: it stays in its own slot where it is asked.
    const nudged = ok(land(withNook(), "seat-1", [1.3, 0, -0.5]));
    expect(slotOf(nudged.editor.model, "nook-1", "seat-1")).toBe("front");
    expectAt(nudged, "seat-1", { position: [1.3, 0, 0.3], yaw: Math.PI });
  });

  it("goes back into its own slot when dragged a little out of it, which moves nothing", () => {
    expect(
      codes(land(withNook(), "seat-1", [0.2, 0, 0.1], undefined, false, drag)),
    ).toEqual(["in-place"]);
  });

  it("joins another set in the slot it is dragged near", () => {
    const s = ok(placeAt(withNook(), "stool@1", { position: [4, 0, 4] }));
    const stool = s.steps.at(-1)?.entity ?? "";
    const result = land(s, stool, [-2.6, 0, -3.8], undefined, false, drag);
    const moved = ok(result);
    expect(label(result)).toBe(`Move ${stool} to Nook 1`);
    expect(slotOf(moved.editor.model, "nook-1", stool)).toBe("end");
    expectAt(moved, stool, { position: [1.3, 0, 0], yaw: -Math.PI / 2 });
  });

  it("passes over a slot something is in the way of, for where it is asked", () => {
    const s = ok(
      placeAt(
        ok(placeAt(withNook(), "crate@1", { position: [1.45, 0, -0.25] })),
        "stool@1",
        { position: [4, 0, 4] },
      ),
    );
    const stool = s.steps.at(-1)?.entity ?? "";
    // Asked to stand at [1.4, 0, 0.3]: the end slot is 0.32 m off, but the crate
    // stands over it, so the stool stands where asked, joining the nook there.
    const moved = ok(land(s, stool, [-2.6, 0, -3.7], undefined, false, drag));
    expectAt(moved, stool, { position: [1.4, 0, 0.3], yaw: 0 });
    expect(templateGroupOf(moved.editor.model, stool)).toBe("nook-1");
  });

  it("moves an article no set offers anything as asked", () => {
    const s = ok(placeAt(start(), "stool@1", { position: [4, 0, 4] }));
    const stool = s.steps.at(-1)?.entity ?? "";
    const moved = ok(land(s, stool, [1, 0, 0], undefined, false, drag));
    expectAt(moved, stool, { position: [5, 0, 4], yaw: 0 });
  });

  it("says why when where it is asked is refused", () => {
    // Into the table: overlapping, as the template move says, not "nowhere to mate".
    expect(codes(land(withNook(), "seat-1", [0, 0, -0.5]))).toEqual([
      "parts-overlap",
    ]);
  });
});

describe("slot groups in a placed set", () => {
  const held = (s: Session) => group(s, "nook-1.seats")?.members ?? [];

  it("separates an article exchanged for another type, still in its set and slot, and puts it back when it follows again", () => {
    const s = ok(exchange(withNook(), ["seat-1"], "stool@1"));
    const stool = group(s, "nook-1")?.slots?.front ?? "";
    expect(held(s)).toEqual(["seat-2"]);
    expect(group(s, stool)?.parent).toBe("nook-1");
    expect(templateGroupOf(s.editor.model, stool)).toBe("nook-1");
    const back = ok(followSlotType(s, stool));
    const seat = group(back, "nook-1")?.slots?.front ?? "";
    expect(held(back)).toContain(seat);
    expect(group(back, seat)?.parent).toBe("nook-1.seats");
  });

  it("records an exchanged slot type's article on its slot group", () => {
    const s = ok(exchangeSlotType(withNook(), "nook-1", "seats", "stool@1"));
    expect(group(s, "nook-1.seats")?.article).toBe("stool@1");
    expect(held(s)).toHaveLength(2);
  });

  it("keeps an emptied slot group, with its article, while its set has other articles", () => {
    const s = ok(deleteSlotType(withNook(), "nook-1", "seats"));
    expect(group(s, "nook-1.seats")).toMatchObject({
      members: [],
      article: "seat@1",
    });
    expect(articlesOf(s.editor.model, "nook-1")).toEqual(["table-1"]);
    // An article dropped by an empty slot joins the slot group.
    const placed = ok(placeAt(s, "seat@1", { position: [0, 0, 0.9] }));
    expect(held(placed)).toEqual([placed.steps.at(-1)?.entity]);
  });

  it("deletes the set and its slot group once only empty slot groups are left", () => {
    let s = ok(deleteSlotType(withNook(), "nook-1", "seats"));
    s = ok(remove(s, "table-1"));
    expect(s.editor.model.entities.has("nook-1")).toBe(false);
    expect(s.editor.model.entities.has("nook-1.seats")).toBe(false);
  });
});

describe("the anchor's article moves alone", () => {
  it("moves the table on its own, the set and its seats staying where they were", () => {
    const s = withNook({ position: [2, 0, 0] });
    const seat = worldTransform(s.editor.model, "seat-1");
    const moved = ok(moveMember(s, "table-1", { position: [2.05, 0, 0] }));
    expectAt(moved, "table-1", { position: [2.05, 0, 0] });
    expectAt(moved, "seat-1", seat);
    expect(templateGroupOf(moved.editor.model, "table-1")).toBe("nook-1");
  });
});
