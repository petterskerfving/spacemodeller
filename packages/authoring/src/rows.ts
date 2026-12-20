// Rows for models made before rows were entities (see "Rows are entities" in the spec,
// decided with the owner 20 Dec 2026): opening such a model makes a row of every run of
// parts lined up side by side with no row yet, as one step, in the web view and the CLI
// alike, as older dining sets get their arrangement.

import {
  type Command,
  type EntityId,
  formRow,
  hangingTogether,
  type Model,
  rowKindOf,
  rowOf,
  rowOfPart,
  rowTypeOf,
  standMateOf,
  standRow,
} from "@space-model/core";
import { lowerOn } from "./ground.js";
import { type ActionResult, act, type Session } from "./session.js";

/**
 * The runs of parts in `model` that line up in rows and are in no row, each as its parts
 * hanging together side by side: those with a part standing by its back on a line, or
 * on the floor by its bottom, as a row is made when a part comes to stand now (see "A
 * part on the floor is in a row once placed, even alone" in the spec), and those held by
 * a part's transform of its own, as a run on the floor was before the world had a floor
 * (see `formRows`).
 */
export function rowlessRuns(model: Model): EntityId[][] {
  const backOf = (id: EntityId) =>
    rowOf(model, model.entities.get(id)?.components.instanceOf)?.back;
  const rowless = [...model.entities.keys()].filter(
    (id) => backOf(id) !== undefined && rowOfPart(model, id) === undefined,
  );
  // Only parts of one kind share a row (`rowKindOf`): of one row type, under one parent.
  const kinds = new Map<string, EntityId[]>();
  for (const id of rowless) {
    const kind = rowKindOf(model, id);
    kinds.set(kind, [...(kinds.get(kind) ?? []), id]);
  }
  return [...kinds.values()]
    .flatMap((parts) => hangingTogether(model, parts))
    .filter((run) =>
      run.some(
        (id) =>
          standMateOf(model, id) !== undefined ||
          model.entities.get(id)?.components.transform !== undefined,
      ),
    );
}

/**
 * Makes a row of each run `rowlessRuns` finds, as one step: of the row type its first
 * part's type forms, standing where that part stands, under that part's parent. Refused
 * as `nothing-to-row` where there is none, or none has a place to stand a row at.
 */
export function formRows(session: Session): ActionResult {
  const runs = rowlessRuns(session.editor.model);
  const nothing: ActionResult = {
    ok: false,
    violations: [
      {
        code: "nothing-to-row",
        message: "Every part that lines up in rows is already in a row",
      },
    ],
  };
  if (runs.length === 0) return nothing;
  return act(session, (editor) => {
    const commands: Command[] = [];
    const before = rowsIn(editor.model);
    for (const run of runs) {
      // A run held by a part's transform of its own stands that part on the floor under
      // it, making the floor first where there is none, as placing it would now: standing,
      // it makes its run's row and stands the rest (see `row` in the core). One whose type
      // has nothing to stand on a floor by is left as it is.
      if (!run.some((id) => standMateOf(editor.model, id) !== undefined)) {
        const held = run.find(
          (id) =>
            editor.model.entities.get(id)?.components.transform !== undefined,
        );
        if (held !== undefined) {
          const fork = editor.fork();
          const tried: Command[] = [];
          if (lowerOn(fork, tried, held) === undefined)
            for (const command of tried) {
              const result = editor.dispatch(command);
              if (!result.ok) return result;
              commands.push(command);
            }
        }
        continue;
      }
      const model = editor.model;
      const first = run[0] as EntityId;
      const c = model.entities.get(first)?.components;
      const type = c?.instanceOf ? model.types.get(c.instanceOf) : undefined;
      const rowType = type ? rowTypeOf(type) : undefined;
      if (!rowType) continue;
      for (const command of formRow(model, run, rowType, c?.parent)) {
        const result = editor.dispatch(command);
        if (!result.ok) return result;
        commands.push(command);
      }
    }
    const made = rowsIn(editor.model).filter((r) => !before.includes(r)).length;
    if (made === 0) return nothing;
    return {
      ok: true,
      commands,
      label: `Make ${made === 1 ? "a row" : `${made} rows`} of the parts lined up side by side`,
      entity: rowsIn(editor.model).find((r) => !before.includes(r)) ?? "",
    };
  });
}

/**
 * The rows in `model` with a part standing on nothing while another of the row stands,
 * by its back on a line or its bottom on the floor: made before every part held its row
 * (see "Rows made before hold by every back once opened" in the spec).
 */
export function unstoodRows(model: Model): EntityId[] {
  return [...model.entities.values()]
    .filter(
      (e) =>
        e.components.rowType !== undefined && standRow(model, e.id).length > 0,
    )
    .map((e) => e.id);
}

/**
 * Stands every part of each row `unstoodRows` finds where its row stands, on a line or
 * the floor, where it is, as one step. Refused as `nothing-to-stand` where there is none.
 */
export function standRows(session: Session): ActionResult {
  const rows = unstoodRows(session.editor.model);
  if (rows.length === 0)
    return {
      ok: false,
      violations: [
        {
          code: "nothing-to-stand",
          message: "Every part of every row stands on its line",
        },
      ],
    };
  return act(session, (editor) => {
    const commands: Command[] = [];
    // One at a time: a part stood stands the rest of its row with it.
    for (const row of rows)
      for (
        let next = standRow(editor.model, row)[0];
        next !== undefined;
        next = standRow(editor.model, row)[0]
      ) {
        const result = editor.dispatch(next);
        if (!result.ok) return result;
        commands.push(next);
      }
    return {
      ok: true,
      commands,
      label: "Stand every part of a row where its row stands",
      entity: rows[0] as EntityId,
    };
  });
}

/** The rows in `model`. */
function rowsIn(model: Model): EntityId[] {
  return [...model.entities.values()]
    .filter((e) => e.components.rowType !== undefined)
    .map((e) => e.id);
}
