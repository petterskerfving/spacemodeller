import { describe, expect, it } from "vitest";
import {
  type Behaviour,
  type Catalog,
  covers,
  createEditor,
  type DispatchResult,
  type DomainModule,
  emptyModel,
  groundAt,
  isGround,
  makeGroundAt,
  ParseError,
  parseCommand,
  worldTransform,
} from "../src/index.js";

// A small domain defined here, so the core's tests import no domain package (ground rule
// 2). A marker is a point along its parent's x axis: the module places it there and
// derives a connector on it.

interface Marker {
  u: number;
}

function parseMarker(value: unknown): Marker {
  if (
    typeof value !== "object" ||
    value === null ||
    typeof (value as Record<string, unknown>).u !== "number"
  ) {
    throw new Error("expected { u: number }");
  }
  return { u: (value as Marker).u };
}

function markerOf(
  model: Parameters<NonNullable<DomainModule["place"]>>[0],
  id: string,
) {
  const value = model.entities.get(id)?.components.ext?.["test/marker"];
  return value === undefined ? undefined : (value as unknown as Marker);
}

/** Refuses a marker further along than `max`. */
const limit: Behaviour<{ max: number }> = {
  type: "test/limit",
  parse: (spec) =>
    typeof spec.max === "number"
      ? { ok: true, params: { max: spec.max } }
      : { ok: false, error: "max must be a number" },
  validate: (command, entity, _model, { max }) =>
    command.type === "SetDomainComponent" &&
    command.entity === entity.id &&
    command.component === "test/marker" &&
    parseMarker(command.value).u > max
      ? [
          {
            code: "too-far",
            message: `${entity.id} is past ${max}`,
            entity: entity.id,
          },
        ]
      : [],
};

/** Refuses any domain component written elsewhere that would move this entity. */
const frozen: Behaviour<null> = {
  type: "test/frozen",
  parse: () => ({ ok: true, params: null }),
  validate: (command, entity) =>
    command.type === "SetDomainComponent" && command.entity !== entity.id
      ? [
          {
            code: "frozen",
            message: `${entity.id} is frozen`,
            entity: entity.id,
          },
        ]
      : [],
};

const markers: DomainModule = {
  name: "test",
  components: {
    "test/marker": (value) => ({ ...parseMarker(value) }),
    "test/note": (value) => {
      if (typeof value !== "string") throw new Error("expected a string");
      return value.trim();
    },
  },
  behaviours: [limit, frozen],
  connectors: (model, id) =>
    markerOf(model, id)
      ? [{ name: "mark", kind: "pin", frame: { position: [0, 0, 0] } }]
      : [],
  place: (model, id) => {
    const marker = markerOf(model, id);
    return marker ? { position: [marker.u, 0, 0], yaw: 0 } : undefined;
  },
};

const catalog: Catalog = {
  name: "pins",
  connectorKinds: {
    pin: { matesWith: ["socket"] },
    socket: { matesWith: ["pin"] },
  },
  types: [
    {
      id: "plug@1",
      connectors: [
        { name: "socket", kind: "socket", frame: { position: [0, 0, 0] } },
      ],
    },
  ],
};

function violationsOf(result: DispatchResult) {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.violations;
}

function codesOf(result: DispatchResult) {
  return violationsOf(result).map((v) => v.code);
}

/** An editor with the module and a base entity at x = 10. */
function editorWithBase() {
  const editor = createEditor({ actor: "test", modules: [markers] });
  expect(
    editor.dispatch({
      type: "CreateEntity",
      id: "base",
      transform: { position: [10, 0, 0] },
    }).ok,
  ).toBe(true);
  return editor;
}

describe("createEditor with modules", () => {
  it("refuses two modules with the same name", () => {
    expect(() =>
      createEditor({ actor: "test", modules: [markers, markers] }),
    ).toThrow(/given twice/);
  });

  it("refuses a component outside the module's namespace", () => {
    const stray: DomainModule = {
      name: "stray",
      components: { "other/thing": (v) => v as never },
    };
    expect(() => createEditor({ actor: "test", modules: [stray] })).toThrow(
      /must start with stray\//,
    );
  });

  it("refuses a module behaviour whose name is already registered", () => {
    const clash: DomainModule = {
      name: "clash",
      components: {},
      behaviours: [{ ...limit }],
    };
    expect(() =>
      createEditor({ actor: "test", modules: [markers, clash] }),
    ).toThrow(/registered twice/);
  });

  it("keeps the modules in forks", () => {
    const fork = editorWithBase().fork();
    expect(
      fork.dispatch({
        type: "SetDomainComponent",
        entity: "base",
        component: "test/note",
        value: " hi ",
      }).ok,
    ).toBe(true);
    expect(fork.model.entities.get("base")?.components.ext).toEqual({
      "test/note": "hi",
    });
  });
});

describe("SetDomainComponent", () => {
  it("stores what the module's parse function returns", () => {
    const editor = editorWithBase();
    const result = editor.dispatch({
      type: "SetDomainComponent",
      entity: "base",
      component: "test/note",
      value: "  north wall ",
    });
    expect(result).toEqual({
      ok: true,
      changes: [
        {
          kind: "set",
          entity: "base",
          set: { ext: { "test/note": "north wall" } },
        },
      ],
    });
  });

  it("keeps the other components and removes one without a value", () => {
    const editor = editorWithBase();
    for (const [component, value] of [
      ["test/note", "a"],
      ["test/marker", { u: 1 }],
    ] as const) {
      expect(
        editor.dispatch({
          type: "SetDomainComponent",
          entity: "base",
          component,
          value,
        }).ok,
      ).toBe(true);
    }
    expect(editor.model.entities.get("base")?.components.ext).toEqual({
      "test/note": "a",
      "test/marker": { u: 1 },
    });

    editor.dispatch({
      type: "SetDomainComponent",
      entity: "base",
      component: "test/note",
    });
    expect(editor.model.entities.get("base")?.components.ext).toEqual({
      "test/marker": { u: 1 },
    });

    const last = editor.dispatch({
      type: "SetDomainComponent",
      entity: "base",
      component: "test/marker",
    });
    expect(last.ok && last.changes).toEqual([
      { kind: "unset", entity: "base", components: ["ext"] },
    ]);
    expect(editor.model.entities.get("base")?.components.ext).toBeUndefined();
  });

  it("refuses to remove a component the entity does not have", () => {
    expect(
      codesOf(
        editorWithBase().dispatch({
          type: "SetDomainComponent",
          entity: "base",
          component: "test/note",
        }),
      ),
    ).toEqual(["component-not-set"]);
  });

  it("refuses an unknown entity", () => {
    expect(
      codesOf(
        editorWithBase().dispatch({
          type: "SetDomainComponent",
          entity: "nowhere",
          component: "test/note",
          value: "a",
        }),
      ),
    ).toEqual(["unknown-entity"]);
  });

  it("refuses a value the module's parse function rejects", () => {
    const violations = violationsOf(
      editorWithBase().dispatch({
        type: "SetDomainComponent",
        entity: "base",
        component: "test/marker",
        value: { u: "far" },
      }),
    );
    expect(violations).toEqual([
      {
        code: "invalid-component",
        message: "base: test/marker: expected { u: number }",
        entity: "base",
      },
    ]);
  });

  it("refuses a component no module of the editor has", () => {
    const editor = createEditor({ actor: "test" });
    editor.dispatch({ type: "CreateEntity", id: "a" });
    expect(
      codesOf(
        editor.dispatch({
          type: "SetDomainComponent",
          entity: "a",
          component: "test/note",
          value: "a",
        }),
      ),
    ).toEqual(["unknown-component"]);
    expect(
      codesOf(
        editorWithBase().dispatch({
          type: "SetDomainComponent",
          entity: "base",
          component: "test/other",
          value: 1,
        }),
      ),
    ).toEqual(["unknown-component"]);
  });

  it("runs the module's behaviours", () => {
    const editor = editorWithBase();
    expect(
      editor.dispatch({
        type: "AttachBehaviour",
        entity: "base",
        behaviour: { type: "test/limit", max: 2 },
      }).ok,
    ).toBe(true);
    const set = (u: number) =>
      editor.dispatch({
        type: "SetDomainComponent",
        entity: "base",
        component: "test/marker",
        value: { u },
      });
    expect(set(1).ok).toBe(true);
    expect(codesOf(set(3))).toEqual(["too-far"]);
  });

  it("is undone like any action", () => {
    const editor = editorWithBase();
    editor.dispatch({
      type: "SetDomainComponent",
      entity: "base",
      component: "test/note",
      value: "a",
    });
    expect(editor.undo().ok).toBe(true);
    expect(editor.model.entities.get("base")?.components.ext).toBeUndefined();
    expect(editor.redo().ok).toBe(true);
    expect(editor.model.entities.get("base")?.components.ext).toEqual({
      "test/note": "a",
    });
  });
});

describe("CreateEntity with domain components", () => {
  it("stores parsed components and refuses invalid ones", () => {
    const editor = editorWithBase();
    expect(
      editor.dispatch({
        type: "CreateEntity",
        id: "a",
        ext: { "test/note": " x " },
      }).ok,
    ).toBe(true);
    expect(editor.model.entities.get("a")?.components.ext).toEqual({
      "test/note": "x",
    });
    expect(
      codesOf(
        editor.dispatch({
          type: "CreateEntity",
          id: "b",
          ext: { "test/note": 5, "test/what": 1 },
        }),
      ),
    ).toEqual(["invalid-component", "unknown-component"]);
  });
});

describe("Placement by a module", () => {
  it("places a child without a transform where the module says", () => {
    const editor = editorWithBase();
    expect(
      editor.dispatch({
        type: "CreateEntity",
        id: "m",
        parent: "base",
        ext: { "test/marker": { u: 2 } },
      }).ok,
    ).toBe(true);
    expect(
      editor.model.entities.get("m")?.components.transform,
    ).toBeUndefined();
    expect(worldTransform(editor.model, "m")).toEqual({
      position: [12, 0, 0],
      yaw: 0,
    });

    // What moves with it follows when the component changes.
    editor.dispatch({
      type: "CreateEntity",
      id: "child",
      parent: "m",
      transform: { position: [0, 1, 0] },
    });
    editor.dispatch({
      type: "SetDomainComponent",
      entity: "m",
      component: "test/marker",
      value: { u: 5 },
    });
    expect(worldTransform(editor.model, "child").position).toEqual([15, 1, 0]);
  });

  it("still asks for a transform when no module places the entity", () => {
    const editor = editorWithBase();
    expect(
      codesOf(
        editor.dispatch({
          type: "CreateEntity",
          id: "n",
          parent: "base",
          ext: { "test/note": "no place" },
        }),
      ),
    ).toEqual(["transform-required"]);
  });

  it("lets a transform win over the module", () => {
    const editor = editorWithBase();
    editor.dispatch({
      type: "CreateEntity",
      id: "m",
      parent: "base",
      transform: { position: [0, 0, 1] },
      ext: { "test/marker": { u: 2 } },
    });
    expect(worldTransform(editor.model, "m").position).toEqual([10, 0, 1]);
  });

  it("gives a parent without a transform to an entity the module places", () => {
    const editor = editorWithBase();
    editor.dispatch({
      type: "CreateEntity",
      id: "m",
      transform: { position: [0, 0, 7] },
      ext: { "test/marker": { u: 3 } },
    });
    const result = editor.dispatch({
      type: "SetParent",
      entity: "m",
      parent: "base",
    });
    expect(result.ok).toBe(true);
    expect(
      editor.model.entities.get("m")?.components.transform,
    ).toBeUndefined();
    expect(worldTransform(editor.model, "m").position).toEqual([13, 0, 0]);
  });
});

describe("Derived connectors", () => {
  it("can be mated, and place what is mated to them", () => {
    const editor = editorWithBase();
    expect(editor.install(catalog).ok).toBe(true);
    editor.dispatch({
      type: "CreateEntity",
      id: "m",
      parent: "base",
      ext: { "test/marker": { u: 4 } },
    });
    editor.dispatch({ type: "CreateEntity", id: "p", instanceOf: "plug@1" });
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "p", connector: "socket" },
      to: { entity: "m", connector: "mark" },
    });
    expect(result.ok).toBe(true);
    expect(worldTransform(editor.model, "p").position).toEqual([14, 0, 0]);
  });

  it("are unknown on an entity the module derives none for", () => {
    const editor = editorWithBase();
    editor.install(catalog);
    editor.dispatch({ type: "CreateEntity", id: "p", instanceOf: "plug@1" });
    expect(
      codesOf(
        editor.dispatch({
          type: "Connect",
          from: { entity: "p", connector: "socket" },
          to: { entity: "base", connector: "mark" },
        }),
      ),
    ).toContain("unknown-connector");
  });
});

describe("Derived connectors that clash with the type's", () => {
  // Derives a connector named like the plug's own, on any entity with the component.
  const clashing: DomainModule = {
    name: "clash",
    components: { "clash/on": () => true },
    connectors: (model, id) =>
      model.entities.get(id)?.components.ext?.["clash/on"] === undefined
        ? []
        : [{ name: "socket", kind: "pin", frame: { position: [0, 0, 0] } }],
  };

  function editor() {
    const e = createEditor({ actor: "test", modules: [clashing] });
    expect(e.install(catalog).ok).toBe(true);
    return e;
  }

  it("are refused when a component is written", () => {
    const e = editor();
    e.dispatch({ type: "CreateEntity", id: "p", instanceOf: "plug@1" });
    expect(
      codesOf(
        e.dispatch({
          type: "SetDomainComponent",
          entity: "p",
          component: "clash/on",
          value: true,
        }),
      ),
    ).toEqual(["connector-name-clash"]);
    expect(
      codesOf(
        e.dispatch({
          type: "CreateEntity",
          id: "q",
          instanceOf: "plug@1",
          ext: { "clash/on": true },
        }),
      ),
    ).toEqual(["connector-name-clash"]);
  });

  it("are refused when looked up, not hidden", () => {
    // A clash stored elsewhere, followed without running the module.
    const e = editor();
    e.dispatch({ type: "CreateEntity", id: "p", instanceOf: "plug@1" });
    e.dispatch({ type: "CreateEntity", id: "q", instanceOf: "plug@1" });
    const clashed = createEditor({ actor: "other", modules: [clashing] });
    expect(
      clashed.follow([
        ...e.log,
        {
          seq: e.log.length + 1,
          actor: "elsewhere",
          action: (e.log.at(-1)?.action ?? 0) + 1,
          label: "Stored elsewhere",
          command: {
            type: "SetDomainComponent",
            entity: "p",
            component: "clash/on",
            value: true,
          },
          changes: [
            { kind: "set", entity: "p", set: { ext: { "clash/on": true } } },
          ],
        },
      ]).ok,
    ).toBe(true);
    expect(
      codesOf(
        clashed.dispatch({
          type: "Connect",
          from: { entity: "q", connector: "socket" },
          to: { entity: "p", connector: "socket" },
        }),
      ),
    ).toContain("connector-name-clash");
  });
});

describe("What a domain component moves", () => {
  it("includes what is mated to the entity's derived connectors", () => {
    const editor = editorWithBase();
    editor.install(catalog);
    editor.dispatch({
      type: "CreateEntity",
      id: "m",
      parent: "base",
      ext: { "test/marker": { u: 4 } },
    });
    editor.dispatch({ type: "CreateEntity", id: "p", instanceOf: "plug@1" });
    editor.dispatch({
      type: "Connect",
      from: { entity: "p", connector: "socket" },
      to: { entity: "m", connector: "mark" },
    });
    editor.dispatch({
      type: "AttachBehaviour",
      entity: "p",
      behaviour: { type: "test/frozen" },
    });
    // The plug is neither m's child nor m itself, but moves with the marker.
    expect(
      codesOf(
        editor.dispatch({
          type: "SetDomainComponent",
          entity: "m",
          component: "test/marker",
          value: { u: 5 },
        }),
      ),
    ).toEqual(["frozen"]);
    // A component that moves nothing leaves the plug out.
    expect(
      editor.dispatch({
        type: "SetDomainComponent",
        entity: "base",
        component: "test/note",
        value: "x",
      }).ok,
    ).toBe(true);
  });
});

describe("An editor without the module", () => {
  it("replays stored changes and reads the components as data, but does not write", () => {
    const writer = editorWithBase();
    writer.dispatch({
      type: "CreateEntity",
      id: "m",
      parent: "base",
      ext: { "test/marker": { u: 2 } },
    });

    const reader = createEditor({ actor: "reader" });
    expect(reader.follow(writer.log).ok).toBe(true);
    expect(reader.model.entities.get("m")?.components.ext).toEqual({
      "test/marker": { u: 2 },
    });
    // Without the module nothing places the marker.
    expect(() => worldTransform(reader.model, "m")).toThrow(/not placed/);
    expect(
      codesOf(
        reader.dispatch({
          type: "SetDomainComponent",
          entity: "m",
          component: "test/marker",
          value: { u: 3 },
        }),
      ),
    ).toEqual(["unknown-component"]);
  });
});

describe("parseCommand", () => {
  it("reads SetDomainComponent and CreateEntity with components", () => {
    expect(
      parseCommand({
        type: "SetDomainComponent",
        entity: "a",
        component: "test/marker",
        value: { u: 1, tags: ["x", null, true] },
      }),
    ).toEqual({
      type: "SetDomainComponent",
      entity: "a",
      component: "test/marker",
      value: { u: 1, tags: ["x", null, true] },
    });
    expect(
      parseCommand({
        type: "SetDomainComponent",
        entity: "a",
        component: "test/marker",
      }),
    ).toEqual({
      type: "SetDomainComponent",
      entity: "a",
      component: "test/marker",
    });
    expect(
      parseCommand({
        type: "CreateEntity",
        id: "a",
        ext: { "test/note": "x" },
      }),
    ).toEqual({ type: "CreateEntity", id: "a", ext: { "test/note": "x" } });
  });

  it("refuses names without a namespace and values that are not JSON", () => {
    expect(() =>
      parseCommand({
        type: "SetDomainComponent",
        entity: "a",
        component: "marker",
        value: 1,
      }),
    ).toThrow(ParseError);
    expect(() =>
      parseCommand({
        type: "SetDomainComponent",
        entity: "a",
        component: "test/marker",
        value: { u: Number.NaN },
      }),
    ).toThrow("command.value.u: expected a number");
    expect(() =>
      parseCommand({ type: "CreateEntity", id: "a", ext: { plain: 1 } }),
    ).toThrow(ParseError);
  });
});

describe("module rules per component", () => {
  // Refuses any command about an entity holding `test/sealed`, and removing it.
  const sealed: Behaviour<null> = {
    type: "test/sealed",
    parse: () => ({ ok: true, params: null }),
    validate: (command, entity) =>
      command.type === "CreateEntity" || command.type === "SetDomainComponent"
        ? (command.type === "CreateEntity"
            ? command.ext?.["test/sealed"]
            : command.value) === "deny"
          ? [
              {
                code: "sealed",
                message: `${entity.id} says no`,
                entity: entity.id,
              },
            ]
          : []
        : command.type === "DeleteEntity"
          ? [
              {
                code: "sealed",
                message: `${entity.id} stays`,
                entity: entity.id,
              },
            ]
          : [],
  };
  const sealing: DomainModule = {
    name: "test",
    components: {
      "test/sealed": (value) => {
        if (typeof value !== "string") throw new Error("expected a string");
        return value;
      },
      "test/plain": (value) => value as never,
    },
    behaviours: [sealed],
    rules: { "test/sealed": [{ type: "test/sealed" }] },
  };
  const editor = () => createEditor({ actor: "test", modules: [sealing] });

  it("runs for an entity created with the component", () => {
    const e = editor();
    expect(
      codesOf(
        e.dispatch({
          type: "CreateEntity",
          id: "a",
          ext: { "test/sealed": "deny" },
        }),
      ),
    ).toEqual(["sealed"]);
    expect(
      e.dispatch({
        type: "CreateEntity",
        id: "b",
        ext: { "test/sealed": "ok" },
      }).ok,
    ).toBe(true);
  });

  it("runs for an entity being given the component", () => {
    const e = editor();
    e.dispatch({ type: "CreateEntity", id: "a" });
    expect(
      codesOf(
        e.dispatch({
          type: "SetDomainComponent",
          entity: "a",
          component: "test/sealed",
          value: "deny",
        }),
      ),
    ).toEqual(["sealed"]);
  });

  it("runs for an entity holding it, and not for others", () => {
    const e = editor();
    e.dispatch({ type: "CreateEntity", id: "a", ext: { "test/sealed": "ok" } });
    e.dispatch({ type: "CreateEntity", id: "b", ext: { "test/plain": 1 } });
    expect(codesOf(e.dispatch({ type: "DeleteEntity", entity: "a" }))).toEqual([
      "sealed",
    ]);
    expect(e.dispatch({ type: "DeleteEntity", entity: "b" }).ok).toBe(true);
  });

  it("refuses rules for a component the module does not have", () => {
    expect(() =>
      createEditor({
        actor: "test",
        modules: [
          { ...sealing, rules: { "test/other": [{ type: "test/sealed" }] } },
        ],
      }),
    ).toThrow(/not one of its components/);
  });

  it("refuses a rule that is not a registered behaviour", () => {
    expect(() =>
      createEditor({
        actor: "test",
        modules: [
          { ...sealing, rules: { "test/sealed": [{ type: "test/none" }] } },
        ],
      }),
    ).toThrow(/not a registered behaviour/);
  });
});

describe("Parts a module says are one thing", () => {
  // Two boxes that name each other in `test/twin` are one thing seen as two.
  const twins: DomainModule = {
    name: "test",
    components: {
      "test/twin": (value) => {
        if (typeof value !== "string") throw new Error("expected an id");
        return value;
      },
    },
    together: (model, a, b) =>
      model.entities.get(a)?.components.ext?.["test/twin"] === b ||
      model.entities.get(b)?.components.ext?.["test/twin"] === a,
  };
  const boxes: Catalog = {
    name: "boxes",
    connectorKinds: {},
    types: [
      {
        id: "box@1",
        connectors: [],
        envelope: { size: [1, 1, 1], min: [-0.5, 0, -0.5] },
        behaviours: [{ type: "no-overlap" }],
      },
    ],
  };

  function editorWith(twin: boolean) {
    const editor = createEditor({ actor: "test", modules: [twins] });
    expect(editor.install(boxes).ok).toBe(true);
    for (const id of ["a", "c"]) {
      expect(
        editor.dispatch({
          type: "CreateEntity",
          id,
          instanceOf: "box@1",
          transform: { position: [id === "a" ? 0 : 5, 0, 0] },
        }).ok,
      ).toBe(true);
    }
    expect(
      editor.dispatch({
        type: "CreateEntity",
        id: "b",
        instanceOf: "box@1",
        transform: { position: [3, 0, 0] },
        ...(twin ? { ext: { "test/twin": "a" } } : {}),
      }).ok,
    ).toBe(true);
    return editor;
  }

  const moveB = (x: number) => ({
    type: "MoveEntity" as const,
    entity: "b",
    transform: { position: [x, 0, 0] as [number, number, number] },
  });

  it("are not compared by no-overlap, either way round", () => {
    const editor = editorWith(true);
    expect(editor.dispatch(moveB(0.5)).ok).toBe(true);
    expect(
      editor.dispatch({
        type: "MoveEntity",
        entity: "a",
        transform: { position: [0.2, 0, 0] },
      }).ok,
    ).toBe(true);
  });

  it("are still compared with everything else", () => {
    expect(codesOf(editorWith(true).dispatch(moveB(5.5)))).toEqual([
      "parts-overlap",
    ]);
    expect(codesOf(editorWith(false).dispatch(moveB(0.5)))).toEqual([
      "parts-overlap",
    ]);
  });
});

describe("What a part standing free stands on", () => {
  // Left of x = 0 stands on the pad `pad`; elsewhere on the world's floor.
  const pads: DomainModule = {
    name: "test",
    components: {},
    ground: (model, point) =>
      point[0] < 0 && model.entities.has("pad") ? "pad" : undefined,
    isGround: (_model, id) => id === "pad",
  };
  const other: DomainModule = {
    name: "other",
    components: {},
    ground: () => "elsewhere",
  };

  it("asks the modules in turn, the first that names one winning", () => {
    const model = emptyModel([pads, other]);
    expect(groundAt(model, [1, 0, 0])).toBe("elsewhere");
    const editor = createEditor({ actor: "test", modules: [pads] });
    expect(groundAt(editor.model, [-1, 0, 0])).toBeUndefined();
    expect(
      editor.dispatch({
        type: "CreateEntity",
        id: "pad",
        transform: { position: [-5, 0, 0] },
      }).ok,
    ).toBe(true);
    expect(groundAt(editor.model, [-1, 0, 0])).toBe("pad");
    expect(groundAt(editor.model, [1, 0, 0])).toBeUndefined();
  });

  it("says which entities are grounds", () => {
    const model = emptyModel([pads]);
    expect(isGround(model, "pad")).toBe(true);
    expect(isGround(model, "box")).toBe(false);
    expect(isGround(emptyModel(), "pad")).toBe(false);
  });
  it("says a line or surface reaches a point unless a module says it does not", () => {
    const edge: DomainModule = {
      name: "edge",
      components: {},
      covers: (_model, ref, point) =>
        ref.entity === "pad" ? point[0] < 0 : undefined,
    };
    const quiet: DomainModule = { name: "quiet", components: {} };
    const pad = { entity: "pad", connector: "top" };
    const model = emptyModel([quiet, edge]);
    expect(covers(model, pad, [-1, 0, 0])).toBe(true);
    expect(covers(model, pad, [1, 0, 0])).toBe(false);
    expect(covers(model, { entity: "box", connector: "top" }, [1, 0, 0])).toBe(
      true,
    );
    expect(covers(emptyModel(), pad, [1, 0, 0])).toBe(true);
  });

  it("asks the modules in turn what makes a ground where none is, the first that makes one winning", () => {
    const none: DomainModule = { name: "none", components: {} };
    const maker: DomainModule = {
      name: "maker",
      components: {},
      makeGround: (model) =>
        model.entities.has("pad")
          ? []
          : [
              {
                type: "CreateEntity",
                id: "pad",
                transform: { position: [0, 0, 0] },
              },
            ],
    };
    const late: DomainModule = {
      name: "late",
      components: {},
      makeGround: () => [{ type: "CreateEntity", id: "late" }],
    };
    expect(makeGroundAt(emptyModel([none, maker, late]), [0, 0, 0])).toEqual([
      { type: "CreateEntity", id: "pad", transform: { position: [0, 0, 0] } },
    ]);
    expect(makeGroundAt(emptyModel([none]), [0, 0, 0])).toEqual([]);
    const editor = createEditor({ actor: "test", modules: [maker, late] });
    expect(
      editor.dispatch({
        type: "CreateEntity",
        id: "pad",
        transform: { position: [0, 0, 0] },
      }).ok,
    ).toBe(true);
    expect(makeGroundAt(editor.model, [0, 0, 0])).toEqual([
      { type: "CreateEntity", id: "late" },
    ]);
  });
});
