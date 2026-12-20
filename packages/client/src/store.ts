// One store for the model a client shows, whether it is the local demo or a shared model
// (see "One store, local or shared" in the spec). A client chooses which once, when it
// opens the model, and from then on changes it only through the store: it submits an
// intent, travels back or forward, and is told when the view changed. The shared store is
// the outbox (`outbox.ts`); the local one is here.

import { redo, type Session, undo } from "@space-model/authoring";
import type { EntityId, Violation } from "@space-model/core";
import type { Intent } from "./remote.js";

/** What a store tells those listening to it. */
export interface StoreListener {
  /** The view, the followed session or the pending list changed. */
  changed?(): void;
  /** A pending action or undo was given up, and why. */
  dropped?(label: string, violations: readonly Violation[]): void;
  /** The server's entries no longer follow the client's log; the model must be reloaded. */
  lost?(): void;
  /** The store stopped for good, such as when the model was deleted, and why. */
  closed?(why: string): void;
}

/** A pending entry as a client lists it, such as in a steps panel. */
export interface PendingItem {
  readonly label: string;
  readonly kind: "action" | "undo" | "redo";
}

/**
 * An intent's result worked out already, such as a drag's preview, and the session it
 * was worked out on.
 */
export interface Worked {
  readonly on: Session;
  readonly result: ReturnType<Intent>;
}

export interface Store {
  /** What the user sees: the session with anything pending on top. */
  view(): Session;
  /** What is known to be kept: the server's log when shared, the view when local. */
  followed(): Session;
  /** What is waiting to be kept, oldest first; nothing when local. */
  pending(): readonly PendingItem[];
  /**
   * Works `intent` out on the view and, if it works, shows it at once. `worked`, a
   * result worked out already, is used instead only if it was worked out on the view as
   * it is now (`reusable`). The result is the core's answer; a refusal changes nothing.
   */
  submit(intent: Intent, worked?: Worked): ReturnType<Intent>;
  /** Undoes or redoes the newest action, whoever took it; when shared, once confirmed. */
  travel(which: "undo" | "redo"): void;
  /** Resolves once nothing is waiting. */
  idle(): Promise<void>;
  /** Stops for good: anything submitted afterwards is refused with `why`. */
  close(why: string): void;
  /** Tells `listener` what happens from now on, until the returned function is called. */
  subscribe(listener: StoreListener): () => void;
}

/**
 * The one rule for reusing a result worked out already, such as a hover or drag preview:
 * only if it was worked out on `view`, the session the store shows now; otherwise the
 * intent is worked out again.
 */
export function reusable(
  view: Session,
  worked: Worked | undefined,
): ReturnType<Intent> | undefined {
  return worked !== undefined && worked.on === view ? worked.result : undefined;
}

/** The ids of the entities in `after` that are not in `before`, in the model's order. */
export function newIds(before: Session, after: Session): EntityId[] {
  const was = before.editor.model.entities;
  return [...after.editor.model.entities.keys()].filter((id) => !was.has(id));
}

/** Listeners of a store, told in the order they subscribed. */
export function listeners(first: StoreListener = {}) {
  const all = new Set<StoreListener>([first]);
  const each = (tell: (l: StoreListener) => void) => {
    for (const l of [...all]) tell(l);
  };
  return {
    subscribe(listener: StoreListener) {
      all.add(listener);
      return () => {
        all.delete(listener);
      };
    },
    changed: () => each((l) => l.changed?.()),
    dropped: (label: string, violations: readonly Violation[]) =>
      each((l) => l.dropped?.(label, violations)),
    lost: () => each((l) => l.lost?.()),
    closed: (why: string) => each((l) => l.closed?.(why)),
  };
}

const failure = (message: string): Violation[] => [{ code: "closed", message }];

/**
 * A store for a model only this client has, such as the local demo, starting at
 * `session`: an intent is worked out and kept at once, and undo and redo are the core's.
 */
export function createLocalStore(
  session: Session,
  listener: StoreListener = {},
): Store {
  let view = session;
  let closed: string | undefined;
  const tell = listeners(listener);
  return {
    view: () => view,
    followed: () => view,
    pending: () => [],
    submit(intent, worked) {
      if (closed !== undefined)
        return { ok: false, violations: failure(closed) };
      const result = reusable(view, worked) ?? intent(view);
      if (!result.ok) return result;
      view = result.session;
      tell.changed();
      return result;
    },
    travel(which) {
      const label = which === "undo" ? "Undo" : "Redo";
      if (closed !== undefined) {
        tell.dropped(label, failure(closed));
        return;
      }
      if (view.editor.history[which] === undefined) {
        tell.dropped(label, [
          { code: `nothing-to-${which}`, message: `Nothing to ${which}` },
        ]);
        return;
      }
      view = which === "undo" ? undo(view) : redo(view);
      tell.changed();
    },
    idle: async () => {},
    close(why) {
      if (closed !== undefined) return;
      closed = why;
      tell.closed(why);
    },
    subscribe: tell.subscribe,
  };
}
