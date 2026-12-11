// Where the server keeps each model's log. Files for now; Postgres comes on its own card.

import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { LogEntry } from "@space-model/core";

export interface LogStore {
  /** The model's log, or undefined if there is no such model. */
  read(model: string): Promise<readonly LogEntry[] | undefined>;
  /** Appends entries to the model's log, creating the model if it is new. */
  append(model: string, entries: readonly LogEntry[]): Promise<void>;
}

/** Keeps logs in memory only: for tests, and gone when the process ends. */
export function memoryStore(): LogStore {
  const logs = new Map<string, LogEntry[]>();
  return {
    read: async (model) => logs.get(model),
    append: async (model, entries) => {
      logs.set(model, [...(logs.get(model) ?? []), ...entries]);
    },
  };
}

/**
 * One file per model in `dir`, `<model>.jsonl`, with one log entry per line, appended
 * as actions are accepted. Model names are checked by the app before they reach here.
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
  };
}
