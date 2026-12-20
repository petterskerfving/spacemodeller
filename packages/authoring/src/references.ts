// Placing a model in another by reference (see "Placing a model by reference" in the
// spec). Generic: nothing here knows what the referenced model holds. A group offers its
// parts' open point connectors; a reference stores them and mates those that fit where it
// stands; a selection can be copied into a model of its own and replaced by a reference.

import {
  type Command,
  connectorDefinition,
  connectorsOf,
  covers,
  type Editor,
  type EntityId,
  isSlotGroup,
  type Model,
  type ModelReference,
  modelReferenceOf,
  type OfferedConnector,
  REFERENCE,
  type Vec3,
  type Violation,
} from "@space-model/core";
import type { Commands } from "./assembly.js";
import { compatibleKinds, isMated, placement } from "./connectors.js";
import { frameOf, normalizeYaw, worldOf } from "./hosts.js";
import { nearestAlong, nearestUp } from "./lines.js";
import { type ActionResult, act, type Session } from "./session.js";

/** How near (metres) a connector must be to one it would mate with to be fitted. */
export const FIT = 0.001;

function fail(
  code: string,
  message: string,
  entity: EntityId,
): { ok: false; violations: Violation[] } {
  return { ok: false, violations: [{ code, message, entity }] };
}

/** The entity and everything in it: its members and its children, all the way down. */
export function partsOf(model: Model, root: EntityId): Set<EntityId> {
  const out = new Set<EntityId>();
  const children = new Map<EntityId, EntityId[]>();
  for (const [id, e] of model.entities) {
    const parent = e.components.parent;
    if (parent !== undefined)
      children.set(parent, [...(children.get(parent) ?? []), id]);
  }
  const visit = (id: EntityId) => {
    if (out.has(id) || !model.entities.has(id)) return;
    out.add(id);
    for (const m of model.entities.get(id)?.components.members ?? []) visit(m);
    for (const c of children.get(id) ?? []) visit(c);
  };
  visit(root);
  return out;
}

/** What a reference places: the parts of `group`, or of the whole model without one. */
export function placedParts(model: Model, group?: EntityId): Set<EntityId> {
  return group === undefined
    ? new Set(model.entities.keys())
    : partsOf(model, group);
}

/**
 * What a group (or, without one, the whole model) offers a model it is placed in: every
 * point connector of a part in it that is not mated within it, named `<part>.<connector>`, where it is in the group's
 * model's world. Guides, lines, surfaces and lattices are left out. A connector stays
 * required as its type says, unless one standing in for it is mated within the group.
 */
export function offeredConnectors(
  model: Model,
  group?: EntityId,
): OfferedConnector[] {
  const inside = placedParts(model, group);
  const out: OfferedConnector[] = [];
  for (const id of inside) {
    const entity = model.entities.get(id);
    const typeRef = entity?.components.instanceOf;
    const at = placement(model, id);
    if (!entity || typeRef === undefined || !at) continue;
    const defs = model.types.get(typeRef)?.connectors ?? [];
    const mates = entity.components.mates ?? [];
    const matedInside = (name: string) =>
      mates.some((m) => m.connector === name && inside.has(m.other.entity));
    for (const def of defs) {
      if (def.line || def.surface || def.grid || def.snap) continue;
      if (matedInside(def.name)) continue;
      const stoodInFor = defs.some(
        (d) => d.instead === def.name && matedInside(d.name),
      );
      const frame = worldOf(at, frameOf(def));
      out.push({
        name: `${id}.${def.name}`,
        kind: def.kind,
        frame: { position: frame.position, yaw: normalizeYaw(frame.yaw) },
        ...(def.required === undefined || stoodInFor
          ? {}
          : { required: def.required }),
      });
    }
  }
  return out;
}

const close = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= FIT;

/**
 * Mates each open point connector of `ref` (its type's, or those a domain module derives,
 * such as a model reference's) that lies where a connector it mates with is, within
 * `FIT`, dispatching each on `editor` as it goes. Guides and parts within it are left
 * out, or those in `except` when given. What does not fit stays open. The commands sent,
 * in order.
 */
export function fitOn(
  editor: Editor,
  ref: EntityId,
  except?: ReadonlySet<EntityId>,
): Command[] {
  const sent: Command[] = [];
  const inside = except ?? partsOf(editor.model, ref);
  for (const offered of connectorsOf(editor.model, ref)) {
    if (offered.line || offered.surface || offered.grid || offered.snap)
      continue;
    const model = editor.model;
    const mine = { entity: ref, connector: offered.name };
    const at = placement(model, ref);
    if (!at || isMated(model, mine)) continue;
    // Met already by a stand-in, as a hood's back is by its hold on a stove's line.
    if (
      connectorsOf(model, ref).some(
        (d) =>
          d.instead === offered.name &&
          isMated(model, { entity: ref, connector: d.name }),
      )
    )
      continue;
    const world = worldOf(at, frameOf(offered));
    const kinds = compatibleKinds(model, offered.kind);
    for (const [id] of model.entities) {
      if (inside.has(id) || !placement(model, id)) continue;
      let done = false;
      for (const def of connectorsOf(model, id)) {
        if (!kinds.has(def.kind) || def.grid || def.snap) continue;
        const theirs = { entity: id, connector: def.name };
        let command: Command;
        if (def.line || def.surface) {
          const along = nearestAlong(
            model,
            { part: mine, line: theirs, along: 0 },
            world.position,
          );
          if (along === undefined) continue;
          const up = def.surface
            ? nearestUp(model, theirs, world.position)
            : undefined;
          if (def.surface && up === undefined) continue;
          // Only where it reaches, as a room's floor reaches its outline.
          if (!covers(model, theirs, world.position)) continue;
          command = {
            type: "Connect",
            from: mine,
            to: theirs,
            along,
            ...(up === undefined ? {} : { up }),
          };
        } else {
          const there = placement(model, id);
          if (!there || isMated(model, theirs)) continue;
          if (!close(worldOf(there, frameOf(def)).position, world.position))
            continue;
          command = { type: "Connect", from: mine, to: theirs };
        }
        // The core refuses a mate that would not close: then it does not fit here.
        if (editor.dispatch(command).ok) {
          sent.push(command);
          done = true;
          break;
        }
      }
      if (done) break;
    }
  }
  return sent;
}

/**
 * What `id` stands under in `model`, past its row: a part in a row stands under its
 * row's parent, as the row lets its parts be taken out of it.
 */
function ownerIn(model: Model, id: EntityId): EntityId | undefined {
  const parent = model.entities.get(id)?.components.parent;
  if (parent === undefined) return undefined;
  const row = model.entities.get(parent)?.components;
  return row?.rowType !== undefined ? row.parent : parent;
}

/** The first mate of a reference with a line or surface: the one it moves along. */
export function primaryMateOf(model: Model, ref: EntityId) {
  return (model.entities.get(ref)?.components.mates ?? []).find(
    (m) => m.along !== undefined,
  );
}

/**
 * The commands that copy `selection` (with everything in it) into `editor`, a model with
 * the same catalogs, as one group `group` labelled `label`, standing where it stood in
 * `source`. Mates within the selection are kept; a part held only by something left out
 * gets a transform in the world. Refused when part of the selection is in a group or
 * held by a parent it leaves out (`part-of-a-group`), but for a row: a row lets its
 * parts be taken out of it, as they leave it any other way (decided with the owner
 * 20 Dec 2026), so rows are not copied, and the parts copied make rows of their own as
 * their backs are connected in the copy, under what their rows stood under. A row's own
 * parent is still taken whole, and the rows made at the top of the copy are in `group`.
 */
export function copyOn(
  editor: Editor,
  source: Model,
  selection: readonly EntityId[],
  group: EntityId,
  label: string,
): Commands {
  const inside = new Set<EntityId>();
  for (const id of selection)
    for (const part of partsOf(source, id)) inside.add(part);
  const groupOf = new Map<EntityId, EntityId>();
  for (const [id, e] of source.entities)
    for (const m of e.components.members ?? []) groupOf.set(m, id);
  const isRow = (id: EntityId | undefined) =>
    id !== undefined &&
    source.entities.get(id)?.components.rowType !== undefined;
  for (const id of inside) {
    const parent = ownerIn(source, id);
    const holder = groupOf.get(id);
    const outsideParent = parent !== undefined && !inside.has(parent);
    const outsideHolder = holder !== undefined && !inside.has(holder);
    if (outsideParent || outsideHolder)
      return fail(
        "part-of-a-group",
        `${id} is part of ${outsideParent ? parent : holder}; take all of it`,
        id,
      );
  }
  const sent: Command[] = [];
  const send = (command: Command): Violation[] | undefined => {
    const result = editor.dispatch(command);
    if (!result.ok) return [...result.violations];
    sent.push(command);
    return undefined;
  };
  // Parents before children, groups before their members.
  const depth = (id: EntityId): number => {
    const p = ownerIn(source, id);
    const g = groupOf.get(id);
    return 1 + Math.max(p ? depth(p) : 0, g ? depth(g) : 0);
  };
  const order = [...inside]
    .filter((id) => !isSlotGroup(source, id) && !isRow(id))
    .sort((a, b) => depth(a) - depth(b));
  for (const id of order) {
    const c = source.entities.get(id)?.components;
    if (!c) continue;
    const owner = ownerIn(source, id);
    const failed = send({
      type: "CreateEntity",
      id,
      ...(c.label === undefined ? {} : { label: c.label }),
      ...(c.instanceOf === undefined ? {} : { instanceOf: c.instanceOf }),
      ...(c.template === undefined ? {} : { template: c.template }),
      ...(c.transform === undefined ? {} : { transform: c.transform }),
      ...(owner === undefined ? {} : { parent: owner }),
      ...(c.selectsFirst === true ? { selectsFirst: true as const } : {}),
      ...(c.ext === undefined ? {} : { ext: c.ext }),
    });
    if (failed) return { ok: false, violations: failed };
    for (const b of c.behaviours ?? []) {
      const f = send({ type: "AttachBehaviour", entity: id, behaviour: b });
      if (f) return { ok: false, violations: f };
    }
  }
  // Members: a set's by their slots, routed by the core to its slot groups.
  for (const id of order) {
    const c = source.entities.get(id)?.components;
    if (!c?.members) continue;
    const slotOf = new Map(
      Object.entries(c.slots ?? {}).map(([slot, m]) => [m, slot]),
    );
    const members = c.template
      ? [
          ...Object.values(c.slots ?? {}),
          ...partsOf(source, id).values(),
        ].filter(
          (m, i, all) =>
            all.indexOf(m) === i &&
            m !== id &&
            !isSlotGroup(source, m) &&
            (slotOf.has(m) || groupOf.get(m) === id),
        )
      : c.members;
    for (const member of members) {
      if (
        (editor.model.entities.get(id)?.components.members ?? []).includes(
          member,
        )
      )
        continue;
      const slot = slotOf.get(member);
      const f = send({
        type: "AddToGroup",
        group: id,
        member,
        ...(slot === undefined ? {} : { slot }),
      });
      if (f) return { ok: false, violations: f };
    }
  }
  // Mates within the selection, each once, the point side placed from the other.
  const seen = new Set<string>();
  const crossing = new Set<EntityId>();
  for (const id of order) {
    for (const m of source.entities.get(id)?.components.mates ?? []) {
      if (!inside.has(m.other.entity)) {
        crossing.add(id);
        continue;
      }
      const a = `${id}/${m.connector}`;
      const b = `${m.other.entity}/${m.other.connector}`;
      const key = [a, b].sort().join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      const line = connectorDefinition(source, m.other);
      const pointIsMine = !(line?.line || line?.surface);
      const mine = {
        entity: id,
        connector: m.connector,
        ...(m.at ? { at: m.at } : {}),
      };
      const command: Command = {
        type: "Connect",
        from: pointIsMine ? mine : m.other,
        to: pointIsMine ? m.other : mine,
        ...(m.along === undefined ? {} : { along: m.along }),
        ...(m.up === undefined ? {} : { up: m.up }),
        ...(m.yaw === undefined ? {} : { yaw: m.yaw }),
      };
      const f = send(command);
      if (f) {
        // The other way round, for a mate placed from the other side.
        const back = send({ ...command, from: command.to, to: command.from });
        if (back) return { ok: false, violations: f };
      }
    }
  }
  // What a mate left out held now stands where it stood, in the world: parts that lost
  // such a mate first, so a row stands by the part that stood on its wall.
  const unplaced = () =>
    order.filter(
      (id) =>
        editor.model.entities.get(id)?.components.instanceOf !== undefined &&
        ownerIn(editor.model, id) === undefined &&
        !placement(editor.model, id),
    );
  for (let left = unplaced(); left.length > 0; left = unplaced()) {
    const id = left.find((e) => crossing.has(e)) ?? (left[0] as EntityId);
    const at = placement(source, id);
    if (!at)
      return fail("unplaced", `${id} is not placed where it stands now`, id);
    const f = send({
      type: "MoveEntity",
      entity: id,
      transform: { position: at.position, yaw: at.yaw },
    });
    if (f) return { ok: false, violations: f };
  }
  // The group, holding what is at the top of the selection.
  const f = send({ type: "CreateEntity", id: group, label });
  if (f) return { ok: false, violations: f };
  // A part in a row at the top of the copy is held by its row.
  const added = new Set<EntityId>();
  for (const id of order) {
    if (ownerIn(source, id) !== undefined || groupOf.has(id)) continue;
    const parent = editor.model.entities.get(id)?.components.parent;
    const member =
      parent !== undefined &&
      editor.model.entities.get(parent)?.components.rowType !== undefined
        ? parent
        : id;
    if (added.has(member)) continue;
    added.add(member);
    const g = send({ type: "AddToGroup", group, member });
    if (g) return { ok: false, violations: g };
  }
  return { ok: true, commands: sent };
}

/**
 * The commands that put `reference` (as entity `id`, labelled `label`) in place of
 * `selection` on `editor`: the reference is made, mates that crossed out of the selection
 * move onto its connectors, the selection is deleted, and the rest is fitted.
 */
export function replaceOn(
  editor: Editor,
  selection: readonly EntityId[],
  id: EntityId,
  label: string,
  reference: ModelReference,
): Commands {
  const source = editor.model;
  const inside = new Set<EntityId>();
  for (const s of selection)
    for (const part of partsOf(source, s)) inside.add(part);
  const offered = new Set(reference.connectors.map((c) => c.name));
  const sent: Command[] = [];
  const send = (command: Command): Violation[] | undefined => {
    const result = editor.dispatch(command);
    if (!result.ok) return [...result.violations];
    sent.push(command);
    return undefined;
  };
  const crossings: Command[] = [];
  const disconnects: Command[] = [];
  for (const part of inside) {
    for (const m of source.entities.get(part)?.components.mates ?? []) {
      if (inside.has(m.other.entity)) continue;
      const name = `${part}.${m.connector}`;
      const mine = {
        entity: part,
        connector: m.connector,
        ...(m.at ? { at: m.at } : {}),
      };
      // Cut from the side that stays, which the reference holds on to by then: so a row
      // the selection is part of does not close up (a row closes up only behind a part
      // whose side is left free, see `row` in the core).
      disconnects.push(
        offered.has(name)
          ? { type: "Disconnect", from: m.other, to: mine }
          : { type: "Disconnect", from: mine, to: m.other },
      );
      if (!offered.has(name)) continue;
      crossings.push({
        type: "Connect",
        from: { entity: id, connector: name },
        to: m.other,
        ...(m.along === undefined ? {} : { along: m.along }),
        ...(m.up === undefined ? {} : { up: m.up }),
        ...(m.yaw === undefined ? {} : { yaw: m.yaw }),
      });
    }
  }
  const made = send({
    type: "CreateEntity",
    id,
    label,
    ...(crossings.length === 0
      ? { transform: { position: [0, 0, 0], yaw: 0 } }
      : {}),
    ext: { [REFERENCE]: reference as never },
  });
  if (made) return { ok: false, violations: made };
  for (const c of crossings) {
    const f = send(c);
    if (f) return { ok: false, violations: f };
  }
  for (const c of disconnects) {
    const f = send(c);
    if (f) return { ok: false, violations: f };
  }
  // Deepest first, so each part goes before what holds it.
  const depth = (e: EntityId): number => {
    const p = source.entities.get(e)?.components.parent;
    return 1 + (p ? depth(p) : 0);
  };
  const doomed = [...inside]
    .filter((e) => !isSlotGroup(source, e))
    .sort((a, b) => depth(b) - depth(a));
  for (const e of doomed) {
    if (!editor.model.entities.has(e)) continue;
    const f = send({ type: "DeleteEntity", entity: e });
    if (f) return { ok: false, violations: f };
  }
  sent.push(...fitOn(editor, id));
  return { ok: true, commands: sent };
}

/** Puts a reference in place of the selection, as one action (see `replaceOn`). */
export function replaceWithReference(
  session: Session,
  selection: readonly EntityId[],
  label: string,
  reference: ModelReference,
): ActionResult {
  return act(session, (editor, make) => {
    const id = make.group("reference", label).id;
    const result = replaceOn(editor, selection, id, label, reference);
    if (!result.ok) return result;
    return {
      ok: true,
      commands: result.commands,
      label: `Place ${label} by reference`,
      entity: id,
      created: [id],
    };
  });
}

/**
 * Moves a reference to a newer version of its model: one action that stores what the
 * group offers there, keeps the mate it moves along if its connector is still offered,
 * lets go of the others and fits it again. With nothing left to place it, it keeps its
 * place in the world with a transform.
 */
export function updateReference(
  session: Session,
  ref: EntityId,
  version: number,
  connectors: readonly OfferedConnector[],
): ActionResult {
  return act(session, (editor) => {
    const model = editor.model;
    const old = modelReferenceOf(model, ref);
    if (!old) return fail("not-a-reference", `${ref} is no reference`, ref);
    const names = new Set(connectors.map((c) => c.name));
    const primary = primaryMateOf(model, ref);
    const keep = primary && names.has(primary.connector) ? primary : undefined;
    const at = placement(model, ref);
    const sent: Command[] = [];
    const send = (command: Command) => {
      const r = editor.dispatch(command);
      if (r.ok) sent.push(command);
      return r;
    };
    for (const m of model.entities.get(ref)?.components.mates ?? []) {
      if (m === keep) continue;
      const r = send({
        type: "Disconnect",
        from: { entity: ref, connector: m.connector },
        to: m.other,
      });
      if (!r.ok) return r;
    }
    if (!keep && !model.entities.get(ref)?.components.transform && at) {
      const r = send({
        type: "MoveEntity",
        entity: ref,
        transform: { position: at.position, yaw: at.yaw },
      });
      if (!r.ok) return r;
    }
    const set = send({
      type: "SetDomainComponent",
      entity: ref,
      component: REFERENCE,
      value: { ...old, version, connectors } as never,
    });
    if (!set.ok) return set;
    sent.push(...fitOn(editor, ref));
    const label = model.entities.get(ref)?.components.label ?? ref;
    return {
      ok: true,
      commands: sent,
      label: `Update ${label} to version ${version}`,
      entity: ref,
    };
  });
}
