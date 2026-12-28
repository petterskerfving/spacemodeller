import { describe, expect, it } from "vitest";
import {
  applyChanges,
  type Catalog,
  type CatalogTemplate,
  createEditor,
  emptyModel,
  ParseError,
  parseCatalog,
  parseCommand,
} from "../src/index.js";

// A desk with a slot for a seat and a slot for a lamp: generic data, no domain.
const pair: CatalogTemplate = {
  id: "pair@1",
  label: "Pair",
  anchor: "desk",
  joinDistance: 1,
  slots: [
    {
      id: "desk",
      categories: ["desk"],
      fill: "desk@1",
      transform: { position: [0, 0, 0] },
    },
    {
      id: "seat",
      categories: ["seat"],
      fill: "stool@1",
      transform: { position: [0, 0, 1] },
      slotType: "seats",
    },
    {
      id: "spare",
      categories: ["seat"],
      transform: { position: [1, 0, 1] },
      slotType: "seats",
    },
  ],
};

const catalog: Catalog = {
  name: "test",
  connectorKinds: {},
  types: [
    { id: "desk@1", categories: ["desk"] },
    { id: "stool@1", categories: ["seat", "stool"] },
    { id: "box@1" },
    { id: "bench@1", categories: ["seat", "bench"] },
  ],
  templates: [pair],
};

/** A pair group with a desk and a stool in their slots, and a loose box and stool. */
function placed() {
  const editor = createEditor({ actor: "test" });
  expect(editor.install(catalog).ok).toBe(true);
  const result = editor.dispatchAction({
    label: "Place",
    commands: [
      { type: "CreateEntity", id: "g", template: "pair@1" },
      {
        type: "CreateEntity",
        id: "desk",
        instanceOf: "desk@1",
        parent: "g",
        transform: { position: [0, 0, 0] },
      },
      { type: "AddToGroup", group: "g", member: "desk", slot: "desk" },
      { type: "CreateEntity", id: "stool", instanceOf: "stool@1" },
      { type: "AddToGroup", group: "g", member: "stool", slot: "seat" },
      { type: "CreateEntity", id: "box", instanceOf: "box@1" },
      { type: "CreateEntity", id: "stool-2", instanceOf: "stool@1" },
    ],
  });
  expect(result).toMatchObject({ ok: true });
  return editor;
}

const codes = (r: { ok: boolean; violations?: readonly { code: string }[] }) =>
  r.ok ? [] : (r.violations ?? []).map((v) => v.code);

describe("installing templates", () => {
  it("makes a catalog's templates known to the model", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(catalog).ok).toBe(true);
    expect(editor.model.templates.get("pair@1")).toEqual(pair);
  });

  it("replays template-added changes", () => {
    const editor = createEditor({ actor: "test" });
    editor.install(catalog);
    const replayed = editor.log.reduce(
      (m, e) => applyChanges(m, e.changes),
      emptyModel(),
    );
    expect(replayed.templates.get("pair@1")).toEqual(pair);
  });

  it("refuses a template installed twice", () => {
    const editor = createEditor({ actor: "test" });
    editor.install(catalog);
    const again = editor.install({
      name: "again",
      connectorKinds: {},
      types: [],
      templates: [pair],
    });
    expect(codes(again)).toEqual(["template-exists"]);
  });

  it("checks slots, fills and the anchor", () => {
    const editor = createEditor({ actor: "test" });
    const bad: CatalogTemplate = {
      id: "bad@1",
      anchor: "nowhere",
      slots: [
        {
          id: "a",
          categories: ["seat"],
          fill: "desk@1",
          transform: { position: [0, 0, 0] },
        },
        { id: "a", categories: ["seat"], transform: { position: [0, 0, 0] } },
        {
          id: "b",
          categories: ["seat"],
          fill: "ghost@1",
          transform: { position: [0, 0, 0] },
        },
      ],
    };
    const result = editor.install({ ...catalog, templates: [bad] });
    expect(result.ok).toBe(false);
    const messages = result.ok ? [] : result.violations.map((v) => v.message);
    // A fill not installed (ghost@1) may come from another catalog later.
    expect(codes(result)).toEqual(Array(3).fill("invalid-template"));
    expect(messages.join("\n")).toMatch(/desk@1, which is not seat/);
    expect(messages.join("\n")).toMatch(/slot a is defined twice/);
    expect(messages.join("\n")).not.toMatch(/ghost@1/);
    expect(messages.join("\n")).toMatch(/anchor nowhere is not a slot/);
  });

  it("accepts a fill installed earlier", () => {
    const editor = createEditor({ actor: "test" });
    editor.install({ ...catalog, templates: [] });
    const later = editor.install({
      name: "later",
      connectorKinds: {},
      types: [],
      templates: [pair],
    });
    expect(later.ok).toBe(true);
  });

  it("cannot be undone", () => {
    const editor = createEditor({ actor: "test" });
    editor.install({ name: "types", connectorKinds: {}, types: catalog.types });
    editor.install({
      name: "t",
      connectorKinds: {},
      types: [],
      templates: [pair],
    });
    expect(codes(editor.undo())).toEqual(["not-undoable"]);
  });
});

describe("a group placed from a template", () => {
  it("records the template and the member in each slot", () => {
    const g = placed().model.entities.get("g")?.components;
    expect(g?.template).toBe("pair@1");
    expect(g?.slots).toEqual({ desk: "desk", seat: "stool" });
    // The seats, two slots of one slot type, form a slot group holding the stool.
    expect(g?.members).toEqual(["g.seats", "desk"]);
    expect(placed().model.entities.get("g.seats")?.components.members).toEqual([
      "stool",
    ]);
  });

  it("refuses an unknown template, or one on a part", () => {
    const editor = placed();
    expect(
      codes(
        editor.dispatch({ type: "CreateEntity", id: "x", template: "nope@1" }),
      ),
    ).toEqual(["unknown-template"]);
    expect(
      codes(
        editor.dispatch({
          type: "CreateEntity",
          id: "x",
          instanceOf: "box@1",
          template: "pair@1",
        }),
      ),
    ).toEqual(["template-on-part"]);
  });

  it("fills an empty slot with an article of an allowed category", () => {
    const editor = placed();
    expect(
      editor.dispatch({
        type: "AddToGroup",
        group: "g",
        member: "stool-2",
        slot: "spare",
      }).ok,
    ).toBe(true);
    expect(editor.model.entities.get("g")?.components.slots).toEqual({
      desk: "desk",
      seat: "stool",
      spare: "stool-2",
    });
  });

  it("refuses a filled slot, an unknown slot and the wrong category", () => {
    const editor = placed();
    const add = (member: string, slot: string) =>
      codes(editor.dispatch({ type: "AddToGroup", group: "g", member, slot }));
    expect(add("stool-2", "seat")).toEqual(["slot-filled"]);
    expect(add("stool-2", "roof")).toEqual(["unknown-slot"]);
    expect(add("box", "spare")).toEqual(["slot-category"]);
  });

  it("refuses a slot in a group without a template", () => {
    const editor = placed();
    editor.dispatch({ type: "CreateEntity", id: "plain" });
    expect(
      codes(
        editor.dispatch({
          type: "AddToGroup",
          group: "plain",
          member: "stool-2",
          slot: "seat",
        }),
      ),
    ).toEqual(["unknown-slot"]);
  });

  it("lets a member join without a slot", () => {
    const editor = placed();
    expect(
      editor.dispatch({ type: "AddToGroup", group: "g", member: "box" }).ok,
    ).toBe(true);
    const g = editor.model.entities.get("g")?.components;
    expect(g?.members).toContain("box");
    expect(g?.slots).toEqual({ desk: "desk", seat: "stool" });
  });

  it("empties the slot of a member taken out", () => {
    const editor = placed();
    editor.dispatch({ type: "RemoveFromGroup", group: "g", member: "stool" });
    expect(editor.model.entities.get("g")?.components.slots).toEqual({
      desk: "desk",
    });
  });

  it("empties the slot of a member deleted", () => {
    const editor = placed();
    editor.dispatch({ type: "DeleteEntity", entity: "stool" });
    expect(editor.model.entities.get("g")?.components.slots).toEqual({
      desk: "desk",
    });
  });

  it("undoes a slot change", () => {
    const editor = placed();
    editor.dispatch({ type: "RemoveFromGroup", group: "g", member: "stool" });
    expect(editor.undo().ok).toBe(true);
    expect(editor.model.entities.get("g")?.components.slots).toEqual({
      desk: "desk",
      seat: "stool",
    });
  });
});

describe("parsing", () => {
  it("reads templates, categories and slot commands", () => {
    const parsed = parseCatalog(JSON.parse(JSON.stringify(catalog)));
    expect(parsed).toEqual(catalog);
    expect(
      parseCommand({
        type: "AddToGroup",
        group: "g",
        member: "m",
        slot: "seat",
      }),
    ).toEqual({ type: "AddToGroup", group: "g", member: "m", slot: "seat" });
    expect(
      parseCommand({ type: "CreateEntity", id: "g", template: "pair@1" }),
    ).toEqual({ type: "CreateEntity", id: "g", template: "pair@1" });
  });

  it("says where a template is wrong", () => {
    const broken = {
      ...catalog,
      templates: [{ id: "pair@1", slots: [{ id: "a", categories: "seat" }] }],
    };
    expect(() => parseCatalog(broken)).toThrow(ParseError);
    expect(() => parseCatalog(broken)).toThrow(
      /templates\[0\]\.slots\[0\]\.categories/,
    );
  });

  it("reads whether members move alone, which must be true or false", () => {
    const held = {
      ...catalog,
      templates: [{ id: "pair@1", slots: [], membersMoveAlone: false }],
    };
    expect(parseCatalog(held).templates?.[0]?.membersMoveAlone).toBe(false);
    const wrong = {
      ...catalog,
      templates: [{ id: "pair@1", slots: [], membersMoveAlone: "no" }],
    };
    expect(() => parseCatalog(wrong)).toThrow(
      /templates\[0\]\.membersMoveAlone/,
    );
  });
});

describe("mating slots", () => {
  const lamp = {
    id: "lamp",
    categories: ["lamp"],
    on: { slot: "desk", along: 0.2, up: 0.1, yaw: 0.5 },
  };
  const withLamp: CatalogTemplate = { ...pair, slots: [...pair.slots, lamp] };

  it("installs a slot standing on another slot", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install({ ...catalog, templates: [withLamp] }).ok).toBe(true);
    expect(editor.model.templates.get("pair@1")?.slots[3]?.on).toEqual(lamp.on);
  });

  it("needs exactly one of transform and on, and another slot to stand on that stands on none", () => {
    const editor = createEditor({ actor: "test" });
    const bad: CatalogTemplate = {
      id: "bad@1",
      slots: [
        {
          id: "desk",
          categories: ["desk"],
          transform: { position: [0, 0, 0] },
        },
        { id: "neither", categories: ["lamp"] },
        {
          id: "both",
          categories: ["lamp"],
          transform: { position: [0, 0, 0] },
          on: { slot: "desk", along: 0, up: 0 },
        },
        {
          id: "ghost",
          categories: ["lamp"],
          on: { slot: "nowhere", along: 0, up: 0 },
        },
        {
          id: "self",
          categories: ["lamp"],
          on: { slot: "self", along: 0, up: 0 },
        },
        {
          id: "chain",
          categories: ["lamp"],
          on: { slot: "ghost", along: 0, up: 0 },
        },
      ],
    };
    const result = editor.install({ ...catalog, templates: [bad] });
    const messages = result.ok ? [] : result.violations.map((v) => v.message);
    expect(codes(result)).toEqual(Array(5).fill("invalid-template"));
    const text = messages.join("\n");
    expect(text).toMatch(/slot neither needs exactly one of transform and on/);
    expect(text).toMatch(/slot both needs exactly one of transform and on/);
    expect(text).toMatch(
      /slot ghost stands on nowhere, which is not another slot/,
    );
    expect(text).toMatch(/slot self stands on self, which is not another slot/);
    expect(text).toMatch(
      /slot chain stands on ghost, which stands on another slot itself/,
    );
  });

  it("parses on, with its yaw optional", () => {
    const data = { ...catalog, templates: [withLamp] };
    expect(parseCatalog(JSON.parse(JSON.stringify(data)))).toEqual(data);
    const noYaw = {
      ...catalog,
      templates: [
        {
          id: "p@1",
          slots: [
            { id: "l", categories: [], on: { slot: "d", along: 1, up: 2 } },
          ],
        },
      ],
    };
    expect(parseCatalog(noYaw).templates?.[0]?.slots[0]?.on).toEqual({
      slot: "d",
      along: 1,
      up: 2,
    });
    const wrong = {
      ...catalog,
      templates: [
        {
          id: "p@1",
          slots: [
            { id: "l", categories: [], on: { slot: "d", along: "x", up: 2 } },
          ],
        },
      ],
    };
    expect(() => parseCatalog(wrong)).toThrow(
      /templates\[0\]\.slots\[0\]\.on\.along/,
    );
  });
});

describe("adding an unknown member to a slot", () => {
  it("says only that the member does not exist", () => {
    const editor = placed();
    const result = editor.dispatch({
      type: "AddToGroup",
      group: "g",
      member: "ghost",
      slot: "spare",
    });
    expect(codes(result)).toEqual(["unknown-entity"]);
  });
});

describe("slot types and follows flags", () => {
  it("records a slot type's article, and checks it fits every slot of the type", () => {
    const editor = placed();
    const set = (article: string, slotType = "seats") =>
      editor.dispatch({
        type: "SetSlotTypeArticle",
        group: "g",
        slotType,
        article,
      });
    expect(set("bench@1").ok).toBe(true);
    expect(editor.model.entities.get("g.seats")?.components.article).toBe(
      "bench@1",
    );
    expect(codes(set("box@1"))).toEqual(["slot-category"]);
    expect(codes(set("ghost@1"))).toEqual(["unknown-type"]);
    expect(codes(set("bench@1", "roof"))).toEqual(["unknown-slot-type"]);
    // A slot without a slot type is a type of its own, named by its id.
    expect(codes(set("bench@1", "desk"))).toEqual(["slot-category"]);
    expect(set("desk@1", "desk").ok).toBe(true);
  });

  it("turns a slot's follows flag off and on", () => {
    const editor = placed();
    const follow = (slot: string, follows: boolean) =>
      editor.dispatch({ type: "SetSlotFollows", group: "g", slot, follows });
    const members = (id: string) =>
      editor.model.entities.get(id)?.components.members;
    // Off, the stool leaves the slot group for the set; an empty slot changes nothing.
    expect(follow("seat", false).ok).toBe(true);
    expect(follow("spare", false).ok).toBe(true);
    expect(members("g.seats")).toEqual([]);
    expect(members("g")).toEqual(["g.seats", "desk", "stool"]);
    expect(follow("seat", true).ok).toBe(true);
    expect(members("g.seats")).toEqual(["stool"]);
    expect(members("g")).toEqual(["g.seats", "desk"]);
    expect(codes(follow("roof", false))).toEqual(["unknown-slot"]);
  });

  it("refuses both on a group without a template", () => {
    const editor = placed();
    editor.dispatch({ type: "CreateEntity", id: "plain" });
    expect(
      codes(
        editor.dispatch({
          type: "SetSlotFollows",
          group: "plain",
          slot: "seat",
          follows: false,
        }),
      ),
    ).toEqual(["not-a-template-group"]);
    expect(
      codes(
        editor.dispatch({
          type: "SetSlotTypeArticle",
          group: "plain",
          slotType: "seats",
          article: "bench@1",
        }),
      ),
    ).toEqual(["not-a-template-group"]);
  });

  it("parses both commands and a slot's slot type", () => {
    expect(
      parseCommand({
        type: "SetSlotFollows",
        group: "g",
        slot: "seat",
        follows: false,
      }),
    ).toEqual({
      type: "SetSlotFollows",
      group: "g",
      slot: "seat",
      follows: false,
    });
    expect(
      parseCommand({
        type: "SetSlotTypeArticle",
        group: "g",
        slotType: "seats",
        article: "a@1",
      }),
    ).toEqual({
      type: "SetSlotTypeArticle",
      group: "g",
      slotType: "seats",
      article: "a@1",
    });
    expect(() =>
      parseCommand({
        type: "SetSlotFollows",
        group: "g",
        slot: "seat",
        follows: "no",
      }),
    ).toThrow(/follows/);
    expect(parseCatalog(JSON.parse(JSON.stringify(catalog)))).toEqual(catalog);
  });
});

describe("the follows flag belongs to the article in the slot", () => {
  /** The slots whose article is separated: in the set, not in its slot group. */
  const detachedOf = (editor: ReturnType<typeof placed>) => {
    const g = editor.model.entities.get("g")?.components;
    const inGroup =
      editor.model.entities.get("g.seats")?.components.members ?? [];
    return Object.entries(g?.slots ?? {})
      .filter(([slot, m]) => slot !== "desk" && !inGroup.includes(m))
      .map(([slot]) => slot);
  };

  it("is off for an article of another type joining, and on for the type's own", () => {
    const editor = placed();
    editor.dispatch({
      type: "CreateEntity",
      id: "bench",
      instanceOf: "bench@1",
    });
    editor.dispatch({
      type: "AddToGroup",
      group: "g",
      member: "bench",
      slot: "spare",
    });
    expect(detachedOf(editor)).toEqual(["spare"]);
    editor.dispatch({
      type: "SetSlotTypeArticle",
      group: "g",
      slotType: "seats",
      article: "bench@1",
    });
    editor.dispatch({ type: "DeleteEntity", entity: "bench" });
    editor.dispatch({
      type: "CreateEntity",
      id: "bench-2",
      instanceOf: "bench@1",
    });
    editor.dispatch({
      type: "AddToGroup",
      group: "g",
      member: "bench-2",
      slot: "spare",
    });
    expect(detachedOf(editor)).toEqual([]);
  });

  it("turns back on when the article leaves the slot, or is deleted", () => {
    const editor = placed();
    editor.dispatch({
      type: "SetSlotFollows",
      group: "g",
      slot: "seat",
      follows: false,
    });
    editor.dispatch({ type: "RemoveFromGroup", group: "g", member: "stool" });
    expect(detachedOf(editor)).toEqual([]);
    editor.dispatch({
      type: "AddToGroup",
      group: "g",
      member: "stool-2",
      slot: "seat",
    });
    editor.dispatch({
      type: "SetSlotFollows",
      group: "g",
      slot: "seat",
      follows: false,
    });
    editor.dispatch({ type: "DeleteEntity", entity: "stool-2" });
    expect(detachedOf(editor)).toEqual([]);
  });
});

describe("nested templates", () => {
  // A corner holding a pair, which fits its slot by the pair's categories.
  const pairs: CatalogTemplate = {
    ...pair,
    id: "pairs@1",
    categories: ["pair"],
  };
  const corner: CatalogTemplate = {
    id: "corner@1",
    slots: [
      {
        id: "pair",
        categories: ["pair"],
        fill: "pairs@1",
        transform: { position: [0, 0, 0] },
      },
      {
        id: "other",
        categories: ["pair"],
        transform: { position: [3, 0, 0] },
      },
    ],
  };
  const install = (templates: CatalogTemplate[]) => {
    const editor = createEditor({ actor: "test" });
    return {
      editor,
      result: editor.install({ ...catalog, templates: [pair, ...templates] }),
    };
  };

  it("parses a template's categories", () => {
    const parsed = parseCatalog(
      JSON.parse(JSON.stringify({ ...catalog, templates: [pairs, corner] })),
    );
    expect(parsed.templates?.[0]?.categories).toEqual(["pair"]);
    expect(() =>
      parseCatalog({
        ...catalog,
        templates: [{ ...pairs, categories: "pair" }],
      }),
    ).toThrow(ParseError);
  });

  it("installs a slot filled by a template its categories fit", () => {
    const { editor, result } = install([pairs, corner]);
    expect(result.ok).toBe(true);
    expect(editor.model.templates.get("pairs@1")?.categories).toEqual(["pair"]);
  });

  it("refuses a nested template that does not fit, stands on a slot, or holds itself", () => {
    const misfit: CatalogTemplate = {
      id: "a@1",
      slots: [
        {
          id: "pair",
          categories: ["desk"],
          fill: "pairs@1",
          transform: { position: [0, 0, 0] },
        },
      ],
    };
    const onTop: CatalogTemplate = {
      id: "b@1",
      slots: [
        {
          id: "desk",
          categories: ["desk"],
          fill: "desk@1",
          transform: { position: [0, 0, 0] },
        },
        {
          id: "pair",
          categories: ["pair"],
          fill: "pairs@1",
          on: { slot: "desk", along: 0, up: 0 },
        },
      ],
    };
    // c holds d, which holds c.
    const c: CatalogTemplate = {
      id: "c@1",
      categories: ["pair"],
      slots: [
        {
          id: "x",
          categories: ["pair"],
          fill: "d@1",
          transform: { position: [0, 0, 0] },
        },
      ],
    };
    const d: CatalogTemplate = {
      ...c,
      id: "d@1",
      slots: [{ ...c.slots[0], fill: "c@1" } as never],
    };
    for (const bad of [[misfit], [onTop], [c, d]]) {
      const { result } = install([pairs, ...bad]);
      expect(result.ok, bad[0]?.id).toBe(false);
      expect(codes(result)).toContain("invalid-template");
    }
  });

  it("takes a placed set into a slot by its template's categories", () => {
    const { editor } = install([pairs, corner]);
    const result = editor.dispatchAction({
      label: "Place",
      commands: [
        {
          type: "CreateEntity",
          id: "outer",
          template: "corner@1",
          transform: { position: [0, 0, 0] },
        },
        {
          type: "CreateEntity",
          id: "inner",
          template: "pairs@1",
          parent: "outer",
          transform: { position: [0, 0, 0] },
        },
        { type: "AddToGroup", group: "outer", member: "inner", slot: "pair" },
        {
          type: "CreateEntity",
          id: "plain",
          template: "pair@1",
          transform: { position: [5, 0, 0] },
        },
      ],
    });
    expect(result.ok).toBe(true);
    expect(editor.model.entities.get("outer")?.components.slots).toEqual({
      pair: "inner",
    });
    // A set of a template without the slot's categories does not fit.
    expect(
      codes(
        editor.dispatch({
          type: "AddToGroup",
          group: "outer",
          member: "plain",
          slot: "other",
        }),
      ),
    ).toEqual(["slot-category"]);
  });
});

describe("slot groups", () => {
  const c = (editor: ReturnType<typeof placed>, id: string) =>
    editor.model.entities.get(id)?.components;

  it("forms one for each slot type of two or more slots, at the set's origin", () => {
    const editor = placed();
    expect(c(editor, "g.seats")).toEqual({
      label: "seats",
      parent: "g",
      transform: { position: [0, 0, 0], yaw: 0 },
      members: ["stool"],
      slotType: "seats",
      article: "stool@1",
    });
    // The desk, alone in its slot type, gets none.
    expect(editor.model.entities.has("g.desk")).toBe(false);
  });

  it("makes a following article the slot group's child, a separated one the set's", () => {
    const editor = placed();
    const at = { position: [0, 0, 1] as const };
    editor.dispatch({
      type: "SetParent",
      entity: "stool",
      parent: "g",
      transform: { position: [0, 0, 1] },
    });
    expect(c(editor, "stool")?.parent).toBe("g.seats");
    expect(c(editor, "stool")?.transform).toEqual(at);
    editor.dispatch({
      type: "SetSlotFollows",
      group: "g",
      slot: "seat",
      follows: false,
    });
    expect(c(editor, "stool")?.parent).toBe("g");
    editor.dispatch({
      type: "SetSlotFollows",
      group: "g",
      slot: "seat",
      follows: true,
    });
    expect(c(editor, "stool")?.parent).toBe("g.seats");
    editor.dispatch({ type: "RemoveFromGroup", group: "g", member: "stool" });
    expect(c(editor, "stool")?.parent).toBe("g");
    expect(c(editor, "g.seats")?.members).toEqual([]);
  });

  it("puts an article of the slot type's article in it, and any other in the set", () => {
    const editor = placed();
    editor.dispatch({
      type: "CreateEntity",
      id: "bench",
      instanceOf: "bench@1",
    });
    editor.dispatch({
      type: "AddToGroup",
      group: "g",
      member: "bench",
      slot: "spare",
    });
    editor.dispatch({
      type: "AddToGroup",
      group: "g",
      member: "stool-2",
    });
    expect(c(editor, "g.seats")?.members).toEqual(["stool"]);
    expect(c(editor, "g")?.members).toEqual([
      "g.seats",
      "desk",
      "bench",
      "stool-2",
    ]);
  });

  it("refuses commands naming a slot group itself", () => {
    const editor = placed();
    const refusal = (command: Parameters<typeof editor.dispatch>[0]) =>
      codes(editor.dispatch(command));
    expect(
      refusal({ type: "AddToGroup", group: "g.seats", member: "stool-2" }),
    ).toEqual(["slot-group"]);
    expect(
      refusal({ type: "AddToGroup", group: "g", member: "g.seats" }),
    ).toEqual(["slot-group"]);
    expect(
      refusal({ type: "RemoveFromGroup", group: "g.seats", member: "stool" }),
    ).toEqual(["slot-group"]);
    expect(refusal({ type: "DeleteEntity", entity: "g.seats" })).toEqual([
      "slot-group",
    ]);
    expect(
      refusal({
        type: "MoveEntity",
        entity: "g.seats",
        transform: { position: [1, 0, 0] },
      }),
    ).toEqual(["slot-group"]);
    expect(
      refusal({
        type: "SetParent",
        entity: "box",
        parent: "g.seats",
        transform: { position: [0, 0, 0] },
      }),
    ).toEqual(["slot-group"]);
    expect(
      refusal({
        type: "CreateEntity",
        id: "x",
        instanceOf: "box@1",
        parent: "g.seats",
        transform: { position: [0, 0, 0] },
      }),
    ).toEqual(["slot-group"]);
  });

  it("goes with its set, and comes back with it on undo", () => {
    const editor = placed();
    editor.dispatch({ type: "DeleteEntity", entity: "stool" });
    expect(editor.dispatch({ type: "DeleteEntity", entity: "g" }).ok).toBe(
      true,
    );
    expect(editor.model.entities.has("g.seats")).toBe(false);
    expect(editor.undo().ok).toBe(true);
    expect(c(editor, "g.seats")?.parent).toBe("g");
  });

  it("records nothing for a lone slot type's article", () => {
    const editor = placed();
    const before = editor.model;
    expect(
      editor.dispatch({
        type: "SetSlotTypeArticle",
        group: "g",
        slotType: "desk",
        article: "desk@1",
      }).ok,
    ).toBe(true);
    expect(c(editor, "g")).toEqual(before.entities.get("g")?.components);
  });

  it("replays a log from before slot groups into the new shape", () => {
    // The commands a client sent before: a set, chairs joining slots, one exchanged.
    const editor = placed();
    editor.dispatch({
      type: "CreateEntity",
      id: "bench",
      instanceOf: "bench@1",
    });
    editor.dispatch({
      type: "AddToGroup",
      group: "g",
      member: "bench",
      slot: "spare",
    });
    editor.dispatch({
      type: "SetSlotFollows",
      group: "g",
      slot: "spare",
      follows: false,
    });
    expect(c(editor, "g.seats")?.members).toEqual(["stool"]);
    expect(c(editor, "g")?.members).toContain("bench");
    expect(c(editor, "g")?.slots).toEqual({
      desk: "desk",
      seat: "stool",
      spare: "bench",
    });
  });
});
