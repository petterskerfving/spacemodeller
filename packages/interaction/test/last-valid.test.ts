import type { ActionResult } from "@space-model/authoring";
import { describe, expect, it } from "vitest";
import { blocked, lastValid, type Steps, step } from "../src/index.js";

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
