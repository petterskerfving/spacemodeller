import type { ActionResult } from "@space-model/authoring";
import type { Vec3 } from "@space-model/core";
import { describe, expect, it } from "vitest";
import {
  blocked,
  lastValid,
  type Steps,
  step,
  stepFlush,
} from "../src/index.js";

// The helper never looks inside an accepted result, only at `ok`.
const accepted = { ok: true } as ActionResult;
const refused = {
  ok: false,
  violations: [{ code: "opening-off-wall", message: "off its wall" }],
} as unknown as ActionResult;

/** A drag of anything: where the pointer took it, and the core's answer. */
interface Probe extends Steps<Probe> {
  readonly at: number;
}

const begun: Probe = { at: 0 };
const to = (was: Probe, at: number, result: ActionResult | undefined): Probe =>
  step(was, { ...was, at, result });

describe("a drag stays at its last valid place", () => {
  it("follows the pointer while each step is accepted", () => {
    const d = to(to(begun, 1, accepted), 2, accepted);
    expect(blocked(d)).toBe(false);
    expect(lastValid(d)).toBe(d);
    expect(d.kept).toBeUndefined();
  });

  it("keeps the last accepted step when one is refused, and still says why", () => {
    const valid = to(begun, 2, accepted);
    const d = to(valid, 3, refused);
    expect(blocked(d)).toBe(true);
    expect(d.result).toBe(refused);
    expect(lastValid(d)).toBe(valid);
  });

  it("keeps the same place over several refused steps", () => {
    const valid = to(begun, 2, accepted);
    const d = to(to(to(valid, 3, refused), 4, refused), 5, refused);
    expect(lastValid(d)).toBe(valid);
    expect(lastValid(d).kept).toBeUndefined();
  });

  it("follows the pointer again once it is back in a valid place", () => {
    const d = to(to(to(begun, 2, accepted), 3, refused), 1, accepted);
    expect(blocked(d)).toBe(false);
    expect(lastValid(d).at).toBe(1);
    expect(d.kept).toBeUndefined();
  });

  it("stays where it began when the first step is refused", () => {
    const d = to(begun, 1, refused);
    expect(lastValid(d)).toBe(begun);
    expect(lastValid(d).result).toBeUndefined();
  });

  it("is where it began, and valid, once back there", () => {
    const d = to(to(to(begun, 2, accepted), 3, refused), 0, undefined);
    expect(blocked(d)).toBe(false);
    expect(lastValid(d).at).toBe(0);
  });
});

describe("a drag stops flush against its blocker", () => {
  // Along x, snapped to 1 cm; a wall stands at x = 2.345, so 2.34 is as far as it goes.
  let tries = 0;
  const tryAt = (d: Probe, raw: Vec3): Probe => {
    const at = Math.round(raw[0] * 100) / 100;
    if (at === d.at) return d;
    tries++;
    return {
      at,
      raw,
      result: at === 0 ? undefined : at <= 2.345 ? accepted : refused,
    };
  };
  const move = (d: Probe, x: number): Probe => {
    const next = tryAt(d, [x, 0, 0]);
    return next === d ? d : stepFlush(d, next, tryAt);
  };

  it("goes on from the last accepted place to the blocker, not stopping short", () => {
    const d = move(move(begun, 2.1), 2.6);
    expect(blocked(d)).toBe(true);
    expect(lastValid(d).at).toBe(2.34);
    expect(lastValid(d).result).toBe(accepted);
  });

  it("thrown past the blocker in one move, from where the drag began", () => {
    expect(lastValid(move(begun, 5)).at).toBe(2.34);
  });

  it("does not search again once flush", () => {
    const d = move(move(begun, 5), 5.5);
    tries = 0;
    expect(lastValid(move(d, 6)).at).toBe(2.34);
    expect(tries).toBe(2);
  });

  it("stays where it began when the very next place is refused", () => {
    const wall = (d: Probe, raw: Vec3): Probe => {
      const at = Math.round(raw[0] * 100) / 100;
      return at === d.at
        ? d
        : { at, raw, result: at === 0 ? undefined : refused };
    };
    const next = wall(begun, [1, 0, 0]);
    const d = stepFlush(begun, next, wall);
    expect(lastValid(d)).toBe(begun);
  });

  it("follows the pointer again past the blocker where it fits again", () => {
    const d = move(move(begun, 5), 1);
    expect(blocked(d)).toBe(false);
    expect(lastValid(d).at).toBe(1);
  });
});
