// Where the server keeps each model's log. Files for now; Postgres comes on its own card.

import { appendFile, mkdir, readdir, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import type { LogEntry } from "@space-model/core";

export interface LogStore {
  /** The model's log, or undefined if there is no such model. */
  read(model: string): Promise<readonly LogEntry[] | undefined>;
  /** Appends entries to the model's log, creating the model if it is new. */
  append(model: string, entries: readonly LogEntry[]): Promise<void>;
  /** The names of the models stored, in no particular order. */
  list(): Promise<string[]>;
  /**
   * Puts the model's log aside, so the name is free again; false if there is no such
   * model. `at` is when, in UTC ISO 8601, so logs put aside under one name stay apart.
   */
  remove(model: string, at: string): Promise<boolean>;
}

/** Keeps logs in memory only: for tests, and gone when the process ends. */
export function memoryStore(): LogStore {
  const logs = new Map<string, LogEntry[]>();
  return {
    read: async (model) => logs.get(model),
    append: async (model, entries) => {
      logs.set(model, [...(logs.get(model) ?? []), ...entries]);
    },
    list: async () => [...logs.keys()],
    remove: async (model) => logs.delete(model),
  };
}

/**
 * One file per model in `dir`, `<model>.jsonl`, with one log entry per line, appended
 * as actions are accepted. A removed model's file moves to `deleted/<model>-<time>.jsonl`,
 * never destroyed, so it can be put back by hand. Model names are checked by the app
 * before they reach here.
 */
export function fileStore(dir: string): LogStore {
  const path = (model: string) => join(dir, `${model}.jsonl`);
  return {
    async read(model) {
      let text: string;
      try {
        text = await readFile(path(model), "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT")
          return undefined;
        throw error;
      }
      return text
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as LogEntry);
    },
    async append(model, entries) {
      await mkdir(dir, { recursive: true });
      await appendFile(
        path(model),
        entries.map((e) => `${JSON.stringify(e)}\n`).join(""),
      );
    },
    async list() {
      let names: string[];
      try {
        names = await readdir(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
      return names
        .filter((n) => n.endsWith(".jsonl"))
        .map((n) => n.slice(0, -".jsonl".length));
    },
    async remove(model, at) {
      const aside = join(dir, "deleted");
      await mkdir(aside, { recursive: true });
      // 2026-12-14T15:30:00.000Z becomes 20261214T153000Z: safe in any file system.
      const time = at.replace(/[-:]/g, "").replace(/\.\d+/, "");
      try {
        await rename(path(model), join(aside, `${model}-${time}.jsonl`));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw error;
      }
      return true;
    },
  };
}
