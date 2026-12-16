// The editing session: the catalog, the commands that set the scene, and the actions
// taken so far, each with the commands it became. Every change goes through the core's
// command pipeline; this module only decides which commands to send for an action and
// keeps the actions so they can be undone. Whether a part fits is always the core's
// verdict.

import {
  type Catalog,
  type Command,
  type ConnectorRef,
  createEditor,
  type DomainModule,
  type Editor,
  type EntityId,
  type Model,
  type Transform,
  type TypeRef,
  type Violation,
} from "@space-model/core";
import {
  addToAssemblyOn,
  type Commands,
  heldBy,
  holdsMembers,
  moveOn,
  wholeOf,
} from "./assembly.js";
import {
  attachingConnectors,
  compatibleKinds,
  connectorPosition,
  distance,
  isMated,
  openConnectors,
  placement,
  requiredConnectors,
  supportedAttachments,
  supportsFor,
} from "./connectors.js";
import { pinOn, settleOn, regroundOn as standAgainOn } from "./ground.js";
import { articlesOf } from "./templates.js";
import { parentOnTop, standingOn, topOf } from "./tops.js";

/** One action, such as "attach a shelf", and the commands it became. */
export interface Step {
  /** Position in the session, from 1; unique even when steps name the same entity. */
  readonly seq: number;
  readonly label: string;
  readonly entity: EntityId;
  /** Entities the step made, the attached part first, then its supporting parts. */
  readonly created: readonly EntityId[];
  readonly commands: readonly Command[];
}

/**
 * Where ids for new entities come from. The client gives it, since making unique ids
 * needs a clock or randomness, which actions must not use; tests give one that counts.
 */
export type NewId = (type: TypeRef) => EntityId;

export interface Session {
  readonly catalog: Catalog;
  /** Commands that set the scene; they are not undoable. */
  readonly seed: readonly Command[];
  /** The actions this session sent, in order; undo and redo leave them as they are. */
  readonly steps: readonly Step[];
  /** The group new parts join, if any. */
  readonly group?: EntityId;
  /** Who the session's commands are logged as, such as "web" or "cli". */
  readonly actor: string;
  /**
   * Ids for new entities. Without it they are the type and the lowest free number, such
   * as "shelf-2", fine for one client. With it, each new part also gets a label such as
   * "Shelf 2" for people, since its id (a ULID, say) means nothing to them.
   */
  readonly newId?: NewId;
  readonly editor: Editor;
}

export type AttachResult =
  | { ok: true; session: Session; step: Step; mates: number }
  | { ok: false; violations: readonly Violation[] };

/** The label of the action that installs the catalog and sets the scene. */
export const SCENE_LABEL = "Set the scene";

/**
 * The catalog and the seed as one action, which cannot be undone, since it installs
 * types. A client that starts a shared model sends it as the model's first action.
 */
export function sceneAction(
  catalog: Catalog,
  seed: readonly Command[],
): { label: string; commands: Command[] } {
  return {
    label: SCENE_LABEL,
    commands: [{ type: "InstallCatalog", catalog }, ...seed],
  };
}

/**
 * A session on `catalog`, starting from the `seed` commands, or on `editor` when given,
 * such as one following a shared model's log. Its commands are logged as `actor` (the
 * client, such as "web"); new parts join `group` and get ids from `newId`.
 */
export function startSession(
  catalog: Catalog,
  seed: readonly Command[],
  options: {
    actor: string;
    group?: EntityId;
    newId?: NewId;
    editor?: Editor;
    /** Domain modules a new editor writes components of; ignored with `editor`. */
    modules?: readonly DomainModule[];
  },
): Session {
  const { actor, group, newId } = options;
  let editor = options.editor;
  if (editor === undefined) {
    editor = createEditor({ actor, modules: options.modules ?? [] });
    const result = editor.dispatchAction(sceneAction(catalog, seed));
    if (!result.ok) {
      throw new Error(
        `The scene is rejected: ${result.violations.map((v) => v.message).join("; ")}`,
      );
    }
  }
  return {
    catalog,
    seed,
    steps: [],
    actor,
    editor,
    ...(group === undefined ? {} : { group }),
    ...(newId === undefined ? {} : { newId }),
  };
}

/** Takes back the last action on the model, through the core; unchanged if none. */
export function undo(session: Session): Session {
  const editor = session.editor.fork();
  return editor.undo().ok ? { ...session, editor } : session;
}

/** Does again the last action taken back, through the core; unchanged if none. */
export function redo(session: Session): Session {
  const editor = session.editor.fork();
  return editor.redo().ok ? { ...session, editor } : session;
}

/**
 * The session after `step`: its commands sent again as one action, from the session's
 * editor, so the log holds the step as one action and undo takes it back whole. Each
 * action works out its commands on a fork one at a time, so this is one more pipeline
 * run, of the commands kept only.
 */
/** `step` recorded in `session`: the session after it, and the step as recorded. */
function recorded(
  session: Session,
  step: Step,
): { session: Session; step: Step } {
  const after = record(session, step);
  return { session: after, step: after.steps.at(-1) as Step };
}

function record(session: Session, given: Step): Session {
  const step = withoutEmptySets(session.editor, given);
  const editor = session.editor.fork();
  const result = editor.dispatchAction({
    label: step.label,
    commands: step.commands,
  });
  if (!result.ok) {
    // The same commands were accepted from the same state; the core is deterministic.
    throw new Error(
      `${step.label} is rejected when recorded: ${result.violations.map((v) => v.message).join("; ")}`,
    );
  }
  return { ...session, steps: [...session.steps, step], editor };
}

/**
 * `step` with a `DeleteEntity` added for each set it leaves with no members: a group
 * placed from a template that had members before the step and has none after it, as
 * when its last article is deleted or moved out (decided with the owner 16 Dec 2026, see
 * "A set with no members left is deleted" in the spec). A set emptied that way in
 * another set empties that one in turn. A set placed empty stays.
 */
function withoutEmptySets(before: Editor, step: Step): Step {
  const had = new Set(
    [...before.model.entities.values()]
      .filter(
        (e) =>
          e.components.template !== undefined &&
          articlesOf(before.model, e.id).length > 0,
      )
      .map((e) => e.id),
  );
  if (had.size === 0) return step;
  const editor = before.fork();
  for (const command of step.commands)
    if (!editor.dispatch(command).ok) return step; // record reports it
  const added: Command[] = [];
  for (;;) {
    const empty = [...had].filter((id) => {
      // Its slot groups count for the articles they hold, so one holding only empty
      // slot groups is empty.
      return (
        editor.model.entities.has(id) &&
        articlesOf(editor.model, id).length === 0
      );
    });
    if (empty.length === 0) break;
    for (const id of empty) {
      const command: Command = { type: "DeleteEntity", entity: id };
      if (!editor.dispatch(command).ok)
        return { ...step, commands: [...step.commands, ...added] };
      added.push(command);
    }
  }
  return added.length === 0
    ? step
    : { ...step, commands: [...step.commands, ...added] };
}

/** How people know an entity: its label, or its id. */
function called(model: Model, id: EntityId): string {
  return model.entities.get(id)?.components.label ?? id;
}

/** "Shelf 2": the type's label and the lowest number no part of that type has as label. */
function freeLabel(model: Model, type: TypeRef): string {
  const base = model.types.get(type)?.label ?? type.split("@")[0] ?? type;
  const taken = new Set<string>();
  for (const e of model.entities.values()) {
    if (e.components.instanceOf === type && e.components.label)
      taken.add(e.components.label);
  }
  for (let n = 1; ; n++) {
    if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
  }
}

/** A fresh id such as "shelf-3": the type id without its version, and a number. */
export function nextId(editor: Editor, type: TypeRef): EntityId {
  const base = type.split("@")[0] ?? type;
  for (let n = 1; ; n++) {
    const id = `${base}-${n}`;
    if (!editor.model.entities.has(id)) return id;
  }
}

function matesOf(editor: Editor, id: EntityId): number {
  return editor.model.entities.get(id)?.components.mates?.length ?? 0;
}

/** Connectors that are not on a lattice can be named without coordinates. */
function plainConnectors(editor: Editor, type: TypeRef): string[] {
  return (editor.model.types.get(type)?.connectors ?? [])
    .filter((c) => !c.grid)
    .map((c) => c.name);
}

/**
 * Snaps: offers each still open connector of the new part to every open connector of
 * the other parts, and keeps the mates the core accepts. A mate is only accepted where
 * the two connectors already coincide, so this closes loops and never moves anything.
 */
function closeLoops(editor: Editor, id: EntityId, type: TypeRef): Command[] {
  const sent: Command[] = [];
  for (const connector of plainConnectors(editor, type)) {
    const from = { entity: id, connector };
    if (isMated(editor.model, from)) continue;
    for (const [otherId, other] of editor.model.entities) {
      if (otherId === id || !other.components.instanceOf) continue;
      for (const name of plainConnectors(editor, other.components.instanceOf)) {
        const to = { entity: otherId, connector: name };
        if (isMated(editor.model, to)) continue;
        const command: Command = { type: "Connect", from, to };
        if (editor.dispatch(command).ok) {
          sent.push(command);
          break;
        }
      }
      if (isMated(editor.model, from)) break;
    }
  }
  return sent;
}

/** One way of attaching, tried on its own editor: the commands it sent and what it made. */
interface Attempt {
  readonly editor: Editor;
  readonly newId?: NewId | undefined;
  readonly commands: Command[];
  /** New entities, the attached part first. */
  readonly created: EntityId[];
}

type Tried =
  | { ok: true; attempt: Attempt }
  | { ok: false; violations: readonly Violation[]; progress: number };

/** Sends commands in order until one is rejected. */
function send(attempt: Attempt, commands: readonly Command[]): Tried {
  for (const command of commands) {
    const result = attempt.editor.dispatch(command);
    if (!result.ok) {
      return {
        ok: false,
        violations: result.violations,
        progress: attempt.commands.length,
      };
    }
    attempt.commands.push(command);
  }
  return { ok: true, attempt };
}

/** A new id for a part of `type`, from the session's source or the next free one. */
function freshId(attempt: Attempt, type: TypeRef): EntityId {
  return attempt.newId ? attempt.newId(type) : nextId(attempt.editor, type);
}

function create(attempt: Attempt, type: TypeRef): EntityId {
  const id = freshId(attempt, type);
  attempt.created.push(id);
  return id;
}

/** The command creating a new part, labelled for people when ids come from the client. */
function creating(attempt: Attempt, id: EntityId, type: TypeRef): Command {
  return attempt.newId
    ? {
        type: "CreateEntity",
        id,
        instanceOf: type,
        label: freeLabel(attempt.editor.model, type),
      }
    : { type: "CreateEntity", id, instanceOf: type };
}

function labelOf(editor: Editor, type: TypeRef): string {
  return (editor.model.types.get(type)?.label ?? type).toLowerCase();
}

/** Within this distance (metres) a connector is tried as the one under a supporting part. */
const UNDER = 1e-3;

/**
 * Mates a connector of a supporting part with an open connector already there, lattice
 * points included: the nearest ones first, and the core decides. Parts made in this
 * attempt are left out, since supporting parts never bring parts of their own.
 */
function hold(attempt: Attempt, ref: ConnectorRef, what: string): Tried {
  const model = attempt.editor.model;
  const position = connectorPosition(model, ref);
  const def = model.types
    .get(model.entities.get(ref.entity)?.components.instanceOf ?? "")
    ?.connectors?.find((c) => c.name === ref.connector);
  let violations: readonly Violation[] | undefined;
  if (position && def) {
    const kinds = compatibleKinds(model, def.kind);
    const near = openConnectors(model, (k) => kinds.has(k))
      .filter((o) => !attempt.created.includes(o.ref.entity))
      .map((o) => ({ o, d: distance(o.position, position) }))
      .filter(({ d }) => d < UNDER)
      .sort((a, b) => a.d - b.d);
    for (const { o } of near) {
      const tried = send(attempt, [{ type: "Connect", from: ref, to: o.ref }]);
      if (tried.ok) return tried;
      violations ??= tried.violations;
    }
  }
  return {
    ok: false,
    progress: attempt.commands.length,
    violations: violations ?? [
      {
        code: "support-not-held",
        message: `${ref.entity} (${what}) has nothing to put its ${ref.connector} in`,
        entity: ref.entity,
      },
    ],
  };
}

/** Holds every required connector of the supporting part `sid` that is still open. */
function holdAll(
  attempt: Attempt,
  sid: EntityId,
  type: TypeRef,
  what: string,
): Tried {
  for (const own of requiredConnectors(attempt.editor.model, type)) {
    const ref = { entity: sid, connector: own.name };
    if (isMated(attempt.editor.model, ref)) continue;
    const held = hold(attempt, ref, what);
    if (!held.ok) return held;
  }
  return { ok: true, attempt };
}

/**
 * Gives each required connector of `id` that is still open a new part of the one type
 * that can meet it, placed from `id`; each new part's own required connectors must then
 * mate with parts already there. All or nothing: the first that fails fails the attempt.
 */
function addSupports(attempt: Attempt, id: EntityId, type: TypeRef): Tried {
  const model = () => attempt.editor.model;
  for (const def of requiredConnectors(model(), type)) {
    const at = { entity: id, connector: def.name };
    if (isMated(model(), at)) continue;
    const supports = supportsFor(model(), type, def.name);
    const support = supports[0];
    if (!support) continue;
    if (supports.length > 1) {
      return {
        ok: false,
        progress: attempt.commands.length,
        violations: [
          {
            code: "support-ambiguous",
            message: `${id}: ${def.name} could be met by ${supports.map((s) => s.type).join(" or ")}; choose one and attach it first`,
            entity: id,
          },
        ],
      };
    }
    const sid = create(attempt, support.type);
    const placed = send(attempt, [
      creating(attempt, sid, support.type),
      {
        type: "Connect",
        from: { entity: sid, connector: support.connector },
        to: at,
      },
    ]);
    if (!placed.ok) return placed;
    const held = holdAll(attempt, sid, support.type, `for ${id} ${def.name}`);
    if (!held.ok) return held;
  }
  return { ok: true, attempt };
}

/**
 * Attaches a new part of `type` at `target`, a connector on a part already placed, with
 * the supporting parts it needs (see the spec, "Supporting parts come with the part").
 * The new parts join the assembly `target` is in (see `assemblyAt`), else the
 * session's group if `target` is one of its members.
 * The part attaches by one of its own connectors, or through a new supporting part put
 * at `target` (a shelf through a pin in a hole). Each way is tried from the current
 * state; the one that ends with the most mates on the part is kept, and the core rejects
 * what does not fit. If every way is rejected, the session is unchanged and the
 * violations of the way that got furthest are returned.
 */
export function attach(
  session: Session,
  type: TypeRef,
  target: ConnectorRef,
): AttachResult {
  const model = session.editor.model;
  const label = labelOf(session.editor, type);
  const group =
    assemblyAt(model, target.entity) ??
    memberOf(model, target.entity, session.group);

  // Each way, as the commands that put the part (and maybe one support) in place.
  const ways: ((attempt: Attempt) => Tried)[] = [];
  for (const { name } of attachingConnectors(model, type)) {
    ways.push((attempt) => {
      const id = create(attempt, type);
      return send(attempt, [
        creating(attempt, id, type),
        { type: "Connect", from: { entity: id, connector: name }, to: target },
      ]);
    });
  }
  for (const { required, support, attachWith } of supportedAttachments(
    model,
    type,
  )) {
    for (const { name } of attachWith) {
      ways.push((attempt) => {
        const sid = create(attempt, support.type);
        const first = send(attempt, [
          creating(attempt, sid, support.type),
          {
            type: "Connect",
            from: { entity: sid, connector: name },
            to: target,
          },
        ]);
        if (!first.ok) return first;
        const id = freshId(attempt, type);
        attempt.created.unshift(id);
        const placed = send(attempt, [
          creating(attempt, id, type),
          {
            type: "Connect",
            from: { entity: id, connector: required },
            to: { entity: sid, connector: support.connector },
          },
        ]);
        if (!placed.ok) return placed;
        // Like any supporting part, it must be held by everything it needs.
        return holdAll(attempt, sid, support.type, `for ${id} ${required}`);
      });
    }
  }

  let best: Attempt | undefined;
  let failed:
    | { violations: readonly Violation[]; progress: number }
    | undefined;
  for (const way of ways) {
    // Each attempt starts from the current state, on a fork of the session's editor; an
    // accepted mate cannot be taken back.
    const attempt: Attempt = {
      editor: session.editor.fork(),
      newId: session.newId,
      commands: [],
      created: [],
    };
    let tried = way(attempt);
    const id = attempt.created[0];
    if (tried.ok && id !== undefined) {
      attempt.commands.push(...closeLoops(attempt.editor, id, type));
      tried = addSupports(attempt, id, type);
    }
    if (!tried.ok) {
      if (!failed || tried.progress > failed.progress) failed = tried;
      continue;
    }
    if (group !== undefined && attempt.editor.model.entities.has(group)) {
      for (const member of attempt.created) {
        send(attempt, [{ type: "AddToGroup", group, member }]);
      }
    }
    if (
      !best ||
      matesOf(attempt.editor, id ?? "") >
        matesOf(best.editor, best.created[0] ?? "")
    ) {
      best = attempt;
    }
  }

  const id = best?.created[0];
  if (!best || id === undefined) {
    return {
      ok: false,
      violations: failed?.violations ?? [
        {
          code: "no-connector",
          message: `${label[0]?.toUpperCase()}${label.slice(1)} has no connector to attach with`,
        },
      ],
    };
  }
  // Parent links only for the attempt kept, since every attempt costs a pipeline run.
  const parented = parentParts(best, group);
  if (!parented.ok) return { ok: false, violations: parented.violations };
  const supports = best.created.length - 1;
  const name = best.editor.model.entities.get(id)?.components.label;
  const step: Step = {
    seq: session.steps.length + 1,
    label: `Attach ${name ?? `${label} ${id}`}${withSupports(supports)}`,
    entity: id,
    created: best.created,
    commands: best.commands,
  };
  return {
    ok: true,
    ...recorded(session, step),
    mates: matesOf(best.editor, id),
  };
}

/**
 * The assembly a part attached to `entity` joins: the nearest group among `entity` and
 * its ancestors in the parent tree (see the spec, "Assemblies"), so a shelf attached to
 * a panel of the second bookcase joins that bookcase. Undefined for a part in no
 * assembly, such as a panel of a flat unit; the session's group is used then, if the
 * part is its member (see `memberOf`).
 */
export function assemblyAt(
  model: Model,
  entity: EntityId,
): EntityId | undefined {
  let at: EntityId | undefined = entity;
  while (at !== undefined) {
    const e = model.entities.get(at);
    if (e?.components.members !== undefined) return at;
    at = e?.components.parent;
  }
  return undefined;
}

/**
 * `group` if `entity` is one of its members, else undefined. A part attached to
 * something in no assembly joins the session's group only through a member of it, such
 * as a panel of the flat phase 1 unit. A side panel standing on its own is no member, so
 * what is attached to it stays free rather than joining a bookcase it is not part of.
 */
function memberOf(
  model: Model,
  entity: EntityId,
  group: EntityId | undefined,
): EntityId | undefined {
  if (group === undefined) return undefined;
  const members = model.entities.get(group)?.components.members ?? [];
  return members.includes(entity) ? group : undefined;
}

/**
 * The parent links of an attached part (see the spec, "Assemblies"): the part moves with
 * the session's group, if that is placed, and the supporting parts made with it move with
 * the part. Parts that were already there keep their parent, so a beam laid across two
 * posts of a frame does not take the posts over. Each keeps where it is.
 */
function parentParts(attempt: Attempt, group: EntityId | undefined): Tried {
  const [id, ...made] = attempt.created;
  if (id === undefined) return { ok: true, attempt };
  const model = () => attempt.editor.model;
  const commands: Command[] = [];
  if (
    group !== undefined &&
    model().entities.get(id)?.components.parent === undefined &&
    placement(model(), group)
  ) {
    commands.push({ type: "SetParent", entity: id, parent: group });
  }
  const sent = send(attempt, commands);
  if (!sent.ok) return sent;
  for (const support of made) {
    const moved = send(attempt, [
      { type: "SetParent", entity: support, parent: id },
    ]);
    if (!moved.ok) return moved;
  }
  return { ok: true, attempt };
}

function withStanding(count: number): string {
  if (count === 0) return "";
  return ` and ${count === 1 ? "what stands" : `the ${count} things standing`} on it`;
}

function withSupports(count: number): string {
  if (count === 0) return "";
  return ` with ${count} supporting part${count === 1 ? "" : "s"}`;
}

/** True when `part` meets a required connector of a part other than `except`. */
function holdsAnother(model: Model, part: EntityId, except: EntityId): boolean {
  return (model.entities.get(part)?.components.mates ?? []).some(
    ({ other }) => {
      if (other.entity === except) return false;
      const otherType = model.entities.get(other.entity)?.components.instanceOf;
      return (
        otherType !== undefined &&
        requiredConnectors(model, otherType).some(
          (c) => c.name === other.connector,
        )
      );
    },
  );
}

/**
 * The parts that support `entity`: those mated to its required connectors whose type is
 * the one type that supports that connector, and that hold no required connector of any
 * other part (a pin under two shelves supports neither alone). Derived from mates;
 * nothing is stored.
 */
export function supportingParts(model: Model, entity: EntityId): EntityId[] {
  const type = model.entities.get(entity)?.components.instanceOf;
  if (!type) return [];
  const mates = model.entities.get(entity)?.components.mates ?? [];
  const out: EntityId[] = [];
  for (const def of requiredConnectors(model, type)) {
    const supports = supportsFor(model, type, def.name);
    if (supports.length !== 1) continue;
    for (const mate of mates) {
      if (mate.connector !== def.name) continue;
      const other = mate.other.entity;
      const otherType = model.entities.get(other)?.components.instanceOf;
      if (
        otherType === supports[0]?.type &&
        !out.includes(other) &&
        !holdsAnother(model, other, entity)
      ) {
        out.push(other);
      }
    }
  }
  return out;
}

export type RemoveResult =
  | { ok: true; session: Session; step: Step }
  | { ok: false; violations: readonly Violation[] };

/**
 * Deletes an entity and the parts that support it, one `DeleteEntity` each, as one step.
 * Other parts that rested on them stay where their other mates hold them, or become
 * unplaced; the incomplete status says which.
 */
export function remove(session: Session, entity: EntityId): RemoveResult {
  // A panel a bookcase holds is deleted only with its bookcase: on its own it would take
  // every shelf pin in it off its peg.
  const model = session.editor.model;
  const holder = heldBy(model, entity);
  if (holder !== undefined) {
    const name = (id: EntityId) =>
      model.entities.get(id)?.components.label ?? id;
    return {
      ok: false,
      violations: [
        {
          code: "held-by-template",
          message: `${name(entity)} is not deleted on its own: it is part of ${name(holder)}`,
          entity,
        },
      ],
    };
  }
  // A fork, so the session's own editor is never changed.
  const editor = session.editor.fork();
  const typeRef = editor.model.entities.get(entity)?.components.instanceOf;
  const what = typeRef ? labelOf(editor, typeRef) : "group";
  // A group that holds its members, such as a bookcase, goes whole: its panels, shelves
  // and pins with it. Any other group leaves its parts standing.
  const whole = holdsMembers(model, entity);
  const supports = whole ? [] : supportingParts(editor.model, entity);
  const parts = whole ? wholeOf(model, entity) : [entity, ...supports];
  // What stands on a part, such as a vase on a table, goes with it (decided with the
  // owner); deleted first, so nothing is left unplaced along the way.
  const standing = parts
    .flatMap((p) => standingOn(editor.model, p))
    .filter((p) => !parts.includes(p));
  const targets = [...standing, ...parts];
  const commands: Command[] = targets.map((e) => ({
    type: "DeleteEntity",
    entity: e,
  }));
  for (const command of commands) {
    const result = editor.dispatch(command);
    if (!result.ok) return result;
  }
  // The core keeps a deleted group's members where they were, each with a transform in
  // the world; one standing on a floor gives it up again, so its floor mate alone places
  // it and it moves with its room (see "The tree is composition; mates give the place").
  if (!whole) {
    for (const member of model.entities.get(entity)?.components.members ?? []) {
      if (!editor.model.entities.has(member)) continue;
      // One on another's top, such as the plant on the table, is placed by that mate.
      const failed = topOf(editor.model, member)
        ? parentOnTop(editor, commands, member)
        : settleOn(editor, commands, member);
      if (failed) return failed;
    }
  }
  const name = session.editor.model.entities.get(entity)?.components.label;
  const step: Step = {
    seq: session.steps.length + 1,
    label: whole
      ? `Delete ${name ?? `${what} ${entity}`} with its ${targets.length - 1} parts`
      : `Delete ${name ?? `${what} ${entity}`}${withSupports(supports.length)}${withStanding(standing.length)}`,
    entity,
    created: [],
    commands,
  };
  return { ok: true, ...recorded(session, step) };
}

export type ActionResult =
  | { ok: true; session: Session; step: Step }
  | { ok: false; violations: readonly Violation[] };

/** Records an action tried on a fresh editor as the session's next step. */
/**
 * `commands`, sent to `editor` already, and the one that puts `entity` on the floor it
 * has come to, or off the one it left, if it stands free (see "Standing on a room's
 * floor" in the spec).
 */
function regroundOn(
  editor: Editor,
  entity: EntityId,
  commands: readonly Command[],
): Commands {
  const out = [...commands];
  const failed = standAgainOn(editor, out, entity);
  return failed ?? { ok: true, commands: out };
}

function asStep(
  session: Session,
  result: Commands,
  label: string,
  entity: EntityId,
): ActionResult {
  if (!result.ok) return result;
  const step: Step = {
    seq: session.steps.length + 1,
    label,
    entity,
    created: [],
    commands: result.commands,
  };
  return { ok: true, ...recorded(session, step) };
}

/** Makes the commands that create new entities, with ids and labels as `attach` gives them. */
export interface Maker {
  /**
   * A `CreateEntity` for a new part of `type`. Its id comes from the session's source of
   * ids, or is the next free one; with a source, it is also labelled, such as "Chair 2".
   */
  part(
    type: TypeRef,
    links?: { transform?: Transform; parent?: EntityId },
  ): Extract<Command, { type: "CreateEntity" }>;
  /**
   * A `CreateEntity` for a new group, labelled with `name` and the lowest free number,
   * such as "Dining set 1". `kind` names what it is for its id, such as "dining-set".
   * With `template`, it is a group placed from that template.
   */
  group(
    kind: string,
    name: string,
    links?: { transform?: Transform; parent?: EntityId; template?: TypeRef },
  ): Extract<Command, { type: "CreateEntity" }>;
}

/** The lowest numbered label `name n` that no entity has. */
function freeName(model: Model, name: string, taken: ReadonlySet<string>) {
  const used = new Set(taken);
  for (const e of model.entities.values())
    if (e.components.label) used.add(e.components.label);
  for (let n = 1; ; n++) if (!used.has(`${name} ${n}`)) return `${name} ${n}`;
}

function makerFor(session: Session, editor: Editor): Maker {
  // Ids and labels handed out but perhaps not yet sent, so two in a row differ.
  const ids = new Set<EntityId>();
  const labels = new Set<string>();
  const id = (type: TypeRef) => {
    if (session.newId) {
      const made = session.newId(type);
      ids.add(made);
      return made;
    }
    const base = type.split("@")[0] ?? type;
    for (let n = 1; ; n++) {
      const made = `${base}-${n}`;
      if (!editor.model.entities.has(made) && !ids.has(made)) {
        ids.add(made);
        return made;
      }
    }
  };
  const label = (name: string) => {
    const made = freeName(editor.model, name, labels);
    labels.add(made);
    return made;
  };
  return {
    part(type, links = {}) {
      const name = editor.model.types.get(type)?.label;
      return {
        type: "CreateEntity",
        id: id(type),
        instanceOf: type,
        ...(session.newId ? { label: label(name ?? type) } : {}),
        ...links,
      };
    },
    group(kind, name, links = {}) {
      return {
        type: "CreateEntity",
        id: id(kind),
        label: label(name),
        ...links,
      };
    },
  };
}

/**
 * A domain's own action, as one step: `run` sends its commands to a fork of the session's
 * editor (making new entities with the maker) and returns them, or the violations that
 * stopped it. The commands are then recorded as one action, so undo takes it back whole.
 * The session is unchanged on failure. This is how a domain package adds actions without
 * the authoring layer knowing the domain.
 */
export function act(
  session: Session,
  run: (
    editor: Editor,
    make: Maker,
  ) =>
    | {
        ok: true;
        commands: Command[];
        label: string;
        entity: EntityId;
        created?: EntityId[];
      }
    | { ok: false; violations: readonly Violation[] },
): ActionResult {
  const editor = session.editor.fork();
  const result = run(editor, makerFor(session, editor));
  if (!result.ok) return result;
  const step: Step = {
    seq: session.steps.length + 1,
    label: result.label,
    entity: result.entity,
    created: result.created ?? [],
    commands: result.commands,
  };
  return { ok: true, ...recorded(session, step) };
}

/** Puts `member` in the assembly `group`, as one step (see `addToAssemblyOn`). */
export function addToAssembly(
  session: Session,
  group: EntityId,
  member: EntityId,
): ActionResult {
  const editor = session.editor.fork();
  return asStep(
    session,
    addToAssemblyOn(editor, group, member),
    `Add ${called(editor.model, member)} to ${called(editor.model, group)}`,
    member,
  );
}

/** Moves `entity` with everything under it, as one step (see `moveOn`). */
export function move(
  session: Session,
  entity: EntityId,
  transform: Transform,
): ActionResult {
  const editor = session.editor.fork();
  // A set nested in another that is placed from it keeps the outer one placed.
  const pinned: Command[] = [];
  const failed = pinOn(editor, pinned, entity);
  const moved = failed ?? moveOn(editor, entity, transform);
  return asStep(
    session,
    moved.ok
      ? regroundOn(editor, entity, [...pinned, ...moved.commands])
      : moved,
    `Move ${called(editor.model, entity)}`,
    entity,
  );
}
