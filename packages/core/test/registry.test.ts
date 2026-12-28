// The one registry (see "Ninth slice, the one registry" under "Rows are entities" in the
// spec): a model carries its editor's behaviours, a client may add hooks the core does
// not call, and a placed set carries the `set` behaviour.

import { describe, expect, it } from "vitest";
import {
  type Behaviour,
  behavioursGiven,
  behavioursOn,
  type Catalog,
  createEditor,
  rowMember,
  set,
} from "../src/index.js";

const catalog: Catalog = {
  name: "test",
  connectorKinds: {},
  types: [{ id: "desk@1", categories: ["desk"] }],
  templates: [
    {
      id: "solo@1",
      label: "Solo",
      anchor: "desk",
      joinDistance: 1,
      slots: [
        {
          id: "desk",
          categories: ["desk"],
          fill: "desk@1",
          transform: { position: [0, 0, 0] },
        },
      ],
    },
  ],
};

function placed() {
  const editor = createEditor({ actor: "test" });
  expect(editor.install(catalog).ok).toBe(true);
  expect(
    editor.dispatchAction({
      label: "Place",
      commands: [
        { type: "CreateEntity", id: "g", template: "solo@1" },
        { type: "CreateEntity", id: "d", instanceOf: "desk@1" },
        { type: "AddToGroup", group: "g", member: "d", slot: "desk" },
      ],
    }).ok,
  ).toBe(true);
  return editor;
}

const types = (editor: ReturnType<typeof placed>, id: string) =>
  behavioursOn(editor.model, id).map((a) => a.behaviour.type);

describe("the one registry", () => {
  it("gives a group placed from a template the set behaviour, and its desk none", () => {
    const editor = placed();
    expect(types(editor, "g")).toEqual(["set"]);
    expect(types(editor, "d")).toEqual([]);
  });

  it("finds none where the model carries no registry", () => {
    const { behaviours: _, ...model } = placed().model;
    expect(behavioursOn(model, "g")).toEqual([]);
  });

  it("says what gives an entity each behaviour, once with every source", () => {
    const editor = createEditor({ actor: "test" });
    const { types: _, ...rest } = catalog;
    expect(
      editor.install({
        ...rest,
        types: [
          {
            id: "desk@1",
            categories: ["desk"],
            behaviours: [{ type: "no-overlap" }],
          },
        ],
      }).ok,
    ).toBe(true);
    const attach = (behaviour: { type: string; margin?: number }) =>
      editor.dispatch({ type: "AttachBehaviour", entity: "d", behaviour }).ok;
    expect(
      editor.dispatch({ type: "CreateEntity", id: "d", instanceOf: "desk@1" })
        .ok,
    ).toBe(true);
    expect(attach({ type: "no-overlap" })).toBe(true);
    const given = () =>
      behavioursOn(editor.model, "d").map((a) => ({
        type: a.behaviour.type,
        params: a.params,
        sources: a.sources,
      }));
    const ofType = { kind: "type", name: "desk@1" };
    expect(given()).toEqual([
      {
        type: "no-overlap",
        params: { margin: 0 },
        sources: [ofType, { kind: "own" }],
      },
    ]);
    // Configured apart from its type's, it is another behaviour, with its own source.
    expect(attach({ type: "no-overlap", margin: 0.1 })).toBe(true);
    expect(given()).toEqual([
      { type: "no-overlap", params: { margin: 0 }, sources: [ofType] },
      {
        type: "no-overlap",
        params: { margin: 0.1 },
        sources: [{ kind: "own" }],
      },
    ]);
  });

  it("gives what it knows, and why not the rest, where a behaviour is unknown", () => {
    const { model } = placed();
    const g = model.entities.get("g");
    const d = model.entities.get("d");
    if (!g || !d) throw new Error("not placed");
    const entities = new Map(model.entities)
      .set("g", {
        ...g,
        components: { ...g.components, behaviours: [{ type: "from-later" }] },
      })
      .set("d", {
        ...d,
        components: {
          ...d.components,
          slotType: "desk",
          arrangement: "later-arrangement",
        },
      });
    const newer = { ...model, entities };
    // What runs behaviours gets none, as commands on it are refused.
    expect(behavioursOn(newer, "g")).toEqual([]);
    const ofSet = behavioursGiven(newer, "g");
    expect(ofSet.behaviours.map((a) => a.behaviour.type)).toEqual(["set"]);
    expect(ofSet.problems.map((p) => p.code)).toEqual(["unknown-behaviour"]);
    expect(behavioursGiven(newer, "d").problems.map((p) => p.code)).toEqual([
      "unknown-arrangement",
    ]);
    expect(behavioursGiven(model, "g").problems).toEqual([]);
  });

  it("adds hooks the core does not call to a behaviour it knows, seen by its models and forks", () => {
    const editor = placed();
    const fork = editor.fork();
    const hint = { says: "a set" };
    editor.register([{ ...set, hint } as Behaviour]);
    for (const e of [editor, fork]) {
      const [own] = behavioursOn(e.model, "g");
      expect((own?.behaviour as { hint?: unknown } | undefined)?.hint).toBe(
        hint,
      );
    }
  });

  it("adds a behaviour it does not know", () => {
    const editor = placed();
    const mark: Behaviour = {
      type: "test-mark",
      parse: () => ({ ok: true, params: {} }),
    };
    editor.register([mark]);
    expect(
      editor.dispatch({
        type: "AttachBehaviour",
        entity: "d",
        behaviour: { type: "test-mark" },
      }).ok,
    ).toBe(true);
    expect(types(editor, "d")).toEqual(["test-mark"]);
  });

  it("refuses a behaviour it knows registered again with another core hook", () => {
    const editor = placed();
    expect(() =>
      editor.register([{ ...rowMember, react: () => [] } as Behaviour]),
    ).toThrow("Behaviour row-member is registered again with another react");
    expect(() =>
      editor.register([{ ...set, validate: () => [] } as Behaviour]),
    ).toThrow("Behaviour set is registered again with another validate");
  });
});
