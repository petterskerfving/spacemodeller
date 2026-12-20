// The one registry (see "Ninth slice, the one registry" under "Rows are entities" in the
// spec): the landing runs the intent hooks of whatever behaviours a thing carries, as
// registered, and keeps no list of its own.

import {
  type Behaviour,
  behavioursOn,
  type Catalog,
  createEditor,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type LandingRules,
  registerIntents,
  type Session,
  startSession,
  transform,
} from "../src/index.js";

const catalog: Catalog = {
  name: "intents",
  connectorKinds: {
    back: { matesWith: [] },
    side: { matesWith: ["side"] },
  },
  types: [
    { id: "box@1", label: "Box" },
    {
      id: "section@1",
      connectors: [
        { name: "back", kind: "back", frame: { position: [0, 0, 0] } },
        { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.3, 0, 0] } },
      ],
      row: { type: "test-row@1", back: "back", left: "left", right: "right" },
    },
  ],
  rowTypes: [
    {
      id: "test-row@1",
      label: "Test row",
      behaviours: [{ type: "row-group" }],
      members: [{ type: "row-member" }],
    },
  ],
};

function boxed(): Session {
  return startSession(
    catalog,
    [
      {
        type: "CreateEntity",
        id: "b",
        instanceOf: "box@1",
        transform: { position: [0, 0, 0] },
      },
    ],
    { actor: "test" },
  );
}

/** Refuses every move of what carries it: a behaviour of its own, defined here. */
const stays: LandingRules = {
  landings: (_model, _entity, _by, found) => [...found],
  leave: () => ({ ok: true, commands: [] }),
  refusal: (_model, entity) => ({
    code: "test-stays",
    message: `${entity} stays where it is`,
    entity,
  }),
};

describe("the one registry", () => {
  it("runs the landing hook of a behaviour registered by whoever defines it", () => {
    const s = boxed();
    expect(transform(s, "b", { by: [1, 0, 0] }).ok).toBe(true);
    const stay: Behaviour = {
      type: "test-stays",
      parse: () => ({ ok: true, params: {} }),
      landing: stays,
    };
    s.editor.register([stay]);
    expect(
      s.editor.dispatch({
        type: "AttachBehaviour",
        entity: "b",
        behaviour: { type: "test-stays" },
      }).ok,
    ).toBe(true);
    const moved = transform(s, "b", { by: [1, 0, 0] });
    expect(moved.ok).toBe(false);
    if (!moved.ok)
      expect(moved.violations.map((v) => v.code)).toEqual(["test-stays"]);
  });

  it("gives the row behaviours their landing hooks on an editor a session is given", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(catalog).ok).toBe(true);
    expect(
      editor.dispatch({
        type: "CreateEntity",
        id: "k",
        instanceOf: "section@1",
        transform: { position: [0, 0, 0] },
      }).ok,
    ).toBe(true);
    const hooked = () =>
      behavioursOn(editor.model, "k").filter((a) => a.behaviour.landing);
    expect(hooked()).toEqual([]);
    startSession(catalog, [], { actor: "test", editor });
    expect(hooked().map((a) => a.behaviour.type)).toEqual(["row-member"]);
  });

  it("registers the same hooks again without complaint", () => {
    const s = boxed();
    expect(() => registerIntents(registerIntents(s.editor))).not.toThrow();
  });
});
