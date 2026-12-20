// Undo and redo, worked out from the log. Each is an action of its own whose changes
// restore the entities the undone (or redone) action touched to how they were, so the
// log only grows and replay stays a matter of applying changes.

import type { Change, Components, EntityId, LogEntry, Model } from "./api.js";
import { applyChanges, emptyModel } from "./model.js";

/** An action that can be taken back or done again, and where in the log that starts. */
export interface Undoable {
  readonly action: number;
  readonly label: string;
  /**
   * Index in the log of the first entry from which the model differs from the state to
   * restore: where the action was (re)applied for undo, where it was undone for redo.
   */
  readonly at: number;
}

/** The actions in order, each as the index of its first entry and its entries. */
function actions(log: readonly LogEntry[]) {
  const out: { at: number; entries: LogEntry[] }[] = [];
  log.forEach((entry, i) => {
    const last = out.at(-1);
    if (last && last.entries[0]?.action === entry.action)
      last.entries.push(entry);
    else out.push({ at: i, entries: [entry] });
  });
  return out;
}

/**
 * What undo and redo would act on: a stack of actions done and one of actions undone.
 * An undo moves the top done action to the undone stack; a redo moves it back; any other
 * action clears the undone stack, so redo ends when something new is done.
 */
export function historyOf(log: readonly LogEntry[]): {
  done: Undoable[];
  undone: Undoable[];
} {
  const done: Undoable[] = [];
  let undone: Undoable[] = [];
  for (const { at, entries } of actions(log)) {
    const first = entries[0];
    if (!first) continue;
    if (first.command.type === "Undo") {
      const top = done.pop();
      if (top) undone.push({ ...top, at });
    } else if (first.command.type === "Redo") {
      const top = undone.pop();
      if (top) done.push({ ...top, at });
    } else {
      done.push({ action: first.action, label: first.label, at });
      undone = [];
    }
  }
  return { done, undone };
}

/** The model after the first `n` entries of the log. */
function modelAt(log: readonly LogEntry[], n: number): Model {
  return log
    .slice(0, n)
    .reduce((m, entry) => applyChanges(m, entry.changes), emptyModel());
}

/** True when the entries add types, templates or connector kinds, which no change can take away. */
export function installsTypes(entries: readonly LogEntry[]): boolean {
  return entries.some((e) =>
    e.changes.some(
      (c) =>
        c.kind === "type-added" ||
        c.kind === "template-added" ||
        c.kind === "check-added" ||
        c.kind === "exchange-group-added" ||
        c.kind === "row-type-added" ||
        c.kind === "connector-kind-added",
    ),
  );
}

/**
 * The changes that bring `model` back to how it was after the first `at` entries of
 * `log`. Only entities changed since then can differ, so only those are compared; each
 * is removed, or set to all its earlier components with the ones it gained unset.
 */
export function restore(
  log: readonly LogEntry[],
  at: number,
  model: Model,
): Change[] {
  const target = modelAt(log, at);
  const touched = new Set<EntityId>();
  for (const entry of log.slice(at)) {
    for (const change of entry.changes) {
      if ("entity" in change) touched.add(change.entity);
    }
  }
  const changes: Change[] = [];
  for (const id of touched) {
    const was = target.entities.get(id)?.components;
    const now = model.entities.get(id)?.components;
    if (was === undefined) {
      if (now !== undefined) changes.push({ kind: "removed", entity: id });
      continue;
    }
    if (now !== undefined && JSON.stringify(now) === JSON.stringify(was))
      continue;
    changes.push({ kind: "set", entity: id, set: was });
    const gained = Object.keys(now ?? {}).filter(
      (k) => !(k in was),
    ) as (keyof Components)[];
    if (gained.length > 0)
      changes.push({ kind: "unset", entity: id, components: gained });
  }
  return changes;
}
