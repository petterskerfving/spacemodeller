import { describe, expect, it } from "vitest";
import {
  type Behaviour,
  type Catalog,
  type CatalogTemplate,
  type Command,
  createEditor,
  type Editor,
  moveMembers,
  parseCatalog,
  parseCommand,
  worldTransform,
} from "../src/index.js";

// A slot group's arrangement (see "Moving a whole slot type" in the spec): a board stands
// in for a floor, and a pair of stools in one slot type stands on it, each by its mate.
// Generic data; no domain package.
const surface = { direction: [1, 0, 0], up: [0, 0, 1] } as const;
const pair = (slotTypes?: CatalogTemplate["slotTypes"]): CatalogTemplate => ({
  id: slotTypes ? "arranged@1" : "pair@1",
  slots: [
    {
      id: "a",
      categories: ["seat"],
      fill: "stool@1",
      slotType: "seats",
      transform: { position: [0, 0, 1], yaw: Math.PI },
    },
    {
      id: "b",
      categories: ["seat"],
      fill: "stool@1",
      slotType: "seats",
      transform: { position: [0, 0, -1] },
    },
  ],
  ...(slotTypes ? { slotTypes } : {}),
});
const catalog: Catalog = {
  name: "arrangements",
  connectorKinds: {
    floor: { matesWith: ["foot"] },
    foot: { matesWith: ["floor"] },
  },
  types: [
    {
      id: "board@1",
      connectors: [
        {
          name: "floor",
          kind: "floor",
          frame: { position: [0, 0, 0] },
          surface,
        },
      ],
    },
    {
      id: "stool@1",
      categories: ["seat"],
      connectors: [
        { name: "bottom", kind: "foot", frame: { position: [0, 0, 0] } },
      ],
    },
  ],
  templates: [pair(), pair({ seats: { arrangement: "outward" } })],
};

/** Each article moves forward along its own facing and turns where it stands. */
const outward: Behaviour<Record<string, never>> = {
  type: "outward",
  parse: () => ({ ok: true, params: {} }),
  moved: (entity, model, _params, ask) =>
    moveMembers(model, entity.id, (world) => ({
      position: [
        world.position[0] + (ask.forward ?? 0) * Math.sin(world.yaw),
        world.position[1],
        world.position[2] + (ask.forward ?? 0) * Math.cos(world.yaw),
      ],
      yaw: world.yaw + (ask.turn ?? 0),
    })),
};

function send(editor: Editor, command: Command) {
  const result = editor.dispatch(command);
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
}

/** A set of `template` at (2, 0, 3) on the board, each stool mated with it. */
function withSet(template: string, known = true): Editor {
  const editor = createEditor({
    actor: "test",
    modules: known
      ? [{ name: "arranging", components: {}, behaviours: [outward] }]
      : [],
  });
  send(editor, { type: "InstallCatalog", catalog });
  send(editor, {
    type: "CreateEntity",
    id: "board",
    instanceOf: "board@1",
    transform: { position: [0, 0, 0] },
  });
  send(editor, {
    type: "CreateEntity",
    id: "set",
    template,
    transform: { position: [2, 0, 3] },
  });
  for (const [slot, z, yaw] of [
    ["a", 1, Math.PI],
    ["b", -1, 0],
  ] as const) {
    send(editor, {
      type: "CreateEntity",
      id: slot,
      instanceOf: "stool@1",
      parent: "set",
      transform: { position: [0, 0, z], yaw },
    });
    send(editor, { type: "AddToGroup", group: "set", member: slot, slot });
    send(editor, {
      type: "Connect",
      from: { entity: slot, connector: "bottom" },
      to: { entity: "board", connector: "floor" },
      along: 2,
      up: 3 + z,
      ...(yaw ? { yaw } : {}),
    });
  }
  return editor;
}

const mateOf = (editor: Editor, id: string) =>
  editor.model.entities.get(id)?.components.mates?.[0];

describe("a template's slot types", () => {
  it("are read from catalog data, and must be slot types of the template", () => {
    const read = parseCatalog({
      ...catalog,
      templates: [pair({ seats: { arrangement: "outward" } })],
    });
    expect(read.templates?.[0]?.slotTypes).toEqual({
      seats: { arrangement: "outward" },
    });
    expect(() =>
      parseCatalog({
        ...catalog,
        templates: [{ ...pair(), slotTypes: { seats: { speed: 1 } } }],
      }),
    ).toThrow(/unknown field speed/);
    const editor = createEditor({ actor: "test" });
    const result = editor.dispatch({
      type: "InstallCatalog",
      catalog: { ...catalog, templates: [pair({ chairs: {} })] },
    });
    expect(result.ok || result.violations[0]?.message).toMatch(
      /slot type chairs is not one of its slot types/,
    );
  });

  it("give a slot group its arrangement when the set is placed", () => {
    const editor = withSet("arranged@1");
    expect(editor.model.entities.get("set.seats")?.components.arrangement).toBe(
      "outward",
    );
    expect(
      withSet("pair@1").model.entities.get("set.seats")?.components.arrangement,
    ).toBeUndefined();
  });
});

describe("SetArrangement", () => {
  it("sets and takes away a slot group's arrangement, and nothing else's", () => {
    const editor = withSet("pair@1");
    send(
      editor,
      parseCommand({
        type: "SetArrangement",
        group: "set.seats",
        arrangement: "outward",
      }),
    );
    const group = () => editor.model.entities.get("set.seats")?.components;
    expect(group()?.arrangement).toBe("outward");
    send(editor, { type: "SetArrangement", group: "set.seats" });
    expect(group()?.arrangement).toBeUndefined();
    const result = editor.dispatch({
      type: "SetArrangement",
      group: "set",
      arrangement: "outward",
    });
    expect(result.ok || result.violations[0]?.code).toBe("not-a-slot-group");
  });
});

describe("moving a slot group", () => {
  it("moves each article as its arrangement says, with its floor mate", () => {
    const editor = withSet("arranged@1");
    const said = editor.movedBy("set.seats", { by: [0, 0, 0], forward: 0.25 });
    if (!said || "refuse" in said) throw new Error("not moved");
    for (const command of said) send(editor, command);
    // a faces -z from z = 4, so forward takes it to 3.75; b the other way, to 2.25.
    expect(worldTransform(editor.model, "a").position[2]).toBeCloseTo(3.75, 9);
    expect(worldTransform(editor.model, "b").position[2]).toBeCloseTo(2.25, 9);
    expect(mateOf(editor, "a")?.up).toBeCloseTo(3.75, 9);
    expect(mateOf(editor, "b")?.up).toBeCloseTo(2.25, 9);
  });

  it("is rigid where the template names no arrangement: turned about the set, no forward", () => {
    const editor = withSet("pair@1");
    const forward = editor.movedBy("set.seats", { by: [0, 0, 0], forward: 1 });
    expect(forward && "refuse" in forward && forward.refuse[0]?.code).toBe(
      "no-forward",
    );
    const said = editor.movedBy("set.seats", {
      by: [0.5, 0, 0],
      turn: Math.PI / 2,
    });
    if (!said || "refuse" in said) throw new Error("not moved");
    for (const command of said) send(editor, command);
    // a, 1 m along +z of the set, goes round a quarter to 1 m along +x, then 0.5 m on.
    const a = worldTransform(editor.model, "a");
    expect(a.position[0]).toBeCloseTo(3.5, 9);
    expect(a.position[2]).toBeCloseTo(3, 9);
    expect(a.yaw).toBeCloseTo(-Math.PI / 2, 9);
    expect(mateOf(editor, "a")?.along).toBeCloseTo(3.5, 9);
    expect(mateOf(editor, "a")?.yaw).toBeCloseTo(-Math.PI / 2, 9);
  });

  it("is refused where the editor does not know the arrangement", () => {
    const editor = withSet("arranged@1", false);
    const said = editor.movedBy("set.seats", { by: [0, 0, 0], forward: 1 });
    expect(said && "refuse" in said && said.refuse[0]?.code).toBe(
      "unknown-arrangement",
    );
    // Other commands on the slot group's articles still go.
    send(editor, { type: "SetArrangement", group: "set.seats" });
  });
});
