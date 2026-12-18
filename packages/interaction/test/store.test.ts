import { firstValueFrom, map, take, toArray } from "rxjs";
import { describe, expect, it } from "vitest";
import { createInteraction, initialState } from "../src/index.js";
import { session } from "./fixtures.js";

describe("the interaction stream", () => {
  it("folds actions into states, the current one first to a subscriber", async () => {
    const i = createInteraction(initialState(session()));
    const seen = firstValueFrom(
      i.state$.pipe(
        map((s) => s.selection.chosen),
        take(3),
        toArray(),
      ),
    );
    i.dispatch({ type: "choose", entity: "set" });
    i.dispatch({ type: "choose", entity: "a" });
    expect(await seen).toEqual([undefined, "set", "a"]);
    expect(i.state.selection.chosen).toBe("a");
  });

  it("changes the state before dispatch returns, and sends no repeat", () => {
    const i = createInteraction(initialState(session()));
    const states: unknown[] = [];
    const sub = i.state$.subscribe((s) => states.push(s));
    i.dispatch({ type: "choose", entity: "a" });
    expect(i.state.selection.chosen).toBe("a");
    i.dispatch({ type: "choose", entity: "a" });
    expect(states).toHaveLength(2);
    sub.unsubscribe();
  });

  it("takes no actions once closed", () => {
    const i = createInteraction(initialState(session()));
    i.close();
    i.dispatch({ type: "choose", entity: "a" });
    expect(i.state.selection.chosen).toBeUndefined();
  });
});
