// A drag that hits a blocker stays at its last valid place (see "A drag stays at its
// last valid place" in the spec, decided with the owner 19 Dec 2026). Every drag, of
// whatever kind, is a state with the core's answer for where the pointer is (`result`):
// none while it is where it began, accepted, or refused. A refused step keeps the last
// state that was not refused (`kept`), which is drawn and dropped instead; the refused
// one is still there, so the status can say why. Nothing here asks what is dragged.

import type { ActionResult } from "@space-model/authoring";

/** A drag's state: the core's answer for where it is, and what it keeps while refused. */
export interface Steps<D> {
  /** What the core made of it; none while it is where it began. */
  readonly result?: ActionResult | undefined;
  /** While `result` is refused, the last state that was not; otherwise none. */
  readonly kept?: D | undefined;
}

/** True if the core refused `d`'s step. */
export function blocked<D extends Steps<D>>(d: D): boolean {
  return d.result?.ok === false;
}

/**
 * The state to draw and drop: `d` itself unless it is refused, else the last state that
 * was not, which may be where the drag began.
 */
export function lastValid<D extends Steps<D>>(d: D): D {
  return blocked(d) ? (d.kept ?? d) : d;
}

/**
 * The drag after a step from `was` to `next`: refused, it keeps `was`'s last valid
 * state; otherwise, it keeps nothing, as it is valid itself.
 */
export function step<D extends Steps<D>>(was: D, next: D): D {
  const { kept: _, ...rest } = next;
  return (blocked(next) ? { ...rest, kept: lastValid(was) } : rest) as D;
}
