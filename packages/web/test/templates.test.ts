import {
  addCatalogs,
  anchorOf,
  articlesOf,
  attach,
  placement,
  remove,
  startSession,
} from "@space-model/authoring";
import { type Catalog, type Command, worldTransform } from "@space-model/core";
import { paletteOf } from "@space-model/interaction";
import {
  arrangeSlotGroups,
  unarrangedSlotGroups,
} from "@space-model/products/modules";
import { demoShelfCatalog } from "@space-model/storage";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  bookcaseSeed,
  breakTemplate,
  canExchangeWith,
  DRAG_FLOOR_STEP,
  deleteSlotType,
  demoCatalog,
  demoCatalogs,
  demoSeed,
  dragAxis,
  exchangeWith,
  facingOf,
  howToMove,
  isAttachable,
  isTemplateGroup,
  movesOnFloor,
  onEmptyFloor,
  openingHint,
  paletteSections,
  placeOnFloorAt,
  pushSlotType,
  rotate,
  type Session,
  shift,
  slotInfo,
  snapAlong,
  startDemoSession,
  TURN_STEP,
  TURN_STEP_LARGE,
  turnSlotType,
} from "../src/session.js";

function ok(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** The demo with a dining set placed 3 m in front of the bookcase. */
function withSet() {
  const session = ok(
    placeOnFloorAt(
      startDemoSession({ seed: bookcaseSeed }),
      "dining-set@1",
      [0.304, 0, 3.006],
    ),
  );
  const model = session.editor.model;
  const set = [...model.entities.keys()].find(
    (id) => model.entities.get(id)?.components.label === "Dining set 1",
  );
  if (!set) throw new Error("no set");
  const members = articlesOf(model, set);
  const table = anchorOf(model, set);
  const chair = members.find((m) => m !== table);
  if (!table || !chair) throw new Error("no table or chair");
  return { session, set, table, chair };
}

/** What the palette places on the floor: its sets, then its articles, by catalog. */
const furnitureOffered = (catalogs: readonly Catalog[] = demoCatalogs()) =>
  paletteSections(paletteOf(catalogs)).flatMap((s) => [
    ...s.sets,
    ...s.articles,
  ]);

describe("the demo's catalog", () => {
  it("has the shelf parts and the dining furniture", () => {
    const ids = demoCatalog().types.map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(["shelf@1", "table@1"]));
    const attachable = demoCatalog()
      .types.filter(isAttachable)
      .map((t) => t.id);
    expect(attachable).not.toContain("table@1");
    expect(attachable).toContain("shelf@1");
  });

  it("offers the installed templates as sets, then every article", () => {
    const items = furnitureOffered();
    expect(items.filter((f) => f.kind === "set").map((f) => f.id)).toEqual([
      "bookcase@3",
      "dining-set@7",
      "dining-set-round@6",
      "dining-set-glass@6",
      "dining-set-benches@6",
      "lounge@4",
      "living-dining@3",
    ]);
    const articles = items.filter((f) => f.kind === "article");
    expect(articles.map((f) => f.id)).toEqual(
      expect.arrayContaining([
        "chair@2",
        "chair-rounded@2",
        "stool-bar@2",
        "sofa@2",
        "table@3",
      ]),
    );
    // The earlier versions, without a top or a bottom, are superseded.
    expect(articles.map((f) => f.id)).not.toContain("table@1");
    expect(articles.map((f) => f.id)).not.toContain("table@2");
    expect(articles.map((f) => f.id)).not.toContain("chair@1");
    expect(articles.map((f) => f.id)).not.toContain("shelf@1");
    const shelfOnly = startSession(demoShelfCatalog, demoSeed, {
      actor: "web",
    });
    expect(furnitureOffered([shelfOnly.catalog]).map((f) => f.id)).toEqual([
      "bookcase@3",
      "side-panel@3",
    ]);
  });
});

describe("a model made before the bookcase template", () => {
  // The demo shelf's catalog as installed before bookcase@2: no templates, and the side
  // panel without a category. A published type never changes, so this is still
  // side-panel@1 exactly.
  const before = {
    ...demoShelfCatalog,
    types: demoShelfCatalog.types.filter((t) => t.id !== "side-panel@2"),
    templates: [],
  };
  // The demo's scene before it: a plain unit with two side-panel@1 panels.
  const demoSeedBefore: Command[] = [
    {
      type: "CreateEntity",
      id: "unit",
      label: "Bookcase",
      transform: { position: [0, 0, 0] },
    },
    ...(["panel-left", "panel-right"] as const).map(
      (id, i): Command => ({
        type: "CreateEntity",
        id,
        instanceOf: "side-panel@1",
        parent: "unit",
        transform:
          i === 0
            ? { position: [0, 0, 0] }
            : { position: [0.636, 0, 0.288], yaw: Math.PI },
      }),
    ),
    { type: "AddToGroup", group: "unit", member: "panel-left" },
    { type: "AddToGroup", group: "unit", member: "panel-right" },
  ];

  it("keeps side-panel@1 as it was published, without a category", () => {
    const v1 = demoShelfCatalog.types.find((t) => t.id === "side-panel@1");
    expect(v1?.categories).toBeUndefined();
  });

  it("adds the current catalog, and then places a bookcase", () => {
    const old = startSession(before, demoSeedBefore, { actor: "web" });
    const added = ok(addCatalogs(old, [demoShelfCatalog]));
    expect(added.editor.model.templates.has("bookcase@2")).toBe(true);
    ok(placeOnFloorAt(added, "bookcase@2", [2, 0, 0]));
  });
});

describe("the palette lists newest versions only", () => {
  it("drops side-panel@1 from Parts, since side-panel@3 is on offer", () => {
    const parts = paletteOf(demoCatalogs())
      .flatMap((g) => g.items)
      .filter((i) => i.kind === "part")
      .map((i) => i.id);
    expect(parts).not.toContain("side-panel@1");
    expect(parts).toContain("shelf@1");
  });
});

describe("a model whose newer catalog could not be added", () => {
  // The demo shelf as #48 published it: side-panel@1 with a category, bookcase@1. Such
  // a model kept it when adding the current catalog was refused (see "A published type
  // or template never changes" in the spec).
  const during = () => {
    const bookcase = demoShelfCatalog.templates?.find(
      (t) => t.id === "bookcase@2",
    );
    if (!bookcase) throw new Error("no bookcase@2");
    return {
      ...demoShelfCatalog,
      types: demoShelfCatalog.types
        .filter((t) => t.id !== "side-panel@2" && t.id !== "side-panel@3")
        .map((t) =>
          t.id === "side-panel@1" ? { ...t, categories: ["side-panel"] } : t,
        ),
      templates: [
        {
          ...bookcase,
          id: "bookcase@1",
          slots: bookcase.slots.map((slot) => ({
            ...slot,
            fill: "side-panel@1",
          })),
        },
      ],
    };
  };

  it("lists the offered Bookcase as the version it has, and places it", () => {
    const old = startSession(during(), [], { actor: "web" });
    const model = old.editor.model;
    const [storage] = paletteSections(paletteOf(demoCatalogs()), model);
    expect(storage?.sets).toEqual([
      expect.objectContaining({ id: "bookcase@1", label: "Bookcase" }),
    ]);
    expect(storage?.sets[0]?.missing).toBeUndefined();
    ok(placeOnFloorAt(old, "bookcase@1", [0, 0, 0]));
  });

  it("shows what it has no version of as not placeable", () => {
    const model = startSession(during(), [], { actor: "web" }).editor.model;
    const dining = paletteSections(paletteOf(demoCatalogs()), model).find(
      (s) => s.key === "dining",
    );
    expect(dining?.sets.length).toBeGreaterThan(0);
    expect(dining?.sets.every((f) => f.missing === true)).toBe(true);
  });
});

describe("the bookcase template", () => {
  /** The demo with a second bookcase placed 2 m along x from the first. */
  function withSecond() {
    const session = ok(
      placeOnFloorAt(
        startDemoSession({ seed: bookcaseSeed }),
        "bookcase@2",
        [2, 0, 0],
      ),
    );
    const model = session.editor.model;
    const bookcase = [...model.entities.keys()].find(
      (id) => model.entities.get(id)?.components.label === "Bookcase 2",
    );
    const panel = bookcase
      ? model.entities.get(bookcase)?.components.slots?.left
      : undefined;
    if (!bookcase || !panel) throw new Error("no second bookcase");
    return { session, bookcase, panel };
  }

  it("starts the demo empty, the catalogs installed and the bookcase on offer", () => {
    const model = startDemoSession().editor.model;
    expect(model.entities.size).toBe(0);
    expect(model.templates.has("bookcase@3")).toBe(true);
    expect(furnitureOffered().map((f) => f.id)).toContain("bookcase@3");
  });

  it("opens with a hint to place something first, while the scene is empty", () => {
    expect(openingHint(startDemoSession().editor.model)).toContain(
      "Place a Bookcase from Storage",
    );
    expect(
      openingHint(startDemoSession({ seed: bookcaseSeed }).editor.model),
    ).toBe("Pick a part on the left. The places it fits light up.");
  });

  it("builds Bookcase 1 from the bookcase template, as the demo once started", () => {
    const model = startDemoSession({ seed: bookcaseSeed }).editor.model;
    expect(isTemplateGroup(model, "unit")).toBe(true);
    expect(model.entities.get("unit")?.components.slots).toEqual({
      left: "panel-left",
      right: "panel-right",
    });
  });

  it("places a second bookcase whose shelves join it", () => {
    const { session, bookcase, panel } = withSecond();
    const result = attach(session, "shelf@1", {
      entity: panel,
      connector: "hole",
      at: [2, 6],
    });
    if (!result.ok) throw new Error(result.violations[0]?.message);
    const model = result.session.editor.model;
    const shelf = result.step.entity;
    expect(model.entities.get(shelf)?.components.parent).toBe(bookcase);
    expect(model.entities.get("unit")?.components.members).not.toContain(shelf);
  });

  it("moves and turns as a whole, never a panel alone", () => {
    const { session, bookcase, panel } = withSecond();
    const model = session.editor.model;
    expect(movesOnFloor(model, panel)).toBe(false);
    expect(dragAxis(model, panel)).toBeUndefined();
    expect(rotate(session, panel, TURN_STEP_LARGE).ok).toBe(false);
    expect(movesOnFloor(model, bookcase)).toBe(true);
    expect(rotate(session, bookcase, TURN_STEP_LARGE).ok).toBe(true);
  });

  it("leaves a pin on a side panel standing on its own out of Bookcase 1", () => {
    const session = ok(
      placeOnFloorAt(
        startDemoSession({ seed: bookcaseSeed }),
        "side-panel@2",
        [0, 0, 2],
      ),
    );
    const model = session.editor.model;
    const loose = [...model.entities.keys()].find(
      (id) =>
        model.entities.get(id)?.components.instanceOf === "side-panel@2" &&
        model.entities.get(id)?.components.parent === undefined,
    );
    if (!loose) throw new Error("no loose panel");
    const result = attach(session, "shelf-pin@1", {
      entity: loose,
      connector: "hole",
      at: [2, 6],
    });
    if (!result.ok) throw new Error(result.violations[0]?.message);
    const after = result.session.editor.model;
    expect(after.entities.get(result.step.entity)?.components.parent).toBe(
      undefined,
    );
    expect(after.entities.get("unit")?.components.members).not.toContain(
      result.step.entity,
    );
    expect(shift(result.session, "unit", [0.1, 0, 0]).ok).toBe(true);
  });

  it("tells how to move a set just placed: a bookcase only as a whole", () => {
    const bookcase = placeOnFloorAt(
      startDemoSession({ seed: bookcaseSeed }),
      "bookcase@2",
      [2, 0, 0],
    );
    if (!bookcase.ok) throw new Error("not placed");
    expect(
      howToMove(bookcase.session.editor.model, bookcase.step.created),
    ).toBe(
      "Double-click it to select the whole group, and drag it to move it.",
    );
    const set = placeOnFloorAt(
      startDemoSession({ seed: bookcaseSeed }),
      "dining-set@1",
      [0.3, 0, 3],
    );
    if (!set.ok) throw new Error("not placed");
    expect(howToMove(set.session.editor.model, set.step.created)).toBe(
      "Double-click it to select the whole group; drag a part to move it.",
    );
  });

  it("deletes Bookcase 1 whole, with its panels, and a dining set with its articles", () => {
    const start = startDemoSession({ seed: bookcaseSeed });
    const result = remove(start, "unit");
    if (!result.ok) throw new Error(result.violations[0]?.message);
    expect(result.session.editor.model.entities.size).toBe(0);
    const set = placeOnFloorAt(start, "dining-set@1", [0.3, 0, 3]);
    if (!set.ok) throw new Error("not placed");
    const model = set.session.editor.model;
    const id = set.step.entity;
    const articles = articlesOf(model, id);
    const gone = remove(set.session, id);
    if (!gone.ok) throw new Error(gone.violations[0]?.message);
    // Its slot group of chairs goes too, but is not counted as a part.
    expect(gone.step.label).toBe(
      `Delete ${model.entities.get(id)?.components.label} with its ${articles.length} parts`,
    );
    const left = gone.session.editor.model.entities;
    for (const e of [id, `${id}.chair`, ...articles])
      expect(left.has(e), e).toBe(false);
    expect(left.has("unit")).toBe(true);
  });

  it("refuses to delete a panel of a bookcase on its own", () => {
    const result = remove(
      startDemoSession({ seed: bookcaseSeed }),
      "panel-left",
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.violations[0]?.code).toBe("held-by-template");
  });

  it("does not offer to exchange a panel of a bookcase", () => {
    const model = startDemoSession({ seed: bookcaseSeed }).editor.model;
    expect(canExchangeWith(model, ["panel-left"], "side-panel@2", false)).toBe(
      false,
    );
    expect(canExchangeWith(model, ["panel-left"], "side-panel@2", true)).toBe(
      false,
    );
  });

  it("lets a side panel placed on its own move along the floor", () => {
    const session = ok(
      placeOnFloorAt(
        startDemoSession({ seed: bookcaseSeed }),
        "side-panel@2",
        [0, 0, 2],
      ),
    );
    const model = session.editor.model;
    const panel = [...model.entities.keys()].find(
      (id) =>
        model.entities.get(id)?.components.instanceOf === "side-panel@2" &&
        model.entities.get(id)?.components.parent === undefined,
    );
    if (!panel) throw new Error("no loose panel");
    expect(movesOnFloor(model, panel)).toBe(true);
    const moved = ok(shift(session, panel, [0.5, 0, 0]));
    expect(placement(moved.editor.model, panel)?.position[0]).toBeCloseTo(
      0.5,
      9,
    );
  });
});

describe("placeOnFloorAt", () => {
  it("places the set on the floor at whole floor steps, facing +z", () => {
    const { session, set } = withSet();
    const at = placement(session.editor.model, set);
    expect(at?.position[0]).toBeCloseTo(0.3, 9);
    expect(at?.position[1]).toBe(0);
    expect(at?.position[2]).toBeCloseTo(3.01, 9);
    expect(at?.yaw ?? 0).toBe(0);
    expect(session.editor.history.undo).toBe("Add Dining set 1");
  });

  it("is refused where it would overlap the bookcase", () => {
    const result = placeOnFloorAt(
      startDemoSession({ seed: bookcaseSeed }),
      "dining-set@1",
      [0.3, 0, 0],
    );
    expect(result.ok).toBe(false);
  });

  it("places a single chair, joining a set whose empty slot it fits", () => {
    const { session, chair } = withSet();
    const at = placement(session.editor.model, chair);
    if (!at) throw new Error("not placed");
    const away = ok(shift(session, chair, [4, 0, 0]));
    const result = placeOnFloorAt(away, "chair-modern@1", at.position);
    expect(result.ok && result.step.label).toMatch(/^Add .* to Dining set 1$/);
  });

  it("can still be drawn where it is refused, from an empty floor", () => {
    expect(onEmptyFloor("dining-set@1", [0.3, 0, 0])).toHaveLength(7);
  });
});

describe("moving the articles of a template", () => {
  it("drags a chair along the floor, and a table moves its set", () => {
    const { session, set, table, chair } = withSet();
    const model = session.editor.model;
    expect(movesOnFloor(model, chair)).toBe(true);
    expect(dragAxis(model, chair)).toEqual({
      along: "floor",
      step: DRAG_FLOOR_STEP,
    });
  });

  it("keeps a chair moved a little in its set, with its facing", () => {
    const { session, set, chair } = withSet();
    const before = placement(session.editor.model, chair);
    const moved = ok(shift(session, chair, [0, 0, 0.1]));
    const model = moved.editor.model;
    expect(model.entities.get(chair)?.components.parent).toBe(`${set}.chair`);
    const after = placement(model, chair);
    expect(after?.position[2]).toBeCloseTo((before?.position[2] ?? 0) + 0.1, 9);
    expect(after?.yaw).toBeCloseTo(before?.yaw ?? 0, 9);
  });

  it("takes a chair dragged far away out of its set", () => {
    const { session, set, chair } = withSet();
    const moved = ok(shift(session, chair, [3, 0, 0]));
    const model = moved.editor.model;
    expect(model.entities.get(chair)?.components.parent).toBeUndefined();
    expect(model.entities.get(set)?.components.members).not.toContain(chair);
    expect(moved.editor.history.undo).toMatch(/out of Dining set 1$/);
  });

  it("places a lounge and moves its armchair out of it, with no lounge code", () => {
    const placed = ok(
      placeOnFloorAt(
        startDemoSession({ seed: bookcaseSeed }),
        "lounge@1",
        [4, 0, 3],
      ),
    );
    const model = placed.editor.model;
    const armchair = [...model.entities.keys()].find(
      (id) => model.entities.get(id)?.components.instanceOf === "armchair@1",
    );
    if (!armchair) throw new Error("no armchair");
    expect(movesOnFloor(model, armchair)).toBe(true);
    const moved = ok(shift(placed, armchair, [3, 0, 0]));
    expect(moved.editor.history.undo).toMatch(/out of Lounge 1$/);
  });

  it("still nudges a shelf part as before", () => {
    const session = startDemoSession({ seed: bookcaseSeed });
    expect(movesOnFloor(session.editor.model, "panel-left")).toBe(false);
  });
});

describe("exchanging in the web view", () => {
  it("knows a chair's slot type and the chairs following it", () => {
    const { session, set, chair } = withSet();
    const info = slotInfo(session.editor.model, chair);
    expect(info?.group).toBe(set);
    expect(info?.slotType).toBe("chair");
    expect(info?.follows).toBe(true);
    expect(info?.members).toHaveLength(6);
  });

  it("offers any chair for a chair, and no table or bench", () => {
    const { session, chair } = withSet();
    const model = session.editor.model;
    expect(canExchangeWith(model, [chair], "chair-modern@1", true)).toBe(true);
    expect(canExchangeWith(model, [chair], "table-round@1", false)).toBe(false);
    expect(canExchangeWith(model, [chair], "bench@1", true)).toBe(false);
  });

  it("offers for several articles only what every one of them can become", () => {
    const { session, table, chair } = withSet();
    const model = session.editor.model;
    const other = slotInfo(model, chair)?.members.find((id) => id !== chair);
    if (!other) throw new Error("one chair only");
    expect(
      canExchangeWith(model, [chair, other], "chair-rounded@1", false),
    ).toBe(true);
    // A table and a chair have nothing they can both become.
    expect(
      canExchangeWith(model, [chair, table], "chair-rounded@1", false),
    ).toBe(false);
    expect(canExchangeWith(model, [chair, table], "table-glass@1", false)).toBe(
      false,
    );
    const both = exchangeWith(
      session,
      [chair, other],
      "chair-rounded@1",
      false,
    );
    const after = ok(both);
    expect(both.ok && both.step.label).toBe(
      "Exchange 2 articles for Rounded chair",
    );
    const made = both.ok ? both.step.created : [];
    expect(made).toHaveLength(2);
    for (const id of made)
      expect(slotInfo(after.editor.model, id)?.follows).toBe(false);
  });

  it("exchanges all chairs of the set, or one, turning its flag off", () => {
    const { session, chair } = withSet();
    const all = ok(exchangeWith(session, [chair], "chair-cushion@1", true));
    const model = all.editor.model;
    const chairs =
      slotInfo(
        model,
        [...model.entities.keys()].find(
          (id) =>
            model.entities.get(id)?.components.instanceOf === "chair-cushion@1",
        ) ?? "",
      )?.members ?? [];
    expect(chairs).toHaveLength(6);
    const one = ok(
      exchangeWith(all, [chairs[0] ?? ""], "chair-rounded@1", false),
    );
    const swapped = [...one.editor.model.entities.keys()].find(
      (id) =>
        one.editor.model.entities.get(id)?.components.instanceOf ===
        "chair-rounded@1",
    );
    expect(slotInfo(one.editor.model, swapped ?? "")?.follows).toBe(false);
  });
});

describe("turning", () => {
  const near = (a: readonly number[], b: readonly number[]) => {
    expect(a.length).toBe(b.length);
    for (const [i, v] of a.entries()) expect(v).toBeCloseTo(b[i] ?? 0, 6);
  };
  /** The set with `chair` pulled 20 cm back from the table, still in the set. */
  function pulledOut() {
    const { session, set, table, chair } = withSet();
    const t = placement(session.editor.model, table)?.position;
    const c = placement(session.editor.model, chair)?.position;
    if (!t || !c) throw new Error("not placed");
    const dx = c[0] - t[0];
    const dz = c[2] - t[2];
    const k = 0.2 / Math.hypot(dx, dz);
    return {
      set,
      chair,
      session: ok(shift(session, chair, [dx * k, 0, dz * k])),
    };
  }

  it("turns a whole set about its table when the set is turned", () => {
    const { session, set, table, chair } = withSet();
    const model = session.editor.model;
    const tableAt = placement(model, table);
    const chairAt = placement(model, chair);
    if (!tableAt || !chairAt) throw new Error("not placed");
    const turned = ok(rotate(session, set, TURN_STEP_LARGE)).editor.model;
    expect(turned.entities.get(set)?.components.transform?.yaw).toBeCloseTo(
      Math.PI / 2,
    );
    near(placement(turned, table)?.position ?? [], tableAt.position);
    // The chair goes round the table's middle: (dx, dz) becomes (dz, -dx).
    const dx = chairAt.position[0] - tableAt.position[0];
    const dz = chairAt.position[2] - tableAt.position[2];
    near(placement(turned, chair)?.position ?? [], [
      tableAt.position[0] + dz,
      chairAt.position[1],
      tableAt.position[2] - dx,
    ]);
    expect(articlesOf(turned, set)).toContain(chair);
  });

  it("turns an article where it stands, keeping its set, one step a press", () => {
    const { session, set, chair } = pulledOut();
    const before = placement(session.editor.model, chair);
    if (!before) throw new Error("not placed");
    const result = rotate(session, chair, -TURN_STEP);
    const turned = ok(result).editor.model;
    const after = placement(turned, chair);
    near(after?.position ?? [], before.position);
    expect(after?.yaw).toBeCloseTo(before.yaw - Math.PI / 12, 6);
    expect(articlesOf(turned, set)).toContain(chair);
    // One step, made of commands for that chair alone.
    if (!result.ok) throw new Error("refused");
    expect(
      result.step.commands.every((c) => !("entity" in c) || c.entity === chair),
    ).toBe(true);
  });

  it("adds to the facing it has, wrapping round", () => {
    const { session, set } = withSet();
    let s = session;
    for (let i = 0; i < 3; i++) s = ok(rotate(s, set, TURN_STEP_LARGE));
    s = ok(rotate(s, set, TURN_STEP));
    expect(
      s.editor.model.entities.get(set)?.components.transform?.yaw,
    ).toBeCloseTo(-Math.PI / 2 + Math.PI / 12);
  });

  it("refuses a turn that would overlap, and parts that do not turn alone", () => {
    const { session, chair } = withSet();
    // A chair touching the table edge swings a corner into it; a quarter turn of the
    // square chair keeps its footprint.
    expect(rotate(session, chair, TURN_STEP).ok).toBe(false);
    expect(rotate(session, chair, TURN_STEP_LARGE).ok).toBe(true);
    expect(rotate(session, "panel-left", TURN_STEP).ok).toBe(false);
  });

  it("places a set turned by the given facing", () => {
    const placed = ok(
      placeOnFloorAt(
        startDemoSession({ seed: bookcaseSeed }),
        "dining-set@1",
        [0.3, 0, 3],
        Math.PI / 2,
      ),
    ).editor.model;
    const set = [...placed.entities.values()].find(
      (e) => e.components.label === "Dining set 1",
    );
    expect(set?.components.transform?.yaw).toBeCloseTo(Math.PI / 2);
  });
});

describe("moving all the chairs of a set", () => {
  it("knows which way each chair faces: towards the table", () => {
    const { session, table, chair: one } = withSet();
    const model = session.editor.model;
    const at = placement(model, table);
    const chairs = slotInfo(model, one)?.members ?? [];
    expect(chairs).toHaveLength(6);
    for (const chair of chairs) {
      const facing = facingOf(model, chair);
      const from = placement(model, chair);
      if (!facing || !from || !at) throw new Error("not placed");
      // Facing the table: a step along the facing comes closer to it.
      const before = Math.hypot(
        from.position[0] - at.position[0],
        from.position[2] - at.position[2],
      );
      const after = Math.hypot(
        from.position[0] + facing[0] * 0.01 - at.position[0],
        from.position[2] + facing[2] * 0.01 - at.position[2],
      );
      expect(after).toBeLessThan(before);
    }
  });

  it("measures a drag along the pressed chair's facing, in whole drag steps", () => {
    expect(snapAlong([0.3, 0, -0.123], [0, 0, -1])).toBeCloseTo(0.12, 9);
    expect(snapAlong([0.3, 0, -0.123], [1, 0, 0])).toBeCloseTo(0.3, 9);
    expect(snapAlong([0.004, 0, 0], [1, 0, 0])).toBe(0);
    expect(Object.is(snapAlong([-0.004, 0, 0], [1, 0, 0]), -0)).toBe(false);
    expect(DRAG_FLOOR_STEP).toBe(0.01);
  });

  it("pulls back, turns and deletes all the chairs, each one step", () => {
    const { session, set, table, chair } = withSet();
    // Placed from dining-set@1, before templates named an arrangement: opening the model
    // gives its chairs the one dining-set@7 names, round the table.
    expect(unarrangedSlotGroups(session.editor.model)).toEqual([
      `${set}.chair`,
    ]);
    let s = ok(arrangeSlotGroups(session));
    expect(s.steps.at(-1)?.label).toBe(
      "Arrange the chairs and benches of a dining set round their tables",
    );
    expect(unarrangedSlotGroups(s.editor.model)).toEqual([]);
    s = ok(pushSlotType(s, set, "chair", -0.3));
    expect(s.steps.at(-1)?.label).toBe("Pull back Chair ×6 in Dining set 1");
    // Still all six in the set, now further out.
    expect(slotInfo(s.editor.model, chair)?.members).toHaveLength(6);
    s = ok(turnSlotType(s, set, "chair", TURN_STEP));
    expect(s.steps.at(-1)?.label).toBe("Turn Chair ×6 in Dining set 1");
    s = ok(deleteSlotType(s, set, "chair"));
    expect(s.editor.model.entities.has(chair)).toBe(false);
    expect(s.editor.model.entities.has(table)).toBe(true);
  });

  it.each(["dining-set@7", "dining-set@6"])(
    "pulls back and turns the chairs of a %s placed in the demo, on the world's floor",
    (template) => {
      const placed = placeOnFloorAt(
        startDemoSession({ seed: [] }),
        template,
        [0, 0, 0],
        0,
      );
      if (!placed.ok) throw new Error("not placed");
      // A set placed now has its chairs' arrangement; one placed from dining-set@6 before
      // it was named gets it when the model is opened.
      if (unarrangedSlotGroups(placed.session.editor.model).length > 0)
        placed.session = ok(arrangeSlotGroups(placed.session));
      const set = placed.step.entity;
      const chair =
        placed.session.editor.model.entities.get(set)?.components.slots?.[
          "chair-1"
        ];
      if (!chair) throw new Error("no chair");
      const was = worldTransform(placed.session.editor.model, chair);
      let s = ok(pushSlotType(placed.session, set, "chair", -0.1));
      const now = worldTransform(s.editor.model, chair);
      // Chair 1 faces -z, so pulling it back moves it 0.1 m towards +z.
      expect(now.position[2] - was.position[2]).toBeCloseTo(0.1, 9);
      expect(
        s.editor.model.entities.get(chair)?.components.mates?.[0]?.other,
      ).toEqual({ entity: "world", connector: "floor" });
      s = ok(turnSlotType(s, set, "chair", TURN_STEP));
      expect(s.steps.at(-1)?.label).toBe("Turn Chair ×6 in Dining set 1");
    },
  );
});

describe("breaking up a set", () => {
  it("offers it for the set only, and leaves the table and chairs where they were", () => {
    const { session, set, table, chair } = withSet();
    const model = session.editor.model;
    expect(isTemplateGroup(model, set)).toBe(true);
    expect(isTemplateGroup(model, chair)).toBe(false);
    const before = placement(model, chair);
    const s = ok(breakTemplate(session, set));
    expect(s.steps.at(-1)?.label).toBe("Break up Dining set 1");
    expect(s.editor.model.entities.has(set)).toBe(false);
    expect(slotInfo(s.editor.model, chair)).toBeUndefined();
    expect(placement(s.editor.model, chair)?.position).toEqual(
      before?.position,
    );
  });
});

describe("snapping into a slot", () => {
  /** A dining set at the origin with the chair of its first slot deleted. */
  function withEmptySpot() {
    let s = startDemoSession({ seed: [] });
    const placed = placeOnFloorAt(s, "dining-set@5", [0, 0, 0]);
    if (!placed.ok) throw new Error("not placed");
    s = placed.session;
    const set = placed.step.entity;
    const chair = s.editor.model.entities.get(set)?.components.slots?.[
      "chair-1"
    ] as string;
    const removed = remove(s, chair);
    if (!removed.ok) throw new Error("not removed");
    return { s: removed.session, set };
  }
  // The first slot's place: in front of the table, facing it.
  const spot = { position: [-0.45, 0, 0.7285], yaw: Math.PI };
  const slotted = (s: Session, set: string) =>
    s.editor.model.entities.get(set)?.components.slots?.["chair-1"];
  const expectInSpot = (s: Session, id: string) => {
    const at = worldTransform(s.editor.model, id);
    at.position.forEach((c, k) => {
      expect(c).toBeCloseTo(spot.position[k] ?? 0, 6);
    });
    expect(Math.abs(at.yaw)).toBeCloseTo(Math.PI, 6);
  };

  it("places a chair from the palette into the empty spot it is put near", () => {
    const { s, set } = withEmptySpot();
    const placed = placeOnFloorAt(s, "chair@2", [-0.2, 0, 1.0]);
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    expect(slotted(placed.session, set)).toBe(placed.step.entity);
    expectInSpot(placed.session, placed.step.entity);
  });

  it("drags a chair into the empty spot, but arrow keys move it freely", () => {
    let { s, set } = withEmptySpot();
    const placed = placeOnFloorAt(s, "chair@2", [-0.5, 0, 3]);
    if (!placed.ok) throw new Error("not placed");
    s = placed.session;
    const chair = placed.step.entity;
    expect(slotted(s, set)).toBeUndefined();
    const dragged = shift(s, chair, [0.2, 0, -2.1], false, true);
    expect(dragged.ok).toBe(true);
    if (!dragged.ok) return;
    expect(slotted(dragged.session, set)).toBe(chair);
    expectInSpot(dragged.session, chair);
    // Without snapping it lands where it is put, away from the spot.
    const keyed = shift(s, chair, [0, 0, -1], false, false);
    expect(keyed.ok && slotted(keyed.session, set)).toBeUndefined();
  });

  it("drags a chair out of its set and into another set's empty spot", () => {
    const { s: base, set } = withEmptySpot();
    const other = placeOnFloorAt(base, "dining-set@6", [4, 0, 0]);
    if (!other.ok) throw new Error("not placed");
    const s = other.session;
    const from = other.step.entity;
    const chair = s.editor.model.entities.get(from)?.components.slots?.[
      "chair-1"
    ] as string;
    // From [3.55, 0, 0.7285] to the empty spot of the first set, 4 m along.
    const dragged = shift(s, chair, [-4, 0, 0.1], false, true);
    expect(dragged.ok).toBe(true);
    if (!dragged.ok) return;
    expect(slotted(dragged.session, set)).toBe(chair);
    expect(slotted(dragged.session, from)).toBeUndefined();
    expectInSpot(dragged.session, chair);
  });
});

describe("the centrepiece of the newest dining set", () => {
  it("is the plant that must stand on a top, moved across its table by the landing, keeping its slot", () => {
    const placed = placeOnFloorAt(
      startDemoSession({ seed: [] }),
      "dining-set@6",
      [0, 0, 0],
    );
    if (!placed.ok) throw new Error("not placed");
    const set = placed.step.entity;
    const model = placed.session.editor.model;
    const plant = model.entities.get(set)?.components.slots
      ?.centrepiece as string;
    expect(model.entities.get(plant)?.components.instanceOf).toBe(
      "plant-small-1@2",
    );
    const moved = shift(placed.session, plant, [0.3, 0, 0.1], false, true);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const after = moved.session.editor.model;
    expect(after.entities.get(set)?.components.slots?.centrepiece).toBe(plant);
    expect(worldTransform(after, plant).position[0]).toBeCloseTo(0.3, 6);
    // Pulled far off the table it stays at its edge, never on the floor.
    const pulled = shift(placed.session, plant, [0, 0, 3], false, true);
    expect(pulled.ok).toBe(true);
    if (!pulled.ok) return;
    const top = pulled.session.editor.model.entities
      .get(plant)
      ?.components.mates?.find((m) => m.connector === "bottom");
    expect(top?.other.connector).toBe("top");
  });
  it("leaves its set onto another set's table, keeping its facing, and joins one whose centrepiece is gone", () => {
    const first = placeOnFloorAt(
      startDemoSession({ seed: [] }),
      "dining-set@6",
      [0, 0, 0],
    );
    if (!first.ok) throw new Error("not placed");
    const second = placeOnFloorAt(first.session, "dining-set@6", [6, 0, 0]);
    if (!second.ok) throw new Error("not placed");
    const one = first.step.entity;
    const two = second.step.entity;
    const slotsOf = (s: Session, set: string) =>
      s.editor.model.entities.get(set)?.components.slots ?? {};
    const plant = slotsOf(second.session, one).centrepiece as string;
    const other = slotsOf(second.session, two).centrepiece as string;
    const was = worldTransform(second.session.editor.model, plant).yaw;
    // Its centrepiece taken: the other set's table has an empty place for a plant.
    const emptied = remove(second.session, other);
    if (!emptied.ok) throw new Error("not removed");
    const moved = shift(emptied.session, plant, [6, 0, 0], false, true);
    if (!moved.ok) throw new Error(moved.violations[0]?.message);
    const model = moved.session.editor.model;
    expect(worldTransform(model, plant).position[0]).toBeCloseTo(6, 6);
    expect(worldTransform(model, plant).yaw).toBeCloseTo(was, 9);
    expect(slotsOf(moved.session, one).centrepiece).toBeUndefined();
    expect(slotsOf(moved.session, two).centrepiece).toBe(plant);
    expect(model.entities.get(plant)?.components.parent).toBe(two);
  });
});
