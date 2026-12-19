import {
  type Catalog,
  type Command,
  createEditor,
  type Editor,
  ParseError,
  parseCommand,
} from "@space-model/core";
import { createProducts, type LoadedCatalog } from "@space-model/products";
import { domainModules } from "@space-model/products/modules";
import { publish } from "@space-model/products/publish";
import { describeCommand } from "./describe.js";
import { CliError } from "./errors.js";

/** Catalogs by name. */
export type KnownCatalogs = Readonly<Record<string, Catalog>>;

/** The catalogs `loaded` through the products SDK, by name. */
export function byName(loaded: readonly LoadedCatalog[]): KnownCatalogs {
  return Object.fromEntries(loaded.map((l) => [l.catalog.name, l.catalog]));
}

/**
 * The catalogs on offer to a local model file, by name, from the products SDK set up
 * with the published files made in-process; the CLI never imports a domain package. A
 * model on the server takes the server's instead (see `serverTarget`).
 */
const localCatalogs: KnownCatalogs = byName(
  await createProducts({ files: publish() }).catalogs(),
);

/**
 * A model on disk: the catalogs it uses, by name, and the commands that built it, in
 * order. Replaying them through the core gives the model back.
 */
export interface ModelFile {
  version: 1;
  catalogs: string[];
  commands: Command[];
}

export function parseModelFile(text: string, source: string): ModelFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new CliError(
      `${source}: not valid JSON (${(error as Error).message})`,
    );
  }
  try {
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      throw new ParseError("expected an object");
    }
    const rec = data as Record<string, unknown>;
    for (const key of Object.keys(rec)) {
      if (!["version", "catalogs", "commands"].includes(key)) {
        throw new ParseError(`unknown field ${key}`);
      }
    }
    if (rec.version !== 1) throw new ParseError("version: expected 1");
    const names = rec.catalogs;
    if (!Array.isArray(names) || !names.every((n) => typeof n === "string")) {
      throw new ParseError("catalogs: expected a list of catalog names");
    }
    if (!Array.isArray(rec.commands))
      throw new ParseError("commands: expected a list");
    return {
      version: 1,
      catalogs: names as string[],
      commands: rec.commands.map((c, i) => parseCommand(c, `commands[${i}]`)),
    };
  } catch (error) {
    if (error instanceof ParseError)
      throw new CliError(`${source}: ${error.message}`);
    throw error;
  }
}

/** One command per line, so that a model file diffs well. */
export function formatModelFile(file: ModelFile): string {
  const commands = file.commands
    .map((c) => `    ${JSON.stringify(c)}`)
    .join(",\n");
  return [
    "{",
    `  "version": 1,`,
    `  "catalogs": ${JSON.stringify(file.catalogs)},`,
    `  "commands": [${commands === "" ? "]" : `\n${commands}\n  ]`}`,
    "}",
    "",
  ].join("\n");
}

/** The catalog named `name` among `known`, by default those on offer to a local file. */
export function lookupCatalog(
  name: string,
  known: KnownCatalogs = localCatalogs,
): Catalog {
  const catalog = known[name];
  if (!catalog) {
    throw new CliError(
      `unknown catalog ${name} (known: ${Object.keys(known).join(", ")})`,
    );
  }
  return catalog;
}

/** Rebuilds the model by installing the catalogs and replaying the commands. */
export function replay(file: ModelFile, source: string): Editor {
  const editor = createEditor({ actor: "cli", modules: domainModules });
  for (const name of file.catalogs) {
    const result = editor.install(lookupCatalog(name));
    if (!result.ok) {
      const why = result.violations
        .map((v) => `${v.code}: ${v.message}`)
        .join("; ");
      throw new CliError(
        `${source}: catalog ${name} cannot be installed: ${why}`,
      );
    }
  }
  file.commands.forEach((command, i) => {
    const result = editor.dispatch(command);
    if (!result.ok) {
      const why = result.violations
        .map((v) => `${v.code}: ${v.message}`)
        .join("; ");
      throw new CliError(
        `${source}: command #${i + 1} (${describeCommand(command)}) is rejected: ${why}`,
      );
    }
  });
  return editor;
}
