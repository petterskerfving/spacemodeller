// A drag that hits a blocker stays at its last valid place, flush against the blocker
// (see "A drag stays at its last valid place" in the spec, decided with the owner 19 Dec
// 2026). Every drag, of whatever kind, is a state with the core's answer for where the
// pointer is (`result`): none while it is where it began, accepted, or refused. A refused
// step keeps the last state that was not (`kept`), which is drawn and dropped instead;
// the refused one is still there, so the status can say why. Where the pointer jumped
// past the blocker in one move, the drag is tried again along the way, so it stops
// against the blocker rather than where the pointer last was. Nothing here asks what is
// dragged: each drag gives its own way of trying a pointer offset.

import type { ActionResult } from "@space-model/authoring";
import type { Vec3 } from "@space-model/core";

/** A drag's state: the core's answer for where it is, and what it keeps while refused. */
export interface Steps<D> {
  /** What the core made of it; none while it is where it began. */
  readonly result?: ActionResult | undefined;
  /** While `result` is refused, the last state that was not; otherwise none. */
  readonly kept?: D | undefined;
  /** The pointer's offset from where it was pressed, that this state was tried at. */
  readonly raw?: Vec3 | undefined;
}

/** How far apart (metres) the pointer's path is tried, to stop flush against a blocker. */
export const FLUSH_STEP = 0.01;

/** At most this many tries along the pointer's path for one refused step. */
export const FLUSH_TRIES = 500;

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

/**
 * The drag after a step from `was` to `next`, flush against what refused it: refused,
 * it is tried along the pointer's path from its last valid state towards `next`, every
 * `FLUSH_STEP`, with `tryAt`, and keeps the furthest state accepted before the first that
 * is refused. `tryAt(d, raw)` is the drag's own try at the pointer offset `raw`; it
 * gives back `d` itself where `raw` snaps to where `d` is already, so a place is tried
 * once.
 */
export function stepFlush<D extends Steps<D>>(
  was: D,
  next: D,
  tryAt: (d: D, raw: Vec3) => D,
): D {
  const stepped = step(was, next);
  if (!blocked(stepped) || next.raw === undefined) return stepped;
  const from = lastValid(was);
  let best = from;
  let at = from;
  for (const raw of path(from.raw ?? [0, 0, 0], next.raw)) {
    const tried = tryAt(at, raw);
    if (tried === at) continue;
    if (blocked(tried)) break;
    best = tried;
    at = tried;
  }
  if (best === from) return stepped;
  const { kept: _, ...valid } = best;
  return { ...stepped, kept: valid as D };
}

/** The points every `FLUSH_STEP` from `from` towards `to`, both left out. */
function* path(from: Vec3, to: Vec3): Generator<Vec3> {
  const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const length = Math.hypot(d[0], d[1], d[2]);
  const n = Math.min(Math.ceil(length / FLUSH_STEP), FLUSH_TRIES);
  for (let i = 1; i < n; i++) {
    const t = i / n;
    yield [from[0] + d[0] * t, from[1] + d[1] * t, from[2] + d[2] * t];
  }
}
