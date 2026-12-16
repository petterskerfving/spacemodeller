import { describe, expect, it } from "vitest";
import {
  type Behaviour,
  builtInBehaviours,
  type Catalog,
  type Command,
  createEditor,
} from "./index.js";

const box = (x: number, y: number, z: number) => ({ size: [x, y, z] as const });

function catalogWith(
  behaviours: Record<string, readonly { type: string; [k: string]: unknown }[]>,
): Catalog {
  const t = (id: string, extra: object = {}) => ({
    id,
    envelope: box(1, 1, 1),
    behaviours: behaviours[id] ?? [],
    ...extra,
  });
  return {
    name: "test",
    connectorKinds: {
      hole: { matesWith: ["peg"] },
      peg: { matesWith: ["hole"] },
      stud: { matesWith: [] },
    },
    types: [
      t("crate@1"),
      // Lies flat on the floor, as a rug does.
      t("rug@1", { envelope: box(2, 0.01, 2), flat: true }),
      // Its origin at the bottom centre, as the dining domain's parts have.
      t("centred@1", {
        envelope: { size: [1, 1, 1], min: [-0.5, 0, -0.5] },
      }),
      t("snapped@1", { behaviours: [{ type: "snap-to-grid", pitch: 0.5 }] }),
      t("snapped-y@1", {
        behaviours: [
          { type: "snap-to-grid", pitch: 0.5, axes: ["x", "y", "z"] },
        ],
      }),
      t("a@1", {
        connectors: [
          { name: "hole", kind: "hole", frame: { position: [0, 0, 0] } },
          { name: "stud", kind: "stud", frame: { position: [0, 0, 0] } },
        ],
      }),
      t("b@1", {
        connectors: [
          { name: "peg", kind: "peg", frame: { position: [0, 0, 0] } },
          { name: "stud", kind: "stud", frame: { position: [0, 0, 0] } },
        ],
      }),
      // Sits half a unit inside whatever it plugs into.
      t("inset@1", {
        connectors: [
          { name: "peg", kind: "peg", frame: { position: [0.5, 0, 0] } },
        ],
      }),
    ],
  };
}

function setup(
  behaviours: Parameters<typeof catalogWith>[0] = {},
  registry?: readonly Behaviour[],
) {
  const editor = createEditor({
    actor: "test",
    ...(registry ? { behaviours: registry } : {}),
  });
  const installed = editor.install(catalogWith(behaviours));
  expect(installed.ok).toBe(true);
  const create = (
    id: string,
    type: string,
    position?: [number, number, number],
    yaw?: number,
  ) =>
    editor.dispatch({
      type: "CreateEntity",
      id,
      instanceOf: type,
      ...(position
        ? { transform: { position, ...(yaw === undefined ? {} : { yaw }) } }
        : {}),
    });
  return { editor, create };
}

function codes(result: {
  ok: boolean;
  violations?: readonly { code: string }[];
}) {
  expect(result.ok).toBe(false);
  return (result.violations ?? []).map((v) => v.code);
}

describe("behaviour specs", () => {
  it("rejects a catalog that uses an unregistered behaviour", () => {
    const editor = createEditor({ actor: "test" });
    const result = editor.install({
      name: "x",
      connectorKinds: {},
      types: [{ id: "x@1", behaviours: [{ type: "levitate" }] }],
    });
    expect(codes(result)).toEqual(["unknown-behaviour"]);
    expect(editor.log).toHaveLength(0);
  });

  it("rejects invalid parameters", () => {
    const editor = createEditor({ actor: "test" });
    const bad = (behaviour: { type: string; [k: string]: unknown }) =>
      editor.install({
        name: "x",
        connectorKinds: {},
        types: [{ id: "x@1", behaviours: [behaviour] }],
      });
    expect(codes(bad({ type: "snap-to-grid" }))).toEqual(["invalid-behaviour"]);
    expect(codes(bad({ type: "snap-to-grid", pitch: 0 }))).toEqual([
      "invalid-behaviour",
    ]);
    expect(codes(bad({ type: "snap-to-grid", pitch: 1, axes: ["w"] }))).toEqual(
      ["invalid-behaviour"],
    );
    expect(codes(bad({ type: "no-overlap", margin: -1 }))).toEqual([
      "invalid-behaviour",
    ]);
  });

  it("refuses to register a behaviour twice", () => {
    expect(() =>
      createEditor({
        actor: "t",
        behaviours: [...builtInBehaviours, ...builtInBehaviours],
      }),
    ).toThrow(/twice/);
  });

  it("attaches, configures and detaches behaviours on an entity", () => {
    const { editor, create } = setup();
    create("c", "crate@1");
    const attach = (spec: { type: string; [k: string]: unknown }) =>
      editor.dispatch({
        type: "AttachBehaviour",
        entity: "c",
        behaviour: spec,
      });

    expect(attach({ type: "no-overlap" }).ok).toBe(true);
    expect(attach({ type: "no-overlap", margin: 0.1 }).ok).toBe(true); // replaces
    expect(editor.model.entities.get("c")?.components.behaviours).toEqual([
      { type: "no-overlap", margin: 0.1 },
    ]);
    expect(codes(attach({ type: "nope" }))).toEqual(["unknown-behaviour"]);
    expect(
      codes(
        editor.dispatch({
          type: "AttachBehaviour",
          entity: "ghost",
          behaviour: { type: "no-overlap" },
        }),
      ),
    ).toEqual(["unknown-entity"]);

    expect(
      editor.dispatch({
        type: "DetachBehaviour",
        entity: "c",
        behaviour: "no-overlap",
      }).ok,
    ).toBe(true);
    expect(editor.model.entities.get("c")?.components.behaviours).toEqual([]);
    expect(
      codes(
        editor.dispatch({
          type: "DetachBehaviour",
          entity: "c",
          behaviour: "no-overlap",
        }),
      ),
    ).toEqual(["behaviour-not-attached"]);
  });
});

describe("snap-to-grid", () => {
  it("snaps x and z by default and keeps the intent in the log", () => {
    const { editor, create } = setup();
    expect(create("s", "snapped@1", [0.62, 0.37, -0.2]).ok).toBe(true);

    const position =
      editor.model.entities.get("s")?.components.transform?.position;
    expect(position).toEqual([0.5, 0.37, 0]); // y is left alone; -0.2 snaps to 0, not -0
    expect(Object.is(position?.[2], 0)).toBe(true);

    const entry = editor.log.at(-1);
    expect(entry?.command).toMatchObject({
      transform: { position: [0.62, 0.37, -0.2] },
    });
    expect(entry?.changes).toEqual([
      {
        kind: "set",
        entity: "s",
        set: expect.objectContaining({
          transform: { position: [0.5, 0.37, 0] },
        }),
      },
    ]);
  });

  it("snaps the configured axes", () => {
    const { editor, create } = setup();
    create("s", "snapped-y@1", [0.62, 0.37, 1.3]);
    expect(
      editor.model.entities.get("s")?.components.transform?.position,
    ).toEqual([0.5, 0.5, 1.5]);
  });

  it("leaves entities without the behaviour alone", () => {
    const { editor, create } = setup();
    create("c", "crate@1", [0.62, 0.37, 1.3]);
    expect(
      editor.model.entities.get("c")?.components.transform?.position,
    ).toEqual([0.62, 0.37, 1.3]);
  });
});

describe("connector-compatibility", () => {
  const attached = { "a@1": [{ type: "connector-compatibility" }] };
  const connect = (
    editor: ReturnType<typeof setup>["editor"],
    from: [string, string],
    to: [string, string],
  ) =>
    editor.dispatch({
      type: "Connect",
      from: { entity: from[0], connector: from[1] },
      to: { entity: to[0], connector: to[1] },
    });

  it("accepts kinds that fit and rejects those that do not", () => {
    const { editor, create } = setup(attached);
    create("a", "a@1", [0, 0, 0]);
    create("b", "b@1");
    create("b2", "b@1");

    expect(connect(editor, ["b", "peg"], ["a", "hole"]).ok).toBe(true);
    const before = editor.model;
    const result = connect(editor, ["b2", "stud"], ["a", "stud"]);
    expect(codes(result)).toEqual(["connector-incompatible"]);
    expect(editor.model).toBe(before);
  });

  it("applies when only one side carries it, whichever side", () => {
    const { editor, create } = setup(attached);
    create("a", "a@1", [0, 0, 0]);
    create("b", "b@1");
    expect(codes(connect(editor, ["a", "stud"], ["b", "stud"]))).toEqual([
      "connector-incompatible",
    ]);
    expect(codes(connect(editor, ["b", "stud"], ["a", "stud"]))).toEqual([
      "connector-incompatible",
    ]);
  });

  it("is opt in", () => {
    const { editor, create } = setup();
    create("a", "a@1", [0, 0, 0]);
    create("b", "b@1");
    expect(connect(editor, ["b", "stud"], ["a", "stud"]).ok).toBe(true);
  });
});

describe("no-overlap", () => {
  const guarded = {
    "crate@1": [{ type: "no-overlap" }],
    "rug@1": [{ type: "no-overlap" }],
  };

  it("lets a flat part lie under others, but not over another flat part", () => {
    const { create } = setup(guarded);
    expect(create("rug", "rug@1", [0, 0, 0]).ok).toBe(true);
    expect(create("a", "crate@1", [0.5, 0, 0.5]).ok).toBe(true); // on the rug
    expect(create("rug2", "rug@1", [1.5, 0, 0]).ok).toBe(false);
    expect(create("rug3", "rug@1", [-1, 0, -2]).ok).toBe(true); // touching
    // A rug moved under a crate is allowed too, whichever is checked.
    expect(create("b", "crate@1", [5, 0, 5]).ok).toBe(true);
    expect(create("rug4", "rug@1", [4.5, 0, 4.5]).ok).toBe(true);
  });

  it("rejects overlapping parts and allows touching ones", () => {
    const { editor, create } = setup(guarded);
    expect(create("a", "crate@1", [0, 0, 0]).ok).toBe(true);
    const before = editor.model;

    expect(codes(create("b", "crate@1", [0.5, 0, 0.5]))).toEqual([
      "parts-overlap",
    ]);
    expect(editor.model).toBe(before);
    expect(editor.log).toHaveLength(2); // install + a

    expect(create("c", "crate@1", [1, 0, 0]).ok).toBe(true); // side by side
    expect(create("d", "crate@1", [0, 1, 0]).ok).toBe(true); // stacked
    expect(create("e", "crate@1", [0, 0, 1]).ok).toBe(true); // in front
  });

  it("names the parts in the violation", () => {
    const { editor, create } = setup(guarded);
    create("a", "crate@1", [0, 0, 0]);
    const result = editor.dispatch({
      type: "CreateEntity",
      id: "b",
      instanceOf: "crate@1",
      transform: { position: [0.2, 0, 0.2] },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations).toEqual([
      expect.objectContaining({
        code: "parts-overlap",
        entity: "b",
        message: "b overlaps a",
      }),
    ]);
  });

  it("uses the oriented box, not its bounding box", () => {
    const { create } = setup(guarded);
    create("a", "crate@1", [0, 0, 0]);
    // Turned 45 degrees, its bounding box would overlap a's but the box itself does not.
    expect(create("apart", "crate@1", [0.8, 0, 1.4], Math.PI / 4).ok).toBe(
      true,
    );
    // Moved 0.1 m closer, its corner reaches into a.
    expect(codes(create("hit", "crate@1", [0.8, 0, 1.2], Math.PI / 4))).toEqual(
      ["parts-overlap"],
    );
  });

  it("places the box by the envelope's min, and turns it about the origin", () => {
    const { create } = setup({
      "crate@1": [{ type: "no-overlap" }],
      "centred@1": [{ type: "no-overlap" }],
    });
    create("a", "crate@1", [0, 0, 0]); // spans x and z from 0 to 1
    // Centred on a's corner, it reaches half a unit into a.
    expect(codes(create("hit", "centred@1", [0, 0, 0]))).toEqual([
      "parts-overlap",
    ]);
    // Centred half a unit left of a, it touches a's side.
    expect(create("beside", "centred@1", [-0.5, 0, 0.5]).ok).toBe(true);
    // Turned 45 degrees about its middle, a corner reaches 0.71 from it: 0.5 from a's
    // side is too close, 0.75 is clear.
    expect(
      codes(create("turned", "centred@1", [1.5, 0, 0.5], Math.PI / 4)),
    ).toEqual(["parts-overlap"]);
    expect(create("clear", "centred@1", [1.75, 0, 0.5], Math.PI / 4).ok).toBe(
      true,
    );
  });

  it("requires the configured clearance", () => {
    const { editor, create } = setup({
      "crate@1": [{ type: "no-overlap", margin: 0.1 }],
    });
    create("a", "crate@1", [0, 0, 0]);
    expect(codes(create("b", "crate@1", [1.05, 0, 0]))).toEqual([
      "parts-overlap",
    ]);
    expect(create("c", "crate@1", [1.1, 0, 0]).ok).toBe(true);
    expect(editor.model.entities.has("b")).toBe(false);
  });

  it("checks parts that a Connect places, atomically", () => {
    // Only crates and inset parts are guarded; the host is not, but it still counts as an obstacle.
    const { editor, create } = setup({
      "crate@1": [{ type: "no-overlap" }],
      "inset@1": [{ type: "no-overlap" }],
    });
    create("a", "crate@1", [9, 0, 0]);
    create("host", "a@1", [10, 0, 0]);
    create("i", "inset@1"); // unplaced: nothing to check yet
    const before = editor.model;

    // The peg sits half a unit along the part, so plugging it into the host's origin puts
    // the part at x = 9.5, across both the crate and the host.
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "i", connector: "peg" },
      to: { entity: "host", connector: "hole" },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations.map((v) => v.message).sort()).toEqual([
      "i overlaps a",
      "i overlaps host",
    ]);
    expect(editor.model).toBe(before);
  });
});

describe("react", () => {
  const echo: Behaviour<{ times: number }> = {
    type: "echo",
    parse: (spec) =>
      typeof spec.times === "number"
        ? { ok: true, params: { times: spec.times } }
        : { ok: false, error: "times" },
    react(command, entity, model, { times }) {
      if (command.type !== "CreateEntity" || command.id !== entity.id)
        return [];
      return Array.from(
        { length: times },
        (_, i): Command => ({
          type: "CreateEntity",
          id: `${entity.id}-echo-${i}`,
          label: `echo ${model.entities.size}`,
        }),
      );
    },
  };
  const registry = [...builtInBehaviours, echo];

  it("runs follow-on commands in the same atomic step and logs them together", () => {
    const { editor, create } = setup(
      { "crate@1": [{ type: "echo", times: 2 }] },
      registry,
    );
    expect(create("c", "crate@1").ok).toBe(true);

    expect([...editor.model.entities.keys()]).toEqual([
      "c",
      "c-echo-0",
      "c-echo-1",
    ]);
    // Reactions see the state after the command that triggered them.
    expect(editor.model.entities.get("c-echo-1")?.components.label).toBe(
      "echo 1",
    );
    expect(editor.log).toHaveLength(2); // install + one entry for the create and its echoes
    expect(editor.log[1]?.changes).toHaveLength(3);
  });

  it("rejects the whole command if a follow-on is rejected", () => {
    const { editor, create } = setup(
      { "crate@1": [{ type: "echo", times: 2 }] },
      registry,
    );
    editor.dispatch({ type: "CreateEntity", id: "c-echo-1" }); // in the way
    const before = editor.model;
    expect(codes(create("c", "crate@1"))).toEqual(["entity-exists"]);
    expect(editor.model).toBe(before);
  });

  it("stops reactions that never end", () => {
    const loop: Behaviour<Record<string, never>> = {
      type: "loop",
      parse: () => ({ ok: true, params: {} }),
      react: (command, entity) =>
        command.type === "CreateEntity" && command.id === entity.id
          ? [
              {
                type: "CreateEntity",
                id: `${entity.id}x`,
                instanceOf: "crate@1",
              },
            ]
          : [],
    };
    const { editor, create } = setup({ "crate@1": [{ type: "loop" }] }, [
      ...builtInBehaviours,
      loop,
    ]);
    expect(codes(create("c", "crate@1"))).toEqual(["reaction-depth-exceeded"]);
    expect(editor.model.entities.has("c")).toBe(false);
  });
});

describe("determinism", () => {
  it("gives the same result for the same commands", () => {
    const run = () => {
      const { editor, create } = setup({
        "snapped@1": [{ type: "no-overlap" }],
      });
      create("a", "snapped@1", [0.3, 0, 0.9]);
      create("b", "snapped@1", [1.7, 0, 0.1]);
      return editor.log;
    };
    expect(run()).toEqual(run());
  });
});
