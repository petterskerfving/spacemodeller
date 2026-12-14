import type { Catalog } from "@space-model/core";
import {
  billOfMaterials,
  type Command,
  type ConnectorRef,
  incomplete,
  type Model,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type ActionResult,
  type AttachResult,
  addToAssembly,
  attach,
  deleteSlotType,
  move,
  moveMember,
  placeArticle,
  placeTemplate,
  pushSlotType,
  type RemoveResult,
  remove,
  replaceArticle,
  replaceSlotType,
  type Session,
  startSession,
  supportingParts,
  turnSlotType,
  undo,
} from "../src/index.js";
import { beamCatalog, shelfCatalog } from "./catalogs.js";

/** The bookcase as an assembly: the unit is anchored, the panels are its children. */
const seed: readonly Command[] = [
  {
    type: "CreateEntity",
    id: "unit",
    label: "Bookcase",
    transform: { position: [0, 0, 0] },
  },
  {
    type: "CreateEntity",
    id: "panel-left",
    instanceOf: "side-panel@1",
    parent: "unit",
    transform: { position: [0, 0, 0] },
  },
  {
    type: "CreateEntity",
    id: "panel-right",
    instanceOf: "side-panel@1",
    parent: "unit",
    transform: { position: [0.636, 0, 0.288], yaw: Math.PI },
  },
  { type: "AddToGroup", group: "unit", member: "panel-left" },
  { type: "AddToGroup", group: "unit", member: "panel-right" },
];

const PITCH = 0.032;

/**
 * The model rebuilt from the session's steps alone: a new session from the same scene,
 * with each step's commands sent again as one action.
 */
function rebuilt(session: Session): Model {
  const fresh = startSession(session.catalog, session.seed, {
    actor: session.actor,
  });
  for (const step of session.steps) {
    const result = fresh.editor.dispatchAction({
      label: step.label,
      commands: step.commands,
    });
    if (!result.ok) throw new Error(JSON.stringify(result.violations));
  }
  return fresh.editor.model;
}

function ok(result: ActionResult | AttachResult | RemoveResult): Session {
  if (!result.ok) throw new Error(JSON.stringify(result.violations));
  return result.session;
}

const hole = (entity: string, column: number, row: number): ConnectorRef => ({
  entity,
  connector: "hole",
  at: [column, row],
});

const parentOf = (m: Model, id: string) =>
  m.entities.get(id)?.components.parent;

function near(actual: readonly number[], expected: readonly number[]) {
  actual.forEach((v, i) => {
    expect(v).toBeCloseTo(expected[i] as number, 9);
  });
}

/** The bookcase with one shelf on the holes of row 6. */
function withShelf(): { session: Session; shelf: string } {
  const session = startSession(shelfCatalog, seed, {
    actor: "test",
    group: "unit",
  });
  const result = attach(session, "shelf@1", hole("panel-left", 2, 6));
  const next = ok(result);
  return { session: next, shelf: result.ok ? result.step.entity : "" };
}

describe("attaching in an assembly", () => {
  it("makes the part a child of the unit and its pins children of the part", () => {
    const { session, shelf } = withShelf();
    const model = session.editor.model;
    expect(parentOf(model, shelf)).toBe("unit");
    const pins = supportingParts(model, shelf);
    expect(pins).toHaveLength(4);
    for (const pin of pins) expect(parentOf(model, pin)).toBe(shelf);
    // Pins stay members of the unit, so its bill of materials still counts them.
    expect(billOfMaterials(model, { root: "unit" })).toEqual([
      { type: "shelf-pin@1", count: 4 },
      { type: "shelf@1", count: 1 },
      { type: "side-panel@1", count: 2 },
    ]);
    expect(incomplete(model)).toEqual([]);
  });
});

/** The test shelving with its two panels as a template, as a frame to place whole. */
const framed: Catalog = {
  ...shelfCatalog,
  types: [
    ...shelfCatalog.types.map((t) =>
      t.id === "side-panel@1" ? { ...t, categories: ["side-panel"] } : t,
    ),
    // Another panel that fits the frame's slots, to try replacing one with.
    ...shelfCatalog.types
      .filter((t) => t.id === "side-panel@1")
      .map((t) => ({
        ...t,
        id: "oak-panel@1",
        label: "Oak panel",
        categories: ["side-panel"],
      })),
  ],
  templates: [
    {
      id: "frame@1",
      label: "Frame",
      membersMoveAlone: false,
      slots: [
        {
          id: "left",
          categories: ["side-panel"],
          fill: "side-panel@1",
          transform: { position: [0, 0, 0] },
        },
        {
          id: "right",
          categories: ["side-panel"],
          fill: "side-panel@1",
          transform: { position: [0.636, 0, 0.288], yaw: Math.PI },
        },
      ],
    },
  ],
};

describe("attaching to a frame placed from a template", () => {
  it("puts the part in the frame its target is in, not the session's group", () => {
    let session = startSession(framed, [], { actor: "test", group: "none" });
    session = ok(placeTemplate(session, "frame@1", { position: [0, 0, 0] }));
    session = ok(placeTemplate(session, "frame@1", { position: [2, 0, 0] }));
    const model0 = session.editor.model;
    const [, second] = ["frame-1", "frame-2"].map(
      (g) => model0.entities.get(g)?.components.slots?.left ?? "",
    );
    const result = attach(session, "shelf@1", hole(second ?? "", 2, 6));
    session = ok(result);
    const shelf = result.ok ? result.step.entity : "";
    const model = session.editor.model;
    expect(parentOf(model, shelf)).toBe("frame-2");
    expect(model.entities.get("frame-2")?.components.members).toContain(shelf);
    expect(model.entities.get("frame-1")?.components.members).not.toContain(
      shelf,
    );
    for (const pin of supportingParts(model, shelf)) {
      expect(parentOf(model, pin)).toBe(shelf);
      expect(model.entities.get("frame-2")?.components.members).toContain(pin);
    }
    // The shelf sits between the second frame's panels, 2 m along x.
    expect(worldTransform(model, shelf).position[0]).toBeCloseTo(2.018, 9);
    expect(incomplete(model)).toEqual([]);
    expect(rebuilt(session)).toEqual(model);
  });

  it("moves the frame with its shelves", () => {
    let session = startSession(framed, [], { actor: "test" });
    session = ok(placeTemplate(session, "frame@1", { position: [0, 0, 0] }));
    const panel =
      session.editor.model.entities.get("frame-1")?.components.slots?.left ??
      "";
    const result = attach(session, "shelf@1", hole(panel, 2, 6));
    session = ok(result);
    const shelf = result.ok ? result.step.entity : "";
    const before = worldTransform(session.editor.model, shelf).position;
    session = ok(move(session, "frame-1", { position: [1, 0, 0] }));
    near(worldTransform(session.editor.model, shelf).position, [
      before[0] + 1,
      before[1],
      before[2],
    ]);
    expect(incomplete(session.editor.model)).toEqual([]);
  });
});

describe("attaching to a side panel standing on its own", () => {
  it("leaves the part free, so the session's frame still moves", () => {
    let session = startSession(framed, [], { actor: "test", group: "frame-1" });
    session = ok(placeTemplate(session, "frame@1", { position: [0, 0, 0] }));
    const placed = placeArticle(session, "side-panel@1", {
      position: [3, 0, 0],
    });
    session = ok(placed);
    const loose = placed.ok ? placed.step.entity : "";
    const result = attach(session, "shelf-pin@1", hole(loose, 2, 6));
    session = ok(result);
    const pin = result.ok ? result.step.entity : "";
    const model = session.editor.model;
    expect(parentOf(model, pin)).toBeUndefined();
    expect(model.entities.get("frame-1")?.components.members).not.toContain(
      pin,
    );
    // Before the fix the pin joined the frame and pinned it in place.
    expect(move(session, "frame-1", { position: [1, 0, 0] }).ok).toBe(true);
  });
});

describe("a frame that holds its panels", () => {
  /** A frame with a shelf on the holes of row 6 of its left panel. */
  function framedShelf() {
    let session = startSession(framed, [], { actor: "test" });
    session = ok(placeTemplate(session, "frame@1", { position: [0, 0, 0] }));
    const panel =
      session.editor.model.entities.get("frame-1")?.components.slots?.left ??
      "";
    const result = attach(session, "shelf@1", hole(panel, 2, 6));
    return {
      session: ok(result),
      panel,
      shelf: result.ok ? result.step.entity : "",
    };
  }

  it("refuses to move a panel alone, and changes nothing", () => {
    const { session, panel } = framedShelf();
    const result = moveMember(session, panel, { position: [0, 0, 1] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.violations[0]?.code).toBe("held-by-template");
    expect(worldTransform(session.editor.model, panel).position).toEqual([
      0, 0, 0,
    ]);
  });

  it("refuses the assembly move of a panel too, but moves the frame", () => {
    const { session, panel, shelf } = framedShelf();
    const result = move(session, panel, { position: [0, 0, 1] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.violations[0]?.code).toBe("held-by-template");
    expect(result.ok || result.violations[0]?.message).toBe(
      `${panel} moves only with Frame 1`,
    );
    const moved = ok(move(session, "frame-1", { position: [1, 0, 0] }));
    expect(worldTransform(moved.editor.model, panel).position[0]).toBeCloseTo(
      1,
      9,
    );
    expect(incomplete(moved.editor.model)).toEqual([]);
    expect(parentOf(moved.editor.model, shelf)).toBe("frame-1");
  });

  it("deletes the frame whole, panels, shelf and pins, as one undoable step", () => {
    const { session } = framedShelf();
    // A side panel standing on its own, which the frame does not take with it.
    const placed = placeArticle(session, "side-panel@1", {
      position: [3, 0, 0],
    });
    if (!placed.ok) throw new Error(placed.violations[0]?.message);
    const before = placed.session.editor.model;
    const result = remove(placed.session, "frame-1");
    if (!result.ok) throw new Error(result.violations[0]?.message);
    expect([...result.session.editor.model.entities.keys()]).toEqual([
      placed.step.entity,
    ]);
    expect(result.step.label).toBe(
      `Delete Frame 1 with its ${before.entities.size - 2} parts`,
    );
    expect(undo(result.session).editor.model.entities.size).toBe(
      before.entities.size,
    );
  });

  it("refuses to delete or replace a panel, or to push, turn, delete or replace its slot type", () => {
    const { session, panel } = framedShelf();
    const tries: [string, ActionResult][] = [
      ["replace", replaceArticle(session, panel, "oak-panel@1")],
      [
        "replace all",
        replaceSlotType(session, "frame-1", "left", "oak-panel@1"),
      ],
      ["push", pushSlotType(session, "frame-1", "left", 0.1)],
      ["turn", turnSlotType(session, "frame-1", "left", Math.PI / 2)],
      ["delete", deleteSlotType(session, "frame-1", "left")],
      ["delete one", remove(session, panel)],
    ];
    for (const [what, result] of tries) {
      expect(result.ok, what).toBe(false);
      if (!result.ok)
        expect(result.violations[0]?.code, what).toBe("held-by-template");
    }
    // Nothing changed: the shelf's pins are still in the panel.
    expect(incomplete(session.editor.model)).toEqual([]);
  });

  it("still moves a shelf along the holes, its pins plugged in at the new row", () => {
    const { session, shelf } = framedShelf();
    const model = session.editor.model;
    const local = model.entities.get(shelf)?.components.transform;
    if (!local) throw new Error("the shelf has no transform");
    const moved = ok(
      move(session, shelf, {
        position: [
          local.position[0],
          local.position[1] + 3 * PITCH,
          local.position[2],
        ],
        yaw: local.yaw ?? 0,
      }),
    );
    const after = moved.editor.model;
    expect(incomplete(after)).toEqual([]);
    expect(worldTransform(after, shelf).position[1]).toBeCloseTo(
      worldTransform(model, shelf).position[1] + 3 * PITCH,
      9,
    );
    for (const pin of supportingParts(after, shelf)) {
      const peg = after.entities
        .get(pin)
        ?.components.mates?.find((m) => m.connector === "peg");
      expect(peg?.other.at?.[1]).toBe(9);
    }
    // The shelf is still the frame's.
    expect(parentOf(after, shelf)).toBe("frame-1");
  });
});

describe("moving", () => {
  it("moves the whole unit when the unit is moved", () => {
    const { session, shelf } = withShelf();
    const before = worldTransform(session.editor.model, shelf).position;
    const moved = ok(move(session, "unit", { position: [2, 0, 1] }));
    near(worldTransform(moved.editor.model, shelf).position, [
      before[0] + 2,
      before[1],
      before[2] + 1,
    ]);
    near(
      worldTransform(moved.editor.model, "panel-right").position,
      [2.636, 0, 1.288],
    );
    expect(incomplete(moved.editor.model)).toEqual([]);
  });

  it("moves a shelf within the unit and plugs its pins into the holes there", () => {
    const { session, shelf } = withShelf();
    const model = session.editor.model;
    const local = model.entities.get(shelf)?.components.transform;
    if (!local) throw new Error("the shelf has no transform");
    const up = [
      local.position[0],
      local.position[1] + 3 * PITCH,
      local.position[2],
    ] as const;

    const moved = ok(
      move(session, shelf, { position: up, yaw: local.yaw ?? 0 }),
    );
    const after = moved.editor.model;
    expect(incomplete(after)).toEqual([]);
    near(worldTransform(after, shelf).position, [
      worldTransform(model, shelf).position[0],
      worldTransform(model, shelf).position[1] + 3 * PITCH,
      worldTransform(model, shelf).position[2],
    ]);
    // Every pin now sits in a hole of row 9.
    for (const pin of supportingParts(after, shelf)) {
      const peg = after.entities
        .get(pin)
        ?.components.mates?.find((m) => m.connector === "peg");
      expect(peg?.other.at?.[1]).toBe(9);
    }
    expect(moved.steps.at(-1)?.label).toBe(`Move ${shelf}`);

    // The shelf then follows the unit.
    const unitMoved = ok(move(moved, "unit", { position: [1, 0, 0] }));
    near(worldTransform(unitMoved.editor.model, shelf).position, [
      worldTransform(after, shelf).position[0] + 1,
      worldTransform(after, shelf).position[1],
      worldTransform(after, shelf).position[2],
    ]);
  });

  it("refuses to put a shelf where its pins find no holes, and changes nothing", () => {
    const { session, shelf } = withShelf();
    const local =
      session.editor.model.entities.get(shelf)?.components.transform;
    if (!local) throw new Error("the shelf has no transform");
    const result = move(session, shelf, {
      position: [
        local.position[0],
        local.position[1] + PITCH / 2,
        local.position[2],
      ],
      yaw: local.yaw ?? 0,
    });
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.violations.map((v) => v.code)).toEqual([
      "support-not-held",
    ]);
  });

  it("splits what was mated across when one part is moved on purpose", () => {
    // Two posts in a frame, a beam across them (posts' tops are not required).
    const s0 = startSession(
      beamCatalog,
      [
        {
          type: "CreateEntity",
          id: "frame",
          transform: { position: [0, 0, 0] },
        },
        {
          type: "CreateEntity",
          id: "post-a",
          instanceOf: "post@1",
          parent: "frame",
          transform: { position: [0, 0, 0] },
        },
        {
          type: "CreateEntity",
          id: "post-b",
          instanceOf: "post@1",
          parent: "frame",
          transform: { position: [1, 0, 0] },
        },
        { type: "AddToGroup", group: "frame", member: "post-a" },
        { type: "AddToGroup", group: "frame", member: "post-b" },
      ],
      { actor: "test", group: "frame" },
    );
    const beamAt =
      s0.editor.model.types.get("post@1")?.connectors?.[0]?.name ?? "";
    const s1 = ok(
      attach(s0, "beam@1", { entity: "post-a", connector: beamAt }),
    );
    // The posts were there first: they stay children of the frame, not of the beam.
    expect(parentOf(s1.editor.model, "post-a")).toBe("frame");
    expect(parentOf(s1.editor.model, "post-b")).toBe("frame");
    const moved = ok(move(s1, "post-b", { position: [3, 0, 0] }));
    const model = moved.editor.model;
    expect(model.entities.get("post-b")?.components.mates ?? []).toEqual([]);
    expect(incomplete(model).map((g) => g.kind)).toContain("unconnected");
  });
});

describe("add to assembly", () => {
  // Two frames side by side, each an assembly with one panel, put in a wardrobe.
  const frames: readonly Command[] = [
    {
      type: "CreateEntity",
      id: "wardrobe",
      transform: { position: [0, 0, 0] },
    },
    ...["frame-1", "frame-2"].flatMap((frame, i): Command[] => [
      { type: "CreateEntity", id: frame, transform: { position: [i, 0, 0] } },
      {
        type: "CreateEntity",
        id: `${frame}-panel`,
        instanceOf: "side-panel@1",
        parent: frame,
        transform: { position: [0, 0, 0] },
      },
      { type: "AddToGroup", group: frame, member: `${frame}-panel` },
    ]),
  ];

  function wardrobe(): Session {
    let s = startSession(shelfCatalog, frames, { actor: "test" });
    s = ok(addToAssembly(s, "wardrobe", "frame-1"));
    return ok(addToAssembly(s, "wardrobe", "frame-2"));
  }

  it("makes a part a member and a child, where it is", () => {
    const model = wardrobe().editor.model;
    expect(model.entities.get("wardrobe")?.components.members).toEqual([
      "frame-1",
      "frame-2",
    ]);
    expect(parentOf(model, "frame-2")).toBe("wardrobe");
    near(worldTransform(model, "frame-2-panel").position, [1, 0, 0]);
  });

  it("moves nested assemblies together, and one frame alone only on purpose", () => {
    const together = ok(move(wardrobe(), "wardrobe", { position: [0, 0, 2] }));
    near(
      worldTransform(together.editor.model, "frame-1-panel").position,
      [0, 0, 2],
    );
    near(
      worldTransform(together.editor.model, "frame-2-panel").position,
      [1, 0, 2],
    );

    const apart = ok(move(together, "frame-2", { position: [1.5, 0, 0] }));
    near(
      worldTransform(apart.editor.model, "frame-1-panel").position,
      [0, 0, 2],
    );
    near(
      worldTransform(apart.editor.model, "frame-2-panel").position,
      [1.5, 0, 2],
    );
  });

  it("records every command it sends in its step", () => {
    const s = wardrobe();
    expect(rebuilt(s)).toEqual(s.editor.model);
  });

  it("refuses a part already in an assembly", () => {
    const s = wardrobe();
    const result = addToAssembly(s, "frame-1", "frame-2-panel");
    expect(result.ok ? [] : result.violations.map((v) => v.code)).toEqual([
      "already-in-assembly",
    ]);
    expect(s.editor.model.entities.get("frame-1")?.components.members).toEqual([
      "frame-1-panel",
    ]);
  });
});

describe("actions work on a fork", () => {
  it("never change the session they start from, accepted or not", () => {
    const { session, shelf } = withShelf();
    const model = session.editor.model;
    const log = session.editor.log;
    const local = model.entities.get(shelf)?.components.transform;
    if (!local) throw new Error("the shelf has no transform");
    ok(move(session, "unit", { position: [1, 0, 0] }));
    ok(attach(session, "shelf@1", hole("panel-left", 2, 12)));
    expect(
      move(session, shelf, {
        position: [
          local.position[0],
          local.position[1] + PITCH / 2,
          local.position[2],
        ],
        yaw: local.yaw ?? 0,
      }).ok,
    ).toBe(false);
    expect(session.editor.model).toBe(model);
    expect(session.editor.log).toBe(log);
  });

  it("record every command they send, so the steps rebuild the model", () => {
    // Actions build on the session's editor, so a command sent but not recorded in its
    // step would only show at undo. Replaying the steps must give the same model.
    let s = withShelf().session;
    expect(rebuilt(s)).toEqual(s.editor.model);
    s = ok(attach(s, "shelf@1", hole("panel-left", 2, 12)));
    expect(rebuilt(s)).toEqual(s.editor.model);
    s = ok(move(s, "unit", { position: [1, 0, 0.5] }));
    expect(rebuilt(s)).toEqual(s.editor.model);
    s = ok(remove(s, "shelf-1"));
    expect(rebuilt(s)).toEqual(s.editor.model);
  });
});
