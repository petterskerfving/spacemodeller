// Row types and row entities (see "Rows are entities" in the spec, the first slice):
// catalogs define row types, a part type names the one it forms, a row is a group naming
// its row type, its parts carry the row type's member behaviours, and a part hands the
// events that concern its row up to it, whose behaviours answer.

import { describe, expect, it } from "vitest";
import {
  type Behaviour,
  builtInBehaviours,
  type Catalog,
  type Command,
  createEditor,
  type Editor,
  GENERIC_ROW_TYPE,
  parseCatalog,
  rowTypeIn,
  rowTypeOf,
  typeRowOf,
} from "../src/index.js";

const sides = [
  { name: "back", kind: "back", frame: { position: [0, 0, -0.3] } },
  { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
  { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
];

const catalog: Catalog = parseCatalog({
  name: "rows",
  connectorKinds: {
    back: { matesWith: [] },
    side: { matesWith: ["side"] },
  },
  rowTypes: [
    {
      id: "test/row@1",
      label: "Test row",
      behaviours: [{ type: "test/row" }],
      members: [{ type: "test/member" }],
    },
  ],
  types: [
    {
      id: "section@1",
      connectors: sides,
      row: { type: "test/row@1", back: "back", left: "left", right: "right" },
    },
    {
      // Published before row types: it lines up by `run`.
      id: "old-section@1",
      connectors: sides,
      run: { back: "back", left: "left", right: "right" },
    },
  ],
});

/** What the test row's behaviour heard from its members, as [command, member, row]. */
let heard: [string, string, string][] = [];

/**
 * A member hands up every command but a label's; a row refuses when asked to. A row
 * labelled "goes when empty" is deleted when its last part leaves it.
 */
const member: Behaviour = {
  type: "test/member",
  parse: () => ({ ok: true, params: {} }),
  handsUp: (command) => command.type !== "SetSelectsFirst",
  react: (command, entity, model, _params, before) => {
    const left = before.entities.get(entity.id)?.components.parent;
    if (command.type !== "SetParent" || left === undefined) return [];
    if (left === entity.components.parent) return [];
    const row = model.entities.get(left);
    if (row?.components.label !== "goes when empty") return [];
    const empty = ![...model.entities.values()].some(
      (e) => e.components.parent === left,
    );
    return empty ? [{ type: "DeleteEntity", entity: left }] : [];
  },
};

const rowBehaviour: Behaviour = {
  type: "test/row",
  parse: () => ({ ok: true, params: {} }),
  member: (command, part, group, model) => {
    heard.push([command.type, part.id, group.id]);
    if (model.entities.get(group.id)?.components.label === "refusing")
      return {
        refuse: [
          { code: "row-refuses", message: "The row refuses", entity: part.id },
        ],
      };
    return group.components.selectsFirst
      ? []
      : [{ type: "SetSelectsFirst", entity: group.id, selectsFirst: true }];
  },
};

function editor(): Editor {
  heard = [];
  const e = createEditor({
    actor: "test",
    behaviours: [...builtInBehaviours, member, rowBehaviour],
  });
  ok(e, { type: "InstallCatalog", catalog });
  return e;
}

function ok(e: Editor, command: Command) {
  const result = e.dispatch(command);
  if (!result.ok) throw new Error(JSON.stringify(result.violations));
}

function codes(e: Editor, command: Command): string[] {
  const result = e.dispatch(command);
  return result.ok ? [] : result.violations.map((v) => v.code);
}

/** A row `row` of row type `rowType` holding sections `ids`. */
function rowWith(
  e: Editor,
  row: string,
  ids: string[],
  rowType = "test/row@1",
) {
  ok(e, {
    type: "CreateEntity",
    id: row,
    rowType,
    transform: { position: [0, 0, 0] },
  });
  // Side by side, 0.6 m apart, so their sides meet.
  for (const [i, id] of ids.entries())
    ok(e, {
      type: "CreateEntity",
      id,
      instanceOf: "section@1",
      parent: row,
      transform: { position: [0.6 * i, 0, 0] },
    });
}

describe("row types", () => {
  it("are installed from a catalog, and a part type names the one it forms", () => {
    const e = editor();
    const model = e.model;
    expect(model.rowTypes?.get("test/row@1")?.label).toBe("Test row");
    const section = model.types.get("section@1");
    if (!section) throw new Error("no section");
    expect(rowTypeOf(section)).toBe("test/row@1");
    // Until rows are built on row entities, such a part lines up as a run does.
    expect(typeRowOf(section)).toEqual({
      back: "back",
      left: "left",
      right: "right",
    });
  });

  it("give a type that lines up by run the generic row type, which the core knows", () => {
    const e = editor();
    const old = e.model.types.get("old-section@1");
    if (!old) throw new Error("no old section");
    expect(rowTypeOf(old)).toBe(GENERIC_ROW_TYPE);
    expect(rowTypeIn(e.model, GENERIC_ROW_TYPE)?.id).toBe("row@1");
    ok(e, { type: "CreateEntity", id: "r", rowType: GENERIC_ROW_TYPE });
    expect(e.model.entities.get("r")?.components.rowType).toBe("row@1");
  });

  it("are refused when defined twice, or named but not there", () => {
    const e = editor();
    expect(
      codes(e, {
        type: "InstallCatalog",
        catalog: { ...catalog, name: "again", types: [] },
      }),
    ).toEqual(["row-type-exists"]);
    expect(
      codes(e, {
        type: "InstallCatalog",
        catalog: {
          name: "other",
          connectorKinds: {},
          types: [
            {
              id: "lost@1",
              connectors: catalog.types[0]?.connectors ?? [],
              row: {
                type: "nowhere@1",
                back: "back",
                left: "left",
                right: "right",
              },
            },
          ],
        },
      }),
    ).toEqual(["unknown-row-type"]);
    expect(
      codes(e, {
        type: "InstallCatalog",
        catalog: {
          name: "both",
          connectorKinds: {},
          types: [
            {
              id: "both@1",
              connectors: catalog.types[0]?.connectors ?? [],
              row: {
                type: "test/row@1",
                back: "back",
                left: "left",
                right: "right",
              },
              run: { back: "back", left: "left", right: "right" },
            },
          ],
        },
      }),
    ).toEqual(["invalid-run"]);
  });

  it("are read from JSON, and their fields checked", () => {
    expect(() =>
      parseCatalog({
        name: "x",
        connectorKinds: {},
        types: [],
        rowTypes: [{ id: "a@1", colour: "red" }],
      }),
    ).toThrow(/colour/);
    expect(() =>
      parseCatalog({
        name: "x",
        connectorKinds: {},
        types: [],
        rowTypes: [{ id: "unversioned" }],
      }),
    ).toThrow(/versioned/);
  });
});

describe("a row", () => {
  it("is a group naming its row type, its parts' parent", () => {
    const e = editor();
    rowWith(e, "r", ["a", "b"]);
    expect(e.model.entities.get("r")?.components.rowType).toBe("test/row@1");
    expect(e.model.entities.get("a")?.components.parent).toBe("r");
    expect(e.model.entities.get("r")?.components.instanceOf).toBeUndefined();
  });

  it("is refused with an unknown row type, or as a part or a set at once", () => {
    const e = editor();
    expect(
      codes(e, { type: "CreateEntity", id: "r", rowType: "nowhere@1" }),
    ).toEqual(["unknown-row-type"]);
    expect(
      codes(e, {
        type: "CreateEntity",
        id: "r",
        rowType: "test/row@1",
        instanceOf: "section@1",
      }),
    ).toEqual(["row-on-part"]);
  });
});

describe("a part hands its events up to its row", () => {
  it("reaches the row's behaviours, which answer in the same step", () => {
    const e = editor();
    rowWith(e, "r", ["a", "b"]);
    heard = [];
    const before = e.log.length;
    ok(e, {
      type: "Connect",
      from: { entity: "a", connector: "right" },
      to: { entity: "b", connector: "left" },
    });
    // Both parts the Connect is about hand it up; the row heard it from each.
    expect(heard).toEqual([
      ["Connect", "a", "r"],
      ["Connect", "b", "r"],
    ]);
    // The row's answer is part of the same step.
    expect(e.log.length).toBe(before + 1);
    expect(e.model.entities.get("r")?.components.selectsFirst).toBe(true);
  });

  it("only where the member's behaviour says the command concerns the row", () => {
    const e = editor();
    rowWith(e, "r", ["a"]);
    heard = [];
    ok(e, { type: "SetSelectsFirst", entity: "a", selectsFirst: true });
    expect(heard).toEqual([]);
  });

  it("reaches the row a part joins and the row it leaves", () => {
    const e = editor();
    rowWith(e, "r", ["a"]);
    rowWith(e, "s", []);
    ok(e, { type: "CreateEntity", id: "c", instanceOf: "section@1" });
    heard = [];
    // Not in a row, it carries no member behaviour until it joins one.
    ok(e, {
      type: "SetParent",
      entity: "c",
      parent: "r",
      transform: { position: [0, 0, 0] },
    });
    expect(heard).toEqual([["SetParent", "c", "r"]]);
    heard = [];
    ok(e, {
      type: "SetParent",
      entity: "c",
      parent: "s",
      transform: { position: [0, 0, 0] },
    });
    expect(heard).toEqual([
      ["SetParent", "c", "r"],
      ["SetParent", "c", "s"],
    ]);
  });

  it("does not reach a row gone by the time it would answer", () => {
    const e = editor();
    ok(e, {
      type: "CreateEntity",
      id: "r",
      rowType: "test/row@1",
      label: "goes when empty",
      transform: { position: [0, 0, 0] },
    });
    rowWith(e, "s", []);
    ok(e, {
      type: "CreateEntity",
      id: "a",
      instanceOf: "section@1",
      parent: "r",
      transform: { position: [0, 0, 0] },
    });
    heard = [];
    // Its last part leaving deletes the row; only the row it joins answers.
    ok(e, {
      type: "SetParent",
      entity: "a",
      parent: "s",
      transform: { position: [0, 0, 0] },
    });
    expect(e.model.entities.has("r")).toBe(false);
    expect(heard).toEqual([["SetParent", "a", "s"]]);
    expect(e.model.entities.get("s")?.components.selectsFirst).toBe(true);
  });

  it("is not handed up by a part outside any row", () => {
    const e = editor();
    ok(e, { type: "CreateEntity", id: "lone", instanceOf: "section@1" });
    ok(e, { type: "CreateEntity", id: "other", instanceOf: "section@1" });
    ok(e, {
      type: "Connect",
      from: { entity: "lone", connector: "right" },
      to: { entity: "other", connector: "left" },
    });
    expect(heard).toEqual([]);
  });

  it("lets the row refuse the command, and nothing changes", () => {
    const e = editor();
    ok(e, {
      type: "CreateEntity",
      id: "r",
      rowType: "test/row@1",
      label: "refusing",
    });
    expect(
      codes(e, {
        type: "CreateEntity",
        id: "a",
        instanceOf: "section@1",
        parent: "r",
        transform: { position: [0, 0, 0] },
      }),
    ).toEqual(["row-refuses"]);
    expect(e.model.entities.has("a")).toBe(false);
  });
});
