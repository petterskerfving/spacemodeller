import {
  type Catalog,
  type CatalogType,
  type Command,
  type ConnectorRef,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  act,
  land,
  releaseOf,
  type Session,
  startSession,
  undo,
  whatMoves,
} from "../src/index.js";
import { placeAt } from "./placing.js";

// Bricks 16 mm long and 10 mm high, with two studs on top and two tubes under them, 8 mm
// apart. A stud lets the brick on it go only upward, a tube the brick under it only
// downward (`releases`); a peg's hole lets the peg go only the way it faces. A plate is
// the same brick in a kit that holds it (`membersMoveAlone: false`).
const brick = (id: string, extra: Partial<CatalogType> = {}): CatalogType => ({
  id,
  label: "Brick",
  connectors: [
    { name: "stud-a", kind: "stud", frame: { position: [-0.004, 0.01, 0] } },
    { name: "stud-b", kind: "stud", frame: { position: [0.004, 0.01, 0] } },
    { name: "tube-a", kind: "tube", frame: { position: [-0.004, 0, 0] } },
    { name: "tube-b", kind: "tube", frame: { position: [0.004, 0, 0] } },
    {
      name: "hole",
      kind: "hole",
      frame: { position: [0.008, 0.005, 0], yaw: Math.PI / 2 },
    },
    {
      name: "peg",
      kind: "peg",
      frame: { position: [-0.008, 0.005, 0], yaw: -Math.PI / 2 },
    },
  ],
  ...extra,
});

const catalog: Catalog = {
  name: "bricks",
  connectorKinds: {
    stud: { matesWith: ["tube"], releases: "up" },
    tube: { matesWith: ["stud"], releases: "down" },
    hole: { matesWith: ["peg"], releases: "facing" },
    peg: { matesWith: ["hole"] },
    // A kind that says nothing: its mates come apart any way, as furniture's do.
    side: { matesWith: ["side"] },
  },
  types: [
    brick("brick@1"),
    brick("plate@1", { label: "Plate", categories: ["plate"] }),
    {
      id: "box@1",
      label: "Box",
      connectors: [
        { name: "left", kind: "side", frame: { position: [-0.1, 0, 0] } },
        { name: "right", kind: "side", frame: { position: [0.1, 0, 0] } },
      ],
    },
  ],
  templates: [
    {
      id: "kit@1",
      label: "Kit",
      membersMoveAlone: false,
      slots: [
        {
          id: "plate",
          categories: ["plate"],
          fill: "plate@1",
          transform: { position: [0, 0, 0] },
        },
      ],
    },
  ],
};

function ok(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

function codes(result: ActionResult): string[] {
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.violations.map((v) => v.code);
}

/** The session with `commands` sent as one step. */
function build(session: Session, commands: readonly Command[]): Session {
  return ok(
    act(session, (editor) => {
      for (const command of commands) {
        const result = editor.dispatch(command);
        if (!result.ok) return result;
      }
      return { ok: true, commands: [...commands], label: "Build", entity: "" };
    }),
  );
}

const ref = (entity: string, connector: string): ConnectorRef => ({
  entity,
  connector,
});

/** `id`, a brick standing free at `x` along the floor. */
const free = (id: string, x: number, type = "brick@1"): Command[] => [
  {
    type: "CreateEntity",
    id,
    label: id,
    instanceOf: type,
    transform: { position: [x, 0, 0], yaw: 0 },
  },
];

/** `id`, a brick on `under`'s studs: its tube `mine` on `under`'s stud `theirs`, and the other pair if given. */
const on = (
  id: string,
  under: string,
  pairs: readonly (readonly [string, string, string?])[],
): Command[] => [
  { type: "CreateEntity", id, label: id, instanceOf: "brick@1" },
  ...pairs.map(
    ([mine, theirs, other]): Command => ({
      type: "Connect",
      from: ref(id, mine),
      to: ref(other ?? under, theirs),
    }),
  ),
];

const straight = (id: string, under: string) =>
  on(id, under, [
    ["tube-a", "stud-a"],
    ["tube-b", "stud-b"],
  ]);

const start = () => startSession(catalog, [], { actor: "test", group: "none" });
const at = (session: Session, id: string) =>
  worldTransform(session.editor.model, id).position;
const matedWith = (session: Session, id: string) => [
  ...new Set(
    (session.editor.model.entities.get(id)?.components.mates ?? []).map(
      (m) => m.other.entity,
    ),
  ),
];

describe("which way a mate releases", () => {
  it("is up or down as its kind says, the way the connector faces, or any way", () => {
    let session = build(start(), [...free("b1", 0), ...straight("b2", "b1")]);
    const { model } = session.editor;
    expect(releaseOf(model, ref("b1", "stud-a"))).toEqual([0, 1, 0]);
    expect(releaseOf(model, ref("b2", "tube-a"))).toEqual([0, -1, 0]);
    const hole = releaseOf(model, ref("b1", "hole")) ?? [];
    expect(hole[0]).toBeCloseTo(1, 9);
    expect(hole[2]).toBeCloseTo(0, 9);
    expect(releaseOf(model, ref("b1", "peg"))).toBeUndefined();
    session = build(session, free("box", 1, "box@1"));
    expect(releaseOf(session.editor.model, ref("box", "left"))).toBeUndefined();
  });
});

describe("what moves with a brick", () => {
  /** b1 on the floor, b2 on it, b3 on b2. */
  const wall = () =>
    build(start(), [
      ...free("b1", 0),
      ...straight("b2", "b1"),
      ...straight("b3", "b2"),
    ]);

  it("takes along what is clamped on it, lifted from a wall, and lets go below", () => {
    let session = wall();
    expect([
      ...(() => {
        const r = whatMoves(session.editor.model, new Set(["b2"]), [0, 1, 0]);
        return r.ok ? r.inside : [];
      })(),
    ]).toEqual(["b2", "b3"]);
    session = ok(land(session, "b2", [0, 0.05, 0]));
    expect(session.steps.at(-1)?.label).toBe("Move b2 with b3");
    expect(at(session, "b1")).toEqual([0, 0, 0]);
    expect(at(session, "b2")[1]).toBeCloseTo(0.06, 9);
    expect(at(session, "b3")[1]).toBeCloseTo(0.07, 9);
    expect(matedWith(session, "b2")).toEqual(["b3"]);
    expect(matedWith(session, "b1")).toEqual([]);
    // One step: undone whole.
    session = undo(session);
    expect(at(session, "b2")[1]).toBeCloseTo(0.01, 9);
    expect(matedWith(session, "b2").sort()).toEqual(["b1", "b3"]);
  });

  it("lifts a brick off its studs dragged sideways, the nearest way out, alone", () => {
    let session = wall();
    session = ok(land(session, "b3", [0.05, 0, 0]));
    expect(at(session, "b3")).toEqual([
      expect.closeTo(0.05, 9),
      expect.closeTo(0.02, 9),
      expect.closeTo(0, 9),
    ]);
    expect(matedWith(session, "b3")).toEqual([]);
    expect(at(session, "b2")).toEqual([0, expect.closeTo(0.01, 9), 0]);
  });

  it("takes the whole wall along, its bottom brick lifted", () => {
    // What is on its studs lets it go only downward: lifted, it takes them along.
    let session = wall();
    session = ok(land(session, "b1", [0, 0.1, 0]));
    expect(session.steps.at(-1)?.label).toBe("Move b1 with b2 and b3");
    for (const [id, y] of [
      ["b1", 0.1],
      ["b2", 0.11],
      ["b3", 0.12],
    ] as const)
      expect(at(session, id)).toEqual([
        expect.closeTo(0, 9),
        expect.closeTo(y, 9),
        expect.closeTo(0, 9),
      ]);
  });

  it("comes out from under the wall dragged sideways, the nearest way, alone", () => {
    // Its studs' way out, down for it, is square to the drag, so not against it: it
    // comes away, and what stood on it stays where it was.
    let session = wall();
    session = ok(land(session, "b1", [0.1, 0, 0]));
    expect(at(session, "b1")[0]).toBeCloseTo(0.1, 9);
    expect(matedWith(session, "b1")).toEqual([]);
    expect(at(session, "b2")).toEqual([0, expect.closeTo(0.01, 9), 0]);
    expect(at(session, "b3")).toEqual([0, expect.closeTo(0.02, 9), 0]);
  });

  it("takes a brick bridging it and a neighbour, which lets go of the neighbour", () => {
    // b1 and n1 side by side; b2 across them, on b1's right stud and n1's left; b3 on b2.
    let session = build(start(), [
      ...free("b1", 0),
      ...free("n1", 0.016),
      ...on("b2", "b1", [
        ["tube-a", "stud-b"],
        ["tube-b", "stud-a", "n1"],
      ]),
      ...straight("b3", "b2"),
    ]);
    session = ok(land(session, "b1", [0, 0.05, 0]));
    expect(session.steps.at(-1)?.label).toBe("Move b1 with b2 and b3");
    expect(at(session, "n1")).toEqual([0.016, 0, 0]);
    expect(matedWith(session, "n1")).toEqual([]);
    expect(at(session, "b2")).toEqual([
      expect.closeTo(0.008, 9),
      expect.closeTo(0.06, 9),
      expect.closeTo(0, 9),
    ]);
    expect(at(session, "b3")[1]).toBeCloseTo(0.07, 9);
  });

  it("goes the way a peg's hole faces, and is taken along any other way", () => {
    // b2 pegged into b1's hole beside it: the hole lets it go only along +x.
    let session = build(start(), [
      ...free("b1", 0),
      {
        type: "CreateEntity",
        id: "b2",
        label: "b2",
        instanceOf: "brick@1",
      },
      { type: "Connect", from: ref("b2", "peg"), to: ref("b1", "hole") },
    ]);
    const away = ok(land(session, "b2", [0.05, 0, 0]));
    expect(matedWith(away, "b2")).toEqual([]);
    expect(at(away, "b1")).toEqual([0, 0, 0]);
    // Pulled back into it, b1 comes along.
    session = ok(land(session, "b2", [-0.05, 0, 0]));
    expect(session.steps.at(-1)?.label).toBe("Move b2 with b1");
    expect(at(session, "b1")[0]).toBeCloseTo(-0.05, 9);
    expect(matedWith(session, "b2")).toEqual(["b1"]);
  });

  it("lets mates whose kind says nothing come apart any way, as before", () => {
    let session = build(start(), [
      ...free("box", 0, "box@1"),
      {
        type: "CreateEntity",
        id: "box2",
        label: "box2",
        instanceOf: "box@1",
      },
      { type: "Connect", from: ref("box2", "left"), to: ref("box", "right") },
    ]);
    session = ok(land(session, "box2", [0, 0, 0.5]));
    expect(matedWith(session, "box2")).toEqual([]);
    expect(at(session, "box")).toEqual([0, 0, 0]);
  });

  it("is refused where what would come along cannot move on its own", () => {
    let session = ok(placeAt(start(), "kit@1", { position: [0, 0, 0] }));
    const plate =
      session.editor.model.entities.get("kit-1")?.components.slots?.plate ?? "";
    expect(plate).not.toBe("");
    session = build(session, straight("b1", plate));
    // Pushed down into the plate, which its kit holds: refused, nothing changed.
    const pushed = land(session, "b1", [0, -0.05, 0]);
    expect(codes(pushed)).toEqual(["held-in-place"]);
    // Lifted off, it goes alone.
    session = ok(land(session, "b1", [0, 0.05, 0]));
    expect(matedWith(session, "b1")).toEqual([]);
  });
});
