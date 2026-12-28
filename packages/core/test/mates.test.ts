import { describe, expect, it } from "vitest";
import {
  type Catalog,
  createEditor,
  type EntityId,
  worldTransform,
} from "../src/index.js";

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
          frame: { position: [0.018, 0, 0] },
          grid: { pitch: 0.032, columns: 9, rows: 25 },
        },
        { name: "face", kind: "rest", frame: { position: [0, 0, 0] } },
      ],
    },
    {
      id: "pin@1",
      connectors: [
        { name: "peg", kind: "peg", frame: { position: [0, 0, 0] } },
        { name: "ledge", kind: "rest", frame: { position: [0.004, 0.002, 0] } },
      ],
    },
    {
      id: "cap@1",
      connectors: [
        { name: "base", kind: "rest", frame: { position: [0, 0, 0] } },
      ],
    },
    // Rests on two ledges 0.16 m apart (z), as a shelf rests on two pins.
    ...[
      ["beam@1", 0.16],
      ["beam-loose@1", 0.16005], // within the 0.1 mm tolerance
      ["beam-off@1", 0.1602], // outside it
    ].map(([id, gap]) => ({
      id: id as string,
      connectors: [
        { name: "a", kind: "rest", frame: { position: [0, 0, 0] as const } },
        {
          name: "b",
          kind: "rest",
          frame: { position: [0, 0, gap as number] as const },
        },
      ],
    })),
  ],
};

function setup() {
  const editor = createEditor({ actor: "test" });
  editor.install(catalog);
  const make = (
    id: EntityId,
    type: string,
    transform?: { position: [number, number, number]; yaw?: number },
  ) =>
    editor.dispatch({
      type: "CreateEntity",
      id,
      instanceOf: type,
      ...(transform ? { transform } : {}),
    });
  const plugIn = (pin: EntityId, plate: EntityId, at: [number, number]) =>
    editor.dispatch({
      type: "Connect",
      from: { entity: pin, connector: "peg" },
      to: { entity: plate, connector: "hole", at },
    });
  const rest = (
    from: EntityId,
    fromConnector: string,
    to: EntityId,
    toConnector: string,
  ) =>
    editor.dispatch({
      type: "Connect",
      from: { entity: from, connector: fromConnector },
      to: { entity: to, connector: toConnector },
    });
  return { editor, make, plugIn, rest };
}

function codes(result: {
  ok: boolean;
  violations?: readonly { code: string }[];
}) {
  expect(result.ok).toBe(false);
  return (result.violations ?? []).map((v) => v.code);
}

describe("placement from mates", () => {
  it("places a part at a lattice connector of an anchored part", () => {
    const { editor, make, plugIn } = setup();
    make("plate", "plate@1", { position: [1, 0, 0] });
    make("pin", "pin@1");

    expect(plugIn("pin", "plate", [2, 3]).ok).toBe(true);

    const { position, yaw } = worldTransform(editor.model, "pin");
    expect(position[0]).toBeCloseTo(1.018, 9);
    expect(position[1]).toBeCloseTo(3 * 0.032, 9);
    expect(position[2]).toBeCloseTo(2 * 0.032, 9);
    expect(yaw).toBeCloseTo(0, 9);
  });

  it("follows the anchor's rotation", () => {
    const { editor, make, plugIn } = setup();
    make("plate", "plate@1", { position: [1, 0, 0.288], yaw: Math.PI });
    make("pin", "pin@1");
    plugIn("pin", "plate", [2, 3]);

    const { position, yaw } = worldTransform(editor.model, "pin");
    expect(position[0]).toBeCloseTo(1 - 0.018, 9);
    expect(position[1]).toBeCloseTo(3 * 0.032, 9);
    expect(position[2]).toBeCloseTo(0.288 - 2 * 0.032, 9);
    expect(yaw).toBeCloseTo(Math.PI, 9);
  });

  it("places along a chain, whichever side of the mate is `from`", () => {
    const { editor, make, plugIn, rest } = setup();
    make("plate", "plate@1", { position: [0, 0, 0] });
    make("pin", "pin@1");
    make("cap", "cap@1");
    plugIn("pin", "plate", [0, 1]);
    // `from` is the placed part's neighbour here: the cap is placed from the pin's ledge.
    rest("pin", "ledge", "cap", "base");

    const pin = worldTransform(editor.model, "pin").position;
    const cap = worldTransform(editor.model, "cap").position;
    expect(cap[0]).toBeCloseTo(pin[0] + 0.004, 9);
    expect(cap[1]).toBeCloseTo(pin[1] + 0.002, 9);
    expect(cap[2]).toBeCloseTo(pin[2], 9);
  });

  it("derives placements and does not store them", () => {
    const { editor, make, plugIn } = setup();
    make("plate", "plate@1", { position: [0, 0, 0] });
    make("pin", "pin@1");
    plugIn("pin", "plate", [0, 0]);
    expect(
      editor.model.entities.get("pin")?.components.transform,
    ).toBeUndefined();
  });

  it("leaves parts unplaced when nothing anchors them", () => {
    const { editor, make, rest } = setup();
    make("pin", "pin@1");
    make("cap", "cap@1");
    expect(rest("pin", "ledge", "cap", "base").ok).toBe(true); // partial knowledge is valid

    expect(() => worldTransform(editor.model, "cap")).toThrow(/not placed/);
    expect(() => worldTransform(editor.model, "ghost")).toThrow(
      /Unknown entity/,
    );
  });
});

describe("loop closure", () => {
  function beamOnPins(beamType: string, secondColumn: number) {
    const s = setup();
    s.make("plate", "plate@1", { position: [0, 0, 0] });
    s.make("pin1", "pin@1");
    s.make("pin2", "pin@1");
    s.make("beam", beamType);
    s.plugIn("pin1", "plate", [2, 3]);
    s.plugIn("pin2", "plate", [secondColumn, 3]);
    expect(s.rest("beam", "a", "pin1", "ledge").ok).toBe(true);
    return s;
  }

  it("accepts a loop that closes", () => {
    const { editor, rest } = beamOnPins("beam@1", 7);
    expect(rest("beam", "b", "pin2", "ledge").ok).toBe(true);
    expect(worldTransform(editor.model, "beam").position[2]).toBeCloseTo(
      0.064,
      9,
    );
  });

  it("rejects a loop that does not close, leaving model and log untouched", () => {
    const { editor, rest } = beamOnPins("beam@1", 8);
    const before = editor.model;
    const logLength = editor.log.length;

    const result = rest("beam", "b", "pin2", "ledge");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations).toEqual([
      expect.objectContaining({
        code: "mate-loop-inconsistent",
        entity: "beam",
      }),
    ]);
    expect(editor.model).toBe(before);
    expect(editor.log).toHaveLength(logLength);
  });

  it("closes loops within the tolerance and not beyond it", () => {
    expect(
      beamOnPins("beam-loose@1", 7).rest("beam", "b", "pin2", "ledge").ok,
    ).toBe(true);
    expect(
      codes(beamOnPins("beam-off@1", 7).rest("beam", "b", "pin2", "ledge")),
    ).toEqual(["mate-loop-inconsistent"]);
  });

  it("checks a loop through two anchored parts", () => {
    const { make, plugIn } = setup();
    make("a", "plate@1", { position: [0, 0, 0] });
    make("b", "plate@1", { position: [0, 0, -0.032] });
    make("c", "plate@1", { position: [1, 0, 0] });
    make("pin", "pin@1");
    plugIn("pin", "a", [2, 3]);

    expect(plugIn("pin", "b", [3, 3]).ok).toBe(true); // same place seen from b
    expect(codes(plugIn("pin", "c", [2, 3]))).toEqual([
      "mate-loop-inconsistent",
    ]);
  });

  it("names the anchored parts the two sides are placed from", () => {
    const { make, plugIn } = setup();
    make("a", "plate@1", { position: [0, 0, 0] });
    make("c", "plate@1", { position: [1, 0, 0] });
    make("pin", "pin@1");
    plugIn("pin", "a", [2, 3]);

    const result = plugIn("pin", "c", [2, 3]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const message = result.violations[0]?.message ?? "";
    expect(message).toMatch(
      /placed from different anchored parts, [ac] and [ac]/,
    );
    expect(message).toContain("a");
    expect(message).toContain("c");
  });

  it("names the anchored part when a loop within one anchor's parts does not close", () => {
    const { make, plugIn, rest } = setup();
    make("plate", "plate@1", { position: [0, 0, 0] });
    for (const id of ["pin1", "pin2"]) make(id, "pin@1");
    make("beam", "beam@1");
    plugIn("pin1", "plate", [2, 3]);
    plugIn("pin2", "plate", [8, 3]);
    rest("beam", "a", "pin1", "ledge");

    const result = rest("beam", "b", "pin2", "ledge");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations[0]?.message).toContain(
      "Both are placed from plate",
    );
  });

  it("rejects a loop turned the wrong way round", () => {
    const { make, plugIn } = setup();
    make("a", "plate@1", { position: [0, 0, 0] });
    make("pin", "pin@1");
    plugIn("pin", "a", [2, 3]);
    // b's hole [2, 3] lands on the same point as a's, but b is turned half a revolution,
    // so the two connector frames face opposite ways.
    make("b", "plate@1", { position: [0.036, 0, 0.128], yaw: Math.PI });
    expect(codes(plugIn("pin", "b", [2, 3]))).toEqual([
      "mate-loop-inconsistent",
    ]);
  });
});

describe("Connect validation", () => {
  it("rejects unknown entities and connectors", () => {
    const { make, rest } = setup();
    make("pin", "pin@1");
    make("plain", "cap@1");
    expect(codes(rest("pin", "peg", "ghost", "hole"))).toEqual([
      "unknown-entity",
    ]);
    expect(codes(rest("pin", "nope", "plain", "base"))).toEqual([
      "unknown-connector",
    ]);
  });

  it("rejects a connector on an entity without a type", () => {
    const { editor, make, rest } = setup();
    make("pin", "pin@1");
    editor.dispatch({ type: "CreateEntity", id: "bare" });
    expect(codes(rest("pin", "peg", "bare", "hole"))).toEqual([
      "unknown-connector",
    ]);
  });

  it("validates lattice coordinates", () => {
    const { editor, make, plugIn, rest } = setup();
    make("plate", "plate@1", { position: [0, 0, 0] });
    make("pin", "pin@1");
    expect(codes(plugIn("pin", "plate", [9, 0]))).toEqual([
      "invalid-lattice-coordinate",
    ]);
    expect(codes(plugIn("pin", "plate", [0, 25]))).toEqual([
      "invalid-lattice-coordinate",
    ]);
    expect(codes(plugIn("pin", "plate", [-1, 0]))).toEqual([
      "invalid-lattice-coordinate",
    ]);
    expect(codes(plugIn("pin", "plate", [1.5, 0]))).toEqual([
      "invalid-lattice-coordinate",
    ]);
    expect(codes(rest("pin", "peg", "plate", "hole"))).toEqual([
      "invalid-lattice-coordinate",
    ]);
    expect(
      codes(
        editor.dispatch({
          type: "Connect",
          from: { entity: "pin", connector: "peg" },
          to: { entity: "plate", connector: "face", at: [0, 0] }, // no lattice there
        }),
      ),
    ).toEqual(["invalid-lattice-coordinate"]);
    expect(plugIn("pin", "plate", [8, 24]).ok).toBe(true); // the far corner is inside
  });

  it("rejects connecting an entity to itself and connecting twice", () => {
    const { make, plugIn, rest } = setup();
    make("plate", "plate@1", { position: [0, 0, 0] });
    make("pin", "pin@1");
    expect(codes(rest("pin", "peg", "pin", "ledge"))).toEqual(["self-mate"]);

    expect(plugIn("pin", "plate", [0, 0]).ok).toBe(true);
    expect(codes(plugIn("pin", "plate", [0, 0]))).toEqual([
      "already-connected",
    ]);
  });

  it("rejects connectors whose kinds do not fit, whichever way round", () => {
    const { editor, make, rest } = setup();
    make("pin", "pin@1", { position: [0, 0, 0] });
    make("cap", "cap@1");
    const before = editor.model;
    // No type here carries a behaviour: the core checks it for all of them.
    expect(codes(rest("cap", "base", "pin", "peg"))).toEqual([
      "connector-incompatible",
    ]);
    expect(codes(rest("pin", "peg", "cap", "base"))).toEqual([
      "connector-incompatible",
    ]);
    expect(editor.model).toBe(before);
    expect(rest("cap", "base", "pin", "ledge").ok).toBe(true);
  });

  it("takes kinds that fit when only one of them names the other", () => {
    const editor = createEditor({ actor: "test" });
    const part = (id: string, kind: string) => ({
      id,
      connectors: [
        { name: "c", kind, frame: { position: [0, 0, 0] as const } },
      ],
    });
    editor.install({
      name: "one-way",
      connectorKinds: {
        foot: { matesWith: ["floor"] },
        floor: { matesWith: [] },
      },
      types: [part("chair@1", "foot"), part("floor@1", "floor")],
    });
    for (const [chair, floor, from, to] of [
      ["c1", "f1", "c1", "f1"],
      ["c2", "f2", "f2", "c2"],
    ] as const) {
      editor.dispatch({
        type: "CreateEntity",
        id: chair,
        instanceOf: "chair@1",
      });
      editor.dispatch({
        type: "CreateEntity",
        id: floor,
        instanceOf: "floor@1",
      });
      expect(
        editor.dispatch({
          type: "Connect",
          from: { entity: from, connector: "c" },
          to: { entity: to, connector: "c" },
        }).ok,
      ).toBe(true);
    }
  });

  it("records the mate on both entities", () => {
    const { editor, make, plugIn } = setup();
    make("plate", "plate@1", { position: [0, 0, 0] });
    make("pin", "pin@1");
    plugIn("pin", "plate", [2, 3]);

    const pin = editor.model.entities.get("pin")?.components.mates;
    const plate = editor.model.entities.get("plate")?.components.mates;
    expect(pin).toEqual([
      {
        connector: "peg",
        other: { entity: "plate", connector: "hole", at: [2, 3] },
      },
    ]);
    expect(plate).toEqual([
      {
        connector: "hole",
        at: [2, 3],
        other: { entity: "pin", connector: "peg" },
      },
    ]);
  });
});
