// The browser's editing session. Every change goes through the core's command
// pipeline; this module only decides which commands to send for a gesture and keeps
// the gestures so they can be undone. It holds no model rules of its own: whether a
// part fits is always the core's verdict.

import {
  type Catalog,
  type Command,
  type ConnectorRef,
  createEditor,
  type Editor,
  type EntityId,
  type TypeRef,
  type Violation,
} from "@space-model/core";
import { demoShelfCatalog } from "@space-model/storage";
import {
  attachingConnectors,
  distance,
  kindsMatingWith,
  openConnectors,
  type Spot,
} from "./scene.js";

/** One user gesture, such as "attach a shelf", and the commands it became. */
export interface Step {
  /** Position in the session, from 1; unique even when steps name the same entity. */
  readonly seq: number;
  readonly label: string;
  readonly entity: EntityId;
  readonly commands: readonly Command[];
}

export interface Session {
  readonly catalog: Catalog;
  /** Commands that set the scene; they are not undoable. */
  readonly seed: readonly Command[];
  readonly steps: readonly Step[];
  readonly editor: Editor;
}

export type AttachResult =
  | { ok: true; session: Session; step: Step; mates: number }
  | { ok: false; violations: readonly Violation[] };

/** The group new parts join, as in the CLI's example unit. */
export const UNIT = "unit";

/** Two side panels standing 0.6 m apart, as in the CLI's shelving-unit example. */
export const demoSeed: readonly Command[] = [
  { type: "CreateEntity", id: UNIT, label: "Bookcase" },
  {
    type: "CreateEntity",
    id: "panel-left",
    instanceOf: "side-panel@1",
    transform: { position: [0, 0, 0] },
  },
  {
    type: "CreateEntity",
    id: "panel-right",
    instanceOf: "side-panel@1",
    transform: { position: [0.636, 0, 0.288], yaw: Math.PI },
  },
  { type: "AddToGroup", group: UNIT, member: "panel-left" },
  { type: "AddToGroup", group: UNIT, member: "panel-right" },
];

/** Builds an editor by sending the catalog, the seed and every step through the pipeline. */
function replay(
  catalog: Catalog,
  seed: readonly Command[],
  steps: readonly Step[],
): Editor {
  const editor = createEditor({ actor: "web" });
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

export function startSession(
  catalog: Catalog = demoShelfCatalog,
  seed: readonly Command[] = demoSeed,
): Session {
  return { catalog, seed, steps: [], editor: replay(catalog, seed, []) };
}

/** Takes back the last gesture by replaying the ones before it. */
export function undo(session: Session): Session {
  if (session.steps.length === 0) return session;
  const steps = session.steps.slice(0, -1);
  return {
    ...session,
    steps,
    editor: replay(session.catalog, session.seed, steps),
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

function isMated(editor: Editor, ref: ConnectorRef): boolean {
  const mates = editor.model.entities.get(ref.entity)?.components.mates ?? [];
  return mates.some(
    (m) =>
      m.connector === ref.connector &&
      m.at?.[0] === ref.at?.[0] &&
      m.at?.[1] === ref.at?.[1],
  );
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
    if (isMated(editor, from)) continue;
    for (const [otherId, other] of editor.model.entities) {
      if (otherId === id || !other.components.instanceOf) continue;
      for (const name of plainConnectors(editor, other.components.instanceOf)) {
        const to = { entity: otherId, connector: name };
        if (isMated(editor, to)) continue;
        const command: Command = { type: "Connect", from, to };
        if (editor.dispatch(command).ok) {
          sent.push(command);
          break;
        }
      }
      if (isMated(editor, from)) break;
    }
  }
  return sent;
}

/**
 * Attaches a new part of `type` at `target`, a connector on a part already placed.
 * Tries each of the part's connectors against the target and keeps the attempt that
 * ends up with the most mates; the core rejects connectors that do not fit. If every
 * attempt is rejected, the session is unchanged and the core's violations are returned.
 */
export function attach(
  session: Session,
  type: TypeRef,
  target: ConnectorRef,
): AttachResult {
  const id = nextId(session.editor, type);
  const label = session.editor.model.types.get(type)?.label ?? type;
  let best: { editor: Editor; commands: Command[] } | undefined;
  let violations: readonly Violation[] = [];

  const connectors = attachingConnectors(session.editor.model, type);
  for (const { name: connector } of connectors) {
    // Each attempt starts from the current state; an accepted mate cannot be taken back.
    const editor = replay(session.catalog, session.seed, session.steps);
    const commands: Command[] = [
      { type: "CreateEntity", id, instanceOf: type },
      { type: "Connect", from: { entity: id, connector }, to: target },
    ];
    const rejected = commands.map((c) => editor.dispatch(c)).find((r) => !r.ok);
    if (rejected && !rejected.ok) {
      // Report the first attempt: the part's first connector is the natural one.
      if (violations.length === 0) violations = rejected.violations;
      continue;
    }
    commands.push(...closeLoops(editor, id, type));
    const join: Command = { type: "AddToGroup", group: UNIT, member: id };
    if (editor.model.entities.has(UNIT) && editor.dispatch(join).ok) {
      commands.push(join);
    }
    if (!best || matesOf(editor, id) > matesOf(best.editor, id)) {
      best = { editor, commands };
    }
  }

  if (!best) {
    return {
      ok: false,
      violations:
        violations.length > 0
          ? violations
          : [
              {
                code: "no-connector",
                message: `${label} has no connector to attach with`,
              },
            ],
    };
  }
  const step: Step = {
    seq: session.steps.length + 1,
    label: `Attach ${label.toLowerCase()} ${id}`,
    entity: id,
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

export type RemoveResult =
  | { ok: true; session: Session; step: Step }
  | { ok: false; violations: readonly Violation[] };

/**
 * Deletes an entity with one `DeleteEntity` command. Parts that rested on it stay where
 * their other mates hold them, or become unplaced; the incomplete status says which.
 */
export function remove(session: Session, entity: EntityId): RemoveResult {
  // A fresh editor, so the session's own editor is never changed in place.
  const editor = replay(session.catalog, session.seed, session.steps);
  const typeRef = editor.model.entities.get(entity)?.components.instanceOf;
  const what = typeRef
    ? (editor.model.types.get(typeRef)?.label ?? typeRef).toLowerCase()
    : "group";
  const command: Command = { type: "DeleteEntity", entity };
  const result = editor.dispatch(command);
  if (!result.ok) return result;
  const step: Step = {
    seq: session.steps.length + 1,
    label: `Delete ${what} ${entity}`,
    entity,
    commands: [command],
  };
  return {
    ok: true,
    session: { ...session, steps: [...session.steps, step], editor },
    step,
  };
}

/** Spots further than this (metres) from a waiting connector are not tried by `snugSpots`. */
const NEAR = 0.05;
/** With this many spots or fewer, `snugSpots` tries them all. */
const FEW = 24;

/**
 * The spots where a new part of `type` would make more than one connection, so that it
 * also completes something already there, such as the hole under a waiting shelf seat.
 * Each candidate is tried through the pipeline with `attach`, so the core decides.
 * Trying every spot would be slow with many of them, so beyond `FEW` only spots near a
 * waiting connector are tried: an open connector the new part could mate with that is
 * not itself a spot. Proximity is a shortcut, never a verdict; a part whose other
 * connectors only mate with spots (a shelf among many loose pins) then gets no marks.
 */
export function snugSpots(
  session: Session,
  type: TypeRef,
  spots: readonly Spot[],
): Set<string> {
  let candidates: readonly Spot[] = spots;
  if (spots.length > FEW) {
    const model = session.editor.model;
    const kinds = kindsMatingWith(model, type);
    const isSpot = new Set(spots.map((s) => s.key));
    const waiting = openConnectors(model, (k) => kinds.has(k)).filter(
      (o) => !isSpot.has(o.key),
    );
    candidates = spots.filter((s) =>
      waiting.some(
        (o) =>
          o.ref.entity !== s.ref.entity &&
          distance(o.position, s.position) < NEAR,
      ),
    );
  }
  const out = new Set<string>();
  for (const spot of candidates) {
    const result = attach(session, type, spot.ref);
    if (result.ok && result.mates > 1) out.add(spot.key);
  }
  return out;
}
