import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { moveOn, supportingParts } from "@space-model/authoring";
import {
  billOfMaterials,
  type Command,
  type ConnectorRef,
  type Editor,
  type Model,
  ParseError,
  parseCommand,
  renderText,
  worldTransform,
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
  move <model> <entity> --to x,y,z [--yaw r]
                                      Move an entity and what is in it (relative to its
                                      parent, if any); pins are plugged in where they land
  disconnect <model> <a> <b>          Remove the mate between two connectors,
                                      each written entity/connector[@column,row]
  delete <model> <entity>             Delete an entity and the parts that support it

A model is a JSON file of catalog names and commands. Nothing is written if any
command of an action or an apply is rejected.`;

interface Args {
  positional: string[];
  output: string | undefined;
  catalogs: string[];
  to: string | undefined;
  yaw: string | undefined;
  help: boolean;
}

function parseArgs(args: string[]): Args {
  const parsed: Args = {
    positional: [],
    output: undefined,
    catalogs: [],
    to: undefined,
    yaw: undefined,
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
    else if (arg === "--to") parsed.to = value();
    else if (arg === "--yaw") parsed.yaw = value();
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

/**
 * Sends commands through the model's pipeline and appends them to the file, or writes
 * nothing and reports every violation if any is rejected. Returns the new command count.
 */
function commit(
  path: string,
  file: ModelFile,
  editor: Editor,
  commands: readonly Command[],
  source: string,
): number {
  const problems: string[] = [];
  commands.forEach((command, i) => {
    const result = editor.dispatch(command);
    if (!result.ok) {
      for (const v of result.violations) {
        problems.push(
          `${source}: command #${i + 1} (${describeCommand(command)}): ${v.code}: ${v.message}`,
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
  return updated.commands.length;
}

function apply(args: Args, io: Io): void {
  expectArgs(args.positional.slice(1), 2, 2, "apply <model> <commands>");
  const [, path, commandsPath] = args.positional as [string, string, string];
  const { file, editor } = load(path);
  const commands = readCommands(commandsPath);
  const total = commit(path, file, editor, commands, commandsPath);
  io.out(`Applied ${commands.length} commands to ${path} (${total} in total).`);
}

function number(text: string, what: string): number {
  const value = Number(text);
  if (text.trim() === "" || !Number.isFinite(value)) {
    throw new CliError(`${what}: expected a number, got ${text}`, 2);
  }
  return value;
}

/** `entity/connector` or `entity/connector@column,row`. */
function connectorRef(text: string): ConnectorRef {
  const match = /^([^/@]+)\/([^/@]+)(?:@(-?\d+),(-?\d+))?$/.exec(text);
  if (!match) {
    throw new CliError(
      `${text}: expected entity/connector or entity/connector@column,row`,
      2,
    );
  }
  const [, entity, connector, column, row] = match as unknown as [
    string,
    string,
    string,
    string | undefined,
    string | undefined,
  ];
  return column === undefined || row === undefined
    ? { entity, connector }
    : { entity, connector, at: [Number(column), Number(row)] };
}

/**
 * The yaw an entity has now, in the frame `--to` is given in: relative to its parent if it
 * has one, otherwise in the world, where a part held by mates faces whichever way they
 * turn it. 0 for an entity that is not placed.
 */
function currentYaw(model: Model, entity: string): number {
  const components = model.entities.get(entity)?.components;
  if (components?.parent !== undefined) return components.transform?.yaw ?? 0;
  try {
    return worldTransform(model, entity).yaw;
  } catch {
    return 0;
  }
}

function move(args: Args, io: Io): void {
  const usage = "move <model> <entity> --to x,y,z [--yaw r]";
  expectArgs(args.positional.slice(1), 2, 2, usage);
  if (args.to === undefined)
    throw new CliError(`usage: space-model ${usage}`, 2);
  const [, path, entity] = args.positional as [string, string, string];
  const parts = args.to.split(",");
  if (parts.length !== 3) {
    throw new CliError(`--to: expected x,y,z, got ${args.to}`, 2);
  }
  const position = parts.map((p) => number(p, "--to")) as [
    number,
    number,
    number,
  ];
  const { file, editor } = load(path);
  const yaw =
    args.yaw === undefined
      ? currentYaw(editor.model, entity)
      : number(args.yaw, "--yaw");
  // The authoring move: what moves is taken off what stays, and pins are plugged in
  // where they land. It is worked out on a scratch copy, then committed.
  const scratch = load(path).editor;
  const moved = moveOn(
    scratch,
    entity,
    yaw === 0 ? { position } : { position, yaw },
  );
  if (!moved.ok) {
    throw new CliError(
      `${moved.violations.map((v) => `move ${entity}: ${v.code}: ${v.message}`).join("\n")}\nNothing was written to ${path}.`,
    );
  }
  commit(path, file, editor, moved.commands, "move");
  io.out(`Moved ${entity} to [${position.join(", ")}] in ${path}.`);
}

function disconnect(args: Args, io: Io): void {
  expectArgs(args.positional.slice(1), 3, 3, "disconnect <model> <a> <b>");
  const [, path, a, b] = args.positional as [string, string, string, string];
  const command: Command = {
    type: "Disconnect",
    from: connectorRef(a),
    to: connectorRef(b),
  };
  const { file, editor } = load(path);
  commit(path, file, editor, [command], "disconnect");
  io.out(`Disconnected ${a} from ${b} in ${path}.`);
}

function remove(args: Args, io: Io): void {
  expectArgs(args.positional.slice(1), 2, 2, "delete <model> <entity>");
  const [, path, entity] = args.positional as [string, string, string];
  const { file, editor } = load(path);
  if (!editor.model.entities.has(entity)) {
    throw new CliError(`${path}: no entity ${entity}`);
  }
  // As in the web view, the parts that support it go with it.
  const supports = supportingParts(editor.model, entity);
  const commands: Command[] = [entity, ...supports].map((e) => ({
    type: "DeleteEntity",
    entity: e,
  }));
  commit(path, file, editor, commands, "delete");
  io.out(
    `Deleted ${entity}${supports.length > 0 ? ` and ${supports.join(", ")}` : ""} from ${path}.`,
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
    if (
      command !== "move" &&
      (args.to !== undefined || args.yaw !== undefined)
    ) {
      throw new CliError("--to and --yaw are options of move only", 2);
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
      case "move":
        move(args, io);
        break;
      case "disconnect":
        disconnect(args, io);
        break;
      case "delete":
        remove(args, io);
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
