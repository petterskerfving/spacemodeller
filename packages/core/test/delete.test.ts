import { describe, expect, it } from "vitest";
import {
  applyChanges,
  type Catalog,
  createEditor,
  emptyModel,
  incomplete,
  parseCommand,
  worldTransform,
} from "../src/index.js";

// A plate with a hole lattice, pins that plug into it, and a beam resting on two pins.
const catalog: Catalog = {
  name: "test",
  connectorKinds: {
    hole: { matesWith: ["peg"] },
    peg: { matesWith: ["hole"] },
    rest: { matesWith: ["rest"] },
  },
  types: [
    {
      id: "plate@1",
      connectors: [
        {
          name: "hole",
          kind: "hole",
          frame: { position: [0, 0, 0] },
          grid: { pitch: 0.032, columns: 9, rows: 25 },
        },
      ],
    },
    {
      id: "pin@1",
      connectors: [
        { name: "peg", kind: "peg", frame: { position: [0, 0, 0] } },
        { name: "ledge", kind: "rest", frame: { position: [0, 0.002, 0] } },
      ],
    },
    {
      id: "beam@1",
      connectors: [
        {
          name: "a",
          kind: "rest",
          frame: { position: [0, 0, 0] },
          required: true,
        },
        {
          name: "b",
          kind: "rest",
          frame: { position: [0, 0, 0.16] },
          required: true,
        },
      ],
    },
  ],
};

/** A plate, two pins five columns apart, a beam on both, all in group "unit". */
function built() {
  const editor = createEditor({ actor: "test" });
  editor.install(catalog);
  const ok = (result: ReturnType<typeof editor.dispatch>) =>
    expect(result.ok).toBe(true);
  ok(editor.dispatch({ type: "CreateEntity", id: "unit" }));
  ok(
    editor.dispatch({
      type: "CreateEntity",
      id: "plate",
      instanceOf: "plate@1",
      transform: { position: [0, 0, 0] },
    }),
  );
  for (const [pin, column] of [
    ["pin-1", 2],
    ["pin-2", 7],
  ] as const) {
    ok(editor.dispatch({ type: "CreateEntity", id: pin, instanceOf: "pin@1" }));
    ok(
      editor.dispatch({
        type: "Connect",
        from: { entity: pin, connector: "peg" },
        to: { entity: "plate", connector: "hole", at: [column, 6] },
      }),
    );
  }
  ok(
    editor.dispatch({ type: "CreateEntity", id: "beam", instanceOf: "beam@1" }),
  );
  ok(
    editor.dispatch({
      type: "Connect",
      from: { entity: "beam", connector: "a" },
      to: { entity: "pin-1", connector: "ledge" },
    }),
  );
  ok(
    editor.dispatch({
      type: "Connect",
      from: { entity: "beam", connector: "b" },
      to: { entity: "pin-2", connector: "ledge" },
    }),
  );
  for (const member of ["plate", "pin-1", "pin-2", "beam"]) {
    ok(editor.dispatch({ type: "AddToGroup", group: "unit", member }));
  }
  return editor;
}

describe("DeleteEntity", () => {
  it("removes the entity, its mates on both sides and its group memberships", () => {
    const editor = built();
    const result = editor.dispatch({ type: "DeleteEntity", entity: "pin-2" });
    expect(result.ok).toBe(true);

    const model = editor.model;
    expect(model.entities.has("pin-2")).toBe(false);
    expect(model.entities.get("unit")?.components.members).toEqual([
      "plate",
      "pin-1",
      "beam",
    ]);
    expect(
      model.entities.get("beam")?.components.mates?.map((m) => m.connector),
    ).toEqual(["a"]);
    expect(
      model.entities.get("plate")?.components.mates?.map((m) => m.other.entity),
    ).toEqual(["pin-1"]);
  });

  it("keeps a part that rested on it where its other mates hold it, and reports the open connector", () => {
    const editor = built();
    const before = worldTransform(editor.model, "beam");
    editor.dispatch({ type: "DeleteEntity", entity: "pin-2" });
    expect(worldTransform(editor.model, "beam")).toEqual(before);
    expect(incomplete(editor.model)).toEqual([
      { entity: "beam", kind: "unconnected", connector: "b" },
    ]);
  });

  it("leaves a part with nothing left to hold it where it was, with a transform of its own", () => {
    const editor = built();
    const before = worldTransform(editor.model, "beam");
    editor.dispatch({ type: "DeleteEntity", entity: "pin-1" });
    editor.dispatch({ type: "DeleteEntity", entity: "pin-2" });
    expect(editor.model.entities.has("beam")).toBe(true);
    expect(worldTransform(editor.model, "beam")).toEqual(before);
    expect(editor.model.entities.get("beam")?.components.transform).toEqual(
      before,
    );
    expect(incomplete(editor.model)).toEqual([
      { entity: "beam", kind: "unconnected", connector: "a" },
      { entity: "beam", kind: "unconnected", connector: "b" },
    ]);
  });

  it("deletes an anchored part, leaving what hung from it where it was", () => {
    const editor = built();
    const before = ["pin-1", "pin-2", "beam"].map((id) =>
      worldTransform(editor.model, id),
    );
    expect(editor.dispatch({ type: "DeleteEntity", entity: "plate" }).ok).toBe(
      true,
    );
    // The first part that hung from it keeps its place as a transform of its own; the
    // rest stay placed by their mates with it.
    expect(editor.model.entities.get("pin-1")?.components.transform).toEqual(
      before[0],
    );
    expect(editor.model.entities.get("pin-2")?.components.transform).toBe(
      undefined,
    );
    ["pin-1", "pin-2", "beam"].forEach((id, i) => {
      const at = worldTransform(editor.model, id);
      const was = before[i];
      for (let k = 0; k < 3; k++)
        expect(at.position[k]).toBeCloseTo(was?.position[k] as number, 9);
    });
    expect(
      incomplete(editor.model).filter((g) => g.kind === "unplaced"),
    ).toEqual([]);
  });

  it("deletes a group and leaves its members", () => {
    const editor = built();
    editor.dispatch({ type: "DeleteEntity", entity: "unit" });
    expect(editor.model.entities.has("unit")).toBe(false);
    expect(editor.model.entities.has("beam")).toBe(true);
  });

  it("rejects an unknown entity and leaves model and log untouched", () => {
    const editor = built();
    const before = editor.model;
    const length = editor.log.length;
    const result = editor.dispatch({ type: "DeleteEntity", entity: "ghost" });
    expect(result).toEqual({
      ok: false,
      violations: [
        {
          code: "unknown-entity",
          message: "Entity ghost does not exist",
          entity: "ghost",
        },
      ],
    });
    expect(editor.model).toBe(before);
    expect(editor.log).toHaveLength(length);
  });

  it("frees the connector, so a new part can take its place", () => {
    const editor = built();
    editor.dispatch({ type: "DeleteEntity", entity: "pin-2" });
    editor.dispatch({ type: "CreateEntity", id: "pin-3", instanceOf: "pin@1" });
    expect(
      editor.dispatch({
        type: "Connect",
        from: { entity: "pin-3", connector: "peg" },
        to: { entity: "plate", connector: "hole", at: [7, 6] },
      }).ok,
    ).toBe(true);
    expect(
      editor.dispatch({
        type: "Connect",
        from: { entity: "pin-3", connector: "ledge" },
        to: { entity: "beam", connector: "b" },
      }).ok,
    ).toBe(true);
    expect(incomplete(editor.model)).toEqual([]);
  });

  it("is logged with its changes, and replays from them", () => {
    const editor = built();
    editor.dispatch({ type: "DeleteEntity", entity: "pin-2" });
    const entry = editor.log.at(-1);
    expect(entry?.command).toEqual({ type: "DeleteEntity", entity: "pin-2" });
    expect(entry?.changes.at(-1)).toEqual({ kind: "removed", entity: "pin-2" });
    const replayed = editor.log.reduce(
      (model, e) => applyChanges(model, e.changes),
      emptyModel(undefined, editor.model.behaviours),
    );
    expect(replayed).toEqual(editor.model);
  });

  it("is parsed from JSON", () => {
    expect(parseCommand({ type: "DeleteEntity", entity: "pin-2" })).toEqual({
      type: "DeleteEntity",
      entity: "pin-2",
    });
    expect(() =>
      parseCommand({ type: "DeleteEntity", entity: "pin-2", extra: 1 }),
    ).toThrow();
  });
});
