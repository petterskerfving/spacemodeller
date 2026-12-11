import {
  billOfMaterials,
  type Command,
  type ConnectorRef,
  incomplete,
  worldTransform,
} from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type AttachResult,
  attach,
  placement,
  placesFor,
  type RemoveResult,
  redo,
  remove,
  type Session,
  startSession as start,
  supportingParts,
  supportsFor,
  undo,
} from "../src/index.js";
import { beamCatalog, shelfCatalog, stackCatalog } from "./catalogs.js";

/** Two side panels standing 0.6 m apart, as in the CLI's shelving-unit example. */
const seed: readonly Command[] = [
  { type: "CreateEntity", id: "unit", label: "Bookcase" },
  {
    type: "CreateEntity",
    id: "panel-left",
    instanceOf: "side-panel@1",
    transform: { position: [0, 0, 0] },
  },
  {
    type: "CreateEntity",
    id: "panel-right",
    instanceOf: "side-panel@1",
    transform: { position: [0.636, 0, 0.288], yaw: Math.PI },
  },
  { type: "AddToGroup", group: "unit", member: "panel-left" },
  { type: "AddToGroup", group: "unit", member: "panel-right" },
];

const startSession = () =>
  start(shelfCatalog, seed, { actor: "test", group: "unit" });

/** Ids of the parts that are placed, in model order. */
const placed = (s: Session) =>
  [...s.editor.model.entities.keys()].filter(
    (id) =>
      s.editor.model.entities.get(id)?.components.instanceOf &&
      placement(s.editor.model, id),
  );

const hole = (entity: string, column: number, row: number): ConnectorRef => ({
  entity,
  connector: "hole",
  at: [column, row],
});

function ok(result: AttachResult | RemoveResult): Session {
  if (!result.ok)
    throw new Error(result.violations.map((v) => v.message).join("; "));
  return result.session;
}

/** Four pins in row `row`: front and back on both panels (the right one is mirrored). */
function pins(session: Session, row: number): Session {
  let s = session;
  for (const ref of [
    hole("panel-left", 2, row),
    hole("panel-left", 7, row),
    hole("panel-right", 7, row),
    hole("panel-right", 2, row),
  ]) {
    s = ok(attach(s, "shelf-pin@1", ref));
  }
  return s;
}

const ledge = (entity: string): ConnectorRef => ({
  entity,
  connector: "ledge",
});

/** What a connector of an entity is mated with, as a connector reference. */
function mateOf(s: Session, entity: string, connector: string) {
  const mate = s.editor.model.entities
    .get(entity)
    ?.components.mates?.find((m) => m.connector === connector);
  return mate?.other;
}

describe("the authoring session", () => {
  it("starts with the two side panels placed and nothing missing", () => {
    const s = startSession();
    expect(placed(s)).toEqual(["panel-left", "panel-right"]);
    expect(incomplete(s.editor.model)).toEqual([]);
    expect(s.steps).toEqual([]);
  });

  it("finds the open holes of both panels for a shelf pin, and no spot for a side panel", () => {
    const s = startSession();
    expect(placesFor(s.editor.model, "shelf-pin@1")).toHaveLength(2 * 9 * 25);
    expect(placesFor(s.editor.model, "side-panel@1")).toEqual([]);
    // A shelf can go where its pins can: in any hole.
    expect(placesFor(s.editor.model, "shelf@1")).toHaveLength(2 * 9 * 25);

    const after = ok(attach(s, "shelf-pin@1", hole("panel-left", 2, 6)));
    expect(placesFor(after.editor.model, "shelf-pin@1")).toHaveLength(
      2 * 9 * 25 - 1,
    );
    const forShelf = placesFor(after.editor.model, "shelf@1");
    expect(forShelf.map((p) => p.ref)).toContainEqual(ledge("shelf-pin-1"));
    const onPin = forShelf.find((p) => p.ref.connector === "ledge");
    expect(forShelf).toHaveLength(2 * 9 * 25 - 1 + 1);
    // On top of the pin: 2 mm above the hole centre at row 6, 4 mm into the interior.
    expect(onPin?.position[0]).toBeCloseTo(0.022, 6);
    expect(onPin?.position[1]).toBeCloseTo(6 * 0.032 + 0.002, 6);
    expect(onPin?.position[2]).toBeCloseTo(2 * 0.032, 6);
  });

  it("attaches a part only through a connector it needs", () => {
    let s = startSession();
    s = ok(attach(s, "shelf-pin@1", hole("panel-left", 2, 10)));
    s = ok(attach(s, "shelf-pin@1", hole("panel-left", 7, 10)));
    s = ok(attach(s, "shelf@1", ledge("shelf-pin-1")));
    s = ok(remove(s, "shelf-pin-2"));
    // The shelf's open seat could take a pin's ledge, but a pin needs a hole.
    const forPin = placesFor(s.editor.model, "shelf-pin@1");
    expect(forPin.every((p) => p.ref.connector === "hole")).toBe(true);
    expect(forPin).toHaveLength(2 * 9 * 25 - 3);
  });

  it("puts a pin in a hole with commands through the pipeline", () => {
    const s = ok(
      attach(startSession(), "shelf-pin@1", hole("panel-left", 2, 6)),
    );
    expect(s.steps).toHaveLength(1);
    expect(s.steps[0]?.commands.map((c) => c.type)).toEqual([
      "CreateEntity",
      "Connect",
      "AddToGroup",
    ]);
    expect(s.editor.log.at(-1)?.command.type).toBe("AddToGroup");
  });

  it("snaps a shelf onto all four pins from one click", () => {
    const s = pins(startSession(), 6);
    const result = attach(s, "shelf@1", ledge("shelf-pin-1"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.mates).toBe(4);
    const { position } = worldTransform(result.session.editor.model, "shelf-1");
    expect(position[0]).toBeCloseTo(0.018, 6);
    expect(position[1]).toBeCloseTo(6 * 0.032 + 0.002, 6);
    expect(position[2]).toBeCloseTo(0, 6);
    expect(incomplete(result.session.editor.model)).toEqual([]);
    expect(billOfMaterials(result.session.editor.model)).toEqual([
      { type: "shelf-pin@1", count: 4 },
      { type: "shelf@1", count: 1 },
      { type: "side-panel@1", count: 2 },
    ]);
  });

  it("snaps from whichever pin is clicked, including a mirrored one", () => {
    const s = pins(startSession(), 12);
    const result = attach(s, "shelf@1", ledge("shelf-pin-3")); // right panel, front
    expect(result.ok && result.mates).toBe(4);
  });

  it("brings the missing pins when a shelf goes onto one pin", () => {
    let s = ok(attach(startSession(), "shelf-pin@1", hole("panel-left", 2, 9)));
    const result = attach(s, "shelf@1", ledge("shelf-pin-1"));
    expect(result.ok && result.mates).toBe(4);
    s = ok(result);
    expect(s.steps.at(-1)?.created).toEqual([
      "shelf-1",
      "shelf-pin-2",
      "shelf-pin-3",
      "shelf-pin-4",
    ]);
    expect(incomplete(s.editor.model)).toEqual([]);
    // The new pins are in the holes under the shelf's other seats.
    expect(mateOf(s, "shelf-pin-2", "peg")).toEqual(hole("panel-left", 7, 9));
    expect(mateOf(s, "shelf-pin-3", "peg")).toEqual(hole("panel-right", 7, 9));
    expect(mateOf(s, "shelf-pin-4", "peg")).toEqual(hole("panel-right", 2, 9));
  });

  it("uses pins already there and brings only the missing ones", () => {
    let s = startSession();
    s = ok(attach(s, "shelf-pin@1", hole("panel-left", 2, 10)));
    s = ok(attach(s, "shelf-pin@1", hole("panel-left", 7, 10)));
    s = ok(attach(s, "shelf@1", ledge("shelf-pin-1")));
    expect(s.steps.at(-1)?.created).toEqual([
      "shelf-1",
      "shelf-pin-3",
      "shelf-pin-4",
    ]);
    expect(s.steps.at(-1)?.label).toBe(
      "Attach shelf shelf-1 with 2 supporting parts",
    );
    expect(incomplete(s.editor.model)).toEqual([]);
  });

  it("returns the core's violations and leaves the session as it was when nothing fits", () => {
    let s = pins(startSession(), 6);
    s = ok(attach(s, "shelf@1", ledge("shelf-pin-1")));
    // A fifth pin in the same row: a shelf resting on it would overlap the first one.
    s = ok(attach(s, "shelf-pin@1", hole("panel-left", 4, 6)));
    const result = attach(s, "shelf@1", ledge("shelf-pin-5"));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations[0]).toMatchObject({
      code: "parts-overlap",
      message: "shelf-2 overlaps shelf-1",
    });
    expect(s.editor.model.entities.has("shelf-2")).toBe(false);
  });

  it("records each gesture as one action in the log", () => {
    const s = ok(attach(startSession(), "shelf@1", hole("panel-left", 2, 6)));
    const actions = new Set(s.editor.log.map((e) => e.label));
    expect([...actions]).toEqual([
      "Set the scene",
      "Attach shelf shelf-1 with 4 supporting parts",
    ]);
    expect(s.editor.history).toEqual({
      undo: "Attach shelf shelf-1 with 4 supporting parts",
    });
  });

  it("undoes one gesture at a time through the core, back to the starting scene", () => {
    const start = startSession();
    const one = ok(attach(start, "shelf-pin@1", hole("panel-left", 2, 6)));
    const two = ok(attach(one, "shelf-pin@1", hole("panel-left", 7, 6)));

    const back = undo(two);
    expect(back.editor.model.entities.has("shelf-pin-2")).toBe(false);
    expect(back.editor.model).toEqual(one.editor.model);
    expect(back.editor.log.at(-1)?.label).toBe(
      "Undo Attach shelf pin shelf-pin-2",
    );

    const first = undo(back);
    expect(first.editor.model).toEqual(start.editor.model);
    // The scene itself is not undone.
    expect(undo(first)).toBe(first);
  });

  it("redoes what was undone, until a new gesture", () => {
    const one = ok(
      attach(startSession(), "shelf-pin@1", hole("panel-left", 2, 6)),
    );
    const back = undo(one);
    expect(redo(back).editor.model).toEqual(one.editor.model);
    const other = ok(attach(back, "shelf-pin@1", hole("panel-left", 7, 6)));
    expect(redo(other)).toBe(other);
  });

  it("deletes a pin under a shelf: the shelf stays and its seat is reported open", () => {
    let s = pins(startSession(), 6);
    s = ok(attach(s, "shelf@1", ledge("shelf-pin-1")));
    const before = worldTransform(s.editor.model, "shelf-1");

    const result = remove(s, "shelf-pin-2");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const after = result.session;
    expect(after.steps.at(-1)).toMatchObject({
      seq: 6,
      label: "Delete shelf pin shelf-pin-2",
      commands: [{ type: "DeleteEntity", entity: "shelf-pin-2" }],
    });
    expect(worldTransform(after.editor.model, "shelf-1")).toEqual(before);
    expect(incomplete(after.editor.model)).toEqual([
      { entity: "shelf-1", kind: "unconnected", connector: "seat-left-back" },
    ]);
    // The hole is free again, and a new pin there completes the shelf.
    const again = attach(after, "shelf-pin@1", hole("panel-left", 7, 6));
    expect(again.ok && again.mates).toBe(2);
    // The session it came from is unchanged.
    expect(s.editor.model.entities.has("shelf-pin-2")).toBe(true);
  });

  it("deletes a panel: the pins on it stay, held by the shelf, and miss their holes", () => {
    let s = pins(startSession(), 6);
    s = ok(attach(s, "shelf@1", ledge("shelf-pin-1")));
    const result = remove(s, "panel-left");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Nothing is unplaced: the left pins now hang from the shelf, which still rests on
    // the right panel's pins. What is missing is the hole each left pin needs.
    expect(incomplete(result.session.editor.model)).toEqual([
      { entity: "shelf-pin-1", kind: "unconnected", connector: "peg" },
      { entity: "shelf-pin-2", kind: "unconnected", connector: "peg" },
    ]);
    expect(placed(result.session)).toContain("shelf-1");
  });

  it("undoes a delete", () => {
    const s = pins(startSession(), 6);
    const deleted = remove(s, "shelf-pin-1");
    if (!deleted.ok) throw new Error("expected delete to succeed");
    expect(undo(deleted.session).editor.model).toEqual(s.editor.model);
  });

  it("returns the core's violation for an entity that does not exist", () => {
    const result = remove(startSession(), "ghost");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations[0]?.code).toBe("unknown-entity");
  });

  describe("a shelf with its pins", () => {
    it("adds a shelf and its four pins from one click on a hole", () => {
      const result = attach(
        startSession(),
        "shelf@1",
        hole("panel-left", 2, 6),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const s = result.session;
      expect(result.mates).toBe(4);
      expect(s.steps).toHaveLength(1);
      expect(s.steps[0]).toMatchObject({
        entity: "shelf-1",
        label: "Attach shelf shelf-1 with 4 supporting parts",
        created: [
          "shelf-1",
          "shelf-pin-1",
          "shelf-pin-2",
          "shelf-pin-3",
          "shelf-pin-4",
        ],
      });
      // The same place as a shelf put on four pins by hand.
      const by = pins(startSession(), 6);
      const byHand = ok(attach(by, "shelf@1", ledge("shelf-pin-1")));
      expect(worldTransform(s.editor.model, "shelf-1")).toEqual(
        worldTransform(byHand.editor.model, "shelf-1"),
      );
      expect(mateOf(s, "shelf-pin-1", "peg")).toEqual(hole("panel-left", 2, 6));
      expect(incomplete(s.editor.model)).toEqual([]);
      expect(billOfMaterials(s.editor.model, { root: "unit" })).toEqual([
        { type: "shelf-pin@1", count: 4 },
        { type: "shelf@1", count: 1 },
        { type: "side-panel@1", count: 2 },
      ]);
      // Every command went through the pipeline (the counts above are of the unit, so
      // every new part joined it).
      const commands = s.steps[0]?.commands ?? [];
      expect(
        s.editor.log.slice(-commands.length).map((e) => e.command),
      ).toEqual(commands);
    });

    it("works from any of the four holes, on either panel", () => {
      for (const ref of [
        hole("panel-left", 7, 6),
        hole("panel-right", 2, 6),
        hole("panel-right", 7, 6),
      ]) {
        const result = attach(startSession(), "shelf@1", ref);
        expect(result.ok && result.mates).toBe(4);
        if (!result.ok) continue;
        expect(incomplete(result.session.editor.model)).toEqual([]);
      }
    });

    it("adds nothing when a pin finds no hole", () => {
      // Without the right panel, the pins on the right have nothing to go into.
      const s = ok(remove(startSession(), "panel-right"));
      const result = attach(s, "shelf@1", hole("panel-left", 2, 6));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.violations[0]?.code).toBe("support-not-held");
      expect(result.violations[0]?.message).toMatch(
        /has nothing to put its peg in/,
      );
      expect(s.editor.model.entities.has("shelf-1")).toBe(false);
    });

    it("refuses when more than one type of pin could hold a seat", () => {
      const pin = shelfCatalog.types.find((t) => t.id === "shelf-pin@1");
      if (!pin) throw new Error("no pin in the catalog");
      const catalog = {
        ...shelfCatalog,
        types: [...shelfCatalog.types, { ...pin, id: "metal-pin@1" }],
      };
      const s = start(catalog, seed, { actor: "test", group: "unit" });
      // The shelf cannot say which pin to bring, so it has no supported way to attach.
      expect(placesFor(s.editor.model, "shelf@1")).toEqual([]);
      // On a pin already there, the other seats still need a choice.
      const one = ok(attach(s, "shelf-pin@1", hole("panel-left", 2, 6)));
      const result = attach(one, "shelf@1", ledge("shelf-pin-1"));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.violations[0]?.code).toBe("support-ambiguous");
    });

    it("adds nothing when the first pin needs more than the clicked hole gives", () => {
      // A pin with a second required peg 1 cm above the first, between two holes, and a
      // shelf that needs only one pin: the pin in the clicked hole is the only support.
      const catalog = {
        ...shelfCatalog,
        types: shelfCatalog.types.map((t) =>
          t.id === "shelf-pin@1"
            ? {
                ...t,
                connectors: [
                  ...(t.connectors ?? []),
                  {
                    name: "peg-2",
                    kind: "peg",
                    frame: { position: [0, 0.012, 0.002] as const },
                    required: true,
                  },
                ],
              }
            : t.id === "shelf@1"
              ? {
                  ...t,
                  connectors: (t.connectors ?? []).map((c) =>
                    c.name === "seat-left-front"
                      ? c
                      : { ...c, required: false },
                  ),
                }
              : t,
        ),
      };
      const s = start(catalog, seed, { actor: "test", group: "unit" });
      const result = attach(s, "shelf@1", hole("panel-left", 2, 6));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.violations[0]?.code).toBe("support-not-held");
    });

    it("leaves a pin on its own: it needs a hole, which no part brings", () => {
      const s = ok(
        attach(startSession(), "shelf-pin@1", hole("panel-left", 2, 6)),
      );
      expect(s.steps[0]?.created).toEqual(["shelf-pin-1"]);
    });

    it("deletes a shelf with its pins as one step, and undoes it", () => {
      const s = ok(attach(startSession(), "shelf@1", hole("panel-left", 2, 6)));
      expect(supportingParts(s.editor.model, "shelf-1").sort()).toEqual([
        "shelf-pin-1",
        "shelf-pin-2",
        "shelf-pin-3",
        "shelf-pin-4",
      ]);
      const result = remove(s, "shelf-1");
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.step.label).toBe(
        "Delete shelf shelf-1 with 4 supporting parts",
      );
      expect(result.step.commands).toHaveLength(5);
      expect(placed(result.session)).toEqual(["panel-left", "panel-right"]);
      expect(incomplete(result.session.editor.model)).toEqual([]);
      expect(undo(result.session).editor.model).toEqual(s.editor.model);
    });

    it("undoes a shelf with its pins in one step", () => {
      const s = ok(attach(startSession(), "shelf@1", hole("panel-left", 2, 6)));
      expect(undo(s).editor.model).toEqual(startSession().editor.model);
    });
  });
});

describe("the session's actor", () => {
  it("logs every command as the actor the session was started with, after undo too", () => {
    const s = start(shelfCatalog, seed, { actor: "cli", group: "unit" });
    expect(s.actor).toBe("cli");
    const one = ok(attach(s, "shelf@1", hole("panel-left", 2, 6)));
    const deleted = ok(remove(one, "shelf-pin-1"));
    for (const session of [s, one, deleted, undo(deleted)]) {
      expect(session.editor.log.length).toBeGreaterThan(0);
      expect(session.editor.log.every((e) => e.actor === "cli")).toBe(true);
    }
  });
});

describe("supporting types", () => {
  it("never names the part's own type, even when it would fit", () => {
    // A block's bottom fits another block's top, but a block is not a block's support.
    const s = start(stackCatalog, [], { actor: "test" });
    expect(supportsFor(s.editor.model, "block@1", "bottom")).toEqual([
      { type: "base@1", connector: "top" },
    ]);
  });
});

describe("deleting a part whose support holds another part too", () => {
  /** Two beams side by side: both rest on post-1, and each has a post of its own. */
  const beams: readonly Command[] = [
    {
      type: "CreateEntity",
      id: "post-1",
      instanceOf: "post@1",
      transform: { position: [0, 0, 0] },
    },
    { type: "CreateEntity", id: "beam-1", instanceOf: "beam@1" },
    {
      type: "Connect",
      from: { entity: "beam-1", connector: "end-a" },
      to: { entity: "post-1", connector: "top-a" },
    },
    { type: "CreateEntity", id: "post-2", instanceOf: "post@1" },
    {
      type: "Connect",
      from: { entity: "post-2", connector: "top-a" },
      to: { entity: "beam-1", connector: "end-b" },
    },
    { type: "CreateEntity", id: "beam-2", instanceOf: "beam@1" },
    {
      type: "Connect",
      from: { entity: "beam-2", connector: "end-a" },
      to: { entity: "post-1", connector: "top-b" },
    },
    { type: "CreateEntity", id: "post-3", instanceOf: "post@1" },
    {
      type: "Connect",
      from: { entity: "post-3", connector: "top-a" },
      to: { entity: "beam-2", connector: "end-b" },
    },
  ];

  it("keeps the shared support and deletes only the beam's own", () => {
    const s = start(beamCatalog, beams, { actor: "test" });
    expect(incomplete(s.editor.model)).toEqual([]);
    expect(supportingParts(s.editor.model, "beam-1")).toEqual(["post-2"]);

    const result = remove(s, "beam-1");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.step.label).toBe("Delete beam beam-1 with 1 supporting part");
    const left = result.session.editor.model.entities;
    expect([...left.keys()].sort()).toEqual(["beam-2", "post-1", "post-3"]);
    // Beam 2 still rests on both its posts.
    expect(incomplete(result.session.editor.model)).toEqual([]);
  });

  it("deletes the shared support with the last part it holds", () => {
    let s = start(beamCatalog, beams, { actor: "test" });
    s = ok(remove(s, "beam-1"));
    const result = remove(s, "beam-2");
    expect(result.ok && result.step.commands).toEqual([
      { type: "DeleteEntity", entity: "beam-2" },
      { type: "DeleteEntity", entity: "post-1" },
      { type: "DeleteEntity", entity: "post-3" },
    ]);
  });
});

describe("ids from the client", () => {
  it("uses the session's id source, and labels new parts for people", () => {
    let n = 0;
    const s0 = start(shelfCatalog, seed, {
      actor: "web",
      group: "unit",
      newId: () => `id-${++n}`,
    });
    const first = attach(s0, "shelf@1", hole("panel-left", 2, 6));
    if (!first.ok) throw new Error(JSON.stringify(first.violations));
    const model = first.session.editor.model;
    expect(first.step.entity).toMatch(/^id-\d+$/);
    expect(model.entities.get(first.step.entity)?.components.label).toBe(
      "Shelf 1",
    );
    expect(
      [...model.entities.values()]
        .filter((e) => e.components.instanceOf === "shelf-pin@1")
        .map((e) => e.components.label)
        .sort(),
    ).toEqual(["Shelf pin 1", "Shelf pin 2", "Shelf pin 3", "Shelf pin 4"]);
    expect(first.session.editor.log.at(-1)?.label).toBe(
      "Attach Shelf 1 with 4 supporting parts",
    );
    // A second shelf takes the next free label.
    const second = attach(first.session, "shelf@1", hole("panel-left", 2, 12));
    if (!second.ok) throw new Error(JSON.stringify(second.violations));
    expect(
      second.session.editor.model.entities.get(second.step.entity)?.components
        .label,
    ).toBe("Shelf 2");
  });
});
