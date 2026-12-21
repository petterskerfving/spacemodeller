// Corner connectors (decided with the owner 20 Dec 2026; see "Seventh slice" under "Rows
// are entities" in the spec): where two walls and a floor meet at a convex corner, the
// corner offers a point named `corner` and a line up its edge named `corner-edge`, each
// of a kind naming the angle inside the room, facing into the room.

import {
  type ActionResult,
  type Session,
  startSession,
} from "@space-model/authoring";
import {
  type Catalog,
  carriersOf,
  connectorDefinition,
  type EntityId,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  addSpace,
  addWall,
  architectureCatalog,
  architectureModule,
  CORNER,
  CORNER_EDGE,
  edgeBetween,
  edgesOf,
} from "../src/index.js";

function done(result: ActionResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/**
 * A closed room 4 m by 3 m: w1 is x = 0, w2 is z = 0, w3 is x = 4 and w4 is z = 3, all
 * facing in, so the corner of w1 and w2 is at the origin.
 */
function room(): Session {
  let n = 0;
  let s = startSession(architectureCatalog, [], {
    actor: "test",
    modules: [architectureModule],
    newId: () => `e${++n}`,
  });
  s = done(addSpace(s, { id: "living" }));
  s = done(
    addWall(s, { space: "living", id: "w1", through: [0, 0], facing: [1, 0] }),
  );
  for (const [id, through, facing, meets] of [
    ["w2", [0, 0], [0, 1], "w1"],
    ["w3", [4, 0], [-1, 0], "w2"],
    ["w4", [0, 3], [0, -1], "w3"],
  ] as const)
    s = done(
      addWall(s, {
        space: "living",
        id,
        through: [...through],
        facing: [...facing],
        meets,
      }),
    );
  return s;
}

const cornerOf = (s: Session, a: EntityId, b: EntityId): EntityId => {
  const edge = edgeBetween(edgesOf(s.editor.model, "living"), a, b);
  if (edge === undefined) throw new Error(`no edge between ${a} and ${b}`);
  return edge;
};

const near = (v: readonly number[], w: readonly number[]) => {
  for (const [i, x] of v.entries()) expect(x).toBeCloseTo(w[i] as number, 9);
};

/** A corner section whose back is the back corner of its square, facing into it. */
const corners: Catalog = {
  name: "corners",
  connectorKinds: {
    "wall-corner-90-back": { matesWith: ["wall-corner-90"] },
    "wall-corner-edge-90-back": { matesWith: ["wall-corner-edge-90"] },
  },
  types: [
    {
      id: "corner@1",
      connectors: [
        {
          name: "back",
          kind: "wall-corner-90-back",
          frame: { position: [-0.46, 0, -0.46], yaw: Math.PI / 4 },
        },
      ],
    },
    {
      id: "wall-corner@1",
      connectors: [
        {
          name: "back",
          kind: "wall-corner-edge-90-back",
          frame: { position: [-0.215, 0.78, -0.21], yaw: Math.PI / 4 },
        },
      ],
    },
  ],
};

describe("a convex corner of a room", () => {
  it("offers a point where the walls meet the floor, named for a square corner, facing into the room", () => {
    const s = room();
    const edge = cornerOf(s, "w1", "w2");
    const def = connectorDefinition(s.editor.model, {
      entity: edge,
      connector: CORNER,
    });
    expect(def?.kind).toBe("wall-corner-90");
    near(def?.frame.position ?? [], [0, 0, 0]);
    expect(def?.frame.yaw).toBeCloseTo(Math.PI / 4, 9);
    expect(def?.line).toBeUndefined();
    expect(def?.surface).toBeUndefined();
  });

  it("offers a line up its edge from the floor", () => {
    const s = room();
    const edge = cornerOf(s, "w3", "w4");
    const def = connectorDefinition(s.editor.model, {
      entity: edge,
      connector: CORNER_EDGE,
    });
    expect(def?.kind).toBe("wall-corner-edge-90");
    near(def?.frame.position ?? [], [4, 0, 3]);
    near(def?.line?.direction ?? [], [0, 1, 0]);
    // Halfway between w3 facing -x and w4 facing -z.
    expect(def?.frame.yaw).toBeCloseTo((-3 * Math.PI) / 4, 9);
  });

  it("is offered by no wall–floor edge", () => {
    const s = room();
    const edge = cornerOf(s, "w1", "living-floor");
    expect(
      connectorDefinition(s.editor.model, { entity: edge, connector: CORNER }),
    ).toBeUndefined();
  });

  it("stands a corner section in the corner, square to both walls", () => {
    const s = room();
    const editor = s.editor;
    expect(editor.install(corners).ok).toBe(true);
    editor.dispatch({ type: "CreateEntity", id: "c", instanceOf: "corner@1" });
    const connected = editor.dispatch({
      type: "Connect",
      from: { entity: "c", connector: "back" },
      to: { entity: cornerOf(s, "w1", "w2"), connector: CORNER },
    });
    expect(connected.ok).toBe(true);
    const at = worldTransform(editor.model, "c");
    near(at.position, [0.46, 0, 0.46]);
    expect(at.yaw ?? 0).toBeCloseTo(0, 9);
  });

  it("hangs a wall-cabinet corner up its edge, where along the edge says", () => {
    const s = room();
    const editor = s.editor;
    expect(editor.install(corners).ok).toBe(true);
    editor.dispatch({
      type: "CreateEntity",
      id: "u",
      instanceOf: "wall-corner@1",
    });
    const connected = editor.dispatch({
      type: "Connect",
      from: { entity: "u", connector: "back" },
      to: { entity: cornerOf(s, "w2", "w3"), connector: CORNER_EDGE },
      along: 2.23,
    });
    expect(connected.ok).toBe(true);
    const at = worldTransform(editor.model, "u");
    // The corner of w2 (facing +z) and w3 (facing -x) faces between them, so the part,
    // whose back faces a quarter turn off its front, faces along w3's facing, -x.
    expect(at.yaw ?? 0).toBeCloseTo(-Math.PI / 2, 9);
    expect(at.position[1]).toBeCloseTo(2.23 - 0.78, 9);
  });
});

describe("what carries what is on a plane", () => {
  it("is a wall's edges, to the floor and to the walls beside it, and a floor itself", () => {
    const s = room();
    const { model } = s.editor;
    expect(new Set(carriersOf(model, "w2"))).toEqual(
      new Set([
        cornerOf(s, "w1", "w2"),
        cornerOf(s, "w2", "w3"),
        cornerOf(s, "w2", "living-floor"),
      ]),
    );
    expect(carriersOf(model, "living-floor")).toEqual([]);
    expect(carriersOf(model, "living")).toEqual([]);
  });
});
