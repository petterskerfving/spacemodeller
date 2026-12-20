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
  standRow,
} from "@space-model/core";
import { type ActionResult, act, type Session } from "./session.js";

/**
 * The runs of parts in `model` that line up in rows and are in no row, each as its parts
 * hanging together side by side: those with a part's back connected, as a row is made
 * when a part's back is connected now. Parts standing on the floor with no back
 * connected, such as sections before a room is drawn, get rows in a later slice.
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
      run.some((id) =>
        model.entities
          .get(id)
          ?.components.mates?.some((m) => m.connector === backOf(id)),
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
    for (const run of runs) {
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
    const made = commands.filter(
      (c) => c.type === "CreateEntity" && c.rowType !== undefined,
    ).length;
    if (made === 0) return nothing;
    return {
      ok: true,
      commands,
      label: `Make ${made === 1 ? "a row" : `${made} rows`} of the parts lined up side by side`,
      entity: (commands[0] as { id?: EntityId } | undefined)?.id ?? "",
    };
  });
}

/**
 * The rows in `model` with a part standing on no line while another of the row does: made
 * before every part held its row by its back (see "Rows made before hold by every back
 * once opened" in the spec).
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
 * Stands every part of each row `unstoodRows` finds on the line its row stands on, where
 * it is, as one step. Refused as `nothing-to-stand` where there is none.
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
    // One at a time: a part's back connected stands the rest of its row with it.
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
      label: "Stand every part of a row on its wall",
      entity: rows[0] as EntityId,
    };
  });
}
