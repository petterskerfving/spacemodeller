// A held arrow key makes one step, committed when the key is released, on the local demo
// and a shared model alike (the owner, 20 Dec 2026; see "Interaction layer" in the spec).

import { placement } from "@space-model/authoring";
import type { Vec3 } from "@space-model/core";
import { describe, expect, it } from "vitest";
import { type Hold, press, release, whileHeld } from "./held-key.js";
import { createLocalStore, type Store } from "./remote.js";
import {
  bookcaseSeed,
  type Session,
  shift,
  startDemoSession,
  UNIT,
} from "./session.js";

const step: Vec3 = [0.1, 0, 0];
const x = (s: Session) => placement(s.editor.model, UNIT)?.position[0] ?? NaN;
const actions = (s: Session) => new Set(s.editor.log.map((e) => e.action)).size;

/** Presses the key `times` times, as a held key repeats, on what `store` shows. */
function hold(store: Store, times: number): Hold {
  let held: Hold | undefined;
  for (let i = 0; i < times; i++) {
    const pressed = press(store.view(), held, UNIT, false, step);
    if (!pressed.ok) throw new Error(pressed.violations[0]?.message);
    held = pressed.hold;
  }
  if (!held) throw new Error("not pressed");
  return held;
}

describe("a held arrow key", () => {
  it("shows the move so far and submits nothing until the key is released", () => {
    const store = createLocalStore(startDemoSession({ seed: bookcaseSeed }));
    const start = store.view();
    const held = hold(store, 3);
    expect(store.view()).toBe(start);
    const drawn = whileHeld(store.view(), held);
    expect(x(drawn.session) - x(start)).toBeCloseTo(0.3, 9);
    const released = release(store, held);
    expect(released.ok).toBe(true);
    // One step for the whole hold, the move that was shown, kept as it was.
    expect(actions(store.view())).toBe(actions(start) + 1);
    expect(store.view()).toBe(drawn.session);
    expect(x(store.view()) - x(start)).toBeCloseTo(0.3, 9);
  });

  it("is worked out again on what came in under it, still as one step", () => {
    const store = createLocalStore(startDemoSession({ seed: bookcaseSeed }));
    const start = store.view();
    const held = hold(store, 2);
    // Something else changes the view meanwhile, as others' actions do on a shared model.
    store.submit((s) => shift(s, UNIT, [0, 0, 0.5]));
    const between = store.view();
    const drawn = whileHeld(between, held);
    expect(drawn.hold?.worked.on).toBe(between);
    expect(x(drawn.session) - x(start)).toBeCloseTo(0.2, 9);
    expect(release(store, held).ok).toBe(true);
    expect(actions(store.view())).toBe(actions(between) + 1);
    expect(x(store.view()) - x(start)).toBeCloseTo(0.2, 9);
  });
});
