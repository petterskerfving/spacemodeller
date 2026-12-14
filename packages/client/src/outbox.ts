// Pending actions on a shared model (see "Pending actions are shown at once" in the spec).
// The followed session holds exactly the server's log; the view is that session with the
// user's pending actions worked out on top, in order. Actions are shown at once and sent
// one at a time; undo and redo wait their turn and are shown only once confirmed.

import type { Session } from "@space-model/authoring";
import type { EntityId, LogEntry, Violation } from "@space-model/core";
import { catchUp, type Intent, type Remote, send } from "./remote.js";

type Done = Extract<ReturnType<Intent>, { ok: true }>;

interface PendingAction {
  readonly kind: "action";
  readonly intent: Intent;
  /** The label, commands and new ids it had when last worked out. */
  label: string;
  commands: Done["step"]["commands"];
  ids: EntityId[];
  /** How many times the server said others wrote first. */
  stale: number;
}

interface PendingTravel {
  readonly kind: "history";
  readonly which: "undo" | "redo";
}

type Pending = PendingAction | PendingTravel;

/** What the outbox tells its owner. */
export interface OutboxListener {
  /** The view, the followed session or the pending list changed. */
  changed?(): void;
  /** A pending action or undo was given up, and why. */
  dropped?(label: string, violations: readonly Violation[]): void;
  /** The server's entries no longer follow the client's log; the model must be reloaded. */
  lost?(): void;
}

/** A pending entry as a client lists it, such as in a steps panel. */
export interface PendingItem {
  readonly label: string;
  readonly kind: "action" | "undo" | "redo";
}

export interface Outbox {
  /** What the user sees: the followed session with the pending actions on top. */
  view(): Session;
  /** The session following exactly the server's log. */
  followed(): Session;
  /** What is waiting for the server, oldest first. */
  pending(): readonly PendingItem[];
  /**
   * Works `intent` out on the view and, if it works, shows it at once and queues it. The
   * result is the core's answer on the view; a refusal queues nothing.
   */
  submit(intent: Intent): ReturnType<Intent>;
  /** Queues undo or redo behind the pending actions; shown once the server confirms it. */
  travel(which: "undo" | "redo"): void;
  /** Entries from the server's event stream. */
  receive(entries: readonly LogEntry[]): void;
  /** Resolves once nothing is waiting for the server. */
  idle(): Promise<void>;
  /**
   * Stops for good, such as when the model was deleted: what is pending is dropped
   * (unsent; one already on its way is not called back), the view is the followed
   * session, and anything submitted afterwards is refused with `why`.
   */
  close(why: string): void;
}

/**
 * Works `intent` out on `session`, handing out the ids in `ids` first and recording every
 * id it takes, so working an action out again gives its new parts the same ids.
 */
function workOut(
  intent: Intent,
  session: Session,
  ids: readonly EntityId[],
): { result: ReturnType<Intent>; used: EntityId[] } {
  const used: EntityId[] = [];
  const fresh = session.newId;
  const replaying: Session = fresh
    ? {
        ...session,
        newId: (type) => {
          const id = ids[used.length] ?? fresh(type);
          used.push(id);
          return id;
        },
      }
    : session;
  const result = intent(replaying);
  if (!result.ok || !fresh) return { result, used };
  return {
    result: { ...result, session: { ...result.session, newId: fresh } },
    used,
  };
}

const failure = (message: string): Violation[] => [{ code: "server", message }];

/**
 * An outbox for `remote`, starting from `followed`, a session following the server's
 * log exactly, as `open` gives it.
 */
export function createOutbox(
  remote: Remote,
  followed: Session,
  listener: OutboxListener = {},
): Outbox {
  let base = followed;
  let view = followed;
  let queue: Pending[] = [];
  let sending: Promise<void> | undefined;
  // Entries that arrive while a write is under way wait for its answer, so an action of
  // ours that the stream brings first is never shown twice.
  let held: LogEntry[] | undefined;
  // Why the outbox was closed; once set, nothing is queued or sent.
  let closed: string | undefined;

  const changed = () => listener.changed?.();

  /** The view again: the followed session with every pending action worked out on top. */
  function rebuild() {
    let next = base;
    const kept: Pending[] = [];
    for (const item of queue) {
      if (item.kind === "history") {
        kept.push(item);
        continue;
      }
      const { result, used } = workOut(item.intent, next, item.ids);
      if (!result.ok) {
        listener.dropped?.(item.label, result.violations);
        continue;
      }
      item.label = result.step.label;
      item.commands = result.step.commands;
      item.ids = used;
      next = result.session;
      kept.push(item);
    }
    queue = kept;
    view = next;
  }

  /** Follows `entries`; false if they do not follow the log, which is then reported. */
  function follow(entries: readonly LogEntry[]): boolean {
    const next = catchUp(base, entries);
    if (next === undefined) {
      queue = [];
      listener.lost?.();
      return false;
    }
    base = next;
    return true;
  }

  async function sendHead(head: Pending): Promise<void> {
    const after = base.editor.log.length;
    if (head.kind === "history") {
      const sent = await send(remote, after, { history: head.which });
      queue.shift();
      if (sent.kind === "rejected") {
        listener.dropped?.(
          head.which === "undo" ? "Undo" : "Redo",
          sent.violations,
        );
      } else if (follow(sent.entries) && sent.kind === "stale") {
        listener.dropped?.(
          head.which === "undo" ? "Undo" : "Redo",
          failure(
            `The model changed meanwhile; ${head.which} again to ${head.which} ${base.editor.history[head.which] ?? "the newest action"}`,
          ),
        );
      }
      return;
    }
    const sent = await send(remote, after, {
      label: head.label,
      commands: head.commands,
    });
    if (sent.kind === "rejected") {
      queue.shift();
      listener.dropped?.(head.label, sent.violations);
      return;
    }
    if (!follow(sent.entries)) return;
    if (sent.kind === "accepted") {
      queue.shift();
      return;
    }
    // Others wrote first: worked out again on what they wrote (by the rebuild that
    // follows), and given up after the second time.
    head.stale += 1;
    if (head.stale >= 2) {
      queue.shift();
      listener.dropped?.(
        head.label,
        failure("Others kept changing the model; try again"),
      );
    }
  }

  async function drain(): Promise<void> {
    while (queue.length > 0 && closed === undefined) {
      const head = queue[0] as Pending;
      held = [];
      try {
        await sendHead(head);
      } finally {
        const waiting = held;
        held = undefined;
        if (waiting.length > 0 && closed === undefined) follow(waiting);
      }
      if (closed !== undefined) return;
      rebuild();
      changed();
    }
  }

  function kick() {
    if (sending) return;
    sending = drain().finally(() => {
      sending = undefined;
    });
  }

  return {
    view: () => view,
    followed: () => base,
    pending: () =>
      queue.map((item) =>
        item.kind === "action"
          ? { label: item.label, kind: "action" as const }
          : {
              label: item.which === "undo" ? "Undo" : "Redo",
              kind: item.which,
            },
      ),
    submit(intent) {
      if (closed !== undefined)
        return { ok: false, violations: failure(closed) };
      const { result, used } = workOut(intent, view, []);
      if (!result.ok) return result;
      queue.push({
        kind: "action",
        intent,
        label: result.step.label,
        commands: result.step.commands,
        ids: used,
        stale: 0,
      });
      view = result.session;
      changed();
      kick();
      return result;
    },
    travel(which) {
      if (closed !== undefined) {
        listener.dropped?.(which === "undo" ? "Undo" : "Redo", failure(closed));
        return;
      }
      queue.push({ kind: "history", which });
      changed();
      kick();
    },
    receive(entries) {
      if (closed !== undefined) return;
      if (held) {
        held.push(...entries);
        return;
      }
      if (!follow(entries)) return;
      rebuild();
      changed();
    },
    async idle() {
      while (sending) await sending;
    },
    close(why) {
      if (closed !== undefined) return;
      closed = why;
      queue = [];
      view = base;
      changed();
    },
  };
}
