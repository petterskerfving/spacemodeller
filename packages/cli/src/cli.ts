import { readFileSync } from "node:fs";
import {
  type ActionResult,
  addOptions,
  attach as attachPart,
  type Frame,
  type PlaceOption,
  pickOption,
  place as placeItem,
  placement,
  remove as removeEntity,
  type Session,
  startSession,
  transform,
  worldOf,
} from "@space-model/authoring";
import {
  createModels,
  MODEL_NAME,
  type ModelSummary,
  ModelsError,
} from "@space-model/client";
import {
  billOfMaterials,
  type Command,
  createEditor,
  type Editor,
  type LogEntry,
  type Model,
  ParseError,
  parseCommand,
  renderText,
  type TypeRef,
  type Vec3,
  worldTransform,
} from "@space-model/core";
import {
  addSpace,
  addWall,
  connectDoors,
  describeSpace,
  describeStorey,
  domainModules,
  doorMatchOf,
  joinPlanes,
  leaveStorey,
  leaveWindowGroup,
  moveOpening,
  openingOf,
  spacesIn,
  storeysIn,
} from "@space-model/products/modules";
import { describeCommand } from "./describe.js";
import {
  parseConnector,
  resolveConnector,
  resolveEntity,
  resolveItem,
  resolveType,
} from "./entities.js";
import { CliError } from "./errors.js";
import {
  type Done,
  failed,
  fileTarget,
  serverTarget,
  type Target,
} from "./target.js";

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

/** Environment the CLI reads: `SM_SERVER`, the server to use when no --server is given. */
export type Env = Readonly<Record<string, string | undefined>>;

const USAGE = `Usage: space-model <command> [options]

Commands:
  new <model> [--catalog <name>]...   Create an empty model
  apply <model> <commands>            Add the commands in a JSON file to a model
  get <model> [entity] [-o text|bom]  Describe a model, or one entity and what is in it
  history <model>                     List the commands applied, in order
  attach <model> <type> <target>      Add a part of a type at a connector, written
                                      entity/connector[@column,row], with the parts
                                      that support it (such as a shelf's pins)
  place <model> <item> --at x,y,z [--yaw r]
                                      Add a part of a type, or a set of a template, asked
                                      to go at a point in the world, facing --yaw; it
                                      lands at the nearest place where what it needs mates
  add <model> <item> [--all]          List the places an item (a type or a template, by its
                                      id or label) could be added, numbered, best first, as
                                      its domain chooses the first; with --all every legal
                                      place, each with why it ranks where it does
  pick <model> <item> <n> [--seen v] [--all]
                                      Add the item at option n of that list (with --all,
                                      of the full one), worked out again; with --seen, the
                                      model's version the list was made at, refused if
                                      option n is no longer the same
  move <model> <entity> (--to x,y,z | --by dx,dy,dz) [--yaw r] [--with a,b]
                                      Move an entity and what is in it to a point (relative
                                      to its parent, if any) or by a distance, turned to
                                      --yaw as it goes, with others as one selection; it
                                      lands at the nearest place where what it needs mates
  disconnect <model> <a> <b>          Remove the mate between two connectors,
                                      each written entity/connector[@column,row]
  delete <model> <entity>             Delete an entity and the parts that support it
  space <model> <id> [--at x,y,z] [--yaw r]
                                      Add a space (a room) with a level floor at its origin
  wall <model> <space> <id> --through x,z --facing x,z [--meets <wall> [--concave]]
                                      Add a vertical wall through a point of the space's
                                      floor, facing into the space, meeting another wall
                                      at a corner (convex unless --concave)
  join <model> <a> <b> [--concave]    Join two planes of a space where they meet, at a
                                      convex corner unless --concave
  opening move <model> <id> [--along x | --by d] [--sill y]
                                      Move a door or window along its wall, to x or by
                                      d, or a window up or down (a grouped window then
                                      leaves its group); with a window group's id
                                      (<space>-windows), slide each of its windows by d
                                      along its own wall, and move them all up or down
  opening leave <model> <id>          Take a window out of its room's window group
  connect <model> <door-a> <door-b> [--depth d]
                                      Connect two rooms through a door in each: the
                                      second room moves so its door faces the first, d
                                      apart (0.1 m unless said), or the first room if
                                      the second shares a door already; both go into a
                                      storey, and the doors are matched as one; delete
                                      the match (<door-a>~<door-b>) to take it apart
  connect leave <model> <room>        Take a room out of its storey, where it stands,
                                      its door matches taken apart
  undo <model>                        Take back the last action on the model (server only)
  redo <model>                        Do again the last action taken back (server only)
  models                              List the models on the server (server only)
  delete-model <model>                Delete a model from the server; its log is kept
                                      aside there and can be put back (server only)

Options:
  --server <url>   Work on a model on this server, by name; SM_SERVER sets a default.
                   Without it, <model> is a local model file.

An entity is named by its id or its label. A model file is a JSON file of catalog names
and commands. Nothing is written if any command of an action or an apply is rejected.`;

interface Args {
  positional: string[];
  output: string | undefined;
  catalogs: string[];
  to: string | undefined;
  yaw: string | undefined;
  at: string | undefined;
  through: string | undefined;
  facing: string | undefined;
  meets: string | undefined;
  concave: boolean;
  along: string | undefined;
  by: string | undefined;
  with: string | undefined;
  sill: string | undefined;
  depth: string | undefined;
  server: string | undefined;
  seen: string | undefined;
  all: boolean;
  help: boolean;
}

function parseArgs(args: string[]): Args {
  const parsed: Args = {
    positional: [],
    output: undefined,
    catalogs: [],
    to: undefined,
    yaw: undefined,
    at: undefined,
    through: undefined,
    facing: undefined,
    meets: undefined,
    concave: false,
    along: undefined,
    by: undefined,
    with: undefined,
    sill: undefined,
    depth: undefined,
    server: undefined,
    seen: undefined,
    all: false,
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
    else if (arg === "--at") parsed.at = value();
    else if (arg === "--through") parsed.through = value();
    else if (arg === "--facing") parsed.facing = value();
    else if (arg === "--meets") parsed.meets = value();
    else if (arg === "--concave") parsed.concave = true;
    else if (arg === "--along") parsed.along = value();
    else if (arg === "--by") parsed.by = value();
    else if (arg === "--with") parsed.with = value();
    else if (arg === "--sill") parsed.sill = value();
    else if (arg === "--depth") parsed.depth = value();
    else if (arg === "--server") parsed.server = value();
    else if (arg === "--seen") parsed.seen = value();
    else if (arg === "--all") parsed.all = true;
    else if (arg.startsWith("-"))
      throw new CliError(`unknown option ${arg}`, 2);
    else parsed.positional.push(arg);
  }
  return parsed;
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

/** The model named on the command line: a model on the server, or a local file. */
function targetOf(args: Args, env: Env, io: Io): Target {
  const name = args.positional[1] as string;
  const server = args.server ?? env.SM_SERVER;
  return server === undefined || server === ""
    ? fileTarget(name)
    : serverTarget(server, name, { note: (text) => io.err(`note: ${text}`) });
}

/** The commands in a file: a list, or an object with a `commands` list. */
function readCommands(path: string): Command[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new CliError(`cannot read ${path}: ${(error as Error).message}`);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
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

/** Throws the violations of a failed action; says when it was worked out again. */
function kept(
  done: Done,
  target: Target,
  io: Io,
  what?: string,
): Extract<Done, { ok: true }> {
  if (!done.ok) throw failed(done.violations, target.where, what, done.wrote);
  if (done.redone) {
    io.err(
      "note: the model changed meanwhile; the action was worked out again on it",
    );
  }
  return done;
}

/** Commands as one action labelled `label`, all or nothing, with the core's violations. */
function asAction(
  session: Session,
  label: string,
  commands: readonly Command[],
): ActionResult {
  const editor = session.editor.fork();
  const result = editor.dispatchAction({ label, commands });
  if (!result.ok) return result;
  const step = {
    seq: session.steps.length + 1,
    label,
    entity: "",
    created: [],
    commands,
  };
  return {
    ok: true,
    session: { ...session, editor, steps: [...session.steps, step] },
    step,
  };
}

/**
 * Every command of a file that is rejected, with its number. Each is tried in turn on a
 * fork; a rejected command leaves the model as it was, so the rest are judged against it.
 */
function problemsOf(
  session: Session,
  commands: readonly Command[],
  source: string,
): string[] {
  const trial = session.editor.fork();
  const problems: string[] = [];
  commands.forEach((command, i) => {
    const result = trial.dispatch(command);
    if (!result.ok) {
      for (const v of result.violations) {
        problems.push(
          `${source}: command #${i + 1} (${describeCommand(command)}): ${v.code}: ${v.message}`,
        );
      }
    }
  });
  return problems;
}

async function newModel(args: Args, env: Env, io: Io): Promise<void> {
  expectArgs(
    args.positional.slice(1),
    1,
    1,
    "new <model> [--catalog <name>]...",
  );
  const target = targetOf(args, env, io);
  await target.create(args.catalogs);
  io.out(`Created ${target.where}`);
}

async function apply(args: Args, env: Env, io: Io): Promise<void> {
  expectArgs(args.positional.slice(1), 2, 2, "apply <model> <commands>");
  const commandsPath = args.positional[2] as string;
  const target = targetOf(args, env, io);
  const commands = readCommands(commandsPath);
  // The catalogs the file installs are not added before it, or its install would clash.
  const installs = commands.flatMap((c) =>
    c.type === "InstallCatalog" ? [c.catalog.name] : [],
  );
  const done = await target.perform(
    (s) => {
      const problems = problemsOf(s, commands, commandsPath);
      if (problems.length > 0) {
        throw new CliError(
          `${problems.join("\n")}\nThe commands were not written to ${target.where}.`,
        );
      }
      return asAction(s, `Apply ${commandsPath}`, commands);
    },
    { installs },
  );
  const { editor } = kept(done, target, io);
  io.out(
    `Applied ${commands.length} commands to ${target.where} (${editor.log.length} entries in its log).`,
  );
}

function number(text: string, what: string): number {
  const value = Number(text);
  if (text.trim() === "" || !Number.isFinite(value)) {
    throw new CliError(`${what}: expected a number, got ${text}`, 2);
  }
  return value;
}

/** What people call an entity: its label, or its id. */
function called(model: Model, id: string): string {
  return model.entities.get(id)?.components.label ?? id;
}

async function attach(args: Args, env: Env, io: Io): Promise<void> {
  expectArgs(args.positional.slice(1), 3, 3, "attach <model> <type> <target>");
  const [, , typeName, targetText] = args.positional as [
    string,
    string,
    string,
    string,
  ];
  const at = parseConnector(targetText);
  const target = targetOf(args, env, io);
  const done = kept(
    await target.perform((s) =>
      attachPart(
        s,
        resolveType(s.editor.model, typeName),
        resolveConnector(s.editor.model, at),
      ),
    ),
    target,
    io,
    `attach ${typeName}`,
  );
  const [part, ...supports] = done.step.created;
  const model = done.editor.model;
  const name = part === undefined ? typeName : called(model, part);
  const id = part !== undefined && name !== part ? ` (${part})` : "";
  io.out(
    `Attached ${name}${id} at ${targetText}${supports.length > 0 ? ` with ${supports.length} supporting parts` : ""} in ${target.where}.`,
  );
}

/**
 * `sm place`: the place intent (see "The place intent" in the spec), as the web view
 * places from its palette, with a point for the pointer: the item is made at the point
 * and lands as a moved one would. Says where it went, which may not be the point asked.
 */
async function place(args: Args, env: Env, io: Io): Promise<void> {
  const usage = "place <model> <item> --at x,y,z [--yaw r]";
  expectArgs(args.positional.slice(1), 2, 2, usage);
  if (args.at === undefined)
    throw new CliError(`usage: space-model ${usage}`, 2);
  const name = args.positional[2] as string;
  const at = vector(args.at, "--at");
  const yaw = args.yaw === undefined ? undefined : number(args.yaw, "--yaw");
  const target = targetOf(args, env, io);
  const done = kept(
    await target.perform((s) =>
      placeItem(s, resolveItem(s.editor.model, name), {
        at,
        ...(yaw === undefined ? {} : { yaw }),
      }),
    ),
    target,
    io,
    `place ${name}`,
  );
  const model = done.editor.model;
  const id = done.step.entity;
  const where = worldTransform(model, id).position.map(
    (v) => +v.toFixed(3) + 0,
  );
  const named = called(model, id) === id ? "" : ` (${id})`;
  io.out(
    `${done.step.label}${named} at ${where.join(",")} in ${target.where}.`,
  );
}

/** A session on `editor`, for working out what an action would do. */
function sessionFor(editor: Editor): Session {
  return startSession({ name: "cli", connectorKinds: {}, types: [] }, [], {
    actor: "cli",
    editor,
  });
}

/** The model's version: how many entries its log has. */
function versionOf(editor: Editor): number {
  return editor.log.length;
}

/** The model as it was at `version`, from its log. */
function editorAt(editor: Editor, version: number): Editor {
  const old = createEditor({ actor: "cli", modules: domainModules });
  const followed = old.follow(editor.log.slice(0, version));
  if (!followed.ok) throw new CliError(`the model has no version ${version}`);
  return old;
}

/**
 * An option as a line of the numbered list; with `why`, its notes after it, as why it
 * ranks where it does (see "A domain chooses the first place" in the spec).
 */
function optionLine(option: PlaceOption, n: number, why = false): string {
  const at = option.pose.position.map((v) => +v.toFixed(3) + 0).join(",");
  const deg = +((option.pose.yaw * 180) / Math.PI).toFixed(1) + 0;
  const notes =
    why && option.why.length > 0 ? ` (${option.why.join("; ")})` : "";
  return `${String(n).padStart(3)}. ${option.label}, at ${at} facing ${deg}°${notes}`;
}

// Click to add (see "Click to add" in the spec): the places an item could go, numbered,
// best first; `sm pick` adds it at one of them.
async function addList(args: Args, env: Env, io: Io): Promise<void> {
  const usage = "add <model> <item> [--all]";
  expectArgs(args.positional.slice(1), 2, 2, usage);
  const [, modelName, name] = args.positional as [string, string, string];
  const target = targetOf(args, env, io);
  const editor = await target.load();
  let item: TypeRef;
  try {
    item = resolveItem(editor.model, name);
  } catch (error) {
    // An item of a catalog on offer that the model lacks: the next write adds it.
    const catalog = await target.offering(editor.model, name);
    if (catalog === undefined) throw error;
    throw new CliError(
      `${name} is in catalog ${catalog}, which ${target.where} lacks; the next action that writes, such as sm place, adds it`,
    );
  }
  const all = args.all;
  const options = addOptions(sessionFor(editor), item, { all });
  if (options.length === 0) {
    io.out(`Nowhere to add ${name} in ${target.where}.`);
    return;
  }
  const version = versionOf(editor);
  io.out(
    `${all ? "Every legal place" : "Places"} for ${name} in ${target.where} (version ${version}):`,
  );
  options.forEach((o, i) => {
    io.out(optionLine(o, i + 1, all));
  });
  io.out(
    `Pick one: sm pick ${modelName} ${name} <n> --seen ${version}${all ? " --all" : ""}`,
  );
}

async function pick(args: Args, env: Env, io: Io): Promise<void> {
  const usage = "pick <model> <item> <n> [--seen v] [--all]";
  expectArgs(args.positional.slice(1), 3, 3, usage);
  const [, , name, index] = args.positional as [string, string, string, string];
  const n = number(index, "<n>");
  const seen =
    args.seen === undefined ? undefined : number(args.seen, "--seen");
  if (seen !== undefined && (!Number.isInteger(seen) || seen < 0))
    throw new CliError(`--seen: expected a version, got ${args.seen}`, 2);
  const target = targetOf(args, env, io);
  const done = kept(
    await target.perform((s) => {
      const item = resolveItem(s.editor.model, name);
      // Where the model has changed since the list, the list it was then.
      const ask = { all: args.all };
      const offered =
        seen === undefined || seen === versionOf(s.editor)
          ? undefined
          : addOptions(sessionFor(editorAt(s.editor, seen)), item, ask);
      return pickOption(s, item, n, ask, offered);
    }),
    target,
    io,
    `pick ${name} ${index}`,
  );
  const model = done.editor.model;
  const id = done.step.entity;
  const where = worldTransform(model, id).position.map(
    (v) => +v.toFixed(3) + 0,
  );
  const named = called(model, id) === id ? "" : ` (${id})`;
  io.out(
    `${done.step.label}${named} at ${where.join(",")} in ${target.where}.`,
  );
}

/** Numbers written `a,b,...`, as many as `count`. */
function numbers(text: string, count: number, option: string): number[] {
  const parts = text.split(",");
  if (parts.length !== count) {
    const want = ["x", "y", "z"].slice(0, count);
    if (count === 2) want.splice(1, 1);
    throw new CliError(`${option}: expected ${want.join(",")}, got ${text}`, 2);
  }
  return parts.map((p) => number(p, option));
}

async function space(args: Args, env: Env, io: Io): Promise<void> {
  const usage = "space <model> <id> [--at x,y,z] [--yaw r]";
  expectArgs(args.positional.slice(1), 2, 2, usage);
  const id = args.positional[2] as string;
  const at =
    args.at === undefined
      ? [0, 0, 0]
      : (numbers(args.at, 3, "--at") as [number, number, number]);
  const yaw = args.yaw === undefined ? undefined : number(args.yaw, "--yaw");
  const target = targetOf(args, env, io);
  kept(
    await target.perform((s) =>
      addSpace(s, {
        id,
        at: at as [number, number, number],
        ...(yaw === undefined ? {} : { yaw }),
      }),
    ),
    target,
    io,
    `space ${id}`,
  );
  io.out(`Added space ${id} at [${at.join(", ")}] in ${target.where}.`);
}

async function wall(args: Args, env: Env, io: Io): Promise<void> {
  const usage =
    "wall <model> <space> <id> --through x,z --facing x,z [--meets <wall> [--concave]]";
  expectArgs(args.positional.slice(1), 3, 3, usage);
  if (args.through === undefined || args.facing === undefined) {
    throw new CliError(`usage: space-model ${usage}`, 2);
  }
  if (args.concave && args.meets === undefined) {
    throw new CliError("--concave needs --meets", 2);
  }
  const [, , spaceName, id] = args.positional as [
    string,
    string,
    string,
    string,
  ];
  const through = numbers(args.through, 2, "--through") as [number, number];
  const facing = numbers(args.facing, 2, "--facing") as [number, number];
  const meetsName = args.meets;
  const target = targetOf(args, env, io);
  kept(
    await target.perform((s) => {
      const model = s.editor.model;
      const spaceId = resolveEntity(model, spaceName);
      return addWall(s, {
        space: spaceId,
        id,
        through,
        facing,
        ...(meetsName === undefined
          ? {}
          : {
              meets: resolveEntity(model, meetsName),
              corner: args.concave ? "concave" : "convex",
            }),
      });
    }),
    target,
    io,
    `wall ${id}`,
  );
  io.out(
    `Added wall ${id} to ${spaceName}${meetsName === undefined ? "" : `, meeting ${meetsName}`} in ${target.where}.`,
  );
}

async function opening(args: Args, env: Env, io: Io): Promise<void> {
  const sub = args.positional[1];
  if (sub === "move") return moveAnOpening(args, env, io);
  if (sub === "leave") return leaveGroup(args, env, io);
  // Doors and windows are placed as any part since they mate their walls (decided with
  // the owner 18 Dec 2026), so the CLI no longer keeps a table of door types.
  throw new CliError(
    `unknown opening command ${sub ?? ""}: place a door or a window with place <model> <door|window|...> --at x,y,z, and move it with move or opening move\nusage: space-model opening <move|leave> ...`,
    2,
  );
}

async function moveAnOpening(args: Args, env: Env, io: Io): Promise<void> {
  const usage = "opening move <model> <id> [--along x | --by d] [--sill y]";
  const [, , ...rest] = args.positional;
  expectArgs(rest, 2, 2, usage);
  if (
    (args.along === undefined &&
      args.by === undefined &&
      args.sill === undefined) ||
    (args.along !== undefined && args.by !== undefined)
  ) {
    throw new CliError(`usage: space-model ${usage}`, 2);
  }
  const along =
    args.along === undefined ? undefined : number(args.along, "--along");
  const by = args.by === undefined ? undefined : number(args.by, "--by");
  const sill =
    args.sill === undefined ? undefined : number(args.sill, "--sill");
  const [modelName, name] = rest as [string, string];
  const target = targetOf(
    { ...args, positional: ["opening", modelName] },
    env,
    io,
  );
  kept(
    await target.perform((s) =>
      // A door, a window or a window group alike: the domain tells them apart.
      moveOpening(s, {
        opening: resolveEntity(s.editor.model, name),
        ...(along === undefined ? {} : { along }),
        ...(by === undefined ? {} : { by }),
        ...(sill === undefined ? {} : { sill }),
      }),
    ),
    target,
    io,
    `opening move ${name}`,
  );
  io.out(`Moved ${name} in ${target.where}.`);
}

async function leaveGroup(args: Args, env: Env, io: Io): Promise<void> {
  const usage = "opening leave <model> <id>";
  const [, , ...rest] = args.positional;
  expectArgs(rest, 2, 2, usage);
  if (
    args.along !== undefined ||
    args.by !== undefined ||
    args.sill !== undefined
  ) {
    throw new CliError(`usage: space-model ${usage}`, 2);
  }
  const [modelName, name] = rest as [string, string];
  const target = targetOf(
    { ...args, positional: ["opening", modelName] },
    env,
    io,
  );
  kept(
    await target.perform((s) =>
      leaveWindowGroup(s, resolveEntity(s.editor.model, name)),
    ),
    target,
    io,
    `opening leave ${name}`,
  );
  io.out(`Took ${name} out of its window group in ${target.where}.`);
}

async function connect(args: Args, env: Env, io: Io): Promise<void> {
  if (args.positional[1] === "leave") return leave(args, env, io);
  const usage = "connect <model> <door-a> <door-b> [--depth d]";
  expectArgs(args.positional.slice(1), 3, 3, usage);
  const [, , aName, bName] = args.positional as [
    string,
    string,
    string,
    string,
  ];
  const depth =
    args.depth === undefined ? undefined : number(args.depth, "--depth");
  const target = targetOf(args, env, io);
  let match = "";
  let moved = bName;
  let stayed = aName;
  kept(
    await target.perform((s) => {
      const model = s.editor.model;
      const a = resolveEntity(model, aName);
      const result = connectDoors(s, {
        doors: [a, resolveEntity(model, bName)],
        ...(depth === undefined ? {} : { depth }),
      });
      if (result.ok) {
        match = result.step.entity ?? "";
        // The second door's room moves, unless it shares a door already: the match
        // lists the staying door first. Named as they were typed.
        const doors = doorMatchOf(result.session.editor.model, match)?.doors;
        if (doors?.[0] !== a) [stayed, moved] = [bName, aName];
      }
      return result;
    }),
    target,
    io,
    `connect ${aName} ${bName}`,
  );
  io.out(
    `Connected ${aName} and ${bName} as ${match} in ${target.where}; the room with ${moved} moved to face ${stayed}.`,
  );
}

async function leave(args: Args, env: Env, io: Io): Promise<void> {
  const usage = "connect leave <model> <room>";
  const [, , ...rest] = args.positional;
  expectArgs(rest, 2, 2, usage);
  if (args.depth !== undefined) {
    throw new CliError(`usage: space-model ${usage}`, 2);
  }
  const [modelName, name] = rest as [string, string];
  const target = targetOf(
    { ...args, positional: ["connect", modelName] },
    env,
    io,
  );
  kept(
    await target.perform((s) =>
      leaveStorey(s, resolveEntity(s.editor.model, name)),
    ),
    target,
    io,
    `connect leave ${name}`,
  );
  io.out(`Took ${name} out of its storey in ${target.where}.`);
}

async function join(args: Args, env: Env, io: Io): Promise<void> {
  expectArgs(
    args.positional.slice(1),
    3,
    3,
    "join <model> <a> <b> [--concave]",
  );
  const [, , aName, bName] = args.positional as [
    string,
    string,
    string,
    string,
  ];
  const target = targetOf(args, env, io);
  kept(
    await target.perform((s) => {
      const model = s.editor.model;
      const a = resolveEntity(model, aName);
      const b = resolveEntity(model, bName);
      const space = model.entities.get(a)?.components.parent;
      if (space === undefined) {
        throw new CliError(`${aName} is not a plane of a space`);
      }
      return joinPlanes(s, {
        space,
        planes: [a, b],
        corner: args.concave ? "concave" : "convex",
      });
    }),
    target,
    io,
    `join ${aName} ${bName}`,
  );
  io.out(`Joined ${aName} and ${bName} in ${target.where}.`);
}

/** Three numbers, `x,y,z`, given to `option`. */
function vector(text: string, option: string): Vec3 {
  const parts = text.split(",");
  if (parts.length !== 3) {
    throw new CliError(`${option}: expected x,y,z, got ${text}`, 2);
  }
  return parts.map((p) => number(p, option)) as [number, number, number];
}

/** `entity`'s parent's frame in the world, which `--to` and `--yaw` are given in. */
function parentFrame(model: Model, entity: string): Frame {
  const parent = model.entities.get(entity)?.components.parent;
  if (parent === undefined) return { position: [0, 0, 0], yaw: 0 };
  try {
    const t = worldTransform(model, parent);
    return { position: t.position, yaw: t.yaw ?? 0 };
  } catch {
    return { position: [0, 0, 0], yaw: 0 };
  }
}

async function move(args: Args, env: Env, io: Io): Promise<void> {
  const usage =
    "move <model> <entity> (--to x,y,z | --by dx,dy,dz) [--yaw r] [--with a,b]";
  expectArgs(args.positional.slice(1), 2, 2, usage);
  if ((args.to === undefined) === (args.by === undefined))
    throw new CliError(`usage: space-model ${usage}`, 2);
  const name = args.positional[2] as string;
  const to = args.to === undefined ? undefined : vector(args.to, "--to");
  const by = args.by === undefined ? undefined : vector(args.by, "--by");
  const yawGiven =
    args.yaw === undefined ? undefined : number(args.yaw, "--yaw");
  const others =
    args.with === undefined
      ? []
      : args.with.split(",").filter((w) => w.length > 0);
  const target = targetOf(args, env, io);
  // As the web view's arrow keys and drags (see "sm move by the landing" in the spec):
  // from where it is to the point asked (`--to`, in its parent's frame as its transform
  // is) or by the distance asked (`--by`, in the world), turned to `--yaw` as it goes, and
  // judged once, at the nearest place where what it needs mates.
  let entity = "";
  let before: Model | undefined;
  const done = kept(
    await target.perform((s) => {
      const model = s.editor.model;
      before = model;
      entity = resolveEntity(model, name);
      const at = placement(model, entity);
      if (!at)
        return {
          ok: false,
          violations: [
            { code: "not-placed", message: `${name} is not placed` },
          ],
        };
      const frame = parentFrame(model, entity);
      const asked = to
        ? worldOf(frame, { position: to, yaw: 0 }).position
        : undefined;
      const delta: Vec3 = asked
        ? [
            asked[0] - at.position[0],
            asked[1] - at.position[1],
            asked[2] - at.position[2],
          ]
        : (by as Vec3);
      // From the facing it has in the world, since a part placed by a mate, such as a
      // set's chair on the floor, has no yaw of its own (fixed after review).
      const turn = yawGiven === undefined ? 0 : frame.yaw + yawGiven - at.yaw;
      // The transform intent, as every client's (see "The transform intent" in the
      // spec): what moves with it, such as a wall cabinet's row raised straight up, and
      // where it lands are the model's to say.
      return transform(
        s,
        [entity, ...others.map((o) => resolveEntity(model, o))],
        { by: delta, ...(turn !== 0 ? { turn } : {}) },
      );
    }),
    target,
    io,
    `move ${name}`,
  );
  // Where it landed, which may not be where it was asked to go; nothing to say where
  // its place is not where it stands, as a wall's, which is its plane's offset.
  const after = done.editor.model;
  const was = before && placement(before, entity);
  const now = placement(after, entity);
  const same =
    was !== undefined &&
    now !== undefined &&
    was.position.every((v, i) => Math.abs(v - (now.position[i] ?? 0)) < 1e-9);
  const local =
    now && !same
      ? rotateAbout(now.position, parentFrame(after, entity))
      : undefined;
  io.out(
    local
      ? `Moved ${name} to [${local.map(mm).join(", ")}] in ${target.where}.`
      : `Moved ${name} in ${target.where}.`,
  );
}

/** `point` in the world, in `frame`'s axes. */
function rotateAbout(point: Vec3, frame: Frame): Vec3 {
  const d: Vec3 = [
    point[0] - frame.position[0],
    point[1] - frame.position[1],
    point[2] - frame.position[2],
  ];
  const c = Math.cos(-frame.yaw);
  const n = Math.sin(-frame.yaw);
  return [c * d[0] + n * d[2], d[1], -n * d[0] + c * d[2]];
}

/** A length rounded to the millimetre, as printed. */
const mm = (v: number): number => Math.round(v * 1000) / 1000 + 0;

async function disconnect(args: Args, env: Env, io: Io): Promise<void> {
  expectArgs(args.positional.slice(1), 3, 3, "disconnect <model> <a> <b>");
  const [, , a, b] = args.positional as [string, string, string, string];
  const from = parseConnector(a);
  const to = parseConnector(b);
  const target = targetOf(args, env, io);
  kept(
    await target.perform((s) => {
      const model = s.editor.model;
      const command: Command = {
        type: "Disconnect",
        from: resolveConnector(model, from),
        to: resolveConnector(model, to),
      };
      return asAction(s, `Disconnect ${a} from ${b}`, [command]);
    }),
    target,
    io,
    "disconnect",
  );
  io.out(`Disconnected ${a} from ${b} in ${target.where}.`);
}

async function remove(args: Args, env: Env, io: Io): Promise<void> {
  expectArgs(args.positional.slice(1), 2, 2, "delete <model> <entity>");
  const name = args.positional[2] as string;
  const target = targetOf(args, env, io);
  let deleted: string[] = [];
  let entity = name;
  kept(
    await target.perform((s) => {
      const model = s.editor.model;
      entity = resolveEntity(model, name);
      // One delete for whatever it is (see "Three intents" in the spec): a wall takes
      // its openings and edges along, a room its walls, a matched door its other side,
      // a door match only itself, so each room keeps its door.
      const result = removeEntity(s, entity);
      // Everything that went, what the deleted entity took along included.
      if (result.ok) {
        const after = result.session.editor.model.entities;
        deleted = [...model.entities.keys()].filter((id) => !after.has(id));
      }
      return result;
    }),
    target,
    io,
    "delete",
  );
  const supports = deleted.filter((id) => id !== entity);
  io.out(
    `Deleted ${name}${supports.length > 0 ? ` and ${supports.join(", ")}` : ""} from ${target.where}.`,
  );
}

async function get(args: Args, env: Env, io: Io): Promise<void> {
  expectArgs(
    args.positional.slice(1),
    1,
    2,
    "get <model> [entity] [-o text|bom]",
  );
  const name = args.positional[2];
  const format = args.output ?? "text";
  if (format !== "text" && format !== "bom") {
    throw new CliError(`unknown output format ${format} (use text or bom)`, 2);
  }
  const target = targetOf(args, env, io);
  const model = (await target.load()).model;
  let entity: string | undefined;
  try {
    entity = name === undefined ? undefined : resolveEntity(model, name);
  } catch (error) {
    if (error instanceof CliError)
      throw new CliError(`${target.where}: ${error.message}`);
    throw error;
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

  // Spaces are described in words too: walls, widths and whether they are closed. Their
  // planes and edges are told there, not as entities of their own.
  const allSpaces = new Set(spacesIn(model));
  // Without an entity, describe everything that is not inside a group.
  const inGroup = new Set(
    [...model.entities.values()].flatMap((e) => e.components.members ?? []),
  );
  const roots =
    entity === undefined
      ? [...model.entities.keys()].filter((id) => {
          const parent = model.entities.get(id)?.components.parent;
          return (
            !inGroup.has(id) &&
            !(parent !== undefined && allSpaces.has(parent)) &&
            !openingOf(model, id)
          );
        })
      : [entity];
  const spaces = [...allSpaces].filter(
    (id) => entity === undefined || id === entity,
  );
  io.out(
    roots.length === 0
      ? "(empty model)"
      : [
          ...roots.map((root) => renderText(model, { root })),
          ...spaces.map((id) => describeSpace(model, id)),
          ...storeysIn(model)
            .filter((id) => entity === undefined || id === entity)
            .map((id) => describeStorey(model, id)),
        ].join("\n\n"),
  );
}

/**
 * Every command in order. On the server, where the log keeps actions, each action is a
 * heading with its label and who did it, and its commands follow, indented.
 */
async function history(args: Args, env: Env, io: Io): Promise<void> {
  expectArgs(args.positional.slice(1), 1, 1, "history <model>");
  const target = targetOf(args, env, io);
  const editor: Editor = await target.load();
  const width = String(editor.log.length).length;
  const line = (entry: LogEntry, indent: string) =>
    `${indent}${String(entry.seq).padStart(width)}  ${describeCommand(entry.command)}`;
  let action: number | undefined;
  for (const entry of editor.log) {
    if (!target.server) {
      io.out(line(entry, ""));
      continue;
    }
    if (entry.action !== action) {
      action = entry.action;
      io.out(`${entry.label} (${provenance(entry)})`);
    }
    io.out(line(entry, "  "));
  }
}

/**
 * Who made an action, from what and when, as the server logged it on its entries:
 * `web-ab12 in web, 2026-12-12 14:03 UTC`. The application is left out when it is the
 * actor's own name (`cli`); entries stored before the server kept them have neither.
 */
export function provenance(entry: LogEntry): string {
  let who = entry.actor;
  if (entry.application !== undefined && entry.application !== entry.actor)
    who += ` in ${entry.application}`;
  const minute = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)/.exec(entry.at ?? "");
  return minute ? `${who}, ${minute[1]} ${minute[2]} UTC` : who;
}

async function travel(
  args: Args,
  env: Env,
  io: Io,
  history: "undo" | "redo",
): Promise<void> {
  expectArgs(args.positional.slice(1), 1, 1, `${history} <model>`);
  const target = targetOf(args, env, io);
  const done = kept(await target.travel(history), target, io, history);
  io.out(`${done.step.label} in ${target.where}.`);
}

/** The server named by --server or SM_SERVER, for the commands that need one. */
function serverOf(args: Args, env: Env, command: string): string {
  const server = args.server ?? env.SM_SERVER;
  if (server === undefined || server === "") {
    throw new CliError(
      `${command} works on a server only: give --server <url> or set SM_SERVER`,
      2,
    );
  }
  return server;
}

/** What went wrong reaching the server for the models, as a CLI error. */
function modelsFailure(server: string, error: unknown): CliError {
  return error instanceof ModelsError
    ? new CliError(
        `${server}: the server answered ${error.status}: ${error.message}`,
      )
    : new CliError(
        `cannot reach the server at ${server}: ${(error as Error).message}`,
      );
}

async function listModels(args: Args, env: Env, io: Io): Promise<void> {
  expectArgs(args.positional.slice(1), 0, 0, "models");
  const server = serverOf(args, env, "models");
  let models: ModelSummary[];
  try {
    models = await createModels({ server }).list();
  } catch (error) {
    throw modelsFailure(server, error);
  }
  if (models.length === 0) {
    io.out(`No models on ${server}.`);
    return;
  }
  for (const m of models) {
    const minute = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)/.exec(m.changed ?? "");
    const actions = `${m.actions} action${m.actions === 1 ? "" : "s"}`;
    io.out(
      minute
        ? `${m.name}  ${actions}, changed ${minute[1]} ${minute[2]} UTC`
        : `${m.name}  ${actions}`,
    );
  }
}

async function deleteModel(args: Args, env: Env, io: Io): Promise<void> {
  expectArgs(args.positional.slice(1), 1, 1, "delete-model <model>");
  const server = serverOf(args, env, "delete-model");
  const name = args.positional[1] as string;
  if (!MODEL_NAME.test(name)) {
    throw new CliError(
      `${name}: a model on the server is named with a-z, 0-9 and - (up to 64)`,
      2,
    );
  }
  let removed: boolean;
  try {
    removed = await createModels({ server }).remove(name);
  } catch (error) {
    throw modelsFailure(server, error);
  }
  if (!removed)
    throw new CliError(`${server}: there is no model called ${name}`);
  io.out(`Deleted ${name} from ${server}.`);
}

/**
 * Runs the CLI. Resolves to the exit code: 0 on success, 1 on a failed operation, 2 on
 * misuse.
 */
export async function run(
  argv: string[],
  io: Io,
  env: Env = process.env,
): Promise<number> {
  try {
    const args = parseArgs(argv);
    const command = args.positional[0];
    if (args.help || command === undefined) {
      io.out(USAGE);
      return args.help ? 0 : 2;
    }
    if (command !== "move" && args.to !== undefined) {
      throw new CliError("--to is an option of move only", 2);
    }
    if (
      command !== "move" &&
      command !== "space" &&
      command !== "place" &&
      args.yaw !== undefined
    ) {
      throw new CliError("--yaw is an option of move, place and space only", 2);
    }
    if (command !== "space" && command !== "place" && args.at !== undefined) {
      throw new CliError("--at is an option of place and space only", 2);
    }
    if (
      command !== "wall" &&
      (args.through !== undefined ||
        args.facing !== undefined ||
        args.meets !== undefined)
    ) {
      throw new CliError(
        "--through, --facing and --meets are options of wall only",
        2,
      );
    }
    if (command !== "pick" && args.seen !== undefined) {
      throw new CliError("--seen is an option of pick only", 2);
    }
    if (command !== "add" && command !== "pick" && args.all) {
      throw new CliError("--all is an option of add and pick only", 2);
    }
    if (command !== "connect" && args.depth !== undefined) {
      throw new CliError("--depth is an option of connect only", 2);
    }
    if (command !== "wall" && command !== "join" && args.concave) {
      throw new CliError("--concave is an option of wall and join only", 2);
    }
    if (
      command !== "opening" &&
      (args.along !== undefined || args.sill !== undefined)
    ) {
      throw new CliError("--along and --sill are options of opening only", 2);
    }
    if (command !== "opening" && command !== "move" && args.by !== undefined) {
      throw new CliError("--by is an option of move and opening only", 2);
    }
    if (command !== "move" && args.with !== undefined) {
      throw new CliError("--with is an option of move only", 2);
    }
    switch (command) {
      case "new":
        await newModel(args, env, io);
        break;
      case "apply":
        await apply(args, env, io);
        break;
      case "get":
        await get(args, env, io);
        break;
      case "history":
        await history(args, env, io);
        break;
      case "attach":
        await attach(args, env, io);
        break;
      case "place":
        await place(args, env, io);
        break;
      case "add":
        await addList(args, env, io);
        break;
      case "pick":
        await pick(args, env, io);
        break;
      case "move":
        await move(args, env, io);
        break;
      case "disconnect":
        await disconnect(args, env, io);
        break;
      case "delete":
        await remove(args, env, io);
        break;
      case "space":
        await space(args, env, io);
        break;
      case "wall":
        await wall(args, env, io);
        break;
      case "join":
        await join(args, env, io);
        break;
      case "opening":
        await opening(args, env, io);
        break;
      case "connect":
        await connect(args, env, io);
        break;
      case "undo":
      case "redo":
        await travel(args, env, io, command);
        break;
      case "models":
        await listModels(args, env, io);
        break;
      case "delete-model":
        await deleteModel(args, env, io);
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
