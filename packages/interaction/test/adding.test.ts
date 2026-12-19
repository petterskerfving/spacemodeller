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
  MAX_GHOSTS,
  pickIntent,
  reduce,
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

  it("shows at most MAX_GHOSTS of them, the best", () => {
    const s = run(initialState(tables(7)), { type: "offer", item: "vase@1" });
    expect(s.adding?.options.length).toBe(7);
    expect(ghostsOf(s.adding as Adding).map((o) => o.label)).toEqual(
      s.adding?.options.slice(0, MAX_GHOSTS).map((o) => o.label),
    );
    expect(MAX_GHOSTS).toBe(5);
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
