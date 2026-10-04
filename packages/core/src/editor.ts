import type { Command, DispatchResult, Editor, LogEntry } from "./api.js";
import { resolve } from "./commands.js";
import { applyChanges, emptyModel } from "./model.js";

/** Every change to a model goes through `dispatch`: the one command pipeline. */
export function createEditor(options: { actor: string }): Editor {
  let model = emptyModel();
  let log: readonly LogEntry[] = [];

  function dispatch(command: Command): DispatchResult {
    // 1. Authorise: a pass-through until authentication exists.
    // 2-3. Behaviours adjust and validate (added with the behaviour registry), then
    //      the command is validated against the schema and resolved to changes.
    const resolved = resolve(model, command);
    if (!resolved.ok) return resolved;
    // 4. Apply.
    model = applyChanges(model, resolved.changes);
    // 5. Behaviours react with follow-on commands (added with the behaviour registry).
    // 6. Append to the log: the intent and its resolved changes.
    log = [
      ...log,
      {
        seq: log.length + 1,
        actor: options.actor,
        command,
        changes: resolved.changes,
      },
    ];
    return resolved;
  }

  return {
    install: (catalog) => dispatch({ type: "InstallCatalog", catalog }),
    dispatch,
    get model() {
      return model;
    },
    get log() {
      return log;
    },
  };
}
