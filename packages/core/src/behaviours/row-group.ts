// Rows as entities (see "Rows are entities" in the spec, the second slice): the behaviours
// a row type gives a row (`row-group`) and its parts (`row-member`), and how a row is
// made. A part that lines up in rows is always in a row once it is placed: connecting its
// back makes a row of one (see `forming` in `row.ts`), a side connected to a part of
// another row brings its whole row into that one, a row cut in two becomes two rows, and
// a row left empty is deleted. Pure and deterministic: a row's id comes from its first
// part's.

import type {
  Behaviour,
  Command,
  EntityId,
  Model,
  Reaction,
  TypeRef,
} from "../api.js";
import { relativeFrame, solve } from "../placement.js";
import { rowTypeOf } from "../rows.js";
import { rowOf } from "./row.js";

type Connect = Extract<Command, { type: "Connect" }>;

/** The row `entity` is in: its parent, where that is a row. */
export function rowOfPart(
  model: Model,
  entity: EntityId,
): EntityId | undefined {
  const parent = model.entities.get(entity)?.components.parent;
  return parent !== undefined &&
    model.entities.get(parent)?.components.rowType !== undefined
    ? parent
    : undefined;
}

/** The parts of `row`: its children, in the order the model holds them. */
export function partsOfRow(model: Model, row: EntityId): EntityId[] {
  const parts: EntityId[] = [];
  for (const [id, entity] of model.entities)
    if (entity.components.parent === row) parts.push(id);
  return parts;
}

/**
 * What `entity` lines up in rows as: the row type of its row, or the one its type forms,
 * and what that row stands under (its row's parent, or its own). Only parts alike in both
 * share a row, so a row under one part (a hood's, under its stove) never takes in parts
 * standing elsewhere, and a row's parts all have its row type.
 */
export function rowKindOf(model: Model, entity: EntityId): string {
  const row = rowOfPart(model, entity);
  const own = model.entities.get(row ?? entity)?.components;
  const type = model.entities.get(entity)?.components.instanceOf;
  const kind =
    row !== undefined
      ? own?.rowType
      : (() => {
          const t = type === undefined ? undefined : model.types.get(type);
          return t ? rowTypeOf(t) : undefined;
        })();
  return `${kind ?? ""}|${own?.parent ?? ""}`;
}

/** Whether `connector` is one of the sides `entity` lines up in rows by. */
function isSide(model: Model, entity: EntityId, connector: string): boolean {
  const run = rowOf(model, model.entities.get(entity)?.components.instanceOf);
  return (
    run !== undefined && (run.left === connector || run.right === connector)
  );
}

/**
 * `parts` split into those that hang together side by side, by mates of the sides they
 * line up in rows by, each group in the order of `parts`. Other mates, such as a hood's
 * with the stove under it, do not join parts.
 */
export function hangingTogether(
  model: Model,
  parts: readonly EntityId[],
): EntityId[][] {
  const among = new Set(parts);
  const seen = new Set<EntityId>();
  const groups: EntityId[][] = [];
  const beside = (id: EntityId) =>
    (model.entities.get(id)?.components.mates ?? [])
      .filter(
        (m) =>
          among.has(m.other.entity) &&
          isSide(model, id, m.connector) &&
          isSide(model, m.other.entity, m.other.connector),
      )
      .map((m) => m.other.entity);
  for (const start of parts) {
    if (seen.has(start)) continue;
    const found = new Set<EntityId>([start]);
    const queue = [start];
    while (queue.length > 0) {
      for (const other of beside(queue.pop() as EntityId))
        if (!found.has(other)) {
          found.add(other);
          queue.push(other);
        }
    }
    for (const id of found) seen.add(id);
    groups.push(parts.filter((p) => found.has(p)));
  }
  return groups;
}

/** An id for a new row made from `first`, not taken in `model` nor by `taken`. */
function rowId(
  model: Model,
  first: EntityId,
  taken: ReadonlySet<string>,
): EntityId {
  let id = `${first}.row`;
  for (let n = 2; model.entities.has(id) || taken.has(id); n++)
    id = `${first}.row${n}`;
  return id;
}

/**
 * `part` into `row`, keeping where it stands, its mates alone placing it where it has
 * any, as a set's articles are placed. Nothing for a part not placed, which has no place
 * to keep.
 */
function intoRow(
  model: Model,
  part: EntityId,
  row: EntityId,
  placements: ReadonlyMap<EntityId, unknown>,
): Command[] {
  if (!placements.has(part)) return [];
  const mated = (model.entities.get(part)?.components.mates?.length ?? 0) > 0;
  return [
    { type: "SetParent", entity: part, parent: row },
    ...(mated ? [{ type: "ClearTransform" as const, entity: part }] : []),
  ];
}

/**
 * The commands that make a row of `rowType` holding `parts` (decided with the owner
 * 20 Dec 2026): it stands where the first of them stands, as a child of `parent` where
 * given, and each part becomes its child, placed by its mates alone. Nothing where the
 * first part is not placed, or `parent` is not, so it has no place to stand. `taken`
 * holds ids already given to rows made in the same reaction.
 */
export function formRow(
  model: Model,
  parts: readonly EntityId[],
  rowType: TypeRef,
  parent: EntityId | undefined,
  taken: Set<string> = new Set(),
): Command[] {
  const first = parts[0];
  if (first === undefined) return [];
  const placements = solve(model).placements;
  const at = placements.get(first);
  const base = parent === undefined ? undefined : placements.get(parent);
  if (!at || (parent !== undefined && !base)) return [];
  const local = base ? relativeFrame(base, at) : at;
  const id = rowId(model, first, taken);
  taken.add(id);
  return [
    {
      type: "CreateEntity",
      id,
      rowType,
      ...(parent === undefined ? {} : { parent }),
      transform: { position: local.position, yaw: local.yaw },
    },
    ...parts.flatMap((p) => intoRow(model, p, id, placements)),
  ];
}

/**
 * A row's own behaviour: it answers what its parts hand up to it (see `row-member`).
 * Left empty, it is deleted; a side of one of its parts connected to a part of another
 * row, or to a part in no row, brings that row's parts, or that part, into one row, the
 * larger of the two keeping its parts, where both are of the same row type and stand
 * under the same parent (`rowKindOf`); cut so that its parts no longer hang together,
 * the larger of them stays and the rest become rows of their own, or, not placed, leave
 * it with no parent.
 */
export const rowGroup: Behaviour = {
  type: "row-group",

  parse() {
    return { ok: true, params: {} };
  },

  member(command, _part, group, model): Reaction {
    const parts = partsOfRow(model, group.id);
    if (parts.length === 0) return [{ type: "DeleteEntity", entity: group.id }];
    // Only sides connected or cut, and parts deleted, change how parts hang together;
    // parts the row's own answers move in or out only make it delete itself once empty.
    if (command.type === "Connect") return joining(command, group.id, model);
    if (command.type === "Disconnect" || command.type === "DeleteEntity")
      return splitting(command, group.id, parts, model);
    return [];
  },
};

/**
 * A part's behaviour while it is in a row: it hands up to its row what concerns it, a
 * side or its back connected or cut, the part moved into or out of a row, or deleted.
 */
export const rowMember: Behaviour = {
  type: "row-member",

  parse() {
    return { ok: true, params: {} };
  },

  handsUp(command, entity) {
    switch (command.type) {
      case "Connect":
      case "Disconnect":
        return (
          command.from.entity === entity.id || command.to.entity === entity.id
        );
      case "SetParent":
      case "DeleteEntity":
        return command.entity === entity.id;
      default:
        return false;
    }
  },
};

/** Joining: see `rowGroup`. Answered only by the row that stays. */
function joining(command: Connect, row: EntityId, model: Model): Command[] {
  const a = command.from.entity;
  const b = command.to.entity;
  if (
    !isSide(model, a, command.from.connector) ||
    !isSide(model, b, command.to.connector)
  )
    return [];
  const rowA = rowOfPart(model, a);
  const rowB = rowOfPart(model, b);
  if (rowA === rowB || rowKindOf(model, a) !== rowKindOf(model, b)) return [];
  const partsA = rowA === undefined ? [a] : partsOfRow(model, rowA);
  const partsB = rowB === undefined ? [b] : partsOfRow(model, rowB);
  // The larger row stays; of two alike, the one the side was connected from.
  const stays =
    rowA === undefined
      ? rowB
      : rowB === undefined
        ? rowA
        : partsB.length > partsA.length
          ? rowB
          : rowA;
  if (stays !== row) return [];
  const coming = stays === rowA ? partsB : partsA;
  const placements = solve(model).placements;
  return coming.flatMap((p) => intoRow(model, p, row, placements));
}

/** Splitting: see `rowGroup`. */
function splitting(
  command: Command,
  row: EntityId,
  parts: readonly EntityId[],
  model: Model,
): Command[] {
  const groups = hangingTogether(model, parts);
  if (groups.length < 2) return [];
  // The largest stays; of several alike, the one a cut side was connected to.
  const to = command.type === "Disconnect" ? command.to.entity : undefined;
  const most = Math.max(...groups.map((g) => g.length));
  const largest = groups.filter((g) => g.length === most);
  const stays =
    largest.find((g) => to !== undefined && g.includes(to)) ?? largest[0];
  const own = model.entities.get(row)?.components;
  const rowType = own?.rowType as TypeRef;
  // A group with no place to stand a row at, such as a part cut loose to be placed
  // elsewhere, leaves with no parent: it is in no row until it is placed again.
  const taken = new Set<string>();
  return groups
    .filter((g) => g !== stays)
    .flatMap((g) => {
      const formed = formRow(model, g, rowType, own?.parent, taken);
      return formed.length > 0
        ? formed
        : g.map((entity): Command => ({ type: "SetParent", entity }));
    });
}
