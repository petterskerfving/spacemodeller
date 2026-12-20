import type {
  Action,
  Behaviour,
  Change,
  Command,
  DispatchResult,
  DomainModule,
  Editor,
  HistoryCommand,
  LogEntry,
  Model,
} from "./api.js";
import { rigid } from "./arrangements.js";
import {
  builtInBehaviours,
  rowGroup,
  rowMember,
  set,
} from "./behaviours/index.js";
import { checkModules } from "./domains.js";
import { historyOf, installsTypes, restore } from "./history.js";
import { applyChanges, emptyModel } from "./model.js";
import { execute, movesBy, moving } from "./pipeline.js";

/**
 * Every change to a model goes through `dispatch`: the one command pipeline.
 * `behaviours` is the registry of behaviour implementations; it defaults to the built-ins.
 * `modules` are the domain modules the editor writes components of; their behaviours
 * join the registry, and the model carries them (and so do forks).
 */
export function createEditor(options: {
  actor: string;
  behaviours?: readonly Behaviour[];
  modules?: readonly DomainModule[];
}): Editor {
  const modules = options.modules ?? [];
  checkModules(modules);
  const registry = new Map<string, Behaviour>();
  for (const behaviour of [
    ...(options.behaviours ?? builtInBehaviours),
    ...modules.flatMap((m) => m.behaviours ?? []),
  ]) {
    if (registry.has(behaviour.type)) {
      throw new Error(`Behaviour ${behaviour.type} is registered twice`);
    }
    registry.set(behaviour.type, behaviour);
  }
  // Rows are entities with behaviours of their own and of their parts (see `rowGroup`):
  // always known, even to an editor given behaviours of its own.
  for (const always of [rowGroup, rowMember])
    if (!registry.has(always.type)) registry.set(always.type, always);
  // So is how a slot group's articles move when its template names no arrangement.
  if (!registry.has(rigid.type)) registry.set(rigid.type, rigid);
  // And what a set is, whose places to offer the authoring layer adds.
  if (!registry.has(set.type)) registry.set(set.type, set);
  for (const module of modules) {
    for (const [component, specs] of Object.entries(module.rules ?? {})) {
      for (const spec of specs) {
        const behaviour = registry.get(spec.type);
        const parsed = behaviour?.parse(spec);
        if (!parsed?.ok) {
          throw new Error(
            `Module ${module.name}: rule ${spec.type} for ${component} ${parsed ? `is invalid: ${parsed.error}` : "is not a registered behaviour"}`,
          );
        }
      }
    }
  }
  return editorFrom(options.actor, registry, emptyModel(modules, registry), []);
}

function refuse(code: string, message: string): DispatchResult {
  return { ok: false, violations: [{ code, message }] };
}

/** An editor over `model` and `log`; `fork` makes another from where this one is. */
function editorFrom(
  actor: string,
  registry: Map<string, Behaviour>,
  start: Model,
  startLog: readonly LogEntry[],
): Editor {
  let model = start;
  let log = startLog;

  /** Appends one action's entries, numbered after the last action in the log. */
  function append(
    who: string,
    label: string,
    steps: readonly {
      command: Command | HistoryCommand;
      changes: readonly Change[];
    }[],
  ) {
    const action = (log.at(-1)?.action ?? 0) + 1;
    log = [
      ...log,
      ...steps.map((step, i) => ({
        seq: log.length + 1 + i,
        actor: who,
        action,
        label,
        command: step.command,
        changes: step.changes,
      })),
    ];
  }

  function dispatchAction(action: Action): DispatchResult {
    // Authorise: a pass-through until authentication exists.
    // Adjust, validate, apply and react, command by command: see `execute`. The model
    // is kept only if every command is accepted.
    let working = model;
    const steps: { command: Command; changes: readonly Change[] }[] = [];
    for (const command of action.commands) {
      const result = execute(working, registry, command);
      if (!result.ok) return result;
      working = result.model;
      steps.push({ command, changes: result.changes });
    }
    model = working;
    // Append to the log: the intent as sent and its resolved changes.
    append(action.actor ?? actor, action.label, steps);
    return { ok: true, changes: steps.flatMap((s) => s.changes) };
  }

  /** Restores the state before an action (undo) or after it (redo), as an action. */
  function travel(
    command: HistoryCommand,
    who: string | undefined,
  ): DispatchResult {
    const { done, undone } = historyOf(log);
    const target = command.type === "Undo" ? done.at(-1) : undone.at(-1);
    if (!target) {
      return command.type === "Undo"
        ? refuse("nothing-to-undo", "There is nothing to undo")
        : refuse("nothing-to-redo", "There is nothing to redo");
    }
    if (installsTypes(log.slice(target.at))) {
      return refuse(
        "not-undoable",
        `${target.label} installed types, which cannot be taken back`,
      );
    }
    const changes = restore(log, target.at, model);
    model = applyChanges(model, changes);
    const verb = command.type === "Undo" ? "Undo" : "Redo";
    append(who ?? actor, `${verb} ${target.label}`, [{ command, changes }]);
    return { ok: true, changes };
  }

  function follow(entries: readonly LogEntry[]): DispatchResult {
    let next = model;
    let seq = log.length;
    let action = log.at(-1)?.action ?? 0;
    for (const entry of entries) {
      const sameAction = entry.action === action;
      if (
        entry.seq !== seq + 1 ||
        !(sameAction || entry.action === action + 1)
      ) {
        return refuse(
          "log-mismatch",
          `Entry ${entry.seq} (action ${entry.action}) does not follow entry ${seq} (action ${action})`,
        );
      }
      seq = entry.seq;
      action = entry.action;
      next = applyChanges(next, entry.changes);
    }
    model = next;
    log = [...log, ...entries];
    return { ok: true, changes: entries.flatMap((e) => e.changes) };
  }

  return {
    install: (catalog) => dispatch({ type: "InstallCatalog", catalog }),
    dispatch,
    dispatchAction,
    undo: (options) => travel({ type: "Undo" }, options?.actor),
    redo: (options) => travel({ type: "Redo" }, options?.actor),
    get history() {
      const { done, undone } = historyOf(log);
      const top = done.at(-1);
      const undo =
        top && !installsTypes(log.slice(top.at)) ? top.label : undefined;
      const redo = undone.at(-1)?.label;
      return {
        ...(undo === undefined ? {} : { undo }),
        ...(redo === undefined ? {} : { redo }),
      };
    },
    follow,
    get model() {
      return model;
    },
    get log() {
      return log;
    },
    fork: () => editorFrom(actor, registry, model, log),
    moving: (selection, ask) => moving(model, registry, selection, ask),
    movedBy: (entity, ask) => movesBy(model, registry, entity, ask),
    register: (behaviours) => register(registry, behaviours),
  };

  function dispatch(command: Command): DispatchResult {
    return dispatchAction({ label: command.type, commands: [command] });
  }
}

/** The hooks the core calls, which registering a behaviour again must keep as they are. */
const coreHooks = [
  "parse",
  "prepare",
  "adjust",
  "validate",
  "react",
  "deleted",
  "transformed",
  "moved",
  "handsUp",
  "member",
] as const;

/** Adds `behaviours` to `registry`, or replaces those it has keeping their core hooks. */
function register(
  registry: Map<string, Behaviour>,
  behaviours: readonly Behaviour[],
): void {
  for (const behaviour of behaviours) {
    const known = registry.get(behaviour.type);
    const changed = known && coreHooks.find((h) => known[h] !== behaviour[h]);
    if (changed)
      throw new Error(
        `Behaviour ${behaviour.type} is registered again with another ${changed}`,
      );
  }
  for (const behaviour of behaviours) registry.set(behaviour.type, behaviour);
}
