// The delete intent (see "Three intents, and where behaviour code lives" in the spec):
// one function every client calls with what is selected, whatever it is. What else goes
// is said by the data and by the lifecycle functions of what is deleted: a row closes up
// behind a part, a wall takes its openings along, a room its walls. Nothing here asks
// what a thing is to choose what to do.

import {
  type Command,
  type EntityId,
  type Model,
  partsOfRow,
  type Violation,
} from "@space-model/core";
import { deletedWhole, heldBy, wholeOf } from "./assembly.js";
import { settleOn } from "./ground.js";
import { heldOn, hostOf } from "./hosts.js";
import { makingWay, ownRunsOn, releaseHeld } from "./runs.js";
import {
  labelOf,
  recorded,
  type Session,
  type Step,
  supportingParts,
  withStanding,
  withSupports,
} from "./session.js";
import { parentOnTop, standingOn, topOf } from "./tops.js";

export type RemoveResult =
  | { ok: true; session: Session; step: Step }
  | { ok: false; violations: readonly Violation[] };

/**
 * Deletes what is selected, one entity or several, as one step. Each goes with what the
 * data says goes with it: a set placed from a template, such as a dining set or a bookcase,
 * goes whole; the parts that only support it go too, and what stands on it (decided with the owner).
 * A part held on its lines, such as a hood on a stove, is let go of first and stays. The
 * core calls each entity's `deleted` lifecycle function as it goes, which takes the rest
 * along: a row closes up behind a part leaving it, a wall's openings and edges go with
 * it, a room's walls. A part a set holds is not deleted on its own (`held-by-template`).
 * Other parts that rested on what goes stay where their other mates hold them, or become
 * unplaced; the incomplete status says which.
 */
export function remove(
  session: Session,
  selection: EntityId | readonly EntityId[],
): RemoveResult {
  const model = session.editor.model;
  // A row deleted is its parts deleted, the row deleting itself once empty (see "The
  // second click chooses the row entity" in the spec).
  const ids = (typeof selection === "string" ? [selection] : [...selection])
    .flatMap((id) =>
      model.entities.get(id)?.components.rowType === undefined
        ? [id]
        : partsOfRow(model, id),
    )
    .filter((id, i, all) => all.indexOf(id) === i);
  const name = (id: EntityId) => model.entities.get(id)?.components.label ?? id;
  for (const entity of ids) {
    if (!model.entities.has(entity)) {
      return {
        ok: false,
        violations: [
          {
            code: "unknown-entity",
            message: `Entity ${entity} does not exist`,
            entity,
          },
        ],
      };
    }
    // A panel a bookcase holds is deleted only with its bookcase: on its own it would
    // take every shelf pin in it off its peg.
    const holder = heldBy(model, entity);
    if (holder !== undefined && !ids.includes(holder)) {
      return {
        ok: false,
        violations: [
          {
            code: "held-by-template",
            message: `${name(entity)} is not deleted on its own: it is part of ${name(holder)}`,
            entity,
          },
        ],
      };
    }
  }
  // A fork, so the session's own editor is never changed.
  const editor = session.editor.fork();
  const commands: Command[] = [];
  // What was mated with what goes, such as the rest of a row it leaves.
  const touched = new Set<EntityId>();
  let supported = 0;
  let stood = 0;
  let parts = 0;
  // What is held by another goes first, as a hood with its stove, and what is held by
  // anything that goes, but stays itself, is let go of before any of it goes: a row
  // closing up behind one of them then takes no hood along with a stove that goes next,
  // nor makes what hangs beside it make way (see "A held part and the row beside it" in
  // the spec).
  const turns = inTurn(model, ids);
  const order = [
    ...turns.filter((id) => hostOf(model, id) !== undefined),
    ...turns.filter((id) => hostOf(model, id) === undefined),
  ];
  const going = new Set(
    ids.flatMap((id) => (deletedWhole(model, id) ? wholeOf(model, id) : [id])),
  );
  for (const host of going) {
    const held = heldOn(model, host);
    if (held.length === 0 || held.some((h) => going.has(h))) continue;
    for (const h of held) touched.add(h);
    const released = releaseHeld(editor, commands, host);
    if (released) return released;
  }
  for (const entity of order) {
    // Taken along already by what went before it.
    if (!editor.model.entities.has(entity)) continue;
    const whole = deletedWhole(editor.model, entity);
    const supports = whole ? [] : supportingParts(editor.model, entity);
    const own = whole ? wholeOf(editor.model, entity) : [entity, ...supports];
    // What stands on a part, such as a vase on a table, goes with it; deleted first, so
    // nothing is left unplaced along the way.
    const standing = own
      .flatMap((p) => standingOn(editor.model, p))
      .filter((p) => !own.includes(p));
    supported += supports.length;
    stood += standing.length;
    // Groups, such as a set nested in it, are no parts of their own.
    if (whole)
      parts += own.filter(
        (p) => editor.model.entities.get(p)?.components.members === undefined,
      ).length;
    const members = editor.model.entities.get(entity)?.components.members ?? [];
    for (const target of [...standing, ...own]) {
      if (!editor.model.entities.has(target)) continue;
      for (const mate of editor.model.entities.get(target)?.components.mates ??
        [])
        touched.add(mate.other.entity);
      // What is held on its lines lets go of it and stays.
      const released = releaseHeld(editor, commands, target);
      if (released) return released;
      // Its row closing up behind it may take a host along, such as a stove, whose held
      // part then goes past what hangs beside it (see "A held part and the row beside
      // it" in the spec).
      const failed = makingWay(editor, commands, (on, sent) => {
        const command: Command = { type: "DeleteEntity", entity: target };
        const result = on.dispatch(command);
        if (!result.ok) return result;
        sent.push(command);
        return undefined;
      });
      if (failed) return failed;
    }
    // The core keeps a deleted group's members where they were, each with a transform
    // in the world; one standing on a floor gives it up again, so its floor mate alone
    // places it and it moves with its room (see "The tree is composition; mates give the
    // place").
    if (!whole) {
      for (const member of members) {
        if (!editor.model.entities.has(member)) continue;
        // One on another's top, such as the plant on the table, is placed by that mate.
        const failed = topOf(editor.model, member)
          ? parentOnTop(editor, commands, member)
          : settleOn(editor, commands, member);
        if (failed) return failed;
      }
    }
  }
  // The rows left behind give up a room as their parts' parent, as after every run action.
  const owned = ownRunsOn(editor, commands, touched);
  if (owned) return owned;
  const first = ids[0] as EntityId;
  const step: Step = {
    seq: session.steps.length + 1,
    label:
      ids.length > 1
        ? `Delete ${several(ids.map((id) => what(session, id)))}`
        : parts > 0
          ? `Delete ${what(session, first)} with its ${parts} part${parts === 1 ? "" : "s"}${withStanding(stood)}`
          : `Delete ${what(session, first)}${withSupports(supported)}${withStanding(stood)}`,
    entity: first,
    created: [],
    commands,
  };
  return { ok: true, ...recorded(session, step) };
}

/**
 * The order `ids` are deleted in: each time, of those left, the one mated with the fewest
 * others left, and of those, the one mated with the fewest things not deleted, so that what
 * holds the rest goes last. A whole row so goes from its ends in, and no part leaves it
 * while a part that goes too must close up behind it or take its hold. Otherwise in the
 * order given.
 */
function inTurn(model: Model, ids: readonly EntityId[]): EntityId[] {
  const mated = new Map<EntityId, Set<EntityId>>();
  const link = (a: EntityId, b: EntityId) => {
    const set = mated.get(a) ?? new Set();
    set.add(b);
    mated.set(a, set);
  };
  for (const [id, entity] of model.entities)
    for (const mate of entity.components.mates ?? []) {
      link(id, mate.other.entity);
      link(mate.other.entity, id);
    }
  const left = [...new Set(ids)];
  const out: EntityId[] = [];
  while (left.length > 0) {
    const score = (id: EntityId) => {
      const others = [...(mated.get(id) ?? [])].filter((o) => o !== id);
      const within = others.filter((o) => left.includes(o)).length;
      return [within, others.length - within] as const;
    };
    let best = 0;
    for (let i = 1; i < left.length; i++) {
      const [w, o] = score(left[i] as EntityId);
      const [bw, bo] = score(left[best] as EntityId);
      if (w < bw || (w === bw && o < bo)) best = i;
    }
    out.push(...left.splice(best, 1));
  }
  return out;
}

/** How a deleted entity is named in its step: its label, else its type and id. */
function what(session: Session, entity: EntityId): string {
  const c = session.editor.model.entities.get(entity)?.components;
  if (c?.label) return c.label;
  if (c?.instanceOf)
    return `${labelOf(session.editor, c.instanceOf)} ${entity}`;
  return c?.members !== undefined ? `group ${entity}` : entity;
}

/** Names for a step: "A, B and C", or "A and 4 more" past three. */
function several(names: readonly string[]): string {
  if (names.length > 3) return `${names[0]} and ${names.length - 1} more`;
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
