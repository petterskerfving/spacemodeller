// The palette's "Models" section: the models on the server, opened with a click and
// deleted after asking, and on the local demo a field to save it as a shared model. It
// reaches the server only through the models SDK (see "Listing, saving and deleting
// models" in the spec).

import type { LogEntry } from "@space-model/core";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import {
  type Author,
  MODEL_NAME,
  type ModelSummary,
  type Models,
} from "./remote.js";

/** How a model is described in the list: its actions and when it last changed. */
export function describeModel(
  model: ModelSummary,
  when: (iso: string) => string = (iso) =>
    new Date(iso).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }),
): string {
  const actions = `${model.actions} action${model.actions === 1 ? "" : "s"}`;
  return model.changed === undefined
    ? actions
    : `${actions} · ${when(model.changed)}`;
}

/** The address of the page with `model` open, or the local demo without one. */
export function pageFor(model: string | undefined): string {
  const address = new URL(window.location.href);
  if (model === undefined) address.searchParams.delete("model");
  else address.searchParams.set("model", model);
  return address.href;
}

type Listing =
  | { kind: "loading" }
  | { kind: "listed"; models: readonly ModelSummary[] }
  | { kind: "failed"; message: string };

export function ModelsSection({
  models,
  current,
  log,
  author,
  onStatus,
  stale = 0,
}: {
  readonly models: Models;
  /** The model open in the page, or undefined for the local demo. */
  readonly current: string | undefined;
  /** On the local demo, its log as it is now, for saving it; undefined on a shared model. */
  readonly log: (() => readonly LogEntry[]) | undefined;
  readonly author: Author;
  readonly onStatus: (tone: "ok" | "error" | "info", text: string) => void;
  /** Changed when the list is known to be out of date, to read it again. */
  readonly stale?: number;
}) {
  const [listing, setListing] = useState<Listing>({ kind: "loading" });
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setListing({ kind: "listed", models: await models.list() });
    } catch (error) {
      setListing({
        kind: "failed",
        message:
          error instanceof TypeError
            ? "The server cannot be reached; is it running (pnpm server)?"
            : (error as Error).message,
      });
    }
  }, [models]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `stale` asks for a new read.
  useEffect(() => {
    void refresh();
  }, [refresh, stale]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!log || busy) return;
    setBusy(true);
    const saved = await models.save(name, log(), author, (n, of) =>
      onStatus("info", `Saving ${name}: ${n} of ${of} actions…`),
    );
    setBusy(false);
    if (saved.ok) {
      onStatus("ok", `Saved as ${name}; opening it…`);
      window.location.assign(pageFor(name));
      return;
    }
    if (saved.reason === "stopped") {
      onStatus(
        "error",
        `Saving ${name} stopped after ${saved.saved} of ${saved.total} actions: ${saved.violations[0]?.message ?? "no reason given"}. What was saved is on the server.`,
      );
      await refresh();
      return;
    }
    onStatus(
      "error",
      saved.reason === "taken"
        ? `${saved.message}; choose another name.`
        : `${saved.message}.`,
    );
  };

  const remove = async (model: string) => {
    if (
      !window.confirm(
        `Delete the model ${model} from the server? Anyone who has it open is told, and it can only be put back by hand on the server.`,
      )
    )
      return;
    try {
      const removed = await models.remove(model);
      onStatus(
        removed ? "ok" : "error",
        removed ? `Deleted ${model}.` : `There is no model called ${model}.`,
      );
    } catch (error) {
      onStatus(
        "error",
        `Could not delete ${model}: ${(error as Error).message}`,
      );
    }
    await refresh();
  };

  const valid = MODEL_NAME.test(name);
  return (
    <div className="models">
      {log && (
        <form className="save" onSubmit={save}>
          <label className="muted small" htmlFor="save-name">
            Save as shared model
          </label>
          <div className="row">
            <input
              id="save-name"
              value={name}
              placeholder="kitchen-1"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setName(e.currentTarget.value.toLowerCase())}
              // The builder's keys (arrows, Delete, Esc) are not for this field.
              onKeyDown={(e) => e.stopPropagation()}
            />
            <button type="submit" disabled={!valid || busy}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
          {name !== "" && !valid && (
            <p className="muted small">
              Lower-case letters, digits and dashes, starting with a letter or
              digit.
            </p>
          )}
        </form>
      )}
      {listing.kind === "loading" && <p className="muted small">Listing…</p>}
      {listing.kind === "failed" && (
        <p className="muted small">Cannot list the models: {listing.message}</p>
      )}
      {listing.kind === "listed" && listing.models.length === 0 && (
        <p className="muted small">No models on the server yet.</p>
      )}
      {listing.kind === "listed" && listing.models.length > 0 && (
        <ul>
          {listing.models.map((m) => (
            <li
              key={m.name}
              className={m.name === current ? "model open" : "model"}
            >
              <a
                href={pageFor(m.name)}
                aria-current={m.name === current ? "page" : undefined}
              >
                <span className="name">{m.name}</span>
                <span className="muted small">{describeModel(m)}</span>
              </a>
              <button
                type="button"
                className="delete"
                title={`Delete ${m.name}`}
                aria-label={`Delete ${m.name}`}
                onClick={() => void remove(m.name)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
