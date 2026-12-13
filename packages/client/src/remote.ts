// A client of the model server, shared by the web view and the CLI: it opens a shared
// model by following its log and sends each user action as one batch built on the log it
// has seen. The server's log is the only one; the client's editor follows it exactly, so
// `after` is always its own log length. Listening for what others send is the web view's,
// since how to keep a stream open differs between clients.

import {
  type ActionResult,
  type AttachResult,
  type RemoveResult,
  type Session,
  sceneAction,
} from "@space-model/authoring";
import {
  type Catalog,
  type Command,
  createEditor,
  type DomainModule,
  type Editor,
  type LogEntry,
  type Violation,
} from "@space-model/core";

/** A shared model on the server, and who this client is in its log. */
export interface Remote {
  /**
   * Where the server is, such as `http://localhost:8787`. Without it, paths are relative,
   * for a page served by the same server.
   */
  readonly server?: string;
  readonly model: string;
  readonly actor: string;
  /** What this client is, such as `web` or `cli`; the server logs it on its entries. */
  readonly application: string;
  /** Domain modules the client's editors read and write components of. */
  readonly modules?: readonly DomainModule[];
}

type Body =
  | { label: string; commands: readonly Command[] }
  | { history: "undo" | "redo" };

export type Sent =
  | { kind: "accepted" | "stale"; entries: readonly LogEntry[] }
  | { kind: "rejected"; violations: readonly Violation[] };

/** Lower-case letters, digits and dashes, as the server takes for a model's name. */
export const MODEL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The server answered, but not with what was asked: its status and what it said. */
export class ServerError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ServerError";
  }
}

/** The address of the model, or of `path` under it. */
export const url = (remote: Remote, path = "") =>
  `${(remote.server ?? "").replace(/\/+$/, "")}/api/models/${encodeURIComponent(remote.model)}${path}`;

function failure(message: string): Violation[] {
  return [{ code: "server", message }];
}

/** Sends a write built on the first `after` entries of the log. */
export async function send(
  remote: Remote,
  after: number,
  body: Body,
): Promise<Sent> {
  let res: Response;
  try {
    res = await fetch(url(remote, "/actions"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        after,
        actor: remote.actor,
        application: remote.application,
        ...body,
      }),
    });
  } catch {
    return {
      kind: "rejected",
      violations: failure("The server cannot be reached"),
    };
  }
  const data = (await res.json().catch(() => ({}))) as {
    entries?: LogEntry[];
    violations?: Violation[];
    error?: string;
  };
  if (res.status === 200)
    return { kind: "accepted", entries: data.entries ?? [] };
  if (res.status === 409) return { kind: "stale", entries: data.entries ?? [] };
  return {
    kind: "rejected",
    violations: data.violations ?? failure(data.error ?? `HTTP ${res.status}`),
  };
}

/**
 * The model's whole log, or undefined if the server has no such model. Throws a
 * `ServerError` when the server answers with another error, with what it said, and
 * fetch's own error when the server cannot be reached.
 */
export async function fetchLog(
  remote: Remote,
): Promise<LogEntry[] | undefined> {
  const res = await fetch(url(remote));
  if (res.status === 404) return undefined;
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ServerError(
      res.status,
      data.error ?? `The server answered ${res.status}`,
    );
  }
  return ((await res.json()) as { entries: LogEntry[] }).entries;
}

/**
 * An editor following `entries`, as `actor`, with the domain `modules`; throws, with
 * every reason, if they do not follow.
 */
export function follow(
  actor: string,
  entries: readonly LogEntry[],
  modules: readonly DomainModule[] = [],
): Editor {
  const editor = createEditor({ actor, modules });
  const followed = editor.follow(entries);
  if (!followed.ok) {
    const why = followed.violations.map((v) => `${v.code}: ${v.message}`);
    throw new Error(
      `The model's log does not replay: ${why.join("; ") || "no reason given"}`,
    );
  }
  return editor;
}

/**
 * Starts a model with `action` as its first action, such as the catalog and the scene.
 * "stale" when the model already exists: nothing was written.
 */
export function start(
  remote: Remote,
  action: { label: string; commands: readonly Command[] },
): Promise<Sent> {
  return send(remote, 0, action);
}

/**
 * An editor following the model's log. A model that does not exist yet is started with
 * the catalog and the scene as its first action; if another client starts it at the
 * same moment, theirs is followed.
 */
export async function open(
  remote: Remote,
  catalog: Catalog,
  seed: readonly Command[],
): Promise<Editor> {
  let entries = await fetchLog(remote);
  if (entries === undefined) {
    const started = await start(remote, sceneAction(catalog, seed));
    if (started.kind === "rejected") {
      throw new Error(started.violations.map((v) => v.message).join("; "));
    }
    entries = (await fetchLog(remote)) ?? [];
  }
  return follow(remote.actor, entries, remote.modules);
}

/**
 * The session with whatever of `entries` it has not seen yet. Entries can arrive twice,
 * in the answer to a write and as an event, so those it already has are skipped. A gap
 * (entries that do not follow its log) leaves it unchanged; the caller reloads.
 */
export function catchUp(
  session: Session,
  entries: readonly LogEntry[],
): Session | undefined {
  const have = session.editor.log.length;
  const fresh = entries.filter((e) => e.seq > have);
  if (fresh.length === 0) return session;
  const editor = session.editor.fork();
  return editor.follow(fresh).ok ? { ...session, editor } : undefined;
}

/** What a user action becomes: commands for the current session, or the core's refusal. */
export type Intent = (
  session: Session,
) => AttachResult | ActionResult | RemoveResult;

export type Performed =
  | {
      ok: true;
      session: Session;
      result: Extract<ReturnType<Intent>, { ok: true }>;
      /** True when others wrote first and the action was worked out again. */
      redone: boolean;
    }
  | { ok: false; violations: readonly Violation[]; session: Session };

/**
 * Carries out a user action on the shared model: works out its commands from the newest
 * session, sends them as one labelled action, and follows the entries the server
 * accepted. If others wrote first, it takes in what they wrote and works the action out
 * once more from there (decided with the owner, 11 Dec 2026); a second refusal is
 * reported, as is anything the core rejects.
 */
export async function perform(
  remote: Remote,
  latest: () => Session,
  intent: Intent,
): Promise<Performed> {
  // After a stale write, the session caught up with what others wrote. Events may have
  // brought the caller's session as far or further; whichever has seen more is newest.
  let caughtUp: Session | undefined;
  const newest = () => {
    const current = latest();
    return caughtUp && caughtUp.editor.log.length > current.editor.log.length
      ? caughtUp
      : current;
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const session = newest();
    const result = intent(session);
    if (!result.ok) {
      return { ok: false, violations: result.violations, session };
    }
    const sent = await send(remote, session.editor.log.length, {
      label: result.step.label,
      commands: result.step.commands,
    });
    if (sent.kind === "rejected") {
      return { ok: false, violations: sent.violations, session: newest() };
    }
    const next = catchUp(newest(), sent.entries);
    if (next === undefined) {
      return {
        ok: false,
        violations: failure("Lost track of the model; reload it to carry on"),
        session: newest(),
      };
    }
    if (sent.kind === "accepted") {
      return { ok: true, session: next, result, redone: attempt > 0 };
    }
    // Stale: the next attempt starts from the caught-up session.
    caughtUp = next;
  }
  return {
    ok: false,
    violations: failure("Others kept changing the model; try again"),
    session: newest(),
  };
}

/**
 * Undo or redo on the shared model: the last action on it, whoever did it. Not retried
 * when others wrote first, since it would then take back something the user has not
 * seen; the session catches up and the user can press again.
 */
export async function travel(
  remote: Remote,
  session: Session,
  history: "undo" | "redo",
): Promise<
  | { ok: true; session: Session }
  | { ok: false; violations: readonly Violation[]; session: Session }
> {
  const sent = await send(remote, session.editor.log.length, { history });
  if (sent.kind === "rejected") {
    return { ok: false, violations: sent.violations, session };
  }
  const next = catchUp(session, sent.entries) ?? session;
  if (sent.kind === "stale") {
    return {
      ok: false,
      violations: failure(
        `The model changed meanwhile; ${history} again to ${history} ${next.editor.history[history] ?? "the newest action"}`,
      ),
      session: next,
    };
  }
  return { ok: true, session: next };
}
