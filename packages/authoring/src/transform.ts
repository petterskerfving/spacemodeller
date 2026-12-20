// The transform intent (see "Three intents, and where behaviour code lives" in the spec):
// one function every client calls to move what is selected, turn it, or both, whatever it
// is. What moves with it is said by the lifecycle functions of what moves (`transformed`,
// such as a row raised straight up its wall taking its whole row), where it goes by the
// landing. Nothing here asks what a thing is to choose what to do.

import {
  type Command,
  type ConnectorRef,
  type EntityId,
  type Model,
  partsOfRow,
  rowOfPart,
  type Vec3,
} from "@space-model/core";
import { placement } from "./connectors.js";
import { rotateY } from "./hosts.js";
import { land } from "./landing.js";
import { changeKeepingRuns } from "./runs.js";
import { type ActionResult, act, type Session } from "./session.js";

/** How a client asks for a transform: what its gesture gives. */
export interface TransformAsk {
  /** How far to move it, in the world (metres); none to turn it where it is. */
  readonly by?: Vec3;
  /** How far to turn it, anticlockwise seen from above (radians). */
  readonly turn?: number;
  /**
   * How far to move it forward, along its own front (metres), negative backwards: for a
   * part, its +z as it faces; for what says itself how it moves (`moved`), as that says.
   */
  readonly forward?: number;
  /** The step a drag snaps to along the floor (metres), if it does. */
  readonly step?: number;
  /** Whether places near where it goes draw it in, as slots do while dragging. */
  readonly snap?: boolean;
  /**
   * The connector it is asked to mate with, such as the wall a drag holds it to: only
   * places mating with it are tried, where there are any (see `LandingAsk.onto`).
   */
  readonly onto?: ConnectorRef;
}

/**
 * Moves and turns what is selected, one entity or several, as one step, judged once
 * (decided with the owner 17 Dec 2026, see "The transform intent" in the spec). What
 * moves is the selection and what the `transformed` lifecycle functions of what moves add
 * (`Editor.moving`). One entity turns about its own origin; several turn about their
 * middle, the middle of the box round them on the floor. It lands as the first of the
 * selection does (`land`), the rest moving with it; a place that sets its facing, such
 * as a wall, refuses a turn (`not-turnable`). What says itself how it moves, by its
 * `moved` lifecycle function, such as a wall, whose place is its plane's offset, moves
 * so instead (decided with the owner 18 Dec 2026); a selection with both is refused.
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
  const turn = ask.turn ?? 0;
  const forward = ask.forward ?? 0;
  const core = {
    by: ask.by ?? ([0, 0, 0] as Vec3),
    ...(turn ? { turn } : {}),
    ...(forward ? { forward } : {}),
  };
  const moving = session.editor.moving(ids, core);
  // One part whose row all moves with it, as a wall cabinet raised straight up its wall
  // takes its row, moves as its row does, so a row turning a corner goes up its corner as
  // a whole (fixed after review, 20 Dec 2026).
  const row = ids.length === 1 ? rowOfPart(model, first) : undefined;
  if (row !== undefined && !moving.includes(row)) {
    const parts = partsOfRow(model, row);
    if (
      parts.length > 1 &&
      moving.length === parts.length &&
      parts.every((p) => moving.includes(p))
    )
      return transform(session, row, ask);
  }
  // What says how it moves moves so; if all of it does, nothing is left to land.
  const said = moving.map((id) => session.editor.movedBy(id, core));
  if (said.some((m) => m !== undefined)) {
    const apart = moving.find((_, k) => said[k] === undefined);
    if (apart !== undefined)
      return refusal(
        "apart-from-selection",
        `${apart} cannot be moved together with the rest of what is selected`,
        apart,
      );
    for (const m of said)
      if (m && "refuse" in m) return { ok: false, violations: m.refuse };
    const name = (id: EntityId) =>
      model.entities.get(id)?.components.label ?? id;
    return act(session, (editor) => {
      // Sent as any change of what lines are, such as a wall moved: the runs along them
      // kept within their ends and clear of each other (see "Runs along a line").
      const sent = changeKeepingRuns(
        editor,
        said.flatMap((m) => m as readonly Command[]),
      );
      if (!sent.ok) return sent;
      return {
        ok: true,
        commands: sent.commands,
        label: `Move ${ids.map(name).join(", ")}`,
        entity: first,
      };
    });
  }
  const rest = moving.filter((id) => id !== first);
  const at = placement(model, first);
  // Forward is along the first's own front; the rest move with it.
  const ahead = rotateY([0, 0, forward], at?.yaw ?? 0);
  const by: Vec3 = [
    core.by[0] + ahead[0],
    core.by[1] + ahead[1],
    core.by[2] + ahead[2],
  ];
  // Several turn about their middle: the first moves as its origin turns about it.
  let moved = by;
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
    ...(ask.onto ? { onto: ask.onto } : {}),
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
