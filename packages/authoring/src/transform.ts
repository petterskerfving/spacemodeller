// The transform intent (see "Three intents, and where behaviour code lives" in the spec):
// one function every client calls to move what is selected, turn it, or both, whatever it
// is. What moves with it is said by the lifecycle functions of what moves (`transformed`,
// such as a row raised straight up its wall taking its whole row), where it goes by the
// landing. Nothing here asks what a thing is to choose what to do.

import type { EntityId, Model, Vec3 } from "@space-model/core";
import { placement } from "./connectors.js";
import { rotateY } from "./hosts.js";
import { land } from "./landing.js";
import type { ActionResult, Session } from "./session.js";

/** How a client asks for a transform: what its gesture gives. */
export interface TransformAsk {
  /** How far to move it, in the world (metres); none to turn it where it is. */
  readonly by?: Vec3;
  /** How far to turn it, anticlockwise seen from above (radians). */
  readonly turn?: number;
  /** The step a drag snaps to along the floor (metres), if it does. */
  readonly step?: number;
  /** Whether places near where it goes draw it in, as slots do while dragging. */
  readonly snap?: boolean;
}

/**
 * Moves and turns what is selected, one entity or several, as one step, judged once
 * (decided with the owner 17 Dec 2026, see "The transform intent" in the spec). What
 * moves is the selection and what the `transformed` lifecycle functions of what moves add
 * (`Editor.moving`). One entity turns about its own origin; several turn about their
 * middle, the middle of the box round them on the floor. It lands as the first of the
 * selection does (`land`), the rest moving with it; a place that sets its facing, such
 * as a wall, refuses a turn (`not-turnable`).
 */
export function transform(
  session: Session,
  selection: EntityId | readonly EntityId[],
  ask: TransformAsk,
): ActionResult {
  const model = session.editor.model;
  const ids = typeof selection === "string" ? [selection] : [...selection];
  const first = ids[0];
  if (first === undefined)
    return refusal("nothing-selected", "Nothing is selected to move");
  for (const id of ids)
    if (!model.entities.has(id))
      return refusal("unknown-entity", `Entity ${id} does not exist`, id);
  const by: Vec3 = ask.by ?? [0, 0, 0];
  const turn = ask.turn ?? 0;
  const moving = session.editor.moving(ids, {
    by,
    ...(turn ? { turn } : {}),
  });
  const rest = moving.filter((id) => id !== first);
  // Several turn about their middle: the first moves as its origin turns about it.
  let moved = by;
  const at = placement(model, first);
  const pivot = turn && rest.length > 0 ? middleOf(model, moving) : undefined;
  if (pivot && at) {
    const off: Vec3 = [at.position[0] - pivot[0], 0, at.position[2] - pivot[2]];
    const turned = rotateY(off, turn);
    moved = [by[0] + turned[0] - off[0], by[1], by[2] + turned[2] - off[2]];
  }
  return land(session, first, moved, ask.step, false, {
    ...(ask.snap ? { snap: true } : {}),
    ...(rest.length > 0 ? { with: rest } : {}),
    ...(turn ? { turn } : {}),
  });
}

/**
 * The middle of `ids` on the floor: of the box round their envelopes where they stand,
 * or round their origins for those with none.
 */
function middleOf(model: Model, ids: readonly EntityId[]): Vec3 | undefined {
  let lo: [number, number] = [Infinity, Infinity];
  let hi: [number, number] = [-Infinity, -Infinity];
  const take = (x: number, z: number) => {
    lo = [Math.min(lo[0], x), Math.min(lo[1], z)];
    hi = [Math.max(hi[0], x), Math.max(hi[1], z)];
  };
  for (const id of ids) {
    const at = placement(model, id);
    if (!at) continue;
    const type = model.entities.get(id)?.components.instanceOf;
    const envelope = type ? model.types.get(type)?.envelope : undefined;
    if (!envelope) {
      take(at.position[0], at.position[2]);
      continue;
    }
    const min = envelope.min ?? [0, 0, 0];
    for (const x of [min[0], min[0] + envelope.size[0]])
      for (const z of [min[2], min[2] + envelope.size[2]]) {
        const p = rotateY([x, 0, z], at.yaw);
        take(at.position[0] + p[0], at.position[2] + p[2]);
      }
  }
  if (lo[0] === Infinity) return undefined;
  return [(lo[0] + hi[0]) / 2, 0, (lo[1] + hi[1]) / 2];
}

function refusal(
  code: string,
  message: string,
  entity?: EntityId,
): ActionResult {
  return {
    ok: false,
    violations: [
      { code, message, ...(entity === undefined ? {} : { entity }) },
    ],
  };
}
