import type { Catalog, Command } from "@space-model/core";
import { incomplete, worldTransform } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  attach,
  land,
  landingsOf,
  neededBy,
  requiredOf,
  type Session,
  startSession,
  transform,
} from "../src/index.js";
import { shelfCatalog } from "./catalogs.js";

// A square room 4 m by 4 m: four walls whose feet are lines 4 m long, each facing into
// the room, and a unit 0.6 m deep that stands against a wall by its back. Nothing here is
// a run: where the unit goes follows from its required back alone.
const catalog: Catalog = {
  name: "landing",
  connectorKinds: {
    foot: { matesWith: ["back"] },
    back: { matesWith: ["foot"] },
  },
  types: [
    {
      id: "wall@1",
      connectors: [
        {
          name: "foot",
          kind: "foot",
          frame: { position: [0, 0, 0] },
          line: { direction: [1, 0, 0], ends: [0, 4] },
        },
      ],
    },
    {
      id: "unit@1",
      label: "Unit",
      connectors: [
        {
          name: "back",
          kind: "back",
          frame: { position: [0, 0, -0.3] },
          required: "when-available",
        },
      ],
    },
  ],
};

// Wall a runs along +x from the origin, facing +z; c faces it from z = 4; b and d are
// the sides, at x = 0 and x = 4.
function room(withWalls = true): Session {
  const wall = (id: string, position: [number, number, number], yaw: number) =>
    ({
      type: "CreateEntity",
      id,
      instanceOf: "wall@1",
      transform: { position, yaw },
    }) as Command;
  const seed: Command[] = withWalls
    ? [
        wall("a", [0, 0, 0], 0),
        wall("b", [0, 0, 4], Math.PI / 2),
        wall("c", [4, 0, 4], Math.PI),
        wall("d", [4, 0, 0], -Math.PI / 2),
        { type: "CreateEntity", id: "u", instanceOf: "unit@1" },
        {
          type: "Connect",
          from: { entity: "u", connector: "back" },
          to: { entity: "a", connector: "foot" },
          along: 2,
        },
      ]
    : [
        {
          type: "CreateEntity",
          id: "u",
          instanceOf: "unit@1",
          transform: { position: [2, 0, 0.3] },
        },
      ];
  return startSession(catalog, seed, { actor: "test" });
}

function ok(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

const where = (s: Session) => {
  const t = worldTransform(s.editor.model, "u");
  return [
    Number(t.position[0].toFixed(6)) + 0,
    Number(t.position[2].toFixed(6)) + 0,
  ];
};

describe("where a moved thing lands", () => {
  it("needs its back once there is a wall, and not before", () => {
    expect(requiredOf(room().editor.model, "u").map((d) => d.name)).toEqual([
      "back",
    ]);
    expect(requiredOf(room(false).editor.model, "u")).toEqual([]);
  });

  it("stays against its wall when pulled straight out", () => {
    const result = land(room(), "u", [0, 0, 1], 0.01);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.violations[0]?.code).toBe("in-place");
  });

  it("follows the pointer along the wall, in whole steps", () => {
    const s = ok(land(room(), "u", [0.304, 0, 1.2], 0.01));
    expect(where(s)).toEqual([2.3, 0.3]);
    expect(s.editor.model.entities.get("u")?.components.mates).toHaveLength(1);
    expect(s.steps.at(-1)?.label).toBe("Move u");
  });

  it("goes over to the opposite wall once past the middle of the room", () => {
    // Its back is at z = 0: moved 1.9 m out, wall a is still nearer than c.
    expect(
      landingsOf(room().editor.model, "u", [0, 0, 1.9])[0]?.target,
    ).toEqual({ entity: "a", connector: "foot" });
    const s = ok(land(room(), "u", [0, 0, 2.5], 0.01));
    // On wall c, facing back into the room, its back on the wall at z = 4.
    expect(where(s)).toEqual([2, 3.7]);
    expect(
      s.editor.model.entities.get("u")?.components.mates?.[0]?.other,
    ).toEqual({ entity: "c", connector: "foot" });
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("goes round a corner to a side wall that is nearer", () => {
    const s = ok(land(room(), "u", [-1.8, 0, 1.5], 0.01));
    expect(
      s.editor.model.entities.get("u")?.components.mates?.[0]?.other,
    ).toEqual({ entity: "b", connector: "foot" });
    expect(where(s)).toEqual([0.3, 1.5]);
  });

  it("asked onto a wall, stays on it rather than going round the corner", () => {
    // Where it would turn onto b, held to a it stays on a, as near as it gets.
    const s = ok(
      transform(room(), "u", {
        by: [-1.8, 0, 1.5],
        step: 0.01,
        onto: { entity: "a", connector: "foot" },
      }),
    );
    expect(
      s.editor.model.entities.get("u")?.components.mates?.[0]?.other,
    ).toEqual({ entity: "a", connector: "foot" });
  });

  it("moves freely with nothing it needs to mate with", () => {
    const s = ok(land(room(false), "u", [1, 0, 1]));
    expect(where(s)).toEqual([3, 1.3]);
  });
});

describe("a shelf with its pins lands on the holes", () => {
  const PITCH = 0.032;
  // Two bookcases of two panels each, 1 m apart: the shelf's four pins need four holes.
  const unit = (id: string, x: number): Command[] => [
    {
      type: "CreateEntity",
      id,
      label: "Bookcase",
      transform: { position: [x, 0, 0] },
    },
    {
      type: "CreateEntity",
      id: `${id}-left`,
      instanceOf: "side-panel@1",
      parent: id,
      transform: { position: [0, 0, 0] },
    },
    {
      type: "CreateEntity",
      id: `${id}-right`,
      instanceOf: "side-panel@1",
      parent: id,
      transform: { position: [0.636, 0, 0.288], yaw: Math.PI },
    },
    { type: "AddToGroup", group: id, member: `${id}-left` },
    { type: "AddToGroup", group: id, member: `${id}-right` },
  ];
  function shelved(): { session: Session; shelf: string } {
    const session = startSession(
      shelfCatalog,
      [...unit("unit", 0), ...unit("other", 1)],
      { actor: "test", group: "unit" },
    );
    const result = attach(session, "shelf@1", {
      entity: "unit-left",
      connector: "hole",
      at: [2, 6],
    });
    if (!result.ok) throw new Error(result.violations[0]?.message);
    return { session: result.session, shelf: result.step.entity };
  }
  /** The panels and rows the shelf's pins stand in. */
  const holes = (s: Session, shelf: string) =>
    [...s.editor.model.entities.values()]
      .filter((e) => e.components.parent === shelf)
      .flatMap((e) => e.components.mates ?? [])
      .filter((m) => m.connector === "peg")
      .map((m) => `${m.other.entity}:${m.other.at?.[1]}`)
      .sort();

  it("needs its pins' pegs, not the seats its pins hold", () => {
    const { session, shelf } = shelved();
    expect(
      neededBy(session.editor.model, shelf).map((n) => n.def.name),
    ).toEqual(["peg", "peg", "peg", "peg"]);
  });

  it("goes up or down to the nearest row, and stays within its row otherwise", () => {
    const { session, shelf } = shelved();
    const up = ok(land(session, shelf, [0, 2.4 * PITCH, 0]));
    expect(holes(up, shelf)).toEqual([
      "unit-left:8",
      "unit-left:8",
      "unit-right:8",
      "unit-right:8",
    ]);
    expect(incomplete(up.editor.model)).toEqual([]);
    const aside = land(session, shelf, [0.05, 0.01, 0]);
    expect(aside.ok ? "" : aside.violations[0]?.code).toBe("in-place");
  });

  it("stops at the last row it can reach", () => {
    const { session, shelf } = shelved();
    const top = ok(land(session, shelf, [0, 2, 0]));
    expect(holes(top, shelf)).toEqual([
      "unit-left:24",
      "unit-left:24",
      "unit-right:24",
      "unit-right:24",
    ]);
  });

  it("goes into the other bookcase once nearer to its holes", () => {
    const { session, shelf } = shelved();
    const moved = ok(land(session, shelf, [1, 0, 0]));
    expect(holes(moved, shelf)).toEqual([
      "other-left:6",
      "other-left:6",
      "other-right:6",
      "other-right:6",
    ]);
    expect(incomplete(moved.editor.model)).toEqual([]);
  });
});

describe("a stand-in on a point lands within its reach", () => {
  // A lamp hung by its hook from a post's eye, a point, or by its back on a wall's foot:
  // its hook stands in for its back, needed. Posts stand at x = 1 and x = 1.8, 1 m out
  // from the wall along x; their eyes are 1 m up.
  const lamps: Catalog = {
    name: "lamps",
    connectorKinds: {
      foot: { matesWith: ["back"] },
      back: { matesWith: ["foot"] },
      eye: { matesWith: ["hook"] },
      hook: { matesWith: ["eye"] },
    },
    types: [
      catalog.types[0] as Catalog["types"][number],
      {
        id: "post@1",
        connectors: [
          { name: "eye", kind: "eye", frame: { position: [0, 1, 0] } },
        ],
      },
      {
        id: "lamp@1",
        connectors: [
          {
            name: "back",
            kind: "back",
            frame: { position: [0, 0, -0.1] },
            required: true,
          },
          {
            name: "hook",
            kind: "hook",
            frame: { position: [0, 0, 0] },
            instead: "back",
          },
        ],
      },
    ],
  };
  const hung = () =>
    startSession(
      lamps,
      [
        {
          type: "CreateEntity",
          id: "a",
          instanceOf: "wall@1",
          transform: { position: [0, 0, 0] },
        },
        {
          type: "CreateEntity",
          id: "p",
          instanceOf: "post@1",
          transform: { position: [1, 0, 1] },
        },
        {
          type: "CreateEntity",
          id: "q",
          instanceOf: "post@1",
          transform: { position: [1.8, 0, 1] },
        },
        {
          type: "CreateEntity",
          id: "lamp",
          instanceOf: "lamp@1",
          transform: { position: [1, 1, 1] },
        },
        {
          type: "Connect",
          from: { entity: "lamp", connector: "hook" },
          to: { entity: "p", connector: "eye" },
        },
      ],
      { actor: "test" },
    );
  const hooks = (by: [number, number, number]) =>
    landingsOf(hung().editor.model, "lamp", by)
      .filter((l) => l.connector === "hook")
      .map((l) => [l.target?.entity, l.distance]);

  it("offers the eyes within 30 cm of where its hook is asked, as if there", () => {
    expect(hooks([0.2, 0, 0])).toEqual([["p", 0]]);
    expect(hooks([0.6, 0, 0.1])).toEqual([["q", 0]]);
    expect(hooks([0.31, 0, 0])).toEqual([]);
  });

  it("offers its back on the wall too, however far", () => {
    const backs = landingsOf(hung().editor.model, "lamp", [1.5, 0, 0]).filter(
      (l) => l.connector === "back",
    );
    expect(backs.map((l) => l.target?.entity)).toEqual(["a"]);
  });

  it("stays on its eye when moved a little aside, and goes to another within reach", () => {
    const stays = land(hung(), "lamp", [0.2, 0, 0]);
    expect(stays.ok ? [] : stays.violations.map((v) => v.code)).toEqual([
      "in-place",
    ]);
    const s = ok(land(hung(), "lamp", [0.6, 0, 0.1]));
    expect(worldTransform(s.editor.model, "lamp").position).toEqual([
      1.8, 1, 1,
    ]);
    expect(
      s.editor.model.entities
        .get("lamp")
        ?.components.mates?.map((m) => m.other),
    ).toEqual([{ entity: "q", connector: "eye" }]);
  });
});
