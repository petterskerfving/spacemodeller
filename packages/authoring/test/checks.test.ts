import type { Catalog, Command } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  checkFindings,
  type Session,
  startSession,
} from "../src/index.js";
import { placeAlong } from "./placing.js";

// Two walls: one whose foot runs 3 m from end to end, one whose foot has no end. Parts
// 0.6 m wide that stand on a foot by their back, some lamps and some desks, and checks
// that keep a lamp 50 cm from a desk, 30 cm from the ends of its line, and lamps 20 cm
// from each other. Generic data: nothing here is a kitchen.
const part = (id: string, category: string) => ({
  id,
  categories: [category],
  connectors: [
    {
      name: "back",
      kind: "back",
      frame: { position: [0, 0, -0.3] as const },
      required: "when-available" as const,
    },
    { name: "left", kind: "side", frame: { position: [-0.3, 0, 0] as const } },
    { name: "right", kind: "side", frame: { position: [0.3, 0, 0] as const } },
  ],
  envelope: {
    size: [0.6, 0.9, 0.6] as const,
    min: [-0.3, 0, -0.3] as const,
  },
  behaviours: [{ type: "no-overlap" }],
  run: { back: "back", left: "left", right: "right" },
});

const catalog: Catalog = {
  name: "checks",
  connectorKinds: {
    foot: { matesWith: ["back"] },
    back: { matesWith: ["foot"] },
    side: { matesWith: ["side"] },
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
      ],
    },
    {
      id: "endless-wall@1",
      connectors: [
        {
          name: "foot",
          kind: "foot",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0] },
        },
      ],
    },
    part("lamp@1", "lamp"),
    part("desk@1", "desk"),
  ],
  checks: [
    {
      id: "lamp-desk@1",
      advice: "Keep a lamp at least 50 cm from a desk.",
      spacing: { from: "lamp", to: "desk", atLeast: 0.5 },
    },
    {
      id: "lamp-end@1",
      advice: "Keep a lamp at least 30 cm from the end of its line.",
      spacing: { from: "lamp", toLineEnd: true, atLeast: 0.3 },
    },
    {
      id: "lamp-lamp@1",
      advice: "Keep lamps at least 20 cm apart.",
      spacing: { from: "lamp", to: "lamp", atLeast: 0.2 },
    },
  ],
};

const wall = { entity: "wall", connector: "foot" };
const endless = { entity: "endless", connector: "foot" };

function start(extra: Command[] = []): Session {
  const seed: Command[] = [
    {
      type: "CreateEntity",
      id: "wall",
      instanceOf: "wall@1",
      transform: { position: [0, 0, 0] },
    },
    {
      type: "CreateEntity",
      id: "endless",
      instanceOf: "endless-wall@1",
      transform: { position: [0, 0, 5] },
    },
    ...extra,
  ];
  let n = 0;
  return startSession(catalog, seed, { actor: "test", newId: () => `p${++n}` });
}

function ok(result: ActionResult): Session {
  if (!result.ok) {
    throw new Error(result.violations.map((v) => v.message).join("; "));
  }
  return result.session;
}

/** The findings as `check: parts distance`, rounded to the millimetre. */
const found = (s: Session) =>
  checkFindings(s.editor.model).map(
    (f) =>
      `${f.check}: ${f.entities.join(" ")} ${Math.round(f.distance * 1000) / 1000}`,
  );

describe("checks on parts in runs", () => {
  it("finds nothing while every check is kept", () => {
    let s = ok(placeAlong(start(), "lamp@1", wall, 0.6));
    s = ok(placeAlong(s, "desk@1", wall, 1.8));
    expect(found(s)).toEqual([]);
  });

  it("finds parts closer than a check keeps them, edge to edge along their line", () => {
    let s = ok(placeAlong(start(), "lamp@1", wall, 0.6));
    // 0.3 m between them: too close.
    s = ok(placeAlong(s, "desk@1", wall, 1.5));
    expect(found(s)).toEqual(["lamp-desk@1: p1 p2 0.3"]);
    const f = checkFindings(s.editor.model)[0];
    expect(f?.advice).toBe("Keep a lamp at least 50 cm from a desk.");
    expect(f?.atLeast).toBe(0.5);
  });

  it("finds parts side by side in one row at no distance", () => {
    let s = ok(placeAlong(start(), "lamp@1", wall, 0.6));
    s = ok(placeAlong(s, "desk@1", wall, 1.2));
    expect(found(s)).toEqual(["lamp-desk@1: p1 p2 0"]);
  });

  it("finds a part too near the end of a line with both ends, but not of a line without", () => {
    let s = ok(placeAlong(start(), "lamp@1", wall, 2.8));
    expect(found(s)).toEqual(["lamp-end@1: p1 0"]);
    s = ok(placeAlong(start(), "lamp@1", endless, 0.4));
    expect(found(s)).toEqual([]);
  });

  it("compares parts on the same line only", () => {
    let s = ok(placeAlong(start(), "lamp@1", wall, 0.6));
    s = ok(placeAlong(s, "desk@1", endless, 0.6));
    expect(found(s)).toEqual([]);
  });

  it("finds each pair once where a check keeps a category from itself", () => {
    let s = ok(placeAlong(start(), "lamp@1", wall, 0.6));
    s = ok(placeAlong(s, "lamp@1", wall, 1.2));
    expect(found(s)).toEqual(["lamp-lamp@1: p1 p2 0"]);
  });

  it("finds nothing in a model whose catalogs have no checks", () => {
    const { checks: _, ...plain } = catalog;
    let n = 0;
    const s = startSession(plain, [], { actor: "t", newId: () => `p${++n}` });
    expect(checkFindings(s.editor.model)).toEqual([]);
  });

  // A second wall whose foot ends where the first's starts, at the origin: turned a
  // quarter the one way its parts face +x, into the room in front of the first wall (an
  // inside corner); turned the other way they face -x, away from it (an outside corner).
  const inside: Command = {
    type: "CreateEntity",
    id: "side",
    instanceOf: "wall@1",
    transform: { position: [0, 0, 3], yaw: Math.PI / 2 },
  };
  const outside: Command = {
    type: "CreateEntity",
    id: "side",
    instanceOf: "wall@1",
    transform: { position: [0, 0, -3], yaw: -Math.PI / 2 },
  };
  const side = { entity: "side", connector: "foot" };

  it("compares parts round an inside corner, along their rows' fronts", () => {
    // The lamp from 0.9 to 1.5 m along the wall, its front 0.6 m out; the desk from 0.6
    // to 1.2 m along the side wall from the corner. The fronts meet 0.6 m out from both
    // walls, so the lamp's front corner is 0.3 m from it and the desk's is at it.
    let s = ok(placeAlong(start([inside]), "lamp@1", wall, 1.2));
    s = ok(placeAlong(s, "desk@1", side, 2.1));
    expect(found(s)).toEqual(["lamp-desk@1: p1 p2 0.3"]);
    // A section further along the wall, and it is kept.
    s = ok(placeAlong(start([inside]), "lamp@1", wall, 1.5));
    s = ok(placeAlong(s, "desk@1", side, 2.1));
    expect(found(s)).toEqual([]);
  });

  it("finds parts that touch in an inside corner at no distance", () => {
    // The lamp in the corner, the desk on the side wall against its front. The lamp is
    // at its line's end too.
    let s = ok(placeAlong(start([inside]), "lamp@1", wall, 0.3));
    s = ok(placeAlong(s, "desk@1", side, 2.1));
    expect(found(s)).toEqual(["lamp-desk@1: p1 p2 0", "lamp-end@1: p1 0"]);
  });

  it("compares no parts round an outside corner, nor on lines that do not meet", () => {
    let s = ok(placeAlong(start([outside]), "lamp@1", wall, 0.6));
    s = ok(placeAlong(s, "desk@1", side, 2.7));
    expect(found(s)).toEqual([]);
    s = ok(placeAlong(start(), "lamp@1", wall, 0.6));
    s = ok(placeAlong(s, "desk@1", endless, 0.6));
    expect(found(s)).toEqual([]);
  });
});
