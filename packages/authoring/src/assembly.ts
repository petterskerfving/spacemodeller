// Assemblies (see the spec, "Assemblies"): a group that is an ancestor of all its members,
// and moving an entity with everything under it, re-plugging what must stay plugged in.

import {
  type Command,
  type ConnectorRef,
  connectorDefinition,
  type Editor,
  type EntityId,
  holderIn,
  type Model,
  setOfSlotGroup,
  type Transform,
  type Violation,
} from "@space-model/core";
import {
  compatibleKinds,
  connectorPosition,
  distance,
  openConnectors,
} from "./connectors.js";

/** Within this distance (metres) a connector is tried as the one a moved part lands on. */
const LANDING = 1e-3;

export type Commands =
  | { ok: true; commands: Command[] }
  | { ok: false; violations: readonly Violation[] };

function fail(code: string, message: string, entity: EntityId): Commands {
  return { ok: false, violations: [{ code, message, entity }] };
}

/**
 * The template group that holds `entity`, if one does: its parent, when that is a group
 * placed from a template that says `membersMoveAlone: false` and `entity` is a member
 * and an article (a part whose type has categories). A bookcase holds its side panels;
 * its shelves have no categories, so it does not hold them.
 */
export function heldBy(model: Model, entity: EntityId): EntityId | undefined {
  const e = model.entities.get(entity);
  const type = e?.components.instanceOf;
  if (!type || (model.types.get(type)?.categories?.length ?? 0) === 0)
    return undefined;
  // Its parent, or, for an article in a slot group, the set the slot group is in.
  const parent = e?.components.parent;
  const set =
    parent === undefined
      ? undefined
      : (setOfSlotGroup(model, parent) ?? parent);
  const template =
    set === undefined
      ? undefined
      : model.entities.get(set)?.components.template;
  if (
    set === undefined ||
    template === undefined ||
    model.templates.get(template)?.membersMoveAlone !== false ||
    holderIn(model, set, entity) === undefined
  )
    return undefined;
  return set;
}

const called = (model: Model, id: EntityId) =>
  model.entities.get(id)?.components.label ?? id;

/** Sends commands to `editor` in order; the first rejection ends it. */
function send(editor: Editor, commands: readonly Command[]): Commands {
  for (const command of commands) {
    const result = editor.dispatch(command);
    if (!result.ok) return result;
  }
  return { ok: true, commands: [...commands] };
}

/**
 * Puts `member` in the assembly `group`: a member of the group and its child, keeping
 * where it is in the world. Sends the commands to `editor`, which is left part-way on
 * failure (a member of the group but not its child, if `SetParent` is rejected), so use a
 * scratch editor. A part already in an assembly (one with a parent) is refused until parts
 * can be taken out of a group.
 */
export function addToAssemblyOn(
  editor: Editor,
  group: EntityId,
  member: EntityId,
): Commands {
  const parent = editor.model.entities.get(member)?.components.parent;
  if (parent !== undefined) {
    return fail(
      "already-in-assembly",
      `${member} already moves with ${parent}; take it out of that assembly first`,
      member,
    );
  }
  return send(editor, [
    { type: "AddToGroup", group, member },
    { type: "SetParent", entity: member, parent: group },
  ]);
}

/**
 * Whether `group` is deleted with everything in it: a set placed from a template, such as
 * a dining set or a bookcase (see "A set is deleted whole" in the spec).
 */
export function deletedWhole(model: Model, group: EntityId): boolean {
  return model.entities.get(group)?.components.template !== undefined;
}

/**
 * Everything a set takes with it when deleted (see `deletedWhole`): the group, its
 * members, and everything under any of them in the parent tree, the deepest first so
 * each part goes before what it rests on. Slot groups are left out: the core deletes them
 * with their set.
 */
export function wholeOf(model: Model, group: EntityId): EntityId[] {
  const roots = [
    group,
    ...(model.entities.get(group)?.components.members ?? []),
  ];
  const all = new Set<EntityId>();
  for (const root of roots) for (const id of subtree(model, root)) all.add(id);
  const depth = (id: EntityId): number => {
    let d = 0;
    for (
      let p = model.entities.get(id)?.components.parent;
      p !== undefined;
      d++
    )
      p = model.entities.get(p)?.components.parent;
    return d;
  };
  return [...all]
    .filter((id) => setOfSlotGroup(model, id) === undefined)
    .sort((a, b) => depth(b) - depth(a));
}

/** An entity and everything under it in the parent tree. */
function subtree(model: Model, root: EntityId): Set<EntityId> {
  const out = new Set<EntityId>([root]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of model.entities.values()) {
      const parent = e.components.parent;
      if (parent !== undefined && out.has(parent) && !out.has(e.id)) {
        out.add(e.id);
        grew = true;
      }
    }
  }
  return out;
}

function refOf(
  entity: EntityId,
  connector: string,
  at?: readonly [number, number],
): ConnectorRef {
  return at ? { entity, connector, at } : { entity, connector };
}

function isRequired(model: Model, ref: ConnectorRef): boolean {
  const type = model.entities.get(ref.entity)?.components.instanceOf;
  return (
    model.types
      .get(type ?? "")
      ?.connectors?.find((c) => c.name === ref.connector)?.required === true
  );
}

/**
 * Moves `entity` to `transform` (relative to its parent, if any) with everything under
 * it, as the user means it. Mates between what moves and what stays are taken apart
 * first, except those of a line that moves: what hangs on it goes along. Afterwards every required connector among them, such as a pin's peg, is
 * plugged into an open connector it lands on, nearest first; if one finds none, the
 * move fails. Other mates stay apart, so a frame moved away from its neighbour splits
 * from it. Sends the commands to `editor`, which is left part-way on failure.
 */
export function moveOn(
  editor: Editor,
  entity: EntityId,
  transform: Transform,
): Commands {
  const model = editor.model;
  if (!model.entities.has(entity)) {
    return fail("unknown-entity", `Entity ${entity} does not exist`, entity);
  }
  // A held article, such as a bookcase's side panel, moves only with its group.
  const holder = heldBy(model, entity);
  if (holder !== undefined) {
    return fail(
      "held-by-template",
      `${called(model, entity)} moves only with ${called(model, holder)}`,
      entity,
    );
  }
  const moving = subtree(model, entity);

  // Mates that cross from what moves to what stays, seen from the moving side. A part
  // hung on a line that moves is placed from it and goes along, so that mate stays.
  const crossing: { mine: ConnectorRef; theirs: ConnectorRef }[] = [];
  for (const id of moving) {
    for (const mate of model.entities.get(id)?.components.mates ?? []) {
      if (moving.has(mate.other.entity)) continue;
      const mine = connectorDefinition(model, {
        entity: id,
        connector: mate.connector,
      });
      if (mine?.line || mine?.surface) continue;
      crossing.push({
        mine: refOf(id, mate.connector, mate.at),
        theirs: mate.other,
      });
    }
  }

  const commands: Command[] = [];
  const sent = send(editor, [
    ...crossing.map(
      ({ mine, theirs }): Command => ({
        type: "Disconnect",
        from: mine,
        to: theirs,
      }),
    ),
    { type: "MoveEntity", entity, transform },
  ]);
  if (!sent.ok) return sent;
  commands.push(...sent.commands);

  for (const { mine } of crossing) {
    if (!isRequired(editor.model, mine)) continue;
    const plugged = plug(editor, mine, moving);
    if (!plugged.ok) return plugged;
    commands.push(...plugged.commands);
  }
  return { ok: true, commands };
}

/** Mates `ref` with the nearest open connector it lands on, outside `moving`. */
function plug(
  editor: Editor,
  ref: ConnectorRef,
  moving: ReadonlySet<EntityId>,
): Commands {
  const model = editor.model;
  const position = connectorPosition(model, ref);
  const type = model.entities.get(ref.entity)?.components.instanceOf;
  const kind = model.types
    .get(type ?? "")
    ?.connectors?.find((c) => c.name === ref.connector)?.kind;
  let violations: readonly Violation[] | undefined;
  if (position && kind) {
    const kinds = compatibleKinds(model, kind);
    const near = openConnectors(model, (k) => kinds.has(k))
      .filter((o) => !moving.has(o.ref.entity))
      .map((o) => ({ o, d: distance(o.position, position) }))
      .filter(({ d }) => d < LANDING)
      .sort((a, b) => a.d - b.d);
    for (const { o } of near) {
      const command: Command = { type: "Connect", from: ref, to: o.ref };
      const result = editor.dispatch(command);
      if (result.ok) return { ok: true, commands: [command] };
      violations ??= result.violations;
    }
  }
  return {
    ok: false,
    violations: violations ?? [
      {
        code: "support-not-held",
        message: `${ref.entity} has nothing to put its ${ref.connector} in at the new place`,
        entity: ref.entity,
      },
    ],
  };
}
