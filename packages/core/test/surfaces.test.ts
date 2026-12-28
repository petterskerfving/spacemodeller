import { describe, expect, it } from "vitest";
import {
  type Catalog,
  createEditor,
  type DispatchResult,
  type DomainModule,
  parseCatalog,
  parseCommand,
  worldTransform,
} from "../src/index.js";

// A board is a surface 3 m along its x axis and 2 m up its y axis, facing +z. A tile hangs
// on it by its back (0.05 m behind its origin) and is a 0.5 m box that may not overlap
// others. A rail is a line, for mixing the two.
const catalog: Catalog = {
  name: "boards",
  connectorKinds: {
    board: { matesWith: ["tile"] },
    tile: { matesWith: ["board"] },
  },
  types: [
    {
      id: "board@1",
      connectors: [
        {
          name: "face",
          kind: "board",
          frame: { position: [0, 0, 0] },
          surface: {
            direction: [1, 0, 0],
            up: [0, 1, 0],
            ends: [0, 3],
            upEnds: [0, 2],
          },
        },
      ],
    },
    {
      id: "rail@1",
      connectors: [
        {
          name: "track",
          kind: "board",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0] },
        },
      ],
    },
    {
      id: "tile@1",
      connectors: [
        { name: "back", kind: "tile", frame: { position: [0, 0, -0.05] } },
      ],
      envelope: { size: [0.5, 0.5, 0.1], min: [-0.25, 0, -0.05] },
      behaviours: [{ type: "no-overlap" }],
    },
  ],
};

function setup(yaw = 0) {
  const editor = createEditor({ actor: "test" });
  expect(editor.install(catalog).ok).toBe(true);
  editor.dispatch({
    type: "CreateEntity",
    id: "board",
    instanceOf: "board@1",
    transform: { position: [1, 0, -2], yaw },
  });
  const face = { entity: "board", connector: "face" };
  const tile = (id: string, along?: number, up?: number) => {
    editor.dispatch({ type: "CreateEntity", id, instanceOf: "tile@1" });
    return editor.dispatch({
      type: "Connect",
      from: { entity: id, connector: "back" },
      to: face,
      ...(along === undefined ? {} : { along }),
      ...(up === undefined ? {} : { up }),
    });
  };
  const slide = (id: string, along: number, up?: number) =>
    editor.dispatch({
      type: "Slide",
      from: { entity: id, connector: "back" },
      to: face,
      along,
      ...(up === undefined ? {} : { up }),
    });
  return { editor, tile, slide, face };
}

function codes(result: DispatchResult) {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.violations.map((v) => v.code);
}

describe("surface connectors", () => {
  it("hangs a point anywhere along and up a surface, upright", () => {
    const { editor, tile } = setup();
    expect(tile("t", 1.2, 0.8).ok).toBe(true);
    const at = worldTransform(editor.model, "t");
    expect(at.position[0]).toBeCloseTo(2.2, 9);
    expect(at.position[1]).toBeCloseTo(0.8, 9);
    expect(at.position[2]).toBeCloseTo(-1.95, 9);
    expect(at.yaw).toBeCloseTo(0, 9);
    const mate = editor.model.entities.get("t")?.components.mates?.[0];
    expect(mate).toMatchObject({ along: 1.2, up: 0.8 });
  });

  it("turns with the surface's part", () => {
    const { editor, tile } = setup(Math.PI / 2);
    expect(tile("t", 1, 0.5).ok).toBe(true);
    const at = worldTransform(editor.model, "t");
    // Turned a quarter anticlockwise: along runs towards -z, the front faces +x.
    expect(at.position[0]).toBeCloseTo(1.05, 9);
    expect(at.position[1]).toBeCloseTo(0.5, 9);
    expect(at.position[2]).toBeCloseTo(-3, 9);
    expect(at.yaw).toBeCloseTo(Math.PI / 2, 9);
  });

  it("requires both along and up, finite and on the surface", () => {
    const { tile } = setup();
    expect(codes(tile("a"))).toEqual(["along-required"]);
    expect(codes(tile("b", 1))).toEqual(["up-required"]);
    expect(codes(tile("c", 1, Number.NaN))).toEqual(["invalid-up"]);
    expect(codes(tile("d", 3.5, 1))).toEqual(["off-the-surface"]);
    expect(codes(tile("e", 1, 2.5))).toEqual(["off-the-surface"]);
    expect(codes(tile("f", 1, -0.1))).toEqual(["off-the-surface"]);
  });

  it("refuses up where there is no surface", () => {
    const { editor } = setup();
    editor.dispatch({
      type: "CreateEntity",
      id: "rail",
      instanceOf: "rail@1",
      transform: { position: [0, 0, 0] },
    });
    editor.dispatch({ type: "CreateEntity", id: "t", instanceOf: "tile@1" });
    const result = editor.dispatch({
      type: "Connect",
      from: { entity: "t", connector: "back" },
      to: { entity: "rail", connector: "track" },
      along: 1,
      up: 1,
    });
    expect(codes(result)).toEqual(["not-a-surface"]);
  });

  it("slides along and up, keeping its height when up is left out", () => {
    const { editor, tile, slide } = setup();
    tile("t", 1, 0.5);
    expect(slide("t", 2).ok).toBe(true);
    let at = worldTransform(editor.model, "t");
    expect(at.position[0]).toBeCloseTo(3, 9);
    expect(at.position[1]).toBeCloseTo(0.5, 9);
    expect(slide("t", 2, 1.25).ok).toBe(true);
    at = worldTransform(editor.model, "t");
    expect(at.position[1]).toBeCloseTo(1.25, 9);
    expect(codes(slide("t", 2, 3))).toEqual(["off-the-surface"]);
  });

  it("lets no-overlap judge tiles side by side and above each other", () => {
    const { tile, slide } = setup();
    expect(tile("a", 1, 0).ok).toBe(true);
    expect(tile("b", 1, 0.5).ok).toBe(true);
    expect(codes(tile("c", 1.2, 0.2))).toContain("parts-overlap");
    expect(codes(slide("b", 1, 0.3))).toContain("parts-overlap");
  });

  it("parses a surface in a catalog and up in commands", () => {
    const parsed = parseCatalog(
      {
        name: "p",
        connectorKinds: { k: { matesWith: ["k"] } },
        types: [
          {
            id: "w@1",
            connectors: [
              {
                name: "s",
                kind: "k",
                frame: { position: [0, 0, 0] },
                surface: {
                  direction: [1, 0, 0],
                  up: [0, 1, 0],
                  upEnds: [0, 2.4],
                },
              },
            ],
            run: { back: "s", left: "s", right: "s", up: 2.23 },
          },
        ],
      },
      "p",
    );
    expect(parsed.types[0]?.connectors?.[0]?.surface).toEqual({
      direction: [1, 0, 0],
      up: [0, 1, 0],
      upEnds: [0, 2.4],
    });
    expect(parsed.types[0]?.run?.up).toBe(2.23);
    const ref = { entity: "a", connector: "b" };
    expect(
      parseCommand({ type: "Connect", from: ref, to: ref, along: 1, up: 2 }),
    ).toMatchObject({ up: 2 });
    expect(
      parseCommand({ type: "Slide", from: ref, to: ref, along: 1, up: 2 }),
    ).toMatchObject({ up: 2 });
    expect(() =>
      parseCatalog(
        {
          name: "p",
          connectorKinds: {},
          types: [
            {
              id: "w@1",
              connectors: [
                {
                  name: "s",
                  kind: "k",
                  frame: { position: [0, 0, 0] },
                  surface: { direction: [0, 0, 0], up: [0, 1, 0] },
                },
              ],
            },
          ],
        },
        "p",
      ),
    ).toThrow(/not zero/);
  });

  it("refuses a surface that is also a line or required, or whose axes are parallel", () => {
    const bad = (surface: object, extra: object = {}): Catalog => ({
      name: "bad",
      connectorKinds: { k: { matesWith: ["k"] } },
      types: [
        {
          id: "x@1",
          connectors: [
            {
              name: "s",
              kind: "k",
              frame: { position: [0, 0, 0] },
              surface: surface as never,
              ...extra,
            },
          ],
        },
      ],
    });
    const install = (c: Catalog) => {
      const editor = createEditor({ actor: "test" });
      const result = editor.install(c);
      return result.ok ? [] : result.violations.map((v) => v.code);
    };
    expect(install(bad({ direction: [1, 0, 0], up: [2, 0, 0] }))).toContain(
      "invalid-connector",
    );
    expect(
      install(bad({ direction: [1, 0, 0], up: [0, 1, 0] }, { required: true })),
    ).toContain("invalid-connector");
    expect(
      install(
        bad(
          { direction: [1, 0, 0], up: [0, 1, 0] },
          { line: { direction: [1, 0, 0] } },
        ),
      ),
    ).toContain("invalid-connector");
    expect(install(bad({ direction: [1, 0, 0], up: [0, 1, 0] }))).toEqual([]);
  });

  it("takes a surface a module derives, unbounded upwards", () => {
    const wall: DomainModule = {
      name: "walls",
      components: { "walls/wall": (v) => v as never },
      connectors(model, id) {
        return model.entities.get(id)?.components.ext?.["walls/wall"]
          ? [
              {
                name: "face",
                kind: "board",
                frame: { position: [0, 0, 0] },
                surface: {
                  direction: [1, 0, 0],
                  up: [0, 1, 0],
                  upEnds: [0, Number.POSITIVE_INFINITY],
                },
              },
            ]
          : [];
      },
    };
    const editor = createEditor({ actor: "test", modules: [wall] });
    editor.install(catalog);
    editor.dispatch({
      type: "CreateEntity",
      id: "w",
      transform: { position: [0, 0, 0] },
      ext: { "walls/wall": true },
    });
    editor.dispatch({ type: "CreateEntity", id: "t", instanceOf: "tile@1" });
    const face = { entity: "w", connector: "face" };
    const back = { entity: "t", connector: "back" };
    expect(
      codes(
        editor.dispatch({
          type: "Connect",
          from: back,
          to: face,
          along: 5,
          up: -1,
        }),
      ),
    ).toEqual(["off-the-surface"]);
    expect(
      editor.dispatch({
        type: "Connect",
        from: back,
        to: face,
        along: 5,
        up: 40,
      }).ok,
    ).toBe(true);
    expect(worldTransform(editor.model, "t").position[1]).toBeCloseTo(40, 9);
  });
});
