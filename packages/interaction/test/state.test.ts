import type { Command } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  type InteractionAction,
  type InteractionState,
  initialState,
  reduce,
} from "../src/index.js";
import { catalog, seed, session } from "./fixtures.js";

const start = initialState(session());
const run = (...actions: InteractionAction[]): InteractionState =>
  actions.reduce(reduce, start);

describe("the reducer", () => {
  it("starts with nothing selected", () => {
    expect(start.selection).toEqual({ also: [] });
  });

  it("chooses, adds beside, and lets go of both together", () => {
    const s = run(
      { type: "choose", entity: "a" },
      { type: "also", entities: ["b"] },
    );
    expect(s.selection).toEqual({ chosen: "a", also: ["b"] });
    expect(reduce(s, { type: "choose" }).selection).toEqual({ also: [] });
  });

  it("keeps the levels and the plane until told otherwise", () => {
    const s = run(
      { type: "choose", entity: "a" },
      { type: "slot-level", entity: "a" },
      { type: "run-level", entity: "a" },
      { type: "plane", plane: "room" },
    );
    expect(s.selection).toEqual({
      chosen: "a",
      also: [],
      slotLevelFor: "a",
      runLevelFor: "a",
      plane: "room",
    });
    expect(
      [{ type: "slot-level" }, { type: "run-level" }, { type: "plane" }].reduce(
        (t, a) => reduce(t, a as InteractionAction),
        s,
      ).selection,
    ).toEqual({ chosen: "a", also: [] });
  });

  it("returns the same state for an action that changes nothing", () => {
    const s = run({ type: "choose", entity: "a" });
    expect(reduce(s, { type: "choose", entity: "a" })).toBe(s);
    expect(reduce(s, { type: "also", entities: [] })).toBe(s);
    expect(reduce(s, { type: "plane" })).toBe(s);
    expect(reduce(s, { type: "session", session: s.session })).toBe(s);
  });

  it("lets go of what the model no longer has, as after an undo or others' delete", () => {
    const s = run(
      { type: "choose", entity: "a" },
      { type: "also", entities: ["b", "loose"] },
      { type: "run-level", entity: "a" },
      { type: "plane", plane: "room" },
    );
    const without = (ids: string[]) =>
      session(
        seed.filter(
          (c: Command) =>
            !(
              (c.type === "CreateEntity" && ids.includes(c.id)) ||
              (c.type === "AddToGroup" && ids.includes(c.member))
            ),
        ),
      );
    expect(
      reduce(s, { type: "session", session: without(["loose"]) }).selection,
    ).toEqual({ chosen: "a", also: ["b"], runLevelFor: "a", plane: "room" });
    expect(
      reduce(s, { type: "session", session: without(["a", "b"]) }).selection,
    ).toEqual({ also: [], plane: "room" });
  });

  it("keeps the selection itself when the model still has all of it", () => {
    const s = run({ type: "choose", entity: "a" });
    const next = reduce(s, { type: "session", session: session() });
    expect(next.selection).toBe(s.selection);
  });

  it("takes the palette from the catalogs on offer", () => {
    const s = run({ type: "catalogs", catalogs: [catalog] });
    expect(s.palette.map((g) => g.key)).toEqual(["test"]);
  });
});
