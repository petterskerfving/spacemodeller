import { describe, expect, it } from "vitest";
import {
  type Catalog,
  connectorsOf,
  createEditor,
  type DomainModule,
  derivedConnectors,
  type EntityId,
  worldTransform,
} from "../src/index.js";
import { solve } from "../src/placement.js";

// Placement is solved once per model, and a module's connectors are derived once per
// model and entity (see "Placement is derived, not stored" in the spec). A small domain
// defined here, so the core's tests import no domain package (ground rule 2).

const catalog: Catalog = {
  name: "test",
  connectorKinds: {
    hole: { matesWith: ["peg"] },
    peg: { matesWith: ["hole"] },
    pin: { matesWith: ["socket"] },
    socket: { matesWith: ["pin"] },
  },
  types: [
    {
      id: "plate@1",
      connectors: [
        { name: "left", kind: "hole", frame: { position: [0, 0, 0] } },
        { name: "right", kind: "peg", frame: { position: [0.5, 0, 0] } },
      ],
    },
    {
      id: "plug@1",
      connectors: [
        { name: "socket", kind: "socket", frame: { position: [0, 0, 0] } },
      ],
    },
  ],
};

/** Counts how often the module is asked for an entity's connectors. */
function counting() {
  const asked: EntityId[] = [];
  const module: DomainModule = {
    name: "test",
    components: {},
    // Every entity with no type offers a pin half a metre up.
    connectors: (model, id) => {
      asked.push(id);
      return model.entities.get(id)?.components.instanceOf
        ? []
        : [{ name: "pin", kind: "pin", frame: { position: [0, 0.5, 0] } }];
    },
  };
  return { module, asked };
}

/**
 * A post anchored at x = 1, turned a quarter, with a plug on its derived pin; three plates
 * in a run, the first anchored at x = 5, the others hanging on it by their sides; a
 * child of the last plate by its transform; and a plate standing on nothing.
 */
function setup() {
  const { module, asked } = counting();
  const editor = createEditor({ actor: "test", modules: [module] });
  editor.install(catalog);
  const ok = (r: { ok: boolean }) => expect(r.ok).toBe(true);
  ok(
    editor.dispatch({
      type: "CreateEntity",
      id: "post",
      transform: { position: [1, 0, 0], yaw: Math.PI / 2 },
    }),
  );
  ok(
    editor.dispatch({ type: "CreateEntity", id: "plug", instanceOf: "plug@1" }),
  );
  ok(
    editor.dispatch({
      type: "Connect",
      from: { entity: "plug", connector: "socket" },
      to: { entity: "post", connector: "pin" },
    }),
  );
  ok(
    editor.dispatch({
      type: "CreateEntity",
      id: "p1",
      instanceOf: "plate@1",
      transform: { position: [5, 0, 0] },
    }),
  );
  for (const [id, before] of [
    ["p2", "p1"],
    ["p3", "p2"],
  ] as const) {
    ok(editor.dispatch({ type: "CreateEntity", id, instanceOf: "plate@1" }));
    ok(
      editor.dispatch({
        type: "Connect",
        from: { entity: id, connector: "left" },
        to: { entity: before, connector: "right" },
      }),
    );
  }
  ok(
    editor.dispatch({
      type: "CreateEntity",
      id: "child",
      parent: "p3",
      transform: { position: [0, 1, 0] },
    }),
  );
  ok(
    editor.dispatch({
      type: "CreateEntity",
      id: "loose",
      instanceOf: "plate@1",
    }),
  );
  return { editor, asked };
}

describe("solving once per model", () => {
  it("gives the same solution for the same model, and a new one for a new model", () => {
    const { editor } = setup();
    const before = editor.model;
    expect(solve(before)).toBe(solve(before));
    expect(
      editor.dispatch({
        type: "MoveEntity",
        entity: "p1",
        transform: { position: [6, 0, 0] },
      }).ok,
    ).toBe(true);
    expect(solve(editor.model)).not.toBe(solve(before));
    expect(solve(editor.model).placements.get("p3")?.position).toEqual([
      7, 0, 0,
    ]);
    expect(solve(before).placements.get("p3")?.position).toEqual([6, 0, 0]);
  });

  it("places one entity exactly as solving the whole model does, solved first or not", () => {
    const ids = ["post", "plug", "p1", "p2", "p3", "child"];
    // Asked one at a time on a model not solved yet.
    const fresh = setup().editor.model;
    const one = ids.map((id) => worldTransform(fresh, id));
    const whole = solve(setup().editor.model).placements;
    expect(one).toEqual(ids.map((id) => whole.get(id)));
    // And on a model solved already.
    expect(ids.map((id) => worldTransform(fresh, id))).toEqual(one);
    expect(worldTransform(fresh, "child").position).toEqual([6, 1, 0]);
    expect(worldTransform(fresh, "plug").position).toEqual([1, 0.5, 0]);
  });

  it("still throws for an entity that is not placed, solved first or not", () => {
    const fresh = setup().editor.model;
    expect(() => worldTransform(fresh, "loose")).toThrow(/not placed/);
    solve(fresh);
    expect(() => worldTransform(fresh, "loose")).toThrow(/not placed/);
    expect(() => worldTransform(fresh, "nobody")).toThrow(/Unknown entity/);
  });
});

describe("deriving connectors once per model", () => {
  it("asks a module once per model and entity, and again on a new model", () => {
    const { editor, asked } = setup();
    const model = editor.model;
    const [module] = model.modules ?? [];
    if (!module) throw new Error("no module");
    asked.length = 0;
    const first = derivedConnectors(model, module, "post");
    expect(derivedConnectors(model, module, "post")).toBe(first);
    connectorsOf(model, "post");
    solve(model);
    expect(asked.filter((id) => id === "post")).toEqual(["post"]);
    expect(first.map((c) => c.name)).toEqual(["pin"]);
    expect(
      editor.dispatch({
        type: "MoveEntity",
        entity: "post",
        transform: { position: [2, 0, 0] },
      }).ok,
    ).toBe(true);
    asked.length = 0;
    derivedConnectors(editor.model, module, "post");
    expect(asked).toEqual(["post"]);
  });
});
