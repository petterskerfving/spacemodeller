// Rows as entities (see "Rows are entities" in the spec, the second slice): the behaviours
// a row type gives a row (`row-group`) and its parts (`row-member`), and how a row is
// made. A part that lines up in rows is always in a row once it is placed: connecting its
// back makes a row of one (see `forming`), a side connected to a part of
// another row brings its whole row into that one, a row cut in two becomes two rows, and
// a row left empty is deleted. Pure and deterministic: a row's id comes from its first
// part's.

import type {
  Behaviour,
  Command,
  ConnectorRef,
  EntityId,
  Mate,
  Model,
  Reaction,
  SlideMove,
  TypeRef,
  Vec3,
} from "../api.js";
import {
  alongLine,
  connectorDefinition,
  connectorsOf,
  type Frame,
  isLevel,
  localFrame,
  normalizeYaw,
  rotateY,
  unit,
} from "../connectors.js";
import { groundAt, makeGroundAt } from "../ground.js";
import { relativeFrame, solve, worldFrame } from "../placement.js";
import { previewCommand } from "../preview.js";
import { GENERIC_ROW_TYPE } from "../rows.js";
import {
  beyond,
  neighbour,
  partRow,
  pastLineEnd,
  rowlessRunOf,
  type Side,
  sideOf,
  waysOfPart,
} from "./row.js";

type Connect = Extract<Command, { type: "Connect" }>;
type Disconnect = Extract<Command, { type: "Disconnect" }>;
type Placements = ReadonlyMap<EntityId, Frame>;

const opposite = (side: Side): Side => (side === "left" ? "right" : "left");

/** The connectors `entity` lines up in rows by as it stands now, if it does. */
function runOf(model: Model, entity: EntityId) {
  return partRow(model, entity);
}

/**
 * The mate `part` stands by, holding its row: its back's, with a line, a surface or a
 * room's corner (see "Every part holds the row by its back" and "Seventh slice" in the
 * spec), else, its back mated with nothing, its
 * mate with a surface by a connector other than its sides, as a base section stands on
 * the floor by its bottom before a room is drawn (see
 * "Every part stands on the floor by its bottom" in the spec).
 */
export function standMateOf(model: Model, part: EntityId): Mate | undefined {
  const run = runOf(model, part);
  if (run === undefined) return undefined;
  const mates = model.entities.get(part)?.components.mates ?? [];
  return (
    mates.find((m) => m.connector === run.back) ??
    mates.find(
      (m) =>
        m.connector !== run.left &&
        m.connector !== run.right &&
        connectorDefinition(model, m.other)?.surface !== undefined,
    )
  );
}

/** Where `ref`'s connector is in the world, if its part is placed. */
function connectorAt(
  model: Model,
  placements: Placements,
  ref: ConnectorRef,
): Vec3 | undefined {
  const at = placements.get(ref.entity);
  const def = connectorDefinition(model, ref);
  if (!at || !def) return undefined;
  return worldFrame(at, localFrame(def, ref.at)).position;
}

/** The way `target`, a line or a surface, runs in the world: along it. */
function directionOf(
  model: Model,
  placements: Placements,
  target: ConnectorRef,
): Vec3 | undefined {
  const def = connectorDefinition(model, target);
  const line = def && alongLine(def);
  const at = placements.get(target.entity);
  if (!line || !at) return undefined;
  return rotateY(unit(line.direction), at.yaw);
}

/**
 * The slide that takes `part`, standing by its back on a line, or on a surface such as
 * the floor, so that its connector `from` comes to `to`, measured along the line, or
 * along and up the surface: a row's parts slide with it (see `rowMember`). Undefined for
 * a part standing on nothing.
 */
function slideTo(
  model: Model,
  placements: Placements,
  part: EntityId,
  from: ConnectorRef,
  to: ConnectorRef,
): Command | undefined {
  const mate = standMateOf(model, part);
  if (!mate) return undefined;
  const a = connectorAt(model, placements, from);
  const b = connectorAt(model, placements, to);
  const direction = directionOf(model, placements, mate.other);
  if (!a || !b || !direction) return undefined;
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const dot = (v: Vec3) => d[0] * v[0] + d[1] * v[1] + d[2] * v[2];
  const by = dot(direction);
  const upAxis = upOf(model, placements, mate.other);
  const rise = upAxis ? dot(upAxis) : 0;
  if (Math.abs(by) < 1e-12 && Math.abs(rise) < 1e-12) return undefined;
  return {
    type: "Slide",
    from: { entity: part, connector: mate.connector },
    to: mate.other,
    along: (mate.along ?? 0) + by,
    ...(upAxis ? { up: (mate.up ?? 0) + rise } : {}),
  };
}

/** The way up `target` runs in the world, where it is a surface. */
function upOf(
  model: Model,
  placements: Placements,
  target: ConnectorRef,
): Vec3 | undefined {
  const surface = connectorDefinition(model, target)?.surface;
  const at = placements.get(target.entity);
  if (!surface || !at) return undefined;
  return rotateY(unit(surface.up), at.yaw);
}

/**
 * Whether any of `parts` is held in a place of its own other than standing by its back
 * on `line`, as a part on a second line, or with a transform of its own, is: a slide
 * along `line` cannot take it along, so such parts do not close up or open (corners and
 * rows on the floor come in later slices).
 */
function heldElsewhere(
  model: Model,
  parts: readonly EntityId[],
  line: ConnectorRef,
): boolean {
  return parts.some((p) => {
    if (model.entities.get(p)?.components.transform) return true;
    const back = standMateOf(model, p);
    const others = (model.entities.get(p)?.components.mates ?? []).filter(
      (m) => {
        if (m === back) return false;
        const def = connectorDefinition(model, m.other);
        return (
          def !== undefined &&
          (def.line !== undefined || def.surface !== undefined)
        );
      },
    );
    return (
      others.length > 0 ||
      (back !== undefined &&
        (back.other.entity !== line.entity ||
          back.other.connector !== line.connector))
    );
  });
}

/**
 * The command that stands `part` where it stands now, by its back or its bottom as a part
 * of its row does: on the line or surface that part stands on, its back
 * on a wall or its bottom on the floor, or, where it cannot mate with that, as beside a
 * corner part, on one it lies on (see `lyingOn`). Nothing where it stands already, or no
 * part given stands.
 */
function standing(
  model: Model,
  part: EntityId,
  holders: readonly EntityId[],
): Command[] {
  if (runOf(model, part) === undefined || standMateOf(model, part)) return [];
  const holder = holders.find(
    (h) => h !== part && standMateOf(model, h) !== undefined,
  );
  const mate = holder === undefined ? undefined : standMateOf(model, holder);
  if (!mate) return [];
  // By its own back where the other stands by its back, whatever each calls it, as a wall
  // cabinet's feet among base sections; else by its own bottom, or the like-named one.
  const own = runOf(model, part);
  const byBack =
    holder !== undefined && mate.connector === runOf(model, holder)?.back;
  const connector = byBack ? own?.back : (own?.bottom ?? mate.connector);
  if (own === undefined || connector === undefined) return [];
  const from = { entity: part, connector };
  if (!connectorDefinition(model, from)) return [];
  const placements = solve(model).placements;
  // On the line or surface its neighbour stands on, as along a straight row; else, where
  // its neighbour stands on what it cannot mate with, as a corner part stands on its
  // corner, on a line or surface its back lies on now and mates with, as the wall beside
  // the corner (see "Seventh slice" under "Rows are entities" in the spec).
  const target = kindsMate(model, from, mate.other)
    ? mate.other
    : lyingOn(model, placements, from);
  return target ? standOn(model, placements, from, target) : [];
}

/** Whether connectors `a` and `b` may mate by their kinds, where either kind says so. */
function kindsMate(model: Model, a: ConnectorRef, b: ConnectorRef): boolean {
  const ka = connectorDefinition(model, a)?.kind;
  const kb = connectorDefinition(model, b)?.kind;
  if (ka === undefined || kb === undefined) return false;
  const da = model.connectorKinds.get(ka);
  const db = model.connectorKinds.get(kb);
  // Kinds a catalog never declared mate as they always have: by name alone.
  if (!da && !db) return true;
  return (
    da?.matesWith.includes(kb) === true || db?.matesWith.includes(ka) === true
  );
}

/** Below this, a connector lies on a line or surface (metres, radians). */
const ON = 1e-6;

/**
 * A line or surface, of any entity, that `from` lies on now, facing as it does, and mates
 * with by kind: the first in the model's order. Undefined where there is none.
 */
function lyingOn(
  model: Model,
  placements: Placements,
  from: ConnectorRef,
): ConnectorRef | undefined {
  for (const entity of model.entities.keys()) {
    if (entity === from.entity) continue;
    for (const def of connectorsOf(model, entity)) {
      if (!def.line && !def.surface) continue;
      const to = { entity, connector: def.name };
      if (kindsMate(model, from, to) && liesOn(model, placements, from, to))
        return to;
    }
  }
  return undefined;
}

/** Whether `from` lies on the line or surface `to` now, within its ends, facing as it does. */
function liesOn(
  model: Model,
  placements: Placements,
  from: ConnectorRef,
  to: ConnectorRef,
): boolean {
  const own = placements.get(from.entity);
  const ownDef = connectorDefinition(model, from);
  const def = connectorDefinition(model, to);
  const at = placements.get(to.entity);
  if (!own || !ownDef || !def || !at) return false;
  const point = worldFrame(own, localFrame(ownDef, from.at));
  const frame = worldFrame(at, localFrame(def, to.at));
  const local = rotateY(
    [
      point.position[0] - frame.position[0],
      point.position[1] - frame.position[1],
      point.position[2] - frame.position[2],
    ],
    -at.yaw,
  );
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const within = (t: number, ends?: readonly [number, number]) =>
    !ends || (t > ends[0] - ON && t < ends[1] + ON);
  const facing =
    Math.abs(normalizeYaw(point.yaw - frame.yaw)) < ON ||
    (def.surface !== undefined && isLevel(def.surface));
  if (!facing) return false;
  if (def.line) {
    const d = unit(def.line.direction);
    const t = dot(local, d);
    const off = Math.hypot(
      local[0] - t * d[0],
      local[1] - t * d[1],
      local[2] - t * d[2],
    );
    return off < ON && within(t, def.line.ends);
  }
  if (!def.surface) return false;
  const d = unit(def.surface.direction);
  const u = unit(def.surface.up);
  const n: Vec3 = [
    d[1] * u[2] - d[2] * u[1],
    d[2] * u[0] - d[0] * u[2],
    d[0] * u[1] - d[1] * u[0],
  ];
  return (
    Math.abs(dot(local, n)) < ON &&
    within(dot(local, d), def.surface.ends) &&
    within(dot(local, u), def.surface.upEnds)
  );
}

/** The Connect that stands `from` on the line or surface `to`, where it is now. */
function standOn(
  model: Model,
  placements: Placements,
  from: ConnectorRef,
  to: ConnectorRef,
): Command[] {
  // Where its back is now, measured on the line or surface.
  const own = connectorAt(model, placements, from);
  const def = connectorDefinition(model, to);
  const lineAt = placements.get(to.entity);
  if (!own || !def || !lineAt) return [];
  const start = worldFrame(lineAt, localFrame(def, to.at)).position;
  const local = rotateY(
    [own[0] - start[0], own[1] - start[1], own[2] - start[2]],
    -lineAt.yaw,
  );
  const along = (axis: Vec3) => {
    const u = unit(axis);
    return local[0] * u[0] + local[1] * u[1] + local[2] * u[2];
  };
  if (def.line)
    return [{ type: "Connect", from, to, along: along(def.line.direction) }];
  if (!def.surface) return [];
  // On a level surface, as the floor, it keeps its facing on it.
  const at = placements.get(from.entity);
  const ownDef = connectorDefinition(model, from);
  const yaw =
    at && ownDef
      ? normalizeYaw(
          worldFrame(at, localFrame(ownDef)).yaw -
            worldFrame(lineAt, localFrame(def, to.at)).yaw,
        )
      : 0;
  return [
    {
      type: "Connect",
      from,
      to,
      along: along(def.surface.direction),
      up: along(def.surface.up),
      ...(isLevel(def.surface) && Math.abs(yaw) > 1e-12 ? { yaw } : {}),
    },
  ];
}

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

/**
 * The parts of `row`: its children that line up in rows, in the order the model holds
 * them. A row may own others, such as legs under its parts, which are none of its line
 * (see "A row can own parts that do not line up in it" in the spec).
 */
export function partsOfRow(model: Model, row: EntityId): EntityId[] {
  const parts: EntityId[] = [];
  for (const [id, entity] of model.entities)
    if (entity.components.parent === row && waysOfPart(model, id).length > 0)
      parts.push(id);
  return parts;
}

/**
 * What `entity` lines up in rows as: the row type of its row, or the one its type forms,
 * and what that row stands under (its row's parent, or its own). Only parts alike in both
 * share a row, so a row under one part (a hood's, under its stove) never takes in parts
 * standing elsewhere, and a row's parts all have its row type.
 */
export function rowKindOf(model: Model, entity: EntityId): string {
  const { rowType, parent } = kindOf(model, entity);
  return `${rowType ?? ""}|${parent ?? ""}`;
}

/** The row type `entity` lines up as, and what its row stands under (see `rowKindOf`). */
function kindOf(
  model: Model,
  entity: EntityId,
): { readonly rowType?: TypeRef; readonly parent?: EntityId } {
  const row = rowOfPart(model, entity);
  const own = model.entities.get(row ?? entity)?.components;
  const rowType =
    row !== undefined ? own?.rowType : partRow(model, entity)?.type;
  return {
    ...(rowType === undefined ? {} : { rowType }),
    ...(own?.parent === undefined ? {} : { parent: own.parent }),
  };
}

/**
 * The row type `a` and `b` share a row as, or none where they may not: both under the
 * same parent, and of one row type, or one of the generic row type and the other of a
 * catalog's, when the row they share is of the catalog's (decided with the owner
 * 20 Dec 2026, so older sections and newer ones line up as one row).
 */
export function sharedRowType(
  model: Model,
  a: EntityId,
  b: EntityId,
): TypeRef | undefined {
  const ka = kindOf(model, a);
  const kb = kindOf(model, b);
  if (ka.parent !== kb.parent || !ka.rowType || !kb.rowType) return undefined;
  if (ka.rowType === kb.rowType) return ka.rowType;
  if (ka.rowType === GENERIC_ROW_TYPE) return kb.rowType;
  if (kb.rowType === GENERIC_ROW_TYPE) return ka.rowType;
  return undefined;
}

/** Whether `connector` is one of the sides `entity` lines up in rows by. */
function isSide(model: Model, entity: EntityId, connector: string): boolean {
  const run = runOf(model, entity);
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
 * any, as a set's articles are placed, and standing on the line by its back as the first
 * of `holders` that does. Nothing for a part not placed, which has no place to keep.
 */
function intoRow(
  model: Model,
  part: EntityId,
  row: EntityId,
  placements: ReadonlyMap<EntityId, unknown>,
  holders: readonly EntityId[] = [],
): Command[] {
  if (!placements.has(part)) return [];
  const mated = (model.entities.get(part)?.components.mates?.length ?? 0) > 0;
  return [
    { type: "SetParent", entity: part, parent: row },
    ...(mated ? [{ type: "ClearTransform" as const, entity: part }] : []),
    ...(mated ? standing(model, part, holders) : []),
  ];
}

/**
 * The commands that make a row of `rowType` holding `parts` (decided with the owner
 * 20 Dec 2026): it stands where the first of them stands, as a child of `parent` where
 * given, and each part becomes its child, placed by its mates alone. Nothing where the
 * first part is not placed, or `parent` is not, so it has no place to stand. `taken`
 * holds ids already given to rows made in the same reaction. A part not standing on a
 * line stands on one as the first of them that does, unless `stand` is false, as for a
 * row cut in two, whose parts stand as they did.
 */
export function formRow(
  model: Model,
  parts: readonly EntityId[],
  rowType: TypeRef,
  parent: EntityId | undefined,
  taken: Set<string> = new Set(),
  stand = true,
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
    ...parts.flatMap((p) =>
      intoRow(model, p, id, placements, stand ? parts : []),
    ),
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
    const answer = answering(command, group.id, parts, model);
    if ("refuse" in answer) return answer;
    // What the row answers is handed up again by the parts it moves, each time keeping
    // the row's place on the model it then leaves; worked out here, on the model before
    // them, it could name a row they took into another, as on closing up towards a
    // corner.
    return answer.length > 0 ? answer : keepingPlace(model, group.id, parts);
  },
};

/** What `row` answers `command`, handed up by one of its `parts`. */
function answering(
  command: Command,
  row: EntityId,
  parts: readonly EntityId[],
  model: Model,
): Reaction {
  // Only sides connected or cut, and parts deleted, change how parts hang together;
  // parts the row's own answers move in or out only make it delete itself once empty.
  if (command.type === "Connect") {
    const opened = opening(command, row, model);
    if ("refuse" in opened) return opened;
    return [
      ...joining(command, row, model),
      ...opened,
      ...stood(command, row, parts, model),
    ];
  }
  if (command.type === "Disconnect")
    return (
      leaving(command, row, model) ?? splitting(command, row, parts, model)
    );
  if (command.type === "DeleteEntity")
    return splitting(command, row, parts, model);
  return [];
}

/**
 * A row stands where its first part stands, the one with no neighbour on its left (the
 * owner, 20 Dec 2026): once its parts have moved, it moves there, so it always says where
 * the row is. Nothing where it stands there already, or its first part is not placed.
 */
function keepingPlace(
  model: Model,
  row: EntityId,
  parts: readonly EntityId[],
): Command[] {
  // A part still standing on its own, as while it is moved into the row, has its place
  // from the row: the row waits until it is placed by its mates alone.
  if (parts.some((p) => model.entities.get(p)?.components.transform)) return [];
  const first =
    parts.find((p) => neighbour(model, p, "left") === undefined) ?? parts[0];
  if (first === undefined) return [];
  const placements = solve(model).placements;
  const at = placements.get(first);
  const parent = model.entities.get(row)?.components.parent;
  const base = parent === undefined ? undefined : placements.get(parent);
  if (!at || (parent !== undefined && !base)) return [];
  const local = base ? relativeFrame(base, at) : at;
  const now = model.entities.get(row)?.components.transform;
  const close = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  if (
    now?.position.every((v, i) => close(v, local.position[i] as number)) &&
    close(now.yaw ?? 0, local.yaw)
  )
    return [];
  return [
    {
      type: "MoveEntity",
      entity: row,
      transform: { position: local.position, yaw: local.yaw },
    },
  ];
}

/**
 * A part's behaviour while it is in a row: it hands up to its row what concerns it, a
 * side or what it stands by connected or cut, a transform of its own given or taken
 * away, the part moved into or out of a row, or deleted.
 */
/**
 * Forming (see "Rows are entities" in the spec, decided with the owner 20 Dec 2026): a
 * part whose back is connected while it is in no row makes a row of one, of the row type
 * its type forms, standing where it stands, under its parent; parts hanging on it by
 * their sides that are in no row either, as in a model made before rows were entities,
 * come into it too.
 */
function forming(command: Connect, entity: EntityId, model: Model): Command[] {
  const run = runOf(model, entity);
  if (!run) return [];
  // Its back connected, or, standing on no line, what it stands by, such as its bottom on
  // the floor (see "A part on the floor is in a row once placed, even alone" in the spec).
  const stands = standMateOf(model, entity)?.connector ?? run.back;
  const own = (ref: ConnectorRef) =>
    ref.entity === entity && ref.connector === stands;
  if (!own(command.from) && !own(command.to)) return [];
  return formRun(model, entity, rowlessRunOf(model, entity));
}

/** The commands that make the parts of `run` in no row, `entity` first, a row. */
function formRun(
  model: Model,
  entity: EntityId,
  run: readonly EntityId[],
): Command[] {
  const self = model.entities.get(entity)?.components;
  const formed = partRow(model, entity)?.type;
  if (!formed) return [];
  // A run of older parts and newer ones forms a row of the newer ones' row type.
  const rowType =
    run
      .map((id) => sharedRowType(model, entity, id))
      .find((t) => t !== undefined && t !== GENERIC_ROW_TYPE) ?? formed;
  return formRow(model, run, rowType, self?.parent);
}

/**
 * Forming by a side (the owner, 20 Dec 2026, the eighth slice of "Rows are entities"): a
 * side of `entity` connected to a side of a part in no row, neither standing on anything,
 * as parts lined up by raw commands with a place of their own, stands it on the floor
 * under it, by the connector of it that lies on the floor and mates with it, as its
 * bottom, the floor made first where the model has none there; standing, it makes its
 * row (see `forming`), which stands the rest of the run there too. Where any part of the
 * run lies on no floor, or the run stands somewhere already, they stay in no row, only
 * mated side by side.
 */
function formingBySide(
  command: Connect,
  entity: EntityId,
  model: Model,
): Command[] {
  const other = command.to.entity;
  if (
    command.from.entity !== entity ||
    !isSide(model, entity, command.from.connector) ||
    !isSide(model, other, command.to.connector) ||
    rowOfPart(model, other) !== undefined
  )
    return [];
  const run = rowlessRunOf(model, entity);
  if (run.some((p) => standMateOf(model, p) !== undefined)) return [];
  const at = solve(model).placements.get(entity);
  if (!at) return [];
  const made =
    groundAt(model, at.position) === undefined
      ? makeGroundAt(model, at.position)
      : [];
  let after: Model | undefined = model;
  for (const c of made) after = after && previewCommand(after, c);
  if (!after) return [];
  const placements = solve(after).placements;
  let stand: Command[] = [];
  for (const part of run) {
    const where = placements.get(part);
    const ground = where && groundAt(after, where.position);
    if (ground === undefined) return [];
    const sides = runOf(after, part);
    const on = connectorsOf(after, part)
      .filter(
        (d) =>
          d.name !== sides?.left &&
          d.name !== sides?.right &&
          d.name !== sides?.back,
      )
      .flatMap((d) => {
        const from = { entity: part, connector: d.name };
        const to = connectorsOf(after as Model, ground)
          .filter((g) => g.surface !== undefined && isLevel(g.surface))
          .map((g) => ({ entity: ground, connector: g.name }))
          .find(
            (t) =>
              kindsMate(after as Model, from, t) &&
              liesOn(after as Model, placements, from, t),
          );
        return to ? [{ from, to }] : [];
      })[0];
    if (!on) return [];
    if (part === entity) stand = standOn(after, placements, on.from, on.to);
  }
  return stand.length === 0 ? [] : [...made, ...stand];
}

/**
 * A part of a row that comes to stand, or is joined, by another of the ways it lines up
 * (see "A second way to line up" in the spec), such as a wall cabinet taken down from its
 * wall row to stand among base sections: its old row is not one it lines up in any more,
 * so it leaves it, for a row of its own where it stands by the new way, or, joined by a
 * side, for the row it is joined to. Nothing while it still hangs together with others of
 * its old row.
 */
function changingWay(
  command: Connect,
  entity: EntityId,
  model: Model,
): Command[] {
  const ways = waysOfPart(model, entity);
  if (ways.length < 2) return [];
  const row = rowOfPart(model, entity) as EntityId;
  const { rowType, parent } = model.entities.get(row)?.components ?? {};
  const way = partRow(model, entity);
  const by = [command.from, command.to].find((r) => r.entity === entity);
  if (
    !way ||
    !by ||
    way.type === rowType ||
    !ways.some((w) => w.type === rowType) ||
    ![way.back, way.left, way.right, way.bottom].includes(by.connector)
  )
    return [];
  if (standMateOf(model, entity)?.connector === by.connector)
    return formRow(model, [entity], way.type, parent);
  return [
    { type: "SetParent", entity, ...(parent === undefined ? {} : { parent }) },
    // Placed, it is given its place in the world as it leaves.
    ...(solve(model).placements.has(entity)
      ? [{ type: "ClearTransform" as const, entity }]
      : []),
  ];
}

export const rowMember: Behaviour = {
  type: "row-member",

  parse() {
    return { ok: true, params: {} };
  },

  // In no row yet, as a part a type that lines up in rows carries its row type's member
  // behaviours always (the owner, 20 Dec 2026, the eighth slice of "Rows are entities"):
  // coming to stand, or connected side by side to a part in no row, it makes a row.
  react(command, entity, model) {
    if (command.type !== "Connect") return [];
    if (rowOfPart(model, entity.id) !== undefined)
      return changingWay(command, entity.id, model);
    return [
      ...forming(command, entity.id, model),
      ...formingBySide(command, entity.id, model),
    ];
  },

  validate(_command, entity, model, _params, after) {
    return pastLineEnd(model, after, entity.id);
  },

  // Deleted: it lets go of what it stands on, then of a side, so its row closes up behind
  // it (see `leaving`), whatever deletes it (see "Should a row close up when a part is
  // deleted by any path" in the spec). Nothing for a part alone or in no row.
  deleted(entity, model) {
    if (rowOfPart(model, entity.id) === undefined) return [];
    const own = runOf(model, entity.id);
    const next =
      neighbour(model, entity.id, "left") ??
      neighbour(model, entity.id, "right");
    if (!own || !next) return [];
    const side = (model.entities.get(entity.id)?.components.mates ?? []).find(
      (m) =>
        m.other.entity === next.entity && m.other.connector === next.connector,
    )?.connector;
    if (side === undefined) return [];
    const back = standMateOf(model, entity.id);
    return [
      ...(back
        ? [
            {
              type: "Disconnect" as const,
              from: { entity: entity.id, connector: back.connector },
              to: back.other,
            },
          ]
        : []),
      {
        type: "Disconnect",
        from: { entity: entity.id, connector: side },
        to: next,
      },
    ];
  },

  // Raised or lowered straight up the surface it hangs on, such as a wall cabinet by ↑, a
  // part takes its whole row along (the owner, 17 Dec 2026); moved any other way, it
  // moves alone, and leaving its row closes it up.
  transformed(entity, model, _params, ask) {
    // Within a nanometre, so a move worked out from positions, as `sm move --to` is,
    // counts as straight (after review, 17 Dec 2026).
    const [x, y, z] = ask.by;
    const none = (v: number) => Math.abs(v) < 1e-9;
    if (!none(x) || !none(z) || none(y) || ask.turn) return [];
    const row = rowOfPart(model, entity.id);
    if (row === undefined) return [];
    const parts = partsOfRow(model, row);
    if (parts.length < 2) return [];
    // Up what it stands on: a wall's surface, or a line straight up, as a corner wall
    // cabinet hangs up its corner's edge (fixed after review, 20 Dec 2026).
    const stand = standMateOf(model, entity.id);
    const def = stand && connectorDefinition(model, stand.other);
    const upward = def?.surface?.up ?? def?.line?.direction;
    if (!upward || Math.abs(unit(upward)[1]) < 1 - 1e-9) return [];
    return parts.filter((p) => p !== entity.id);
  },

  // A slide of its back in a row turning a corner (see "Seventh slice" under "Rows are
  // entities" in the spec): it moves with only the parts between it and the row's open
  // end. Away from the corner, the seam on the corner's side is cut first, so those parts
  // are a row of their own; towards it, it stops against it, refused.
  prepare(command, entity, model) {
    if (command.type !== "Slide") return [];
    const mate = ownSlide(command, entity.id, model);
    const run = runOf(model, entity.id);
    if (!mate || !run) return [];
    const by = command.along - (mate.along ?? 0);
    if (Math.abs(by) < 1e-12) return [];
    for (const side of ["left", "right"] as const) {
      if (!heldTowards(model, entity.id, side, mate)) continue;
      const seam = neighbour(model, entity.id, side);
      if (!seam) continue;
      const placements = solve(model).placements;
      const sideAt = connectorAt(model, placements, {
        entity: entity.id,
        connector: run[side],
      });
      const backAt = connectorAt(model, placements, {
        entity: entity.id,
        connector: mate.connector,
      });
      const direction = directionOf(model, placements, mate.other);
      if (!sideAt || !backAt || !direction) return [];
      const towards =
        (sideAt[0] - backAt[0]) * direction[0] +
        (sideAt[1] - backAt[1]) * direction[1] +
        (sideAt[2] - backAt[2]) * direction[2];
      if (by * towards > 0) {
        // Only closing the gap its corner part left as it moved off with its corner, as
        // when a wall is moved out, it slides there as any slide of its row.
        const gap = gapTowards(model, placements, entity.id, side, mate);
        if (gap !== undefined && Math.abs(by) <= gap + 1e-6) return [];
        const name = entity.components.label ?? entity.id;
        return {
          refuse: [
            {
              code: "row-held-at-corner",
              message: `${name}: its row turns a corner on that side, so it cannot move towards it`,
              entity: entity.id,
            },
          ],
        };
      }
      return [
        {
          type: "Disconnect",
          from: { entity: entity.id, connector: run[side] },
          to: seam,
        },
      ];
    }
    return [];
  },

  // A slide of its back slides its whole row (the owner, 20 Dec 2026): every part of the
  // row standing on the same line by its back slides the same way, in the same command.
  adjust(command, entity, model) {
    if (command.type !== "Slide") return command;
    const mate = ownSlide(command, entity.id, model);
    const row = rowOfPart(model, entity.id);
    if (!mate || row === undefined) return command;
    const by = command.along - (mate.along ?? 0);
    const up =
      command.up === undefined ? undefined : command.up - (mate.up ?? 0);
    const moving = new Set<EntityId>([
      command.from.entity,
      command.to.entity,
      ...(command.with ?? []).flatMap((w) => [w.from.entity, w.to.entity]),
    ]);
    const more: SlideMove[] = [];
    for (const part of partsOfRow(model, row)) {
      if (moving.has(part)) continue;
      const theirs = standMateOf(model, part);
      if (
        !theirs ||
        theirs.other.entity !== mate.other.entity ||
        theirs.other.connector !== mate.other.connector
      )
        continue;
      more.push({
        from: { entity: part, connector: theirs.connector },
        to: theirs.other,
        along: (theirs.along ?? 0) + by,
        ...(up === undefined ? {} : { up: (theirs.up ?? 0) + up }),
      });
    }
    if (more.length === 0) return command;
    return { ...command, with: [...(command.with ?? []), ...more] };
  },

  handsUp(command, entity) {
    switch (command.type) {
      case "Connect":
      case "Disconnect":
        return (
          command.from.entity === entity.id || command.to.entity === entity.id
        );
      case "Slide":
        return [command, ...(command.with ?? [])].some(
          (s) => s.from.entity === entity.id || s.to.entity === entity.id,
        );
      // A transform of its own given or taken away, as while it is stood on the floor,
      // moves where the row stands.
      case "MoveEntity":
      case "ClearTransform":
      case "SetParent":
      case "DeleteEntity":
        return command.entity === entity.id;
      default:
        return false;
    }
  },
};

/**
 * The mate `part` stands by, where `command` slides it along what it stands on: a slide
 * of the part's own stand, not of something else.
 */
function ownSlide(
  command: Extract<Command, { type: "Slide" }>,
  part: EntityId,
  model: Model,
): Mate | undefined {
  const own =
    command.from.entity === part
      ? { mine: command.from, line: command.to }
      : command.to.entity === part
        ? { mine: command.to, line: command.from }
        : undefined;
  const mate = standMateOf(model, part);
  if (
    !own ||
    !mate ||
    own.mine.connector !== mate.connector ||
    own.line.entity !== mate.other.entity ||
    own.line.connector !== mate.other.connector
  )
    return undefined;
  return mate;
}

/**
 * Whether, going from `part` towards `side` along its row's side mates, a part stands
 * on something else than `stand` does, as a corner part in a room's corner does.
 */
/**
 * How far the stretch of `part`'s row on its line, towards `side`, is from the part held
 * beyond it, as a corner part: from its last part's side to what that side is mated with,
 * measured along the line. Undefined where they cannot be measured.
 */
function gapTowards(
  model: Model,
  placements: Placements,
  part: EntityId,
  side: Side,
  stand: Mate,
): number | undefined {
  let end = part;
  for (const next of beyond(model, part, side)) {
    const theirs = standMateOf(model, next);
    if (
      !theirs ||
      theirs.other.entity !== stand.other.entity ||
      theirs.other.connector !== stand.other.connector
    )
      break;
    end = next;
  }
  const run = runOf(model, end);
  const seam = neighbour(model, end, side);
  const direction = directionOf(model, placements, stand.other);
  if (!run || !seam || !direction) return undefined;
  const own = connectorAt(model, placements, {
    entity: end,
    connector: run[side],
  });
  const held = connectorAt(model, placements, seam);
  const back = connectorAt(model, placements, {
    entity: end,
    connector: stand.connector,
  });
  if (!own || !held || !back) return undefined;
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub3 = (a: Vec3, b: Vec3): Vec3 => [
    a[0] - b[0],
    a[1] - b[1],
    a[2] - b[2],
  ];
  // Measured the way its side faces from its back.
  const way = Math.sign(dot(sub3(own, back), direction));
  return dot(sub3(held, own), direction) * way;
}

function heldTowards(
  model: Model,
  part: EntityId,
  side: Side,
  stand: Mate,
): boolean {
  for (const next of beyond(model, part, side)) {
    const theirs = standMateOf(model, next);
    if (
      theirs &&
      (theirs.other.entity !== stand.other.entity ||
        theirs.other.connector !== stand.other.connector)
    )
      return true;
  }
  return false;
}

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
  const shared = sharedRowType(model, a, b);
  if (rowA === rowB || shared === undefined) return [];
  // A part in no row comes with the parts in no row hanging on it, as in a run lined up
  // before its first part stood on a line.
  const partsA =
    rowA === undefined ? rowlessRunOf(model, a) : partsOfRow(model, rowA);
  const partsB =
    rowB === undefined ? rowlessRunOf(model, b) : partsOfRow(model, rowB);
  // A generic row meeting a catalog's: the catalog's row stays, whatever its size; where
  // the catalog's part is in no row yet, a new row of its type takes them all.
  const typeA = kindOf(model, a).rowType;
  const typeB = kindOf(model, b).rowType;
  if (typeA !== typeB) {
    const ownsA = typeA === shared;
    const catalogs = ownsA ? rowA : rowB;
    const generic = ownsA ? rowB : rowA;
    if (catalogs === undefined) {
      if (generic !== row) return [];
      const genericParts = ownsA ? partsB : partsA;
      const catalogParts = ownsA ? partsA : partsB;
      return formRow(
        model,
        [...genericParts, ...catalogParts],
        shared,
        model.entities.get(row)?.components.parent,
        new Set(),
      );
    }
  }
  // The larger row stays; of two alike, the one the side was connected from.
  const stays =
    typeA !== typeB
      ? typeA === shared
        ? rowA
        : rowB
      : rowA === undefined
        ? rowB
        : rowB === undefined
          ? rowA
          : partsB.length > partsA.length
            ? rowB
            : rowA;
  if (stays !== row) return [];
  const coming = stays === rowA ? partsB : partsA;
  const staying = stays === rowA ? partsA : partsB;
  // Each part coming in stands on the line as the part it joins does, else any of the row
  // or of those coming; and a part of the row standing on no line, as when a part filling
  // the gap between two rows took them off it to join them, stands on it too.
  const joined = stays === rowA ? a : b;
  const holders = [
    joined,
    ...staying.filter((p) => p !== joined),
    ...coming.filter((p) => p !== joined),
  ];
  const placements = solve(model).placements;
  return [
    ...coming.flatMap((p) => intoRow(model, p, row, placements, holders)),
    ...staying.flatMap((p) => standing(model, p, holders)),
  ];
}

/**
 * A back of a part of `row` connected to a line while no other part of it stands on one,
 * as when a whole row is taken onto another wall by one part: every part of the row
 * comes to stand on it too, where it is (see "Every part holds the row by its back" in the spec).
 */
function stood(
  command: Connect,
  row: EntityId,
  parts: readonly EntityId[],
  model: Model,
): Command[] {
  const by = [command.from, command.to].find(
    (ref) =>
      model.entities.get(ref.entity)?.components.parent === row &&
      standMateOf(model, ref.entity)?.connector === ref.connector,
  );
  if (!by) return [];
  // Only the first part of the row to stand stands the rest, so the parts it stands do
  // not each stand them again, nor do the parts another reaction stands (joining).
  if (parts.some((p) => p !== by.entity && standMateOf(model, p) !== undefined))
    return [];
  return parts.flatMap((p) => standing(model, p, [by.entity]));
}

/**
 * The commands that stand every part of `row` standing on no line on the line its other
 * parts stand on by their backs, where it is: for rows made before every part held its
 * row by its back (see "Rows made before hold by every back once opened" in the spec).
 */
export function standRow(model: Model, row: EntityId): Command[] {
  const parts = partsOfRow(model, row);
  return parts.flatMap((p) => standing(model, p, parts));
}

/**
 * Opening (see "Rows are entities" in the spec): a side of a part in `row` connected to a
 * newcomer's while it is mated with a neighbour's opens the row there. The neighbour lets
 * go, slides along its line with the parts beyond it (its row, once cut, widening the
 * slide) until it meets the far end of the newcomer's run, and mates with it there.
 */
function opening(command: Connect, row: EntityId, model: Model): Reaction {
  for (const [mine, theirs] of [
    [command.from, command.to],
    [command.to, command.from],
  ] as const) {
    if (model.entities.get(mine.entity)?.components.parent !== row) continue;
    const own = runOf(model, mine.entity);
    const newcomer = runOf(model, theirs.entity);
    const side = newcomer && sideOf(newcomer, theirs.connector);
    if (!own || !side || !sideOf(own, mine.connector)) continue;
    const was = model.entities.get(mine.entity)?.components.mates?.find(
      (m) =>
        m.connector === mine.connector &&
        m.other.entity !== theirs.entity &&
        (() => {
          const r = runOf(model, m.other.entity);
          return r !== undefined && sideOf(r, m.other.connector) !== undefined;
        })(),
    )?.other;
    if (!was) continue;
    const far = opposite(side);
    const end = beyond(model, theirs.entity, far).at(-1) ?? theirs.entity;
    const endRun = runOf(model, end);
    if (!endRun) continue;
    const endSide = { entity: end, connector: endRun[far] };
    const wasBack = standMateOf(model, was.entity);
    const past = [
      was.entity,
      ...beyond(model, was.entity, sideOf(own, mine.connector) as Side),
    ];
    if (wasBack && heldElsewhere(model, past, wasBack.other)) {
      const name =
        model.entities.get(mine.entity)?.components.label ?? mine.entity;
      return {
        refuse: [
          {
            code: "row-cannot-close",
            message: `${name}: its row is held in more than one place, so it cannot open there`,
            entity: mine.entity,
          },
        ],
      };
    }
    const placements = solve(model).placements;
    const slide = slideTo(model, placements, was.entity, was, endSide);
    return [
      { type: "Disconnect", from: mine, to: was },
      ...(slide ? [slide] : []),
      { type: "Connect", from: was, to: endSide },
    ];
  }
  return [];
}

/**
 * Leaving (see "Rows are entities" in the spec): a side of a part in `row` cut from its
 * neighbour's while the part stands on no line, as it has let go of it to be placed
 * elsewhere, takes the part out of its row. It lets go of its other side, and the parts
 * after it slide back along their line, their row widening the slide, to close up behind
 * it: no hold is handed over, as every part stands on its line by its back. A side cut
 * while both parts still stand on their line only splits the row (see `splitting`), so
 * a seam cut alone leaves no part unplaced. Undefined where the command is not such a
 * cut.
 */
function leaving(
  command: Disconnect,
  row: EntityId,
  model: Model,
): Command[] | undefined {
  // The part leaving is the one of the two that stands on no line.
  const off = [command.from, command.to].filter(
    (ref) =>
      model.entities.get(ref.entity)?.components.parent === row &&
      standMateOf(model, ref.entity) === undefined,
  );
  if (off.length !== 1) return undefined;
  const [leaver] = off as [ConnectorRef];
  const stayer = leaver === command.from ? command.to : command.from;
  const x = leaver.entity;
  const own = runOf(model, x);
  const cut = own && sideOf(own, leaver.connector);
  const theirs = runOf(model, stayer.entity);
  if (!own || !cut || !theirs || !sideOf(theirs, stayer.connector))
    return undefined;
  // A side still mated, as at a seam being opened, is not left.
  if (
    model.entities
      .get(x)
      ?.components.mates?.some((m) => m.connector === leaver.connector)
  )
    return undefined;
  const other = opposite(cut);
  const next = neighbour(model, x, other);
  const lastLeft = cut === "left" ? stayer : next;
  const firstRight = cut === "left" ? next : stayer;
  // The parts after it close up behind it, unless held in a place of their own; then the
  // gap stays open and the row is two rows.
  const right =
    firstRight === undefined
      ? []
      : [firstRight.entity, ...beyond(model, firstRight.entity, "right")];
  const rightBack =
    firstRight === undefined
      ? undefined
      : standMateOf(model, firstRight.entity);
  const placements = solve(model).placements;
  // A part standing on a point, as a corner part, cannot slide to close up.
  const slides = (stand: Mate | undefined) =>
    stand === undefined ||
    directionOf(model, placements, stand.other) !== undefined;
  const closes =
    lastLeft !== undefined &&
    firstRight !== undefined &&
    slides(rightBack) &&
    !(rightBack && heldElsewhere(model, right, rightBack.other));
  const out: Command[] = [];
  if (next)
    out.push({
      type: "Disconnect",
      from: { entity: x, connector: own[other] },
      to: next,
    });
  // Held on the right by a part standing elsewhere, as a corner part (see "Seventh slice"
  // under "Rows are entities" in the spec), the parts before it close up towards it
  // instead, unless they are held too, as the middle wall of a U. Held there by a part
  // that stands on their line but is held besides, as perched on a rail, the gap stays.
  const left =
    lastLeft === undefined
      ? []
      : [lastLeft.entity, ...beyond(model, lastLeft.entity, "left")];
  const leftBack =
    lastLeft === undefined ? undefined : standMateOf(model, lastLeft.entity);
  const closesLeft =
    !closes &&
    lastLeft !== undefined &&
    firstRight !== undefined &&
    leftBack !== undefined &&
    slides(leftBack) &&
    right.some((p) => {
      const stand = standMateOf(model, p);
      return (
        stand !== undefined &&
        (stand.other.entity !== leftBack.other.entity ||
          stand.other.connector !== leftBack.other.connector)
      );
    }) &&
    !heldElsewhere(model, left, leftBack.other);
  if ((closes || closesLeft) && lastLeft && firstRight) {
    const [moves, to] = closes
      ? [firstRight, lastLeft]
      : [lastLeft, firstRight];
    const slide = slideTo(model, placements, moves.entity, moves, to);
    if (slide) out.push(slide);
    out.push({ type: "Connect", from: moves, to });
  }
  return out.length > 0 ? out : undefined;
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
      const formed = formRow(model, g, rowType, own?.parent, taken, false);
      return formed.length > 0
        ? formed
        : g.map((entity): Command => ({ type: "SetParent", entity }));
    });
}
