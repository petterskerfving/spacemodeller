import type {
  Behaviour,
  Command,
  DispatchResult,
  Editor,
  LogEntry,
} from "./api.js";
import { builtInBehaviours } from "./behaviours/index.js";
import { emptyModel } from "./model.js";
import { execute } from "./pipeline.js";

/**
 * Every change to a model goes through `dispatch`: the one command pipeline.
 * `behaviours` is the registry of behaviour implementations; it defaults to the built-ins.
 */
export function createEditor(options: {
  actor: string;
  behaviours?: readonly Behaviour[];
}): Editor {
  const registry = new Map<string, Behaviour>();
  for (const behaviour of options.behaviours ?? builtInBehaviours) {
    if (registry.has(behaviour.type)) {
      throw new Error(`Behaviour ${behaviour.type} is registered twice`);
    }
    registry.set(behaviour.type, behaviour);
  }
  let model = emptyModel();
  let log: readonly LogEntry[] = [];

  function dispatch(command: Command): DispatchResult {
    // Authorise: a pass-through until authentication exists.
    // Adjust, validate, apply and react: see `execute`.
    const result = execute(model, registry, command);
    if (!result.ok) return result;
    model = result.model;
    // Append to the log: the intent as sent and its resolved changes.
    log = [
      ...log,
      {
        seq: log.length + 1,
        actor: options.actor,
        command,
        changes: result.changes,
      },
    ];
    return { ok: true, changes: result.changes };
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
