import { describe, expect, it } from "vitest";
import {
  applyChanges,
  type Behaviour,
  builtInBehaviours,
  type Catalog,
  type Command,
  type ConnectorDef,
  createEditor,
  type DispatchResult,
  type Editor,
  emptyModel,
  hasRoom,
  incomplete,
  parseCommand,
  worldTransform,
} from "../src/index.js";

// Posts that a beam rests on, and a plate with a peg lattice.
const catalog: Catalog = {
  name: "test",
  connectorKinds: {
    rest: { matesWith: ["rest"] },
    peg: { matesWith: ["hole"] },
    hole: { matesWith: ["peg"] },
  },
  types: [
    {
      id: "post@1",
      envelope: { size: [0.1, 1, 0.1] },
      connectors: [
        { name: "top", kind: "rest", frame: { position: [0, 1, 0] } },
      ],
    },
    {
      id: "beam@1",
      envelope: { size: [1, 0.1, 0.1] },
      behaviours: [{ type: "no-overlap" }],
      connectors: [
        {
          name: "left",
          kind: "rest",
          frame: { position: [0, 0, 0] },
          required: true,
        },
        { name: "right", kind: "rest", frame: { position: [1, 0, 0] } },
      ],
    },
    {
      id: "plate@1",
      connectors: [
        {
          name: "holes",
          kind: "hole",
          frame: { position: [0, 0, 0] },
          grid: { pitch: 0.1, columns: 3, rows: 3 },
        },
      ],
    },
    {
      id: "pin@1",
      connectors: [
        { name: "peg", kind: "peg", frame: { position: [0, 0, 0] } },
      ],
    },
  ],
};

function editorWith(...commands: Command[]) {
  const editor = createEditor({ actor: "test" });
  expect(editor.install(catalog).ok).toBe(true);
  for (const command of commands) {
    const result = editor.dispatch(command);
    if (!result.ok) throw new Error(JSON.stringify(result.violations));
  }
  return editor;
}

function codes(result: DispatchResult) {
  return result.ok ? [] : [...new Set(result.violations.map((v) => v.code))];
}

function near(actual: readonly number[], expected: readonly number[]) {
  actual.forEach((v, i) => {
    expect(v).toBeCloseTo(expected[i] as number, 9);
  });
}

const beamOnPost: Command[] = [
  {
    type: "CreateEntity",
    id: "post",
    instanceOf: "post@1",
    transform: { position: [0, 0, 0] },
  },
  { type: "CreateEntity", id: "beam", instanceOf: "beam@1" },
  {
    type: "Connect",
    from: { entity: "beam", connector: "left" },
    to: { entity: "post", connector: "top" },
  },
];

const leftMate = {
  from: { entity: "beam", connector: "left" },
  to: { entity: "post", connector: "top" },
};

describe("Disconnect", () => {
  it("removes the mate from both parts, in either order", () => {
    for (const [from, to] of [
      [leftMate.from, leftMate.to],
      [leftMate.to, leftMate.from],
    ]) {
      const editor = editorWith(...beamOnPost);
      const result = editor.dispatch({
        type: "Disconnect",
        from,
        to,
      } as Command);
      expect(result.ok).toBe(true);
      expect(editor.model.entities.get("beam")?.components.mates).toEqual([]);
      expect(editor.model.entities.get("post")?.components.mates).toEqual([]);
    }
  });

  it("leaves a part nothing holds unplaced, with its connector open", () => {
    const editor = editorWith(...beamOnPost, {
      type: "Disconnect",
      ...leftMate,
    });
    expect(() => worldTransform(editor.model, "beam")).toThrow("not placed");
    expect(incomplete(editor.model)).toEqual([
      { entity: "beam", kind: "unplaced" },
      { entity: "beam", kind: "unconnected", connector: "left" },
    ]);
  });

  it("removes one lattice position and keeps the others", () => {
    const pin = (id: string, at: [number, number]): Command[] => [
      { type: "CreateEntity", id, instanceOf: "pin@1" },
      {
        type: "Connect",
        from: { entity: id, connector: "peg" },
        to: { entity: "plate", connector: "holes", at },
      },
    ];
    const editor = editorWith(
      {
        type: "CreateEntity",
        id: "plate",
        instanceOf: "plate@1",
        transform: { position: [0, 0, 0] },
      },
      ...pin("a", [0, 0]),
      ...pin("b", [1, 0]),
    );
    expect(
      codes(
        editor.dispatch({
          type: "Disconnect",
          from: { entity: "a", connector: "peg" },
          to: { entity: "plate", connector: "holes", at: [1, 0] },
        }),
      ),
    ).toEqual(["not-connected"]);
    expect(
      editor.dispatch({
        type: "Disconnect",
        from: { entity: "plate", connector: "holes", at: [0, 0] },
        to: { entity: "a", connector: "peg" },
      }).ok,
    ).toBe(true);
    expect(editor.model.entities.get("plate")?.components.mates).toEqual([
      {
        connector: "holes",
        at: [1, 0],
        other: { entity: "b", connector: "peg" },
      },
    ]);
  });

  it("rejects what is not there", () => {
    const editor = editorWith(...beamOnPost);
    expect(
      codes(
        editor.dispatch({
          type: "Disconnect",
          from: { entity: "beam", connector: "right" },
          to: { entity: "post", connector: "top" },
        }),
      ),
    ).toEqual(["not-connected"]);
    expect(
      codes(
        editor.dispatch({
          type: "Disconnect",
          from: { entity: "ghost", connector: "left" },
          to: { entity: "post", connector: "nope" },
        }),
      ),
    ).toEqual(["unknown-entity", "unknown-connector"]);
  });
});

describe("MoveEntity", () => {
  it("moves an anchored part and what its mates hold", () => {
    const editor = editorWith(...beamOnPost, {
      type: "MoveEntity",
      entity: "post",
      transform: { position: [2, 0, 0], yaw: Math.PI / 2 },
    });
    near(worldTransform(editor.model, "post").position, [2, 0, 0]);
    near(worldTransform(editor.model, "beam").position, [2, 1, 0]);
    expect(worldTransform(editor.model, "beam").yaw).toBeCloseTo(
      Math.PI / 2,
      9,
    );
  });

  it("moves a child relative to its parent", () => {
    const editor = editorWith(
      { type: "CreateEntity", id: "set", transform: { position: [1, 0, 0] } },
      {
        type: "CreateEntity",
        id: "post",
        instanceOf: "post@1",
        parent: "set",
        transform: { position: [0, 0, 0] },
      },
      {
        type: "MoveEntity",
        entity: "post",
        transform: { position: [0, 0, 2] },
      },
    );
    near(worldTransform(editor.model, "post").position, [1, 0, 2]);
    expect(editor.model.entities.get("post")?.components.parent).toBe("set");
  });

  it("places a part that was not placed", () => {
    const editor = editorWith(
      { type: "CreateEntity", id: "post", instanceOf: "post@1" },
      {
        type: "MoveEntity",
        entity: "post",
        transform: { position: [0, 0, 3] },
      },
    );
    near(worldTransform(editor.model, "post").position, [0, 0, 3]);
  });

  it("is rejected when it would break a mate to another anchored part", () => {
    const editor = editorWith(
      ...beamOnPost,
      {
        type: "CreateEntity",
        id: "post-2",
        instanceOf: "post@1",
        transform: { position: [1, 0, 0] },
      },
      {
        type: "Connect",
        from: { entity: "beam", connector: "right" },
        to: { entity: "post-2", connector: "top" },
      },
    );
    const result = editor.dispatch({
      type: "MoveEntity",
      entity: "post-2",
      transform: { position: [1.5, 0, 0] },
    });
    expect(codes(result)).toEqual(["mate-loop-inconsistent"]);
    // A part held by mates is not moved on its own, not even to where it already is:
    // a position of its own would stop it following what holds it.
    for (const position of [
      [0, 2, 0],
      [0, 1, 0],
    ] as const) {
      expect(
        codes(
          editor.dispatch({
            type: "MoveEntity",
            entity: "beam",
            transform: { position },
          }),
        ),
      ).toEqual(["placed-by-mates"]);
    }
    expect(
      editor.model.entities.get("beam")?.components.transform,
    ).toBeUndefined();
  });

  it("checks overlap for the parts it carries along", () => {
    // The post has no behaviours; the beam it carries has no-overlap.
    const editor = editorWith(...beamOnPost, {
      type: "CreateEntity",
      id: "wall",
      instanceOf: "beam@1",
      transform: { position: [5, 1, 0] },
    });
    expect(
      codes(
        editor.dispatch({
          type: "MoveEntity",
          entity: "post",
          transform: { position: [4.5, 0, 0] },
        }),
      ),
    ).toEqual(["parts-overlap"]);
  });

  it("moves a part held by mates once it is a child, relative to its parent", () => {
    const editor = editorWith(
      { type: "CreateEntity", id: "unit", transform: { position: [0, 0, 0] } },
      {
        type: "CreateEntity",
        id: "post",
        instanceOf: "post@1",
        parent: "unit",
        transform: { position: [0, 0, 0] },
      },
      {
        type: "CreateEntity",
        id: "post-2",
        instanceOf: "post@1",
        parent: "unit",
        transform: { position: [1, 0, 0] },
      },
      { type: "CreateEntity", id: "beam", instanceOf: "beam@1" },
      {
        type: "Connect",
        from: { entity: "beam", connector: "left" },
        to: { entity: "post", connector: "top" },
      },
      { type: "SetParent", entity: "beam", parent: "unit" },
      {
        type: "Disconnect",
        from: { entity: "beam", connector: "left" },
        to: { entity: "post", connector: "top" },
      },
      {
        type: "MoveEntity",
        entity: "beam",
        transform: { position: [0, 2, 0] },
      },
      {
        type: "MoveEntity",
        entity: "unit",
        transform: { position: [3, 0, 0] },
      },
    );
    near(worldTransform(editor.model, "beam").position, [3, 2, 0]);
  });

  it("judges the parts an adjusted move carries, not the ones it was sent with", () => {
    // A behaviour that turns every move of its entity into a move to x = 4.5.
    const pushAside: Behaviour = {
      type: "push-aside",
      parse: () => ({ ok: true, params: {} }),
      adjust: (command) =>
        command.type === "MoveEntity"
          ? { ...command, transform: { position: [4.5, 0, 0] } }
          : command,
    };
    const editor = createEditor({
      actor: "test",
      behaviours: [...builtInBehaviours, pushAside],
    });
    expect(editor.install(catalog).ok).toBe(true);
    for (const command of [
      ...beamOnPost,
      {
        type: "CreateEntity",
        id: "wall",
        instanceOf: "beam@1",
        transform: { position: [5, 1, 0] },
      },
      {
        type: "AttachBehaviour",
        entity: "post",
        behaviour: { type: "push-aside" },
      },
    ] as Command[]) {
      expect(editor.dispatch(command).ok).toBe(true);
    }
    // Sent to where the post already is, so as sent it carries nothing.
    expect(
      codes(
        editor.dispatch({
          type: "MoveEntity",
          entity: "post",
          transform: { position: [0, 0, 0] },
        }),
      ),
    ).toEqual(["parts-overlap"]);
  });

  it("rejects an unknown entity", () => {
    const editor = editorWith();
    expect(
      codes(
        editor.dispatch({
          type: "MoveEntity",
          entity: "ghost",
          transform: { position: [0, 0, 0] },
        }),
      ),
    ).toEqual(["unknown-entity"]);
  });

  it("is the only way to move: SetParent with only a transform is refused", () => {
    const editor = editorWith(...beamOnPost);
    expect(
      codes(
        editor.dispatch({
          type: "SetParent",
          entity: "post",
          transform: { position: [1, 0, 0] },
        }),
      ),
    ).toEqual(["no-parent"]);
  });
});

describe("edit commands as data", () => {
  it("parse", () => {
    expect(parseCommand({ type: "Disconnect", ...leftMate })).toEqual({
      type: "Disconnect",
      ...leftMate,
    });
    expect(
      parseCommand({
        type: "MoveEntity",
        entity: "post",
        transform: { position: [1, 2, 3], yaw: 1 },
      }),
    ).toEqual({
      type: "MoveEntity",
      entity: "post",
      transform: { position: [1, 2, 3], yaw: 1 },
    });
    expect(() => parseCommand({ type: "MoveEntity", entity: "post" })).toThrow(
      "transform",
    );
  });

  it("replay from their changes", () => {
    const editor = editorWith(
      ...beamOnPost,
      {
        type: "MoveEntity",
        entity: "post",
        transform: { position: [2, 0, 0] },
      },
      { type: "Disconnect", ...leftMate },
    );
    const log = JSON.parse(JSON.stringify(editor.log)) as typeof editor.log;
    const replayed = log.reduce(
      (m, entry) => applyChanges(m, entry.changes),
      emptyModel(),
    );
    expect(replayed.entities).toEqual(editor.model.entities);
  });
});

describe("ClearTransform", () => {
  it("leaves a part placed by its mates, which then move it", () => {
    // A beam placed on its own exactly where the post's top would hold it.
    const editor = editorWith(
      {
        type: "CreateEntity",
        id: "post",
        instanceOf: "post@1",
        transform: { position: [0, 0, 0] },
      },
      {
        type: "CreateEntity",
        id: "beam",
        instanceOf: "beam@1",
        transform: { position: [0, 1, 0] },
      },
      {
        type: "Connect",
        from: { entity: "beam", connector: "left" },
        to: { entity: "post", connector: "top" },
      },
      { type: "ClearTransform", entity: "beam" },
    );
    expect(editor.model.entities.get("beam")?.components.transform).toBe(
      undefined,
    );
    near(worldTransform(editor.model, "beam").position, [0, 1, 0]);
    // Before, moving the post would have pulled against the beam's own position.
    expect(
      editor.dispatch({
        type: "MoveEntity",
        entity: "post",
        transform: { position: [2, 0, 0] },
      }).ok,
    ).toBe(true);
    near(worldTransform(editor.model, "beam").position, [2, 1, 0]);
  });

  it("leaves a part with no mates unplaced", () => {
    const editor = editorWith(
      {
        type: "CreateEntity",
        id: "post",
        instanceOf: "post@1",
        transform: { position: [0, 0, 0] },
      },
      { type: "ClearTransform", entity: "post" },
    );
    expect(incomplete(editor.model)).toEqual([
      { entity: "post", kind: "unplaced" },
    ]);
  });

  it("refuses an entity without a transform of its own, or one that does not exist", () => {
    const editor = editorWith(...beamOnPost);
    expect(
      codes(editor.dispatch({ type: "ClearTransform", entity: "beam" })),
    ).toEqual(["no-transform"]);
    expect(
      codes(editor.dispatch({ type: "ClearTransform", entity: "nothing" })),
    ).toEqual(["unknown-entity"]);
  });

  it("parses", () => {
    expect(parseCommand({ type: "ClearTransform", entity: "beam" })).toEqual({
      type: "ClearTransform",
      entity: "beam",
    });
  });
});

describe("a connector required when available", () => {
  const optionalCatalog: Catalog = {
    name: "optional",
    connectorKinds: {
      back: { matesWith: ["wall"] },
      wall: { matesWith: ["back"] },
    },
    types: [
      {
        id: "cabinet@1",
        connectors: [
          {
            name: "back",
            kind: "back",
            frame: { position: [0, 0, 0] },
            required: "when-available",
          },
        ],
      },
      {
        id: "wall@1",
        connectors: [
          { name: "face", kind: "wall", frame: { position: [0, 0, 0] } },
        ],
      },
    ],
  };

  it("is a gap only while the model has something it could mate with", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(optionalCatalog).ok).toBe(true);
    editor.dispatch({
      type: "CreateEntity",
      id: "cabinet",
      instanceOf: "cabinet@1",
      transform: { position: [0, 0, 0] },
    });
    expect(incomplete(editor.model)).toEqual([]);
    editor.dispatch({
      type: "CreateEntity",
      id: "wall",
      instanceOf: "wall@1",
      transform: { position: [0, 0, -1] },
    });
    expect(incomplete(editor.model)).toEqual([
      { entity: "cabinet", kind: "unconnected", connector: "back" },
    ]);
  });

  it("does not count what the part itself offers, only what others do", () => {
    // A link whose hook is required when there is another link's eye to hang it on.
    const linkCatalog: Catalog = {
      name: "links",
      connectorKinds: {
        hook: { matesWith: ["eye"] },
        eye: { matesWith: ["hook"] },
      },
      types: [
        {
          id: "link@1",
          connectors: [
            {
              name: "hook",
              kind: "hook",
              frame: { position: [0, 0, 0] },
              required: "when-available",
            },
            { name: "eye", kind: "eye", frame: { position: [0, 1, 0] } },
          ],
        },
      ],
    };
    const editor = createEditor({ actor: "test" });
    expect(editor.install(linkCatalog).ok).toBe(true);
    const link = (id: string, x: number) =>
      editor.dispatch({
        type: "CreateEntity",
        id,
        instanceOf: "link@1",
        transform: { position: [x, 0, 0] },
      });
    link("a", 0);
    expect(incomplete(editor.model)).toEqual([]);
    link("b", 2);
    expect(incomplete(editor.model)).toEqual([
      { entity: "a", kind: "unconnected", connector: "hook" },
      { entity: "b", kind: "unconnected", connector: "hook" },
    ]);
  });

  it("is met for every part of a run once one part of it is mated", () => {
    const runCatalog: Catalog = {
      name: "run",
      connectorKinds: {
        back: { matesWith: ["wall"] },
        wall: { matesWith: ["back"] },
        side: { matesWith: ["side"] },
      },
      types: [
        {
          id: "section@1",
          connectors: [
            {
              name: "back",
              kind: "back",
              frame: { position: [0, 0, 0] },
              required: "when-available",
            },
            { name: "left", kind: "side", frame: { position: [-0.3, 0, 0.3] } },
            { name: "right", kind: "side", frame: { position: [0.3, 0, 0.3] } },
          ],
          run: { back: "back", left: "left", right: "right" },
        },
        {
          id: "wall@1",
          connectors: [
            { name: "face", kind: "wall", frame: { position: [0, 0, 0] } },
          ],
        },
      ],
    };
    const editor = createEditor({ actor: "test" });
    expect(editor.install(runCatalog).ok).toBe(true);
    for (const command of [
      {
        type: "CreateEntity",
        id: "wall",
        instanceOf: "wall@1",
        transform: { position: [0, 0, 0] },
      },
      { type: "CreateEntity", id: "a", instanceOf: "section@1" },
      { type: "CreateEntity", id: "b", instanceOf: "section@1" },
      {
        type: "Connect",
        from: { entity: "a", connector: "back" },
        to: { entity: "wall", connector: "face" },
      },
      {
        type: "Connect",
        from: { entity: "b", connector: "left" },
        to: { entity: "a", connector: "right" },
      },
    ] as Command[]) {
      expect(editor.dispatch(command).ok).toBe(true);
    }
    expect(incomplete(editor.model)).toEqual([]);
    editor.dispatch({
      type: "Disconnect",
      from: { entity: "a", connector: "back" },
      to: { entity: "wall", connector: "face" },
    });
    expect(
      incomplete(editor.model).filter((g) => g.kind === "unconnected"),
    ).toEqual([
      { entity: "a", kind: "unconnected", connector: "back" },
      { entity: "b", kind: "unconnected", connector: "back" },
    ]);
  });

  it("parses, and refuses other values", () => {
    expect(editorWithCatalog(optionalCatalog)).toBe(true);
    const bad = {
      ...optionalCatalog,
      types: [
        {
          id: "cabinet@1",
          connectors: [
            {
              name: "back",
              kind: "back",
              frame: { position: [0, 0, 0] },
              required: "sometimes",
            },
          ],
        },
      ],
    };
    expect(() =>
      parseCommand({ type: "InstallCatalog", catalog: bad }),
    ).toThrow(/when-available/);
  });
});

describe("how many a connector holds", () => {
  // A stove's line holds one hood; a hood needs a stove while one has room for it.
  const stoveCatalog = (holds: unknown = 1): Catalog =>
    ({
      name: "stoves",
      connectorKinds: {
        line: { matesWith: ["hook"] },
        hook: { matesWith: ["line"] },
      },
      types: [
        {
          id: "stove@1",
          connectors: [
            {
              name: "hood",
              kind: "line",
              frame: { position: [0, 0, 0] },
              line: { direction: [0, 1, 0], ends: [1, 2] },
              holds,
            },
          ],
        },
        {
          id: "hood@1",
          connectors: [
            {
              name: "stove",
              kind: "hook",
              frame: { position: [0, 0, 0] },
              required: "when-available",
            },
          ],
        },
      ],
    }) as Catalog;
  function kitchen(): Editor {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(stoveCatalog()).ok).toBe(true);
    for (const command of [
      {
        type: "CreateEntity",
        id: "stove",
        instanceOf: "stove@1",
        transform: { position: [0, 0, 0] },
      },
      { type: "CreateEntity", id: "a", instanceOf: "hood@1" },
      {
        type: "CreateEntity",
        id: "b",
        instanceOf: "hood@1",
        transform: { position: [3, 1, 0] },
      },
    ] as Command[]) {
      expect(editor.dispatch(command).ok).toBe(true);
    }
    return editor;
  }

  it("refuses a mate past what it holds", () => {
    const editor = kitchen();
    expect(
      editor.dispatch({
        type: "Connect",
        from: { entity: "a", connector: "stove" },
        to: { entity: "stove", connector: "hood" },
        along: 1,
      }).ok,
    ).toBe(true);
    expect(
      codes(
        editor.dispatch({
          type: "Connect",
          from: { entity: "b", connector: "stove" },
          to: { entity: "stove", connector: "hood" },
          along: 1.5,
        }),
      ),
    ).toEqual(["connector-full"]);
  });

  it("counts a connector required when available only while something has room for it", () => {
    const editor = kitchen();
    expect(incomplete(editor.model)).toEqual([
      { entity: "a", kind: "unplaced" },
      { entity: "a", kind: "unconnected", connector: "stove" },
      { entity: "b", kind: "unconnected", connector: "stove" },
    ]);
    editor.dispatch({
      type: "Connect",
      from: { entity: "a", connector: "stove" },
      to: { entity: "stove", connector: "hood" },
      along: 1,
    });
    // The stove has its hood: the other needs none.
    expect(incomplete(editor.model)).toEqual([]);
    expect(
      hasRoom(
        stoveCatalog().types[0]?.connectors?.[0] as ConnectorDef,
        editor.model.entities.get("stove")?.components.mates ?? [],
      ),
    ).toBe(false);
  });

  it("parses a whole number from 1, and is refused on a lattice", () => {
    expect(editorWithCatalog(stoveCatalog(2))).toBe(true);
    for (const bad of [0, 1.5, "one"]) {
      expect(() =>
        parseCommand({ type: "InstallCatalog", catalog: stoveCatalog(bad) }),
      ).toThrow(/holds: expected (a whole number from 1|a number)/);
    }
    const lattice = {
      ...stoveCatalog(),
      types: [
        {
          id: "panel@1",
          connectors: [
            {
              name: "holes",
              kind: "line",
              frame: { position: [0, 0, 0] },
              grid: { pitch: 0.1, columns: 2, rows: 2 },
              holds: 1,
            },
          ],
        },
      ],
    } as Catalog;
    const editor = createEditor({ actor: "test" });
    expect(codes(editor.install(lattice))).toEqual(["invalid-connector"]);
  });
});

function editorWithCatalog(catalog: Catalog): boolean {
  const parsed = parseCommand({ type: "InstallCatalog", catalog });
  return createEditor({ actor: "test" }).dispatch(parsed).ok;
}

describe("a connector that stands in for another (instead)", () => {
  // A hood hangs on a wall by its back, or on a stove's line instead.
  const hoodCatalog = (instead: string): Catalog => ({
    name: "hoods",
    connectorKinds: {
      back: { matesWith: ["wall"] },
      wall: { matesWith: ["back"] },
      held: { matesWith: ["holder"] },
      holder: { matesWith: ["held"] },
    },
    types: [
      {
        id: "hood@1",
        connectors: [
          {
            name: "back",
            kind: "back",
            frame: { position: [0, 1, 0] },
            required: true,
          },
          {
            name: "stove",
            kind: "held",
            frame: { position: [0, 0, 0] },
            instead,
          },
        ],
      },
      {
        id: "stove@1",
        connectors: [
          {
            name: "hood",
            kind: "holder",
            frame: { position: [0, 0, 0] },
            line: { direction: [0, 1, 0], ends: [1.4, 1.9] },
          },
        ],
      },
    ],
  });

  it("meets the requirement of the connector it names once mated", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(hoodCatalog("back")).ok).toBe(true);
    for (const command of [
      {
        type: "CreateEntity",
        id: "stove",
        instanceOf: "stove@1",
        transform: { position: [0, 0, 0] },
      },
      { type: "CreateEntity", id: "hood", instanceOf: "hood@1" },
    ] as Command[]) {
      expect(editor.dispatch(command).ok).toBe(true);
    }
    expect(incomplete(editor.model)).toEqual([
      { entity: "hood", kind: "unplaced" },
      { entity: "hood", kind: "unconnected", connector: "back" },
    ]);
    expect(
      editor.dispatch({
        type: "Connect",
        from: { entity: "hood", connector: "stove" },
        to: { entity: "stove", connector: "hood" },
        along: 1.5,
      }).ok,
    ).toBe(true);
    expect(incomplete(editor.model)).toEqual([]);
    expect(worldTransform(editor.model, "hood").position).toEqual([0, 1.5, 0]);
  });

  it("parses", () => {
    expect(editorWithCatalog(hoodCatalog("back"))).toBe(true);
    const bad = hoodCatalog("back") as unknown as {
      types: { connectors: { instead?: unknown }[] }[];
    };
    const connector = bad.types[0]?.connectors[1];
    if (connector) connector.instead = 3;
    expect(() =>
      parseCommand({ type: "InstallCatalog", catalog: bad }),
    ).toThrow(/instead/);
  });

  it("is refused naming itself, a missing connector, or on a line", () => {
    const codesOf = (catalog: Catalog) => {
      const editor = createEditor({ actor: "test" });
      const result = editor.install(catalog);
      return result.ok ? [] : result.violations.map((v) => v.code);
    };
    expect(codesOf(hoodCatalog("stove"))).toEqual(["invalid-connector"]);
    expect(codesOf(hoodCatalog("front"))).toEqual(["invalid-connector"]);
    const onLine = hoodCatalog("back");
    const hood = onLine.types[0];
    const [back, held] = hood?.connectors ?? [];
    if (!hood || !back || !held) throw new Error("no hood");
    const types = [
      {
        ...hood,
        connectors: [back, { ...held, line: { direction: [1, 0, 0] } }],
      },
      onLine.types[1],
    ];
    expect(codesOf({ ...onLine, types } as Catalog)).toEqual([
      "invalid-connector",
    ]);
  });
});

describe("a guide connector (snap)", () => {
  // A base section guides a wall cabinet along the wall, but the two are never mated.
  const guideCatalog = (extra: Record<string, unknown> = {}): Catalog => ({
    name: "guides",
    connectorKinds: {
      above: { matesWith: ["below"] },
      below: { matesWith: ["above"] },
    },
    types: [
      {
        id: "base@1",
        connectors: [
          {
            name: "above",
            kind: "above",
            frame: { position: [0, 0, 0] },
            line: { direction: [0, 1, 0] },
            snap: true,
          },
        ],
      },
      {
        id: "wall@1",
        connectors: [
          {
            name: "below",
            kind: "below",
            frame: { position: [0, 0, 0] },
            snap: true,
            ...extra,
          },
        ],
      },
    ],
  });
  const codesOf = (catalog: Catalog) => {
    const editor = createEditor({ actor: "test" });
    const result = editor.install(catalog);
    return result.ok ? [] : result.violations.map((v) => v.code);
  };

  it("parses, and is refused required or standing in for another", () => {
    expect(editorWithCatalog(guideCatalog())).toBe(true);
    const bad = guideCatalog() as unknown as {
      types: { connectors: { snap?: unknown }[] }[];
    };
    const connector = bad.types[1]?.connectors[0];
    if (connector) connector.snap = "yes";
    expect(() =>
      parseCommand({ type: "InstallCatalog", catalog: bad }),
    ).toThrow(/snap/);
    expect(codesOf(guideCatalog({ required: true }))).toEqual([
      "invalid-connector",
    ]);
    expect(codesOf(guideCatalog({ instead: "above" }))).toContain(
      "invalid-connector",
    );
  });

  it("is never mated", () => {
    const editor = createEditor({ actor: "test" });
    expect(editor.install(guideCatalog()).ok).toBe(true);
    for (const command of [
      {
        type: "CreateEntity",
        id: "base",
        instanceOf: "base@1",
        transform: { position: [0, 0, 0] },
      },
      { type: "CreateEntity", id: "wall", instanceOf: "wall@1" },
    ] as Command[]) {
      expect(editor.dispatch(command).ok).toBe(true);
    }
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "wall", connector: "below" },
      to: { entity: "base", connector: "above" },
      along: 1.5,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.violations.map((v) => v.code)).toContain("snap-only");
    }
  });
});
