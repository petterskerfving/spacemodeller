import {
  place,
  type Session,
  startSession,
  undo,
} from "@space-model/authoring";
import type { Catalog } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type Adding,
  ghostsOf,
  type InteractionAction,
  type InteractionState,
  initialState,
  keepIntent,
  MAX_GHOSTS,
  pickIntent,
  reduce,
  shownOf,
} from "../src/index.js";

// Tables with a top a vase stands on, placed by core commands (no domain package).
const catalog: Catalog = {
  name: "test",
  connectorKinds: { top: { matesWith: [] }, foot: { matesWith: ["top"] } },
  types: [
    {
      id: "table@1",
      label: "Table",
      connectors: [
        {
          name: "top",
          kind: "top",
          frame: { position: [0, 0.75, 0] },
          surface: {
            direction: [1, 0, 0],
            up: [0, 0, 1],
            ends: [-0.8, 0.8],
            upEnds: [-0.4, 0.4],
          },
        },
      ],
      envelope: { size: [1.6, 0.9, 0.8], min: [-0.8, 0, -0.4] },
      behaviours: [{ type: "no-overlap" }],
    },
    {
      id: "vase@1",
      label: "Vase",
      connectors: [
        { name: "bottom", kind: "foot", frame: { position: [0, 0, 0] } },
      ],
      envelope: { size: [0.2, 0.3, 0.2], min: [-0.1, 0, -0.1] },
      behaviours: [{ type: "no-overlap" }],
    },
  ],
};

/** `count` tables 3 m apart along x, placed by the place intent. */
function tables(count: number): Session {
  let n = 0;
  let session = startSession(catalog, [], {
    actor: "test",
    newId: (type) => `${type.split("@")[0]}-${++n}`,
  });
  for (let i = 0; i < count; i++) {
    const placed = place(session, "table@1", { at: [3 * i, 0, 0] });
    if (!placed.ok) throw new Error("table not placed");
    session = placed.session;
  }
  return session;
}

const run = (
  start: InteractionState,
  ...actions: InteractionAction[]
): InteractionState => actions.reduce(reduce, start);

const tops = (adding: Adding | undefined) =>
  adding?.options.map((o) => o.label) ?? [];

describe("click to add in the interaction layer", () => {
  it("offers the places an item could go, and Esc lets go of them", () => {
    const s = run(initialState(tables(2)), { type: "offer", item: "vase@1" });
    expect(tops(s.adding)).toEqual([
      "Add Vase 1 onto Table 1",
      "Add Vase 1 onto Table 2",
    ]);
    expect(s.selection).toEqual({ also: [] });
    const stopped = reduce(s, { type: "stop-offering" });
    expect(stopped.adding).toBeUndefined();
    expect(reduce(stopped, { type: "stop-offering" })).toBe(stopped);
  });

  it("puts the places by the selection first", () => {
    const s = run(
      initialState(tables(2)),
      { type: "choose", entity: "table-2" },
      { type: "offer", item: "vase@1" },
    );
    expect(tops(s.adding)).toEqual([
      "Add Vase 1 onto Table 2",
      "Add Vase 1 onto Table 1",
    ]);
    expect(s.adding?.options[0]?.bySelection).toBe(true);
  });

  it("shows the first as if added, and at most MAX_GHOSTS of the rest, the best", () => {
    const s = run(initialState(tables(7)), { type: "offer", item: "vase@1" });
    const adding = s.adding as Adding;
    expect(adding.options.length).toBe(7);
    expect(adding.shown).toBe(0);
    expect(shownOf(adding)).toBe(adding.options[0]);
    // Nothing is in the model until it is kept.
    expect(s.session.editor.model.entities.has("vase-8")).toBe(false);
    expect(ghostsOf(adding).map((g) => g.index)).toEqual([1, 2, 3, 4, 5]);
    expect(ghostsOf(adding).map((g) => g.option.label)).toEqual(
      adding.options.slice(1, 1 + MAX_GHOSTS).map((o) => o.label),
    );
    expect(MAX_GHOSTS).toBe(5);
  });

  it("moves the item shown to a ghost clicked, and keeps it there as one step", () => {
    let s = run(
      initialState(tables(3)),
      { type: "offer", item: "vase@1" },
      { type: "show-offered", index: 2 },
    );
    const adding = s.adding as Adding;
    expect(adding.shown).toBe(2);
    expect(ghostsOf(adding).map((g) => g.index)).toEqual([0, 1]);
    // An index with no option, or the one shown, changes nothing.
    expect(reduce(s, { type: "show-offered", index: 9 })).toBe(s);
    expect(reduce(s, { type: "show-offered", index: 2 })).toBe(s);
    const kept = keepIntent(adding)?.(s.session);
    if (!kept?.ok) throw new Error("not kept");
    expect(kept.step.label).toBe("Add Vase 1 onto Table 3");
    expect(kept.session.steps.length).toBe(s.session.steps.length + 1);
    s = reduce(s, { type: "stop-offering" });
    expect(s.adding).toBeUndefined();
  });

  it("keeps showing the same place while it is offered as the model changes", () => {
    let s = run(
      initialState(tables(3)),
      { type: "offer", item: "vase@1" },
      { type: "show-offered", index: 1 },
    );
    // Another vase put on the first table by someone else: Table 2 is still offered.
    const other = place(s.session, "vase@1", { at: [0, 0.75, 0] });
    if (!other.ok) throw new Error("not placed");
    s = reduce(s, { type: "session", session: other.session });
    expect(shownOf(s.adding as Adding)?.label).toBe("Add Vase 2 onto Table 2");
  });

  it("picks a ghost by the place intent, and offers again as the model changes", () => {
    let s = run(initialState(tables(2)), { type: "offer", item: "vase@1" });
    const adding = s.adding as Adding;
    const intent = pickIntent(adding, 1);
    expect(pickIntent(adding, 2)).toBeUndefined();
    const placed = intent?.(s.session);
    if (!placed?.ok) throw new Error("not placed");
    expect(placed.step.label).toBe("Add Vase 1 onto Table 2");
    // Picked: the view lets go of the offer once the step is taken.
    s = run(s, { type: "session", session: placed.session });
    expect(s.adding?.options.length).toBe(2);
    s = reduce(s, { type: "stop-offering" });
    expect(s.adding).toBeUndefined();
    // Offered while the model changes: worked out again on it.
    s = run(s, { type: "offer", item: "vase@1" });
    const back = undo(s.session);
    s = reduce(s, { type: "session", session: back });
    expect(tops(s.adding)).toEqual([
      "Add Vase 1 onto Table 1",
      "Add Vase 1 onto Table 2",
    ]);
  });
});
