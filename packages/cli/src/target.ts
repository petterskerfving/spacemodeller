// Where a model lives: a local model file, or a model on the server. Each action of the
// CLI is worked out in an authoring session on the model, then kept: appended to the file,
// or sent to the server as one labelled action (see the spec, "CLI against the server").

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  type ActionResult,
  type AttachResult,
  addCatalogs,
  formRows,
  missingFrom,
  type RemoveResult,
  rowlessRuns,
  type Session,
  type Step,
  standRows,
  startSession,
  unstoodRows,
} from "@space-model/authoring";
import {
  fetchLog,
  follow,
  MODEL_NAME,
  perform,
  type Remote,
  ServerError,
  start,
  travel,
} from "@space-model/client";
import {
  type Catalog,
  type Command,
  type Editor,
  type Model,
  ulid,
  type Violation,
} from "@space-model/core";
import { createProducts, type Products } from "@space-model/products";
import {
  arrangeSlotGroups,
  domainModules,
  markWindowGroups,
  unarrangedSlotGroups,
  unmarkedWindowGroups,
} from "@space-model/products/modules";
import { CliError } from "./errors.js";
import {
  byName,
  formatModelFile,
  type KnownCatalogs,
  lookupCatalog,
  type ModelFile,
  parseModelFile,
  replay,
} from "./model-file.js";

/** Who the CLI's commands are logged as. */
export const ACTOR = "cli";

/** The application the server logs the CLI's actions as sent from. */
export const APPLICATION = "cli";

/** What an action becomes, worked out on the newest session of the model. */
export type Intent = (
  session: Session,
) => AttachResult | ActionResult | RemoveResult;

export type Done =
  | {
      ok: true;
      step: Step;
      /** The model after the action. */
      editor: Editor;
      /** True when others changed the model first and the action was worked out again. */
      redone: boolean;
    }
  | {
      ok: false;
      violations: readonly Violation[];
      /** True when steps were kept before the action was refused, such as adding catalogs. */
      wrote?: boolean;
    };

/** What an action asks of the target besides itself. */
export interface PerformOptions {
  /** Catalogs the action installs itself, by name, so they are not added before it. */
  readonly installs?: readonly string[];
}

export interface Target {
  /** For messages, such as `unit.json` or `demo on http://localhost:8787`. */
  readonly where: string;
  /** The model's log keeps actions and their labels; undo and redo need them. */
  readonly server: boolean;
  /** Starts a new model with `catalogs` installed. */
  create(catalogs: readonly string[]): Promise<void>;
  /** The model as it is now. */
  load(): Promise<Editor>;
  /** Works out an action on the model and keeps it, all or nothing. */
  perform(intent: Intent, options?: PerformOptions): Promise<Done>;
  /**
   * The catalog on offer, missing from `model`, that has the type or template `item`
   * (an id or a label), if there is one; the next action that writes adds it.
   */
  offering(model: Model, item: string): Promise<string | undefined>;
  /** Takes back or does again the last action on the model, whoever made it. */
  travel(history: "undo" | "redo"): Promise<Done>;
}

/**
 * The session an action is worked out in. Its catalog only names the scene, which the
 * model already has, so it is a placeholder.
 */
function sessionOn(editor: Editor, name: string, newIds: boolean): Session {
  const catalog: Catalog = { name, connectorKinds: {}, types: [] };
  return startSession(catalog, [], {
    actor: ACTOR,
    editor,
    ...(newIds ? { newId: () => ulid(Date.now(), randomBytes) } : {}),
  });
}

const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

function read(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new CliError(`cannot read ${path}: ${(error as Error).message}`);
  }
}

/**
 * A local model file: the commands that built the model, replayed to load it. New
 * entities get readable ids (`shelf-2`). Undo and redo are refused, since the file keeps
 * commands, not the log's actions.
 */
export function fileTarget(path: string): Target {
  const loadFile = (): { file: ModelFile; editor: Editor } => {
    const file = parseModelFile(read(path), path);
    return { file, editor: replay(file, path) };
  };
  return {
    where: path,
    server: false,
    async create(catalogs) {
      if (existsSync(path)) throw new CliError(`${path} already exists`);
      for (const name of catalogs) lookupCatalog(name);
      writeFileSync(
        path,
        formatModelFile({ version: 1, catalogs: [...catalogs], commands: [] }),
      );
    },
    async load() {
      return loadFile().editor;
    },
    async perform(intent) {
      const { file, editor } = loadFile();
      const result = intent(sessionOn(editor, path, false));
      if (!result.ok) return result;
      const updated = {
        ...file,
        commands: [...file.commands, ...result.step.commands],
      };
      writeFileSync(path, formatModelFile(updated));
      return {
        ok: true,
        step: result.step,
        editor: result.session.editor,
        redone: false,
      };
    },
    async offering() {
      return undefined;
    },
    async travel(history) {
      throw new CliError(
        `${history} needs a model on the server; a local model file keeps commands, not actions`,
        2,
      );
    },
  };
}

function unreachable(remote: Remote, error: unknown): CliError {
  return new CliError(
    `cannot reach the server at ${remote.server}: ${(error as Error).message}`,
  );
}

/** The products SDK over the catalogs a server publishes under /products/. */
export function serverProducts(server: string): Products {
  const base = server.endsWith("/") ? server : `${server}/`;
  return createProducts({ url: new URL("products/", base).href });
}

/**
 * A model on the server: followed from its log, with each action sent as one labelled
 * batch built on it. New entities get ULIDs and labels, as from the web view. Its
 * catalogs are the ones the server offers, read through the products SDK; before an
 * action, the model gets those it lacks, as when the web view opens it (see "CLI against
 * the server" in the spec).
 */
export function serverTarget(
  server: string,
  model: string,
  options: {
    /** Where its catalogs come from; by default the server's /products/. */
    products?: Products;
    /** Told what was done to the model before an action, or could not be, as it happens. */
    note?: (text: string) => void;
  } = {},
): Target {
  const note = options.note ?? (() => {});
  if (!MODEL_NAME.test(model)) {
    throw new CliError(
      `${model}: a model on the server is named with a-z, 0-9 and - (up to 64)`,
      2,
    );
  }
  const remote: Remote = {
    server,
    model,
    actor: ACTOR,
    application: APPLICATION,
    modules: domainModules,
  };
  const where = `${model} on ${server}`;
  let offered: Promise<KnownCatalogs> | undefined;
  /**
   * The catalogs the server offers, read once. The SDK is set up only when they are
   * needed, so an address it cannot use is told as any other failure to read them.
   */
  const catalogs = (): Promise<KnownCatalogs> => {
    offered ??= (async () =>
      byName(
        await (options.products ?? serverProducts(server)).catalogs(),
      ))().catch((error: unknown) => {
      throw new CliError(
        `cannot read the catalogs on ${server}: ${(error as Error).message}`,
      );
    });
    return offered;
  };
  /**
   * `session` with what opening a model in any client brings: the catalogs on offer it
   * lacks, then the mark on window groups made before it, each as its own step. Another
   * client may have done either first; a refusal for any other reason is told, and the
   * action goes on, as it does in the web view. So it does where the catalogs cannot be
   * read, as from a server that publishes none. Catalogs in `installs` are left out, as
   * the action installs them itself.
   */
  const prepare = async (
    start: Session,
    installs: readonly string[],
  ): Promise<{ session: Session; wrote: boolean }> => {
    let session = start;
    let wrote = false;
    let offer: Catalog[] = [];
    try {
      offer = Object.values(await catalogs()).filter(
        (c) => !installs.includes(c.name),
      );
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      note(error.message);
    }
    const steps: [
      needed: (s: Session) => boolean,
      intent: Intent,
      already: string,
      what: string,
    ][] = [
      [
        (s) => offer.some((c) => missingFrom(s.editor.model, c)),
        (s) => addCatalogs(s, offer),
        "nothing-missing",
        "add the catalogs this model lacks",
      ],
      [
        (s) => unmarkedWindowGroups(s.editor.model).length > 0,
        (s) => markWindowGroups(s),
        "nothing-to-mark",
        "mark its window groups to be selected first",
      ],
      [
        (s) => unarrangedSlotGroups(s.editor.model).length > 0,
        (s) => arrangeSlotGroups(s),
        "nothing-to-arrange",
        "arrange the chairs and benches of its dining sets round their tables",
      ],
      [
        (s) => rowlessRuns(s.editor.model).length > 0,
        (s) => formRows(s),
        "nothing-to-row",
        "make rows of the parts lined up side by side",
      ],
      [
        (s) => unstoodRows(s.editor.model).length > 0,
        (s) => standRows(s),
        "nothing-to-stand",
        "stand every part of a row on its wall",
      ],
    ];
    for (const [needed, intent, already, what] of steps) {
      if (!needed(session)) continue;
      const done = await perform(remote, () => session, intent);
      session = done.session;
      if (done.ok) {
        note(done.result.step.label);
        wrote = true;
        continue;
      }
      const refusal = done.violations.find((v) => v.code !== already);
      if (refusal) note(`could not ${what}: ${refusal.message}`);
    }
    return { session, wrote };
  };
  const load = async (): Promise<Editor> => {
    let entries: Awaited<ReturnType<typeof fetchLog>>;
    try {
      entries = await fetchLog(remote);
    } catch (error) {
      if (error instanceof ServerError) {
        throw new CliError(
          `${where}: the server answered ${error.status}: ${error.message}`,
        );
      }
      throw unreachable(remote, error);
    }
    if (entries === undefined) throw new CliError(`no model ${where}`);
    try {
      return follow(ACTOR, entries, domainModules);
    } catch (error) {
      throw new CliError(`${where}: ${(error as Error).message}`);
    }
  };
  return {
    where,
    server: true,
    async create(names) {
      if (names.length === 0) {
        throw new CliError(
          "a model on the server starts with its catalogs; give --catalog",
          2,
        );
      }
      const known = await catalogs();
      const commands: Command[] = names.map((name) => ({
        type: "InstallCatalog",
        catalog: lookupCatalog(name, known),
      }));
      const sent = await start(remote, { label: "Set the scene", commands });
      if (sent.kind === "stale") throw new CliError(`${where} already exists`);
      if (sent.kind === "rejected") throw failed(sent.violations, where);
    },
    load,
    async perform(intent, options = {}) {
      const { session, wrote } = await prepare(
        sessionOn(await load(), model, true),
        options.installs ?? [],
      );
      const done = await perform(remote, () => session, intent);
      if (!done.ok) return { ok: false, violations: done.violations, wrote };
      return {
        ok: true,
        step: done.result.step,
        editor: done.session.editor,
        redone: done.redone,
      };
    },
    async offering(current, item) {
      let offer: Catalog[];
      try {
        offer = Object.values(await catalogs());
      } catch {
        return undefined;
      }
      const wanted = item.toLowerCase();
      const named = (t: { id: string; label?: string }) =>
        t.id === item || t.label?.toLowerCase() === wanted;
      return offer.find((c) => {
        const missing = missingFrom(current, c);
        return (
          missing !== undefined &&
          (missing.types.some(named) || (missing.templates ?? []).some(named))
        );
      })?.name;
    },
    async travel(history) {
      const editor = await load();
      const done = await travel(
        remote,
        sessionOn(editor, model, true),
        history,
      );
      if (!done.ok) return { ok: false, violations: done.violations };
      const last = done.session.editor.log.at(-1);
      return {
        ok: true,
        step: {
          seq: 0,
          label: last?.label ?? history,
          entity: "",
          created: [],
          commands: [],
        },
        editor: done.session.editor,
        redone: false,
      };
    },
  };
}

/**
 * Violations as an error that says the action was not kept: nothing at all, or, when
 * steps were kept before it (`wrote`), only those.
 */
export function failed(
  violations: readonly Violation[],
  where: string,
  what?: string,
  wrote = false,
): CliError {
  const lines = violations.map(
    (v) => `${what === undefined ? "" : `${what}: `}${v.code}: ${v.message}`,
  );
  const kept = wrote
    ? `The action was not written to ${where}; only the steps noted above were.`
    : `Nothing was written to ${where}.`;
  return new CliError(`${lines.join("\n")}\n${kept}`);
}
