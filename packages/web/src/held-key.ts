// A held arrow key makes one step, committed when the key is released, on the local demo
// and a shared model alike (the owner, 20 Dec 2026; see "Interaction layer" in the spec).
// Each press adds to one move from where the hold began, worked out on what the store
// shows and drawn at once; nothing is submitted until the key is released.

import type { Vec3 } from "@space-model/core";
import type { Store, Worked } from "./remote.js";
import { type ActionResult, type Session, shift } from "./session.js";

/** A held key's move: what it moves, how far so far, and that move worked out. */
export interface Hold {
  readonly entity: string;
  /** True when the whole row moves. */
  readonly whole: boolean;
  readonly total: Vec3;
  readonly worked: Worked & {
    readonly result: Extract<ActionResult, { ok: true }>;
  };
}

/**
 * One more press of the key held for `held`, or the first of a new hold: the move so far
 * and `by` more, worked out on `view`. A refusal leaves the hold as it was.
 */
export function press(
  view: Session,
  held: Hold | undefined,
  entity: string,
  whole: boolean,
  by: Vec3,
):
  | { ok: true; hold: Hold }
  | {
      ok: false;
      violations: Extract<ActionResult, { ok: false }>["violations"];
    } {
  const before = held?.total ?? [0, 0, 0];
  const total: Vec3 = [before[0] + by[0], before[1] + by[1], before[2] + by[2]];
  const result = shift(view, entity, total, whole);
  if (!result.ok) return result;
  return {
    ok: true,
    hold: { entity, whole, total, worked: { on: view, result } },
  };
}

/**
 * What to draw while `hold` is held over `view`: its move, worked out again on `view`
 * if the view changed under it, such as when others wrote; the view alone if the move
 * no longer fits there. The hold returned is the one to keep.
 */
export function whileHeld(
  view: Session,
  hold: Hold | undefined,
): { session: Session; hold: Hold | undefined } {
  if (!hold) return { session: view, hold };
  if (hold.worked.on === view)
    return { session: hold.worked.result.session, hold };
  const again = shift(view, hold.entity, hold.total, hold.whole);
  if (!again.ok) return { session: view, hold };
  const next = { ...hold, worked: { on: view, result: again } };
  return { session: again.session, hold: next };
}

/** The key let go: the whole hold submitted to `store` as one step. */
export function release(store: Store, hold: Hold) {
  return store.submit(
    (s) => shift(s, hold.entity, hold.total, hold.whole),
    hold.worked,
  );
}
