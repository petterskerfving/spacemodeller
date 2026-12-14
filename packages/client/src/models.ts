// The models on a server, for any client: listing them, saving a log built elsewhere as
// a new model, and deleting one. Like the products SDK, a client sets it up with where
// the server is and knows nothing of the HTTP behind it (see "Listing, saving and
// deleting models" in the spec).

import type { Command, LogEntry, Violation } from "@space-model/core";
import { MODEL_NAME, send } from "./remote.js";

/** A model as the server lists it. */
export interface ModelSummary {
  readonly name: string;
  /** How many actions its log holds, undo and redo included. */
  readonly actions: number;
  /** When its newest action was accepted, in UTC ISO 8601; absent on older logs. */
  readonly changed?: string;
}

/** Who saves a model: logged on every action saved, as on any write. */
export interface Author {
  readonly actor: string;
  readonly application: string;
}

export type Saved =
  | { ok: true; actions: number }
  /** Nothing written: the name is not one the server takes, or a model has it. */
  | { ok: false; reason: "name" | "taken" | "empty"; message: string }
  /**
   * Stopped after `saved` of `total` actions, which stay on the server: the server
   * refused the next one, could not be reached, or another client wrote meanwhile.
   */
  | {
      ok: false;
      reason: "stopped";
      saved: number;
      total: number;
      violations: readonly Violation[];
    };

export interface Models {
  /** Every model on the server, sorted by name. */
  list(): Promise<ModelSummary[]>;
  /**
   * Saves `log` (the entries of an editor, such as a local model's) as a new model
   * called `name`: one action at a time, each with its own label and as `author`, so
   * the model's history and undo match the log's. Undo and redo are sent as such.
   * `progress` is told after each action the server accepts.
   */
  save(
    name: string,
    log: readonly LogEntry[],
    author: Author,
    progress?: (saved: number, total: number) => void,
  ): Promise<Saved>;
  /** Deletes the model; false if the server has no such model. */
  remove(name: string): Promise<boolean>;
}

/** The server answered, but not as expected: its status and what it said. */
export class ModelsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ModelsError";
  }
}

/** One action of a log: undo, redo, or a label and its commands. */
type Step =
  | { history: "undo" | "redo" }
  | { label: string; commands: readonly Command[] };

/** The log's actions in order, from its entries, which carry their action's number. */
export function stepsOf(log: readonly LogEntry[]): Step[] {
  const steps: Step[] = [];
  let current: number | undefined;
  for (const entry of log) {
    const { command } = entry;
    if (command.type === "Undo" || command.type === "Redo") {
      steps.push({ history: command.type === "Undo" ? "undo" : "redo" });
      current = undefined;
      continue;
    }
    const last = steps.at(-1);
    if (entry.action === current && last && "commands" in last) {
      steps[steps.length - 1] = {
        label: last.label,
        commands: [...last.commands, command],
      };
    } else {
      steps.push({ label: entry.label, commands: [command] });
      current = entry.action;
    }
  }
  return steps;
}

async function answer(res: Response): Promise<never> {
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  throw new ModelsError(
    res.status,
    data.error ?? `The server answered ${res.status}`,
  );
}

/**
 * The models on the server at `server`, such as `http://localhost:8787`; without it,
 * on the server that served the page. Listing and deleting throw a `ModelsError` when
 * the server answers with an error, and fetch's own error when it cannot be reached.
 */
export function createModels(options: { server?: string } = {}): Models {
  const base = `${(options.server ?? "").replace(/\/+$/, "")}/api/models`;
  return {
    async list() {
      const res = await fetch(base);
      if (!res.ok) return answer(res);
      return ((await res.json()) as { models: ModelSummary[] }).models;
    },

    async save(name, log, author, progress) {
      if (!MODEL_NAME.test(name)) {
        return {
          ok: false,
          reason: "name",
          message:
            "A model's name is 1 to 64 lower-case letters, digits and dashes, starting with a letter or digit",
        };
      }
      const steps = stepsOf(log);
      if (steps.length === 0) {
        return {
          ok: false,
          reason: "empty",
          message: "There is nothing to save",
        };
      }
      const remote = {
        model: name,
        ...author,
        ...(options.server === undefined ? {} : { server: options.server }),
      };
      // The server's log mirrors the one sent, so `after` is what it has accepted.
      let after = 0;
      for (const [i, step] of steps.entries()) {
        const sent = await send(remote, after, step);
        if (sent.kind === "accepted") {
          after += sent.entries.length;
          progress?.(i + 1, steps.length);
          continue;
        }
        if (sent.kind === "stale" && i === 0) {
          return {
            ok: false,
            reason: "taken",
            message: `There is already a model called ${name}`,
          };
        }
        return {
          ok: false,
          reason: "stopped",
          saved: i,
          total: steps.length,
          violations:
            sent.kind === "rejected"
              ? sent.violations
              : [
                  {
                    code: "server",
                    message: `Someone else wrote to ${name} while it was being saved`,
                  },
                ],
        };
      }
      return { ok: true, actions: steps.length };
    },

    async remove(name) {
      const res = await fetch(`${base}/${encodeURIComponent(name)}`, {
        method: "DELETE",
      });
      if (res.status === 404) return false;
      if (!res.ok) return answer(res);
      return true;
    },
  };
}
