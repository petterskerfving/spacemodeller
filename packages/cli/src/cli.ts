import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  billOfMaterials,
  type Command,
  type Editor,
  ParseError,
  parseCommand,
  renderText,
} from "@space-model/core";
import { describeCommand } from "./describe.js";
import { CliError } from "./errors.js";
import {
  formatModelFile,
  lookupCatalog,
  type ModelFile,
  parseModelFile,
  replay,
} from "./model-file.js";

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

const USAGE = `Usage: space-model <command> [options]

Commands:
  new <model> [--catalog <name>]...   Create an empty model file
  apply <model> <commands>            Add the commands in a JSON file to a model
  get <model> [entity] [-o text|bom]  Describe a model, or one entity and what is in it
  history <model>                     List the commands applied, in order

A model is a JSON file of catalog names and commands. Nothing is written if any
command in an apply is rejected.`;

interface Args {
  positional: string[];
  output: string | undefined;
  catalogs: string[];
  help: boolean;
}

function parseArgs(args: string[]): Args {
  const parsed: Args = {
    positional: [],
    output: undefined,
    catalogs: [],
    help: false,
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    const value = () => {
      const next = args[++i];
      if (next === undefined) throw new CliError(`${arg} needs a value`, 2);
      return next;
    };
    if (arg === "-h" || arg === "--help") parsed.help = true;
    else if (arg === "-o" || arg === "--output") parsed.output = value();
    else if (arg === "--catalog") parsed.catalogs.push(value());
    else if (arg.startsWith("-"))
      throw new CliError(`unknown option ${arg}`, 2);
    else parsed.positional.push(arg);
  }
  return parsed;
}

function read(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new CliError(`cannot read ${path}: ${(error as Error).message}`);
  }
}

function load(path: string): { file: ModelFile; editor: Editor } {
  const file = parseModelFile(read(path), path);
  return { file, editor: replay(file, path) };
}

function expectArgs(
  positional: string[],
  min: number,
  max: number,
  usage: string,
): void {
  if (positional.length < min || positional.length > max) {
    throw new CliError(`usage: space-model ${usage}`, 2);
  }
}

/** The commands in a file: a list, or an object with a `commands` list. */
function readCommands(path: string): Command[] {
  let data: unknown;
  try {
    data = JSON.parse(read(path));
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(`${path}: not valid JSON (${(error as Error).message})`);
  }
  const list = Array.isArray(data)
    ? data
    : (data as { commands?: unknown } | null)?.commands;
  if (!Array.isArray(list))
    throw new CliError(`${path}: expected a list of commands`);
  try {
    return list.map((c, i) => parseCommand(c, `commands[${i}]`));
  } catch (error) {
    if (error instanceof ParseError)
      throw new CliError(`${path}: ${error.message}`);
    throw error;
  }
}

function newModel(args: Args, io: Io): void {
  expectArgs(
    args.positional.slice(1),
    1,
    1,
    "new <model> [--catalog <name>]...",
  );
  const path = args.positional[1] as string;
  if (existsSync(path)) throw new CliError(`${path} already exists`);
  for (const name of args.catalogs) lookupCatalog(name);
  writeFileSync(
    path,
    formatModelFile({ version: 1, catalogs: args.catalogs, commands: [] }),
  );
  io.out(`Created ${path}`);
}

function apply(args: Args, io: Io): void {
  expectArgs(args.positional.slice(1), 2, 2, "apply <model> <commands>");
  const [, path, commandsPath] = args.positional as [string, string, string];
  const { file, editor } = load(path);
  const commands = readCommands(commandsPath);

  const problems: string[] = [];
  commands.forEach((command, i) => {
    const result = editor.dispatch(command);
    if (!result.ok) {
      for (const v of result.violations) {
        problems.push(
          `${commandsPath}: command #${i + 1} (${describeCommand(command)}): ${v.code}: ${v.message}`,
        );
      }
    }
  });
  if (problems.length > 0) {
    // A rejected command leaves the model unchanged, so the rest are judged against it.
    throw new CliError(
      `${problems.join("\n")}\nNothing was written to ${path}.`,
    );
  }

  const updated = { ...file, commands: [...file.commands, ...commands] };
  writeFileSync(path, formatModelFile(updated));
  io.out(
    `Applied ${commands.length} commands to ${path} (${updated.commands.length} in total).`,
  );
}

function get(args: Args, io: Io): void {
  expectArgs(
    args.positional.slice(1),
    1,
    2,
    "get <model> [entity] [-o text|bom]",
  );
  const [, path, entity] = args.positional as [
    string,
    string,
    string | undefined,
  ];
  const format = args.output ?? "text";
  if (format !== "text" && format !== "bom") {
    throw new CliError(`unknown output format ${format} (use text or bom)`, 2);
  }
  const { editor } = load(path);
  const model = editor.model;
  if (entity !== undefined && !model.entities.has(entity)) {
    throw new CliError(`${path}: no entity ${entity}`);
  }

  if (format === "bom") {
    const lines = billOfMaterials(
      model,
      entity === undefined ? {} : { root: entity },
    );
    io.out(
      lines.length === 0
        ? "(no parts)"
        : lines.map((l) => `${l.count} × ${l.type}`).join("\n"),
    );
    return;
  }

  // Without an entity, describe everything that is not inside a group.
  const inGroup = new Set(
    [...model.entities.values()].flatMap((e) => e.components.members ?? []),
  );
  const roots =
    entity === undefined
      ? [...model.entities.keys()].filter((id) => !inGroup.has(id))
      : [entity];
  io.out(
    roots.length === 0
      ? "(empty model)"
      : roots.map((root) => renderText(model, { root })).join("\n\n"),
  );
}

function history(args: Args, io: Io): void {
  expectArgs(args.positional.slice(1), 1, 1, "history <model>");
  const { editor } = load(args.positional[1] as string);
  const width = String(editor.log.length).length;
  for (const entry of editor.log) {
    io.out(
      `${String(entry.seq).padStart(width)}  ${describeCommand(entry.command)}`,
    );
  }
}

/** Runs the CLI. Returns the exit code: 0 on success, 1 on a failed operation, 2 on misuse. */
export function run(argv: string[], io: Io): number {
  try {
    const args = parseArgs(argv);
    const command = args.positional[0];
    if (args.help || command === undefined) {
      io.out(USAGE);
      return args.help ? 0 : 2;
    }
    switch (command) {
      case "new":
        newModel(args, io);
        break;
      case "apply":
        apply(args, io);
        break;
      case "get":
        get(args, io);
        break;
      case "history":
        history(args, io);
        break;
      default:
        throw new CliError(`unknown command ${command}\n\n${USAGE}`, 2);
    }
    return 0;
  } catch (error) {
    if (error instanceof CliError) {
      io.err(`error: ${error.message}`);
      return error.exitCode;
    }
    throw error;
  }
}
