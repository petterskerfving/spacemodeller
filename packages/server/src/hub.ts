// The models the server holds: one core editor per model, following its stored log, and
// the viewers listening to it. Every write goes through the core's pipeline here, so the
// server's log is the one every client follows.

import {
  type Command,
  createEditor,
  type Editor,
  type LogEntry,
  type Violation,
} from "@space-model/core";
import { domainModules } from "@space-model/products/modules";
import type { LogStore } from "./store.js";

/**
 * A write from a client: an action (its label and commands), or undo or redo, built on
 * the first `after` entries of the log. `actor` is who sent it and `application` what
 * they sent it from, both logged on its entries.
 */
export type Submission = {
  after: number;
  actor: string;
  application: string;
} & (
  | { label: string; commands: readonly Command[] }
  | { history: "undo" | "redo" }
);

export type Outcome =
  /** Accepted: the new entries, already stored and sent to listeners. */
  | { kind: "accepted"; entries: readonly LogEntry[] }
  /** Built on an older log: the entries the client has not seen, nothing written. */
  | { kind: "stale"; entries: readonly LogEntry[] }
  /** Rejected by the core: nothing written. */
  | { kind: "rejected"; violations: readonly Violation[] }
  /** No such model, and the write did not start one (`after` was not 0). */
  | { kind: "missing" };

export type Listener = (entries: readonly LogEntry[]) => void;

export interface Hub {
  /** The model's log, or undefined if there is no such model. */
  log(model: string): Promise<readonly LogEntry[] | undefined>;
  /**
   * Applies a write if it was built on the whole log. A write with `after` 0 to a model
   * that does not exist starts it, so the first client sends the catalog and the scene.
   */
  submit(model: string, submission: Submission): Promise<Outcome>;
  /** Calls `listener` with the entries of every accepted write; returns how to stop. */
  listen(model: string, listener: Listener): () => void;
}

export interface HubOptions {
  /** The clock that stamps accepted actions; the system clock unless a test sets one. */
  now?: () => Date;
}

export function createHub(store: LogStore, options: HubOptions = {}): Hub {
  const now = options.now ?? (() => new Date());
  const editors = new Map<string, Editor>();
  const listeners = new Map<string, Set<Listener>>();
  // Writes to one model run one at a time, in the order they arrive.
  const queues = new Map<string, Promise<unknown>>();
  // Loads under way, shared by every caller, so two readers of a model not yet in
  // memory never end up with two editors, one behind the other.
  const loading = new Map<string, Promise<Editor | undefined>>();

  async function read(model: string): Promise<Editor | undefined> {
    const entries = await store.read(model);
    // A write may have started the model while the store was being read.
    const known = editors.get(model);
    if (known) return known;
    if (entries === undefined) return undefined;
    const editor = createEditor({ actor: "server", modules: domainModules });
    const followed = editor.follow(entries);
    if (!followed.ok) {
      throw new Error(
        `The stored log of ${model} is broken: ${followed.violations.map((v) => v.message).join("; ")}`,
      );
    }
    editors.set(model, editor);
    return editor;
  }

  /** The model's editor, loaded from the store the first time; undefined if none. */
  function load(model: string): Promise<Editor | undefined> {
    const known = editors.get(model);
    if (known) return Promise.resolve(known);
    const pending = loading.get(model);
    if (pending) return pending;
    const next = read(model).finally(() => loading.delete(model));
    loading.set(model, next);
    return next;
  }

  async function write(model: string, s: Submission): Promise<Outcome> {
    const current = await load(model);
    if (current === undefined && s.after !== 0) return { kind: "missing" };
    const length = current?.log.length ?? 0;
    if (s.after !== length) {
      return { kind: "stale", entries: current?.log.slice(s.after) ?? [] };
    }
    // Worked out on a fork, kept only once it is stored.
    const editor =
      current?.fork() ??
      createEditor({ actor: "server", modules: domainModules });
    const result =
      "history" in s
        ? s.history === "undo"
          ? editor.undo({ actor: s.actor })
          : editor.redo({ actor: s.actor })
        : editor.dispatchAction({
            label: s.label,
            commands: s.commands,
            actor: s.actor,
          });
    if (!result.ok) return { kind: "rejected", violations: result.violations };
    // Stamped here, as they are stored: the core has no clock.
    const at = now().toISOString();
    const entries = editor.log
      .slice(length)
      .map((e) => ({ ...e, at, application: s.application }));
    // The model keeps the stamped entries, so every reader gets what was stored. They
    // are followed before they are stored, so a failure here writes nothing.
    const kept =
      current?.fork() ??
      createEditor({ actor: "server", modules: domainModules });
    const followed = kept.follow(entries);
    if (!followed.ok) {
      throw new Error(
        `${model}: an accepted action does not follow its own log: ${followed.violations.map((v) => v.message).join("; ")}`,
      );
    }
    await store.append(model, entries);
    editors.set(model, kept);
    for (const listener of listeners.get(model) ?? []) listener(entries);
    return { kind: "accepted", entries };
  }

  return {
    async log(model) {
      return (await load(model))?.log;
    },
    submit(model, submission) {
      const before = queues.get(model) ?? Promise.resolve();
      const next = before.then(() => write(model, submission));
      // A failed write must not stop the ones after it.
      queues.set(
        model,
        next.catch(() => undefined),
      );
      return next;
    },
    listen(model, listener) {
      const set = listeners.get(model) ?? new Set();
      set.add(listener);
      listeners.set(model, set);
      return () => set.delete(listener);
    },
  };
}
