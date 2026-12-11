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
  type Editor,
  type EntityId,
  type Model,
  type Transform,
  type TypeRef,
  type Violation,
} from "@space-model/core";
import { addToAssemblyOn, type Commands, moveOn } from "./assembly.js";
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

export interface Session {
  readonly catalog: Catalog;
  /** Commands that set the scene; they are not undoable. */
  readonly seed: readonly Command[];
  readonly steps: readonly Step[];
  /** The group new parts join, if any. */
  readonly group?: EntityId;
  /** Who the session's commands are logged as, such as "web" or "cli". */
  readonly actor: string;
  readonly editor: Editor;
}

export type AttachResult =
  | { ok: true; session: Session; step: Step; mates: number }
  | { ok: false; violations: readonly Violation[] };

/** What a session is replayed from, besides its steps. */
type Scene = Pick<Session, "catalog" | "seed" | "actor">;

/**
 * Builds an editor by sending the catalog, the seed and every step through the
 * pipeline, logged as the session's actor.
 */
function replay(
  { catalog, seed, actor }: Scene,
  steps: readonly Step[],
): Editor {
  const editor = createEditor({ actor });
  const commands: Command[] = [
    { type: "InstallCatalog", catalog },
    ...seed,
    ...steps.flatMap((s) => s.commands),
  ];
  for (const command of commands) {
    const result = editor.dispatch(command);
    if (!result.ok) {
      // Steps were accepted once; the core is deterministic, so this is a bug.
      throw new Error(
        `Replay rejected ${command.type}: ${result.violations.map((v) => v.message).join("; ")}`,
      );
    }
  }
  return editor;
}

/**
 * A session on `catalog`, starting from the `seed` commands. Its commands are logged as
 * `actor` (the client, such as "web"); new parts join `group`.
 */
export function startSession(
  catalog: Catalog,
  seed: readonly Command[],
  options: { actor: string; group?: EntityId },
): Session {
  const { actor, group } = options;
  const editor = replay({ catalog, seed, actor }, []);
  return group === undefined
    ? { catalog, seed, steps: [], actor, editor }
    : { catalog, seed, steps: [], group, actor, editor };
}

/** Takes back the last gesture by replaying the ones before it. */
export function undo(session: Session): Session {
  if (session.steps.length === 0) return session;
  const steps = session.steps.slice(0, -1);
  return {
    ...session,
    steps,
    editor: replay(session, steps),
  };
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

function create(attempt: Attempt, type: TypeRef): EntityId {
  const id = nextId(attempt.editor, type);
  attempt.created.push(id);
  return id;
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
      { type: "CreateEntity", id: sid, instanceOf: support.type },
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
  const group = session.group;

  // Each way, as the commands that put the part (and maybe one support) in place.
  const ways: ((attempt: Attempt) => Tried)[] = [];
  for (const { name } of attachingConnectors(model, type)) {
    ways.push((attempt) => {
      const id = create(attempt, type);
      return send(attempt, [
        { type: "CreateEntity", id, instanceOf: type },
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
          { type: "CreateEntity", id: sid, instanceOf: support.type },
          {
            type: "Connect",
            from: { entity: sid, connector: name },
            to: target,
          },
        ]);
        if (!first.ok) return first;
        const id = nextId(attempt.editor, type);
        attempt.created.unshift(id);
        const placed = send(attempt, [
          { type: "CreateEntity", id, instanceOf: type },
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
    // Each attempt starts from the current state; an accepted mate cannot be taken back.
    const attempt: Attempt = {
      editor: replay(session, session.steps),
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
    if (id !== undefined) {
      const parented = parentParts(attempt, group);
      if (!parented.ok) {
        if (!failed || parented.progress > failed.progress) failed = parented;
        continue;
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
  const supports = best.created.length - 1;
  const step: Step = {
    seq: session.steps.length + 1,
    label: `Attach ${label} ${id}${withSupports(supports)}`,
    entity: id,
    created: best.created,
    commands: best.commands,
  };
  return {
    ok: true,
    session: {
      ...session,
      steps: [...session.steps, step],
      editor: best.editor,
    },
    step,
    mates: matesOf(best.editor, id),
  };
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
  // A fresh editor, so the session's own editor is never changed in place.
  const editor = replay(session, session.steps);
  const typeRef = editor.model.entities.get(entity)?.components.instanceOf;
  const what = typeRef ? labelOf(editor, typeRef) : "group";
  const supports = supportingParts(editor.model, entity);
  const commands: Command[] = [entity, ...supports].map((e) => ({
    type: "DeleteEntity",
    entity: e,
  }));
  for (const command of commands) {
    const result = editor.dispatch(command);
    if (!result.ok) return result;
  }
  const step: Step = {
    seq: session.steps.length + 1,
    label: `Delete ${what} ${entity}${withSupports(supports.length)}`,
    entity,
    created: [],
    commands,
  };
  return {
    ok: true,
    session: { ...session, steps: [...session.steps, step], editor },
    step,
  };
}

export type ActionResult =
  | { ok: true; session: Session; step: Step }
  | { ok: false; violations: readonly Violation[] };

/** Records an action tried on a fresh editor as the session's next step. */
function asStep(
  session: Session,
  editor: Editor,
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
  return {
    ok: true,
    session: { ...session, steps: [...session.steps, step], editor },
    step,
  };
}

/** Puts `member` in the assembly `group`, as one step (see `addToAssemblyOn`). */
export function addToAssembly(
  session: Session,
  group: EntityId,
  member: EntityId,
): ActionResult {
  const editor = replay(session, session.steps);
  return asStep(
    session,
    editor,
    addToAssemblyOn(editor, group, member),
    `Add ${member} to ${group}`,
    member,
  );
}

/** Moves `entity` with everything under it, as one step (see `moveOn`). */
export function move(
  session: Session,
  entity: EntityId,
  transform: Transform,
): ActionResult {
  const editor = replay(session, session.steps);
  return asStep(
    session,
    editor,
    moveOn(editor, entity, transform),
    `Move ${entity}`,
    entity,
  );
}
