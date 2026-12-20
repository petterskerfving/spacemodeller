import {
  type Catalog,
  type Command,
  incomplete,
  parentOf,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  canExchange,
  exchange,
  exchangeable,
  exchangesFor,
  hostOf,
  runOf,
  runPartSpan,
  type Session,
  startSession,
  undo,
} from "../src/index.js";
import { placeAlong, placeAt } from "./placing.js";
import { bottom, floorKinds, world } from "./world.js";

type V = [number, number, number];

// A wall along x, 3 m long, facing +z: its foot (a line) and its face above it. Base
// sections stand on the foot, 0.6 m wide unless said otherwise; a stove offers a line up
// the wall for a hood. Hoods hang on the face, or are held on a stove's line. Chairs and
// a lamp stand free. Generic data; no domain package.
function base(id: string, label: string, width: number, stove = false) {
  const w = width / 2;
  return {
    id,
    label,
    categories: ["base"],
    connectors: [
      ...(stove
        ? [
            {
              name: "hood",
              kind: "holder",
              frame: { position: [0, 0, -0.3] as V },
              line: { direction: [0, 1, 0] as V, ends: [1.4, 1.9] as const },
            },
          ]
        : []),
      {
        name: "back",
        kind: "back",
        frame: { position: [0, 0, -0.3] as V },
        required: "when-available" as const,
      },
      { name: "left", kind: "side", frame: { position: [-w, 0, 0] as V } },
      { name: "right", kind: "side", frame: { position: [w, 0, 0] as V } },
      bottom,
    ],
    envelope: { size: [width, 0.9, 0.6] as V, min: [-w, 0, -0.3] as V },
    behaviours: [{ type: "no-overlap" }],
    run: { back: "back", left: "left", right: "right" },
  };
}

function hood(id: string, label: string) {
  const h = 0.7;
  return {
    id,
    label,
    categories: ["hood"],
    connectors: [
      {
        name: "stove",
        kind: "held",
        frame: { position: [0, 0, -0.2] as V },
        instead: "back",
      },
      {
        name: "back",
        kind: "hang",
        frame: { position: [0, h, -0.2] as V },
        required: true,
      },
      {
        name: "left",
        kind: "wall-side",
        frame: { position: [-0.3, h, 0] as V },
      },
      {
        name: "right",
        kind: "wall-side",
        frame: { position: [0.3, h, 0] as V },
      },
    ],
    envelope: { size: [0.6, h, 0.4] as V, min: [-0.3, 0, -0.2] as V },
    behaviours: [{ type: "no-overlap" }],
    run: { back: "back", left: "left", right: "right", up: 2.2 },
  };
}

function free(id: string, label: string, size: number, category: string) {
  return {
    id,
    label,
    categories: [category],
    envelope: {
      size: [size, 0.9, size] as V,
      min: [-size / 2, 0, -size / 2] as V,
    },
    behaviours: [{ type: "no-overlap" }],
  };
}

const catalog: Catalog = {
  name: "exchange",
  connectorKinds: {
    ...floorKinds,
    foot: { matesWith: ["back"] },
    back: { matesWith: ["foot"] },
    face: { matesWith: ["hang"] },
    hang: { matesWith: ["face"] },
    side: { matesWith: ["side"] },
    "wall-side": { matesWith: ["wall-side"] },
    holder: { matesWith: ["held"] },
    held: { matesWith: ["holder"] },
  },
  types: [
    {
      id: "wall@1",
      connectors: [
        {
          name: "foot",
          kind: "foot",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0], ends: [0, 3] },
        },
        {
          name: "face",
          kind: "face",
          frame: { position: [0, 0, 0] },
          surface: {
            direction: [1, 0, 0],
            up: [0, 1, 0],
            ends: [0, 3],
            upEnds: [0, 3],
          },
        },
      ],
    },
    base("cabinet@1", "Cabinet", 0.6),
    base("drawers@1", "Drawers", 0.6),
    base("wide@1", "Wide cabinet", 0.9),
    base("narrow@1", "Narrow cabinet", 0.3),
    base("stove@1", "Stove", 0.6, true),
    base("stove-gas@1", "Gas stove", 0.6, true),
    hood("hood@1", "Hood"),
    hood("hood-glass@1", "Glass hood"),
    free("chair@1", "Chair", 0.5, "chair"),
    free("armchair@1", "Armchair", 0.8, "chair"),
    free("lamp@1", "Lamp", 0.3, "lamp"),
  ],
  exchangeGroups: [
    {
      id: "bases@1",
      types: [
        "cabinet@1",
        "drawers@1",
        "wide@1",
        "narrow@1",
        "stove@1",
        "stove-gas@1",
      ],
    },
    { id: "hoods@1", types: ["hood@1", "hood-glass@1"] },
    { id: "chairs@1", types: ["chair@1", "armchair@1"] },
  ],
};

const foot = { entity: "wall", connector: "foot" };
const face = { entity: "wall", connector: "face" };

function start(withWall = true): Session {
  const seed: Command[] = withWall
    ? [
        {
          type: "CreateEntity",
          id: "wall",
          instanceOf: "wall@1",
          transform: { position: [0, 0, 0] },
        },
      ]
    : [];
  let n = 0;
  return startSession(catalog, seed, {
    actor: "test",
    modules: [world],
    newId: () => `p${++n}`,
  });
}

function ok(result: ActionResult): Session {
  if (!result.ok) {
    throw new Error(result.violations.map((v) => v.message).join("; "));
  }
  return result.session;
}

const codes = (result: ActionResult) =>
  result.ok ? [] : result.violations.map((v) => v.code);

const typeOf = (s: Session, id: string) =>
  s.editor.model.entities.get(id)?.components.instanceOf;

/** Base sections of `types` side by side on the foot from its start. */
function row(...types: string[]): Session {
  let s = start();
  let along = 0;
  for (const type of types) {
    const width = type === "wide@1" ? 0.9 : type === "narrow@1" ? 0.3 : 0.6;
    s = ok(placeAlong(s, type, foot, along + width / 2));
    along += width;
  }
  return s;
}

/** Each part of the run of `id`, with its type and where it reaches along the foot. */
const laid = (s: Session, id: string) =>
  runOf(s.editor.model, id).map((p) => {
    const span = runPartSpan(s.editor.model, p);
    return [
      typeOf(s, p),
      Number(span?.from.toFixed(6)),
      Number(span?.to.toFixed(6)),
    ];
  });

describe("which articles may be exchanged for which", () => {
  it("lists the other types of every exchange group a type is in", () => {
    const model = start().editor.model;
    expect(exchangesFor(model, "chair@1")).toEqual(["armchair@1"]);
    expect(exchangesFor(model, "hood@1")).toEqual(["hood-glass@1"]);
    expect(exchangesFor(model, "lamp@1")).toEqual([]);
    expect(exchangeable(model, "cabinet@1", "stove@1")).toBe(true);
    expect(exchangeable(model, "cabinet@1", "hood@1")).toBe(false);
  });

  it("enables a type for a selection only if every article may become it", () => {
    let s = start(false);
    s = ok(placeAt(s, "chair@1", { position: [0, 0, 0] }));
    s = ok(placeAt(s, "armchair@1", { position: [3, 0, 0] }));
    s = ok(placeAt(s, "lamp@1", { position: [6, 0, 0] }));
    const model = s.editor.model;
    expect(canExchange(model, ["p1"], "armchair@1")).toBe(true);
    // Nothing to change: a chair is not enabled for itself.
    expect(canExchange(model, ["p1"], "chair@1")).toBe(false);
    // One of the two is a chair already; the other may become one.
    expect(canExchange(model, ["p1", "p2"], "chair@1")).toBe(true);
    expect(canExchange(model, ["p1", "p3"], "armchair@1")).toBe(false);
    expect(canExchange(model, ["p3"], "chair@1")).toBe(false);
  });
});

describe("exchanging free articles", () => {
  it("exchanges an article where it stands, as one step undone as one", () => {
    let s = start(false);
    s = ok(placeAt(s, "chair@1", { position: [1, 0, 2], yaw: 0.5 }));
    const result = exchange(s, ["p1"], "armchair@1");
    const after = ok(result);
    expect(result.ok && result.step.label).toBe(
      "Exchange Chair 1 for Armchair",
    );
    const made = result.ok ? (result.step.created[0] ?? "") : "";
    expect(typeOf(after, made)).toBe("armchair@1");
    expect(after.editor.model.entities.has("p1")).toBe(false);
    expect(worldTransform(after.editor.model, made)).toEqual({
      position: [1, 0, 2],
      yaw: 0.5,
    });
    expect(undo(after).editor.model).toEqual(s.editor.model);
  });

  it("refuses an article outside the type's exchange groups", () => {
    let s = start(false);
    s = ok(placeAt(s, "chair@1", { position: [0, 0, 0] }));
    expect(codes(exchange(s, ["p1"], "lamp@1"))).toEqual(["not-exchangeable"]);
    expect(codes(exchange(s, ["p1"], "chair@1"))).toEqual(["in-place"]);
    expect(codes(exchange(s, [], "chair@1"))).toEqual(["nothing-to-exchange"]);
  });

  it("exchanges several in one step, leaving those already of the type", () => {
    let s = start(false);
    s = ok(placeAt(s, "chair@1", { position: [0, 0, 0] }));
    s = ok(placeAt(s, "armchair@1", { position: [3, 0, 0] }));
    s = ok(placeAt(s, "chair@1", { position: [6, 0, 0] }));
    const result = exchange(s, ["p1", "p2", "p3"], "armchair@1");
    const after = ok(result);
    expect(result.ok && result.step.label).toBe(
      "Exchange 2 articles for Armchair",
    );
    expect(result.ok && result.step.created.length).toBe(2);
    expect(after.editor.model.entities.has("p2")).toBe(true);
    expect(
      [...after.editor.model.entities.keys()].map((id) => typeOf(after, id)),
    ).toEqual(["armchair@1", "armchair@1", "armchair@1"]);
    expect(undo(after).editor.model).toEqual(s.editor.model);
  });

  it("refuses the whole step if one of them may not be exchanged", () => {
    let s = start(false);
    s = ok(placeAt(s, "chair@1", { position: [0, 0, 0] }));
    s = ok(placeAt(s, "lamp@1", { position: [3, 0, 0] }));
    expect(codes(exchange(s, ["p1", "p2"], "armchair@1"))).toEqual([
      "not-exchangeable",
    ]);
  });

  it("refuses the whole step if a new article would overlap", () => {
    let s = start(false);
    s = ok(placeAt(s, "chair@1", { position: [0, 0, 0] }));
    s = ok(placeAt(s, "chair@1", { position: [0.6, 0, 0] }));
    expect(codes(exchange(s, ["p1"], "armchair@1"))).toContain("parts-overlap");
  });
});

describe("exchanging parts of a run on a line", () => {
  it("puts a part of the same width in the same place, between the same neighbours", () => {
    const s = row("cabinet@1", "cabinet@1", "cabinet@1");
    const after = ok(exchange(s, ["p2"], "drawers@1"));
    expect(laid(after, "p1")).toEqual([
      ["cabinet@1", 0, 0.6],
      ["drawers@1", 0.6, 1.2],
      ["cabinet@1", 1.2, 1.8],
    ]);
    expect(incomplete(after.editor.model)).toEqual([]);
    expect(undo(after).editor.model).toEqual(s.editor.model);
  });

  it("makes the parts after a wider one yield, and close up after a narrower one", () => {
    const s = row("cabinet@1", "cabinet@1", "cabinet@1");
    expect(laid(ok(exchange(s, ["p2"], "wide@1")), "p1")).toEqual([
      ["cabinet@1", 0, 0.6],
      ["wide@1", 0.6, 1.5],
      ["cabinet@1", 1.5, 2.1],
    ]);
    expect(laid(ok(exchange(s, ["p2"], "narrow@1")), "p1")).toEqual([
      ["cabinet@1", 0, 0.6],
      ["narrow@1", 0.6, 0.9],
      ["cabinet@1", 0.9, 1.5],
    ]);
  });

  it("exchanges the part the run stands on by, keeping the run's start", () => {
    const s = row("cabinet@1", "cabinet@1");
    expect(laid(ok(exchange(s, ["p1"], "wide@1")), "p2")).toEqual([
      ["wide@1", 0, 0.9],
      ["cabinet@1", 0.9, 1.5],
    ]);
  });

  it("makes the parts before it yield where those after have no room", () => {
    // Up against the wall's end at 3 m: those before it yield instead.
    let s = start();
    for (const along of [0.9, 1.5, 2.1, 2.7])
      s = ok(placeAlong(s, "cabinet@1", foot, along));
    expect(laid(ok(exchange(s, ["p2"], "wide@1")), "p1")).toEqual([
      ["cabinet@1", 0.3, 0.9],
      ["wide@1", 0.9, 1.8],
      ["cabinet@1", 1.8, 2.4],
      ["cabinet@1", 2.4, 3],
    ]);
  });

  it("is refused where neither side has room", () => {
    const s = row(
      "cabinet@1",
      "cabinet@1",
      "cabinet@1",
      "cabinet@1",
      "cabinet@1",
    );
    expect(codes(exchange(s, ["p3"], "wide@1"))).toEqual(["past-line-end"]);
  });

  it("exchanges several parts of one row in one step", () => {
    const s = row("cabinet@1", "cabinet@1", "cabinet@1");
    const after = ok(exchange(s, ["p1", "p3"], "wide@1"));
    expect(laid(after, "p2")).toEqual([
      ["wide@1", 0, 0.9],
      ["cabinet@1", 0.9, 1.5],
      ["wide@1", 1.5, 2.4],
    ]);
    expect(undo(after).editor.model).toEqual(s.editor.model);
  });

  it("keeps a hood over a stove exchanged for another stove", () => {
    let s = row("cabinet@1", "stove@1");
    s = ok(placeAlong(s, "hood@1", face, 0.9, 2.2));
    expect(hostOf(s.editor.model, "p3")?.host).toBe("p2");
    const result = exchange(s, ["p2"], "stove-gas@1");
    const after = ok(result);
    const stove = result.ok ? (result.step.created[0] ?? "") : "";
    expect(hostOf(after.editor.model, "p3")?.host).toBe(stove);
    expect(parentOf(after.editor.model, "p3")).toBeUndefined();
  });

  it("exchanges a hood held over a stove for one held at the same place", () => {
    let s = row("stove@1");
    s = ok(placeAlong(s, "hood@1", face, 0.3, 2.2));
    const before = hostOf(s.editor.model, "p2");
    const result = exchange(s, ["p2"], "hood-glass@1");
    const after = ok(result);
    const made = result.ok ? (result.step.created[0] ?? "") : "";
    const now = hostOf(after.editor.model, made);
    expect(now?.host).toBe("p1");
    expect(now?.along).toBeCloseTo(before?.along ?? Number.NaN, 9);
  });

  it("refuses a part outside its exchange groups", () => {
    const s = row("cabinet@1");
    expect(codes(exchange(s, ["p1"], "hood@1"))).toEqual(["not-exchangeable"]);
  });
});

describe("exchanging parts of a row on the floor", () => {
  /** Base sections of `types` side by side on the floor from x = 1, facing +z. */
  function floorRow(...types: string[]): Session {
    let s = start(false);
    let x = 1;
    for (const type of types) {
      const width = type === "wide@1" ? 0.9 : 0.6;
      s = ok(placeAt(s, type, { position: [x + width / 2, 0, 0] }));
      x += width;
    }
    return s;
  }
  const sides = (s: Session, id: string) =>
    runOf(s.editor.model, id).map((p) => [
      typeOf(s, p),
      Number(worldTransform(s.editor.model, p).position[0].toFixed(6)),
    ]);

  it("makes the parts after a wider one yield, the row keeping its start", () => {
    const s = floorRow("cabinet@1", "cabinet@1", "cabinet@1");
    const after = ok(exchange(s, ["p2"], "wide@1"));
    expect(sides(after, "p1")).toEqual([
      ["cabinet@1", 1.3],
      ["wide@1", 2.05],
      ["cabinet@1", 2.8],
    ]);
    expect(undo(after).editor.model).toEqual(s.editor.model);
  });

  it("exchanges the first part, which then stands where it stood", () => {
    const s = floorRow("cabinet@1", "cabinet@1");
    const after = ok(exchange(s, ["p1"], "wide@1"));
    expect(sides(after, "p2")).toEqual([
      ["wide@1", 1.45],
      ["cabinet@1", 2.2],
    ]);
  });

  it("exchanges a part standing alone", () => {
    const s = floorRow("cabinet@1");
    const result = exchange(s, ["p1"], "stove@1");
    const after = ok(result);
    const made = result.ok ? (result.step.created[0] ?? "") : "";
    expect(worldTransform(after.editor.model, made)).toEqual(
      worldTransform(s.editor.model, "p1"),
    );
  });
});
