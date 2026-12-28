import { describe, expect, it } from "vitest";
import {
  applyChanges,
  type Catalog,
  connectorDefinition,
  connectorsOf,
  createEditor,
  type DispatchResult,
  type DomainModule,
  emptyModel,
  parseCatalog,
  parseCommand,
  worldTransform,
} from "../src/index.js";

// A rail is a 2 m line along its x axis, 1 m up. A hook hangs on it by its back (0.1 m
// behind its origin) and is a 0.4 m wide box that may not overlap others. A slope is a
// line without end that climbs 4 m for every 3 m it runs.
const catalog: Catalog = {
  name: "rails",
  connectorKinds: {
    track: { matesWith: ["hook"] },
    hook: { matesWith: ["track", "hook"] },
  },
  types: [
    {
      id: "rail@1",
      connectors: [
        {
          name: "track",
          kind: "track",
          frame: { position: [0, 1, 0] },
          line: { direction: [1, 0, 0], length: 2 },
        },
      ],
    },
    {
      id: "slope@1",
      connectors: [
        {
          name: "track",
          kind: "track",
          frame: { position: [0, 0, 0] },
          line: { direction: [3, 4, 0] },
        },
      ],
    },
    {
      id: "hook@1",
      connectors: [
        { name: "back", kind: "hook", frame: { position: [0, 0, -0.1] } },
        { name: "front", kind: "hook", frame: { position: [0, 0, 0.1] } },
      ],
      envelope: { size: [0.4, 0.3, 0.2], min: [-0.2, 0, -0.1] },
      behaviours: [{ type: "no-overlap" }],
    },
  ],
};

function setup(rail: { position: [number, number, number]; yaw?: number }) {
  const editor = createEditor({ actor: "test" });
  editor.install(catalog);
  editor.dispatch({
    type: "CreateEntity",
    id: "rail",
    instanceOf: "rail@1",
    transform: rail,
  });
  const hook = (id: string, along?: number) => {
    editor.dispatch({ type: "CreateEntity", id, instanceOf: "hook@1" });
    return editor.dispatch({
      type: "Connect",
      from: { entity: id, connector: "back" },
      to: { entity: "rail", connector: "track" },
      ...(along === undefined ? {} : { along }),
    });
  };
  const slide = (id: string, along: number) =>
    editor.dispatch({
      type: "Slide",
      from: { entity: id, connector: "back" },
      to: { entity: "rail", connector: "track" },
      along,
    });
  return { editor, hook, slide };
}

function codes(result: DispatchResult) {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.violations.map((v) => v.code);
}

function expectAt(actual: readonly number[], expected: readonly number[]) {
  expected.forEach((c, i) => {
    expect(actual[i]).toBeCloseTo(c, 9);
  });
}

describe("a point connector mated with a line", () => {
  it("sits the given metres along it and takes its facing", () => {
    const { editor, hook } = setup({ position: [5, 0, 5] });
    expect(hook("h", 0.5).ok).toBe(true);
    const placed = worldTransform(editor.model, "h");
    expectAt(placed.position, [5.5, 1, 5.1]);
    expect(placed.yaw).toBeCloseTo(0, 9);
  });

  it("follows the line's part when it is turned", () => {
    const { editor, hook } = setup({ position: [5, 0, 5], yaw: Math.PI / 2 });
    hook("h", 0.5);
    const placed = worldTransform(editor.model, "h");
    // Turned a quarter, the rail runs along -z and the hook's back faces -x.
    expectAt(placed.position, [5.1, 1, 4.5]);
    expect(placed.yaw).toBeCloseTo(Math.PI / 2, 9);
  });

  it("rises along a climbing line and stays upright", () => {
    const editor = createEditor({ actor: "test" });
    editor.install(catalog);
    editor.dispatch({
      type: "CreateEntity",
      id: "slope",
      instanceOf: "slope@1",
      transform: { position: [0, 0, 0] },
    });
    editor.dispatch({ type: "CreateEntity", id: "h", instanceOf: "hook@1" });
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "h", connector: "back" },
      to: { entity: "slope", connector: "track" },
      along: 5,
    });
    expect(result.ok).toBe(true);
    const placed = worldTransform(editor.model, "h");
    // 5 m along a 3-4-5 slope: 3 m across and 4 m up, from its back at z = -0.1.
    expectAt(placed.position, [3, 4, 0.1]);
    expect(placed.yaw).toBeCloseTo(0, 9);
  });

  it("allows any place on a line without end, before its start too", () => {
    const editor = createEditor({ actor: "test" });
    editor.install(catalog);
    editor.dispatch({
      type: "CreateEntity",
      id: "slope",
      instanceOf: "slope@1",
      transform: { position: [0, 0, 0] },
    });
    editor.dispatch({ type: "CreateEntity", id: "h", instanceOf: "hook@1" });
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "h", connector: "back" },
      to: { entity: "slope", connector: "track" },
      along: -50,
    });
    expect(result.ok).toBe(true);
    expectAt(worldTransform(editor.model, "h").position, [-30, -40, 0.1]);
  });

  it("records the place on both sides of the mate", () => {
    const { editor, hook } = setup({ position: [0, 0, 0] });
    hook("h", 0.75);
    expect(editor.model.entities.get("h")?.components.mates).toEqual([
      {
        connector: "back",
        other: { entity: "rail", connector: "track" },
        along: 0.75,
      },
    ]);
    expect(editor.model.entities.get("rail")?.components.mates).toEqual([
      {
        connector: "track",
        other: { entity: "h", connector: "back" },
        along: 0.75,
      },
    ]);
  });

  it("lets a line take several mates", () => {
    const { editor, hook } = setup({ position: [0, 0, 0] });
    expect(hook("a", 0.5).ok).toBe(true);
    expect(hook("b", 1.5).ok).toBe(true);
    expect(editor.model.entities.get("rail")?.components.mates).toHaveLength(2);
  });

  it("allows the ends of a segment", () => {
    const { hook } = setup({ position: [0, 0, 0] });
    expect(hook("a", 0).ok).toBe(true);
    expect(hook("b", 2).ok).toBe(true);
  });

  it("refuses a place off the segment", () => {
    const { hook } = setup({ position: [0, 0, 0] });
    expect(codes(hook("a", 2.5))).toContain("off-the-line");
    expect(codes(hook("b", -0.1))).toContain("off-the-line");
  });

  it("asks how far along when one side is a line", () => {
    const { hook } = setup({ position: [0, 0, 0] });
    expect(codes(hook("a"))).toContain("along-required");
  });

  it("refuses a place along when neither side is a line", () => {
    const { editor } = setup({ position: [0, 0, 0] });
    editor.dispatch({
      type: "CreateEntity",
      id: "a",
      instanceOf: "hook@1",
      transform: { position: [3, 0, 0] },
    });
    editor.dispatch({ type: "CreateEntity", id: "b", instanceOf: "hook@1" });
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "b", connector: "back" },
      to: { entity: "a", connector: "front" },
      along: 1,
    });
    expect(codes(result)).toContain("not-a-line");
  });

  it("refuses a line mated with a line", () => {
    const { editor } = setup({ position: [0, 0, 0] });
    editor.dispatch({
      type: "CreateEntity",
      id: "other",
      instanceOf: "rail@1",
    });
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "other", connector: "track" },
      to: { entity: "rail", connector: "track" },
      along: 1,
    });
    expect(codes(result)).toContain("line-to-line");
  });

  it("refuses a hook that would overlap another on the line", () => {
    const { hook } = setup({ position: [0, 0, 0] });
    hook("a", 0.5);
    expect(codes(hook("b", 0.7))).toContain("parts-overlap");
  });

  it("replays from the stored changes", () => {
    const { editor, hook } = setup({ position: [1, 0, 0] });
    hook("h", 0.5);
    const replayed = editor.log.reduce(
      (m, entry) => applyChanges(m, entry.changes),
      emptyModel(),
    );
    expectAt(worldTransform(replayed, "h").position, [1.5, 1, 0.1]);
  });
});

describe("Slide", () => {
  it("moves a mated part along its line", () => {
    const { editor, hook, slide } = setup({ position: [0, 0, 0] });
    hook("h", 0.5);
    expect(slide("h", 1.25).ok).toBe(true);
    expectAt(worldTransform(editor.model, "h").position, [1.25, 1, 0.1]);
    expect(
      editor.model.entities.get("rail")?.components.mates?.[0]?.along,
    ).toBe(1.25);
  });

  it("takes the connectors in either order", () => {
    const { editor, hook } = setup({ position: [0, 0, 0] });
    hook("h", 0.5);
    const result = editor.dispatch({
      type: "Slide",
      from: { entity: "rail", connector: "track" },
      to: { entity: "h", connector: "back" },
      along: 1,
    });
    expect(result.ok).toBe(true);
    expectAt(worldTransform(editor.model, "h").position, [1, 1, 0.1]);
  });

  it("moves what moves with the part", () => {
    const { editor, hook, slide } = setup({ position: [0, 0, 0] });
    hook("h", 0.5);
    editor.dispatch({
      type: "CreateEntity",
      id: "tag",
      parent: "h",
      transform: { position: [0, 0.3, 0] },
    });
    slide("h", 1);
    expectAt(worldTransform(editor.model, "tag").position, [1, 1.3, 0.1]);
  });

  it("can be undone", () => {
    const { editor, hook, slide } = setup({ position: [0, 0, 0] });
    hook("h", 0.5);
    slide("h", 1.5);
    expect(editor.undo().ok).toBe(true);
    expectAt(worldTransform(editor.model, "h").position, [0.5, 1, 0.1]);
  });

  it("refuses a place off the segment", () => {
    const { hook, slide } = setup({ position: [0, 0, 0] });
    hook("h", 0.5);
    expect(codes(slide("h", 3))).toContain("off-the-line");
  });

  it("refuses sliding into another part", () => {
    const { hook, slide } = setup({ position: [0, 0, 0] });
    hook("a", 0.5);
    hook("b", 1.5);
    expect(codes(slide("b", 0.8))).toContain("parts-overlap");
  });

  it("slides several parts in one command, judged where they all end up", () => {
    // Three hooks touching, 0.4 m wide: one at a time, the first runs into the next.
    const { editor, hook, slide } = setup({ position: [0, 0, 0] });
    hook("a", 0.4);
    hook("b", 0.8);
    hook("c", 1.2);
    expect(codes(slide("a", 0.5))).toContain("parts-overlap");
    const move = (id: string, along: number) => ({
      from: { entity: id, connector: "back" },
      to: { entity: "rail", connector: "track" },
      along,
    });
    const result = editor.dispatch({
      type: "Slide",
      ...move("a", 0.5),
      with: [move("b", 0.9), move("c", 1.3)],
    });
    expect(result.ok).toBe(true);
    expectAt(worldTransform(editor.model, "a").position, [0.5, 1, 0.1]);
    expectAt(worldTransform(editor.model, "c").position, [1.3, 1, 0.1]);
    // One step: undone, all three are back.
    expect(editor.undo().ok).toBe(true);
    expectAt(worldTransform(editor.model, "b").position, [0.8, 1, 0.1]);
    // Still refused where they end up in each other's way, or off the line.
    expect(
      codes(
        editor.dispatch({
          type: "Slide",
          ...move("a", 0.6),
          with: [move("b", 0.9)],
        }),
      ),
    ).toContain("parts-overlap");
    expect(
      codes(
        editor.dispatch({
          type: "Slide",
          ...move("a", 0.5),
          with: [move("c", 3)],
        }),
      ),
    ).toContain("off-the-line");
  });

  it("reads the further slides of a command", () => {
    const ref = { entity: "h", connector: "back" };
    const rail = { entity: "rail", connector: "track" };
    expect(
      parseCommand({
        type: "Slide",
        from: ref,
        to: rail,
        along: 1,
        with: [{ from: ref, to: rail, along: 2, up: 0.5 }],
      }),
    ).toEqual({
      type: "Slide",
      from: ref,
      to: rail,
      along: 1,
      with: [{ from: ref, to: rail, along: 2, up: 0.5 }],
    });
    expect(() =>
      parseCommand({
        type: "Slide",
        from: ref,
        to: rail,
        along: 1,
        with: [{ from: ref, to: rail, along: 2, type: "Slide" }],
      }),
    ).toThrow(/unknown field type/);
  });

  it("refuses connectors that are not mated", () => {
    const { editor, slide } = setup({ position: [0, 0, 0] });
    editor.dispatch({ type: "CreateEntity", id: "h", instanceOf: "hook@1" });
    expect(codes(slide("h", 1))).toContain("not-connected");
  });

  it("refuses a mate without a line", () => {
    const { editor } = setup({ position: [0, 0, 0] });
    editor.dispatch({
      type: "CreateEntity",
      id: "a",
      instanceOf: "hook@1",
      transform: { position: [3, 0, 0] },
    });
    editor.dispatch({ type: "CreateEntity", id: "b", instanceOf: "hook@1" });
    editor.dispatch({
      type: "Connect",
      from: { entity: "b", connector: "back" },
      to: { entity: "a", connector: "front" },
    });
    const result = editor.dispatch({
      type: "Slide",
      from: { entity: "b", connector: "back" },
      to: { entity: "a", connector: "front" },
      along: 1,
    });
    expect(codes(result)).toContain("not-a-line");
  });
});

describe("lines in catalogs", () => {
  const withConnector = (extra: Record<string, unknown>): Catalog => ({
    name: "bad",
    connectorKinds: { track: { matesWith: ["track"] } },
    types: [
      {
        id: "bad@1",
        connectors: [
          {
            name: "track",
            kind: "track",
            frame: { position: [0, 0, 0] },
            line: { direction: [1, 0, 0] },
            ...extra,
          },
        ],
      },
    ],
  });

  it("refuses a line that is also a lattice or required", () => {
    for (const extra of [
      { required: true },
      { grid: { pitch: 0.1, columns: 2, rows: 2 } },
    ]) {
      const editor = createEditor({ actor: "test" });
      expect(codes(editor.install(withConnector(extra)))).toContain(
        "invalid-connector",
      );
    }
  });

  it("parses lines, and refuses a direction of zero", () => {
    expect(parseCatalog(JSON.parse(JSON.stringify(catalog)))).toEqual(catalog);
    const zero = JSON.parse(JSON.stringify(withConnector({})));
    zero.types[0].connectors[0].line.direction = [0, 0, 0];
    expect(() => parseCatalog(zero)).toThrow(/not zero/);
  });

  it("parses ends, and refuses ends out of order or with a length", () => {
    const withEnds = JSON.parse(JSON.stringify(withConnector({})));
    const line = withEnds.types[0].connectors[0].line;
    delete line.length;
    line.ends = [-1, 1.5];
    expect(
      parseCatalog(withEnds).types[0]?.connectors?.[0]?.line?.ends,
    ).toEqual([-1, 1.5]);
    line.ends = [1, 1];
    expect(() => parseCatalog(withEnds)).toThrow(/above ends\[0\]/);
    line.ends = [0, 1];
    line.length = 1;
    expect(() => parseCatalog(withEnds)).toThrow(/not both/);
  });

  it("refuses a place past the ends of a line with ends", () => {
    const editor = createEditor({ actor: "test" });
    const withEnds: Catalog = {
      ...catalog,
      types: catalog.types.map((t) =>
        t.id === "rail@1"
          ? {
              ...t,
              connectors: [
                {
                  name: "track",
                  kind: "track",
                  frame: { position: [0, 1, 0] },
                  line: { direction: [1, 0, 0], ends: [-1, 1] },
                },
              ],
            }
          : t,
      ),
    };
    editor.install(withEnds);
    editor.dispatch({
      type: "CreateEntity",
      id: "rail",
      instanceOf: "rail@1",
      transform: { position: [0, 0, 0] },
    });
    const hook = (id: string, along: number) => {
      editor.dispatch({ type: "CreateEntity", id, instanceOf: "hook@1" });
      return editor.dispatch({
        type: "Connect",
        from: { entity: id, connector: "back" },
        to: { entity: "rail", connector: "track" },
        along,
      });
    };
    expect(hook("a", -0.8).ok).toBe(true);
    expect(codes(hook("b", 1.2))).toContain("off-the-line");
    expect(codes(hook("c", -1.1))).toContain("off-the-line");
  });

  it("parses Connect with along, and Slide", () => {
    const connect = {
      type: "Connect",
      from: { entity: "h", connector: "back" },
      to: { entity: "rail", connector: "track" },
      along: 0.5,
    };
    const slide = { ...connect, type: "Slide" };
    expect(parseCommand(connect)).toEqual(connect);
    expect(parseCommand(slide)).toEqual(slide);
    expect(() => parseCommand({ ...slide, along: undefined })).toThrow();
  });
});

describe("a line a domain module derives", () => {
  // A track entity's module gives it a line of the length its component says.
  const tracks: DomainModule = {
    name: "test",
    components: {
      "test/track": (value) => {
        if (typeof value !== "number" || value <= 0) {
          throw new Error("expected a length above 0");
        }
        return value;
      },
    },
    connectors: (model, id) => {
      const length = model.entities.get(id)?.components.ext?.["test/track"];
      return typeof length === "number"
        ? [
            {
              name: "track",
              kind: "track",
              frame: { position: [0, 0, 0] },
              line: { direction: [0, 0, 1], length },
            },
          ]
        : [];
    },
  };

  it("is mated and slid along like a catalog line", () => {
    const editor = createEditor({ actor: "test", modules: [tracks] });
    editor.install(catalog);
    editor.dispatch({
      type: "CreateEntity",
      id: "edge",
      transform: { position: [0, 0, 0] },
      ext: { "test/track": 3 },
    });
    editor.dispatch({ type: "CreateEntity", id: "h", instanceOf: "hook@1" });
    const back = { entity: "h", connector: "back" };
    const track = { entity: "edge", connector: "track" };
    expect(
      editor.dispatch({ type: "Connect", from: back, to: track, along: 1 }).ok,
    ).toBe(true);
    expectAt(worldTransform(editor.model, "h").position, [0, 0, 1.1]);

    expect(
      codes(
        editor.dispatch({ type: "Slide", from: back, to: track, along: 4 }),
      ),
    ).toContain("off-the-line");
    // Lengthening the track makes room.
    editor.dispatch({
      type: "SetDomainComponent",
      entity: "edge",
      component: "test/track",
      value: 5,
    });
    expect(
      editor.dispatch({ type: "Slide", from: back, to: track, along: 4 }).ok,
    ).toBe(true);
    expectAt(worldTransform(editor.model, "h").position, [0, 0, 4.1]);
  });
});

describe("lines that cannot be used", () => {
  const withLine = (line: Record<string, unknown>): Catalog =>
    ({
      name: "bad",
      connectorKinds: {
        track: { matesWith: ["hook"] },
        hook: { matesWith: ["track"] },
      },
      types: [
        {
          id: "bad@1",
          connectors: [
            {
              name: "track",
              kind: "track",
              frame: { position: [0, 0, 0] },
              line,
            },
          ],
        },
      ],
    }) as unknown as Catalog;

  it("refuses installing a line with no direction, or a length of 0 or less", () => {
    for (const line of [
      { direction: [0, 0, 0] },
      { direction: [1, 0, 0], length: 0 },
      { direction: [1, 0, 0], length: -1 },
      { direction: [Number.NaN, 0, 0] },
    ]) {
      const editor = createEditor({ actor: "test" });
      expect(codes(editor.install(withLine(line)))).toContain(
        "invalid-connector",
      );
    }
  });

  it("takes a line's usual place, and refuses one that is not on it", () => {
    const install = (line: Record<string, unknown>) =>
      createEditor({ actor: "test" }).install(withLine(line));
    const up = { direction: [0, 1, 0] };
    expect(install({ ...up, usual: 1.45 }).ok).toBe(true);
    expect(install({ ...up, ends: [1, 2], usual: 1 }).ok).toBe(true);
    for (const line of [
      { ...up, usual: Number.NaN },
      { ...up, ends: [1, 2], usual: 0.5 },
      { ...up, length: 1, usual: 1.5 },
    ])
      expect(codes(install(line))).toContain("invalid-connector");
    const read = JSON.parse(JSON.stringify(withLine({ ...up, usual: 1.45 })));
    expect(parseCatalog(read)).toEqual(read);
    read.types[0].connectors[0].line.usual = "high";
    expect(() => parseCatalog(read)).toThrow(/a number/);
  });

  it("refuses mating with a derived line that has no direction", () => {
    const flat: DomainModule = {
      name: "test",
      components: { "test/flat": () => true },
      connectors: (model, id) =>
        model.entities.get(id)?.components.ext?.["test/flat"]
          ? [
              {
                name: "track",
                kind: "track",
                frame: { position: [0, 0, 0] },
                line: { direction: [0, 0, 0] },
              },
            ]
          : [],
    };
    const editor = createEditor({ actor: "test", modules: [flat] });
    editor.install(catalog);
    editor.dispatch({
      type: "CreateEntity",
      id: "edge",
      transform: { position: [0, 0, 0] },
      ext: { "test/flat": true },
    });
    editor.dispatch({ type: "CreateEntity", id: "h", instanceOf: "hook@1" });
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "h", connector: "back" },
      to: { entity: "edge", connector: "track" },
      along: 1,
    });
    expect(codes(result)).toContain("invalid-connector");
  });

  it("refuses a place along that is not a finite number", () => {
    const { hook } = setup({ position: [0, 0, 0] });
    expect(codes(hook("a", Number.POSITIVE_INFINITY))).toContain(
      "invalid-along",
    );
    expect(codes(hook("b", Number.NaN))).toContain("invalid-along");
  });
});

describe("connectorDefinition", () => {
  it("gives a lattice's definition with or without its coordinates", () => {
    const editor = createEditor({ actor: "test" });
    editor.install({
      name: "plates",
      connectorKinds: { hole: { matesWith: ["hole"] } },
      types: [
        {
          id: "plate@1",
          connectors: [
            {
              name: "hole",
              kind: "hole",
              frame: { position: [0, 0, 0] },
              grid: { pitch: 0.032, columns: 2, rows: 3 },
            },
          ],
        },
      ],
    });
    editor.dispatch({ type: "CreateEntity", id: "p", instanceOf: "plate@1" });
    for (const ref of [
      { entity: "p", connector: "hole" },
      { entity: "p", connector: "hole", at: [1, 2] as const },
    ]) {
      expect(connectorDefinition(editor.model, ref)?.grid?.rows).toBe(3);
    }
    expect(
      connectorDefinition(editor.model, { entity: "p", connector: "none" }),
    ).toBeUndefined();
    expect(
      connectorDefinition(editor.model, { entity: "gone", connector: "hole" }),
    ).toBeUndefined();
  });
});

describe("connectorsOf", () => {
  it("lists a type's connectors, or those a module derives", () => {
    const module: DomainModule = {
      name: "test",
      components: { "test/flat": () => true },
      connectors: (model, id) =>
        model.entities.get(id)?.components.ext?.["test/flat"] === undefined
          ? []
          : [
              {
                name: "edge",
                kind: "track",
                frame: { position: [0, 0, 0] },
                line: { direction: [1, 0, 0] },
              },
              {
                name: "track",
                kind: "track",
                frame: { position: [0, 0, 0] },
                line: { direction: [1, 0, 0] },
              },
            ],
    };
    const editor = createEditor({ actor: "test", modules: [module] });
    editor.install(catalog);
    editor.dispatch({
      type: "CreateEntity",
      id: "r",
      instanceOf: "rail@1",
      transform: { position: [0, 0, 0] },
    });
    editor.dispatch({
      type: "CreateEntity",
      id: "flat",
      transform: { position: [0, 0, 0] },
      ext: { "test/flat": true },
    });
    expect(connectorsOf(editor.model, "r").map((c) => c.name)).toEqual([
      "track",
    ]);
    expect(connectorsOf(editor.model, "flat").map((c) => c.name)).toEqual([
      "edge",
      "track",
    ]);
    expect(connectorsOf(editor.model, "gone")).toEqual([]);
  });
});
