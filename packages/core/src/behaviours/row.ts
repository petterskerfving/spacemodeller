import type {
  Behaviour,
  BehaviourSpec,
  CatalogType,
  Command,
  ConnectorRef,
  EntityId,
  Model,
  Reaction,
  RunConnectors,
  Transform,
  TypeRef,
  Vec3,
  Violation,
} from "../api.js";
import {
  alongLine,
  connectorDefinition,
  type Frame,
  isLevel,
  lineSpan,
  localFrame,
  normalizeYaw,
  rotateY,
  unit,
} from "../connectors.js";
import { solve, worldFrame } from "../placement.js";
import { GENERIC_ROW_TYPE, rowTypeOf } from "../rows.js";
import {
  formRow,
  hangingTogether,
  rowOfPart,
  sharedRowType,
  standMateOf,
} from "./row-group.js";

export type Side = "left" | "right";
type Connect = Extract<Command, { type: "Connect" }>;
type Disconnect = Extract<Command, { type: "Disconnect" }>;

/**
 * Lining up in a row along a line, side by side (see "Runs along a line" in the spec):
 * a behaviour a type carries, with parameters naming its back, the connector it stands
 * on the line by, and its left and right sides, which mate with its neighbours, and
 * optionally `up`, its default height on a surface. The row code reads a part's row from
 * here (`rowOf`), never from what the part is. A type's `run` is shorthand for it
 * (decided with the owner 16 Dec 2026, "One move for everything" card): such a type
 * carries `row` with the same parameters.
 *
 * Its reactions (designed with the owner 16 Dec 2026), each judged from the connections
 * alone:
 * - **Leaving:** a `Disconnect` of a part's side from its neighbour's, the part in `from`
 *   leaving, closes the row up (see `leaving`).
 * - **Opening:** a `Connect` of a part's side to a side already mated in a row opens the
 *   row there, the parts beyond shifting along (see `opening`).
 * - **Wall ends:** a command after which a part of a row stands further past an end of
 *   the line its row stands on is refused as `past-line-end` (see `pastLineEnd`).
 */
export const row: Behaviour<RunConnectors> = {
  type: "row",
  parse(spec) {
    const name = (key: string) =>
      typeof spec[key] === "string" && spec[key] !== ""
        ? (spec[key] as string)
        : undefined;
    const back = name("back");
    const left = name("left");
    const right = name("right");
    if (!back || !left || !right) {
      return {
        ok: false,
        error: "row needs back, left and right, each naming a connector",
      };
    }
    const up = spec.up;
    if (up !== undefined && (typeof up !== "number" || !Number.isFinite(up))) {
      return { ok: false, error: "row's up must be a number" };
    }
    return {
      ok: true,
      params: { back, left, right, ...(up === undefined ? {} : { up }) },
    };
  },

  validate(_command, entity, model, _params, after) {
    return pastLineEnd(model, after, entity.id);
  },

  react(command, entity, model, params, before) {
    // A part in a row entity stands on its line by its back, and its row answers for its
    // seams (see `row-group`); what follows is for parts lined up without one, such as a
    // run on the floor, until the eighth slice removes it.
    if (
      (command.type === "Disconnect" || command.type === "Connect") &&
      rowOfPart(before, entity.id) !== undefined
    )
      return [];
    if (command.type === "Disconnect")
      return leaving(command, entity.id, model, params, before);
    if (command.type === "Connect") {
      const opened = opening(command, entity.id, model, params, before);
      if ("refuse" in opened) return opened;
      return [...opened, ...forming(command, entity.id, model, params)];
    }
    return [];
  },

  deleted(entity, model) {
    return departing(model, entity.id);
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
    const parts = rowParts(model, entity.id);
    if (parts.length < 2) return [];
    const holder = holderOf(model, parts);
    const hold = holder === undefined ? undefined : holdOf(model, holder);
    if (hold?.kind !== "mate") return [];
    const surface = connectorDefinition(model, hold.target)?.surface;
    if (!surface || Math.abs(unit(surface.up)[1]) < 1 - 1e-9) return [];
    return parts.filter((p) => p !== entity.id);
  },
};

/**
 * Deleted: a part about to be deleted leaves its row first, so the row closes up behind
 * it whatever deletes it (see "Should a row close up when a part is deleted by any path"
 * in the spec). A part holding its row alone hands its hold to its neighbour (on its
 * left, else its right), which is stood where it stands; any other hold of its own it
 * lets go of, so the rest can close up into its place. Then one of its sides is cut, and
 * the row's leaving reaction does the rest. Nothing for a part alone.
 */
function departing(model: Model, entity: EntityId): Reaction {
  const next =
    neighbour(model, entity, "left") ?? neighbour(model, entity, "right");
  if (!next) return [];
  const own = partRow(model, entity) as RunConnectors;
  const side = mateSide(model, entity, own, next);
  if (!side) return [];
  // In a row entity every part stands on its line by its back, so nothing is handed
  // over: it lets go of its line, then of a side, and its row closes up behind it (see
  // `row-group`).
  if (rowOfPart(model, entity) !== undefined) {
    const back = standMateOf(model, entity);
    return [
      ...(back
        ? [
            {
              type: "Disconnect" as const,
              from: { entity, connector: back.connector },
              to: back.other,
            },
          ]
        : []),
      { type: "Disconnect", from: { entity, connector: own[side] }, to: next },
    ];
  }
  const out: Command[] = [];
  let stand: Command | undefined;
  if (holdOf(model, entity)) {
    const holds = holdsAmong(model, rowParts(model, entity), undefined);
    if (holds.length === 1) {
      stand = holdLike(model, entity, next.entity);
      if (!stand)
        return cannot(
          model,
          entity,
          "the rest of its row cannot be held where it stands once it goes",
        );
    }
    const letGo = release(model, entity, entity);
    if (!letGo)
      return cannot(model, entity, "it cannot let go of where it stands");
    out.push(letGo);
  }
  out.push({
    type: "Disconnect",
    from: { entity, connector: own[side] },
    to: next,
  });
  if (stand) out.push(stand);
  return out;
}

/**
 * Forming (see "Rows are entities" in the spec, decided with the owner 20 Dec 2026): a
 * part whose back is connected while it is in no row makes a row of one, of the row type
 * its type forms, standing where it stands, under its parent; parts hanging on it by
 * their sides that are in no row either, as in a model made before rows were entities,
 * come into it too.
 */
function forming(
  command: Connect,
  entity: EntityId,
  model: Model,
  params: RunConnectors,
): Command[] {
  // Its back connected, or, standing on no line, what it stands by, such as its bottom on
  // the floor (see "A part on the floor is in a row once placed, even alone" in the spec).
  const stands = standMateOf(model, entity)?.connector ?? params.back;
  const own = (ref: ConnectorRef) =>
    ref.entity === entity && ref.connector === stands;
  if (!own(command.from) && !own(command.to)) return [];
  if (rowOfPart(model, entity) !== undefined) return [];
  const self = model.entities.get(entity)?.components;
  const type = self?.instanceOf ? model.types.get(self.instanceOf) : undefined;
  const formed = type ? rowTypeOf(type) : undefined;
  if (!formed) return [];
  // A run of older parts and newer ones forms a row of the newer ones' row type.
  const run = rowlessRunOf(model, entity);
  const rowType =
    run
      .map((id) => sharedRowType(model, entity, id))
      .find((t) => t !== undefined && t !== GENERIC_ROW_TYPE) ?? formed;
  return formRow(model, run, rowType, self?.parent);
}

/**
 * The parts hanging together with `entity` by their mates, `entity` first, that line up
 * in rows, are in no row, and may share a row with it (`sharedRowType`).
 */
export function rowlessRunOf(model: Model, entity: EntityId): EntityId[] {
  const rowless = [...model.entities.keys()].filter(
    (id) =>
      rowOfPart(model, id) === undefined &&
      partRow(model, id) !== undefined &&
      sharedRowType(model, entity, id) !== undefined,
  );
  const group =
    hangingTogether(model, rowless).find((g) => g.includes(entity)) ?? [];
  return [entity, ...group.filter((id) => id !== entity)];
}

/** The side of `entity` mated with `other`. */
function mateSide(
  model: Model,
  entity: EntityId,
  own: RunConnectors,
  other: ConnectorRef,
): Side | undefined {
  for (const mate of model.entities.get(entity)?.components.mates ?? []) {
    if (
      mate.other.entity === other.entity &&
      mate.other.connector === other.connector
    )
      return sideOf(own, mate.connector);
  }
  return undefined;
}

/** A row's refusal of a command it cannot follow through (`row-cannot-close`). */
function cannot(model: Model, entity: EntityId, message: string): Reaction {
  const name = model.entities.get(entity)?.components.label ?? entity;
  return {
    refuse: [
      { code: "row-cannot-close", message: `${name}: ${message}`, entity },
    ],
  };
}

/** The parts among `parts` holding their row, other than `but`. */
function holdsAmong(
  model: Model,
  parts: readonly EntityId[],
  but: EntityId | undefined,
): EntityId[] {
  return parts.filter((p) => p !== but && holdOf(model, p) !== undefined);
}

/**
 * The behaviours a type carries: its own, and `row` for its `run` shorthand, or for its
 * part `row`, which names the same connectors beside its row type (see "Rows are
 * entities" in the spec: until rows are built on row entities, such a part lines up as a
 * `run` does).
 */
export function typeBehaviours(type: CatalogType): readonly BehaviourSpec[] {
  const own = type.behaviours ?? [];
  const connectors = type.run ?? type.row;
  if (!connectors || own.some((b) => b.type === row.type)) return own;
  const { back, left, right, up } = connectors;
  return [
    ...own,
    { type: row.type, back, left, right, ...(up === undefined ? {} : { up }) },
  ];
}

/** The row a type lines up in, if it carries one (see `row`). */
export function typeRowOf(type: CatalogType): RunConnectors | undefined {
  const spec = typeBehaviours(type).find((b) => b.type === row.type);
  if (!spec) return undefined;
  const parsed = row.parse(spec);
  return parsed.ok ? parsed.params : undefined;
}

/** The row parts of `type` line up in, if they do (see `row`). */
export function rowOf(
  model: Model,
  type: TypeRef | undefined,
): RunConnectors | undefined {
  const t = type === undefined ? undefined : model.types.get(type);
  return t ? typeRowOf(t) : undefined;
}

/** The row `entity` lines up in, if it does. */
function partRow(model: Model, entity: EntityId): RunConnectors | undefined {
  return rowOf(model, model.entities.get(entity)?.components.instanceOf);
}

/**
 * True if `connector` is the back of a part in a row that has a part with its back mated:
 * a row stands on its line by one part, and the others hang on it by their sides (see
 * "Runs along a line" in the spec), so the row's back is met for all of them.
 */
export function metByRow(
  model: Model,
  entity: EntityId,
  connector: string,
): boolean {
  if (partRow(model, entity)?.back !== connector) return false;
  const seen = new Set<EntityId>([entity]);
  const queue = [entity];
  while (queue.length > 0) {
    const at = queue.pop() as EntityId;
    const run = partRow(model, at);
    if (!run) continue;
    for (const m of model.entities.get(at)?.components.mates ?? []) {
      if (m.connector === run.back) return true;
      if (m.connector !== run.left && m.connector !== run.right) continue;
      const other = m.other.entity;
      if (!seen.has(other) && partRow(model, other)) {
        seen.add(other);
        queue.push(other);
      }
    }
  }
  return false;
}

/** Which side of its row `connector` is, if it is one. */
export function sideOf(
  row: RunConnectors,
  connector: string,
): Side | undefined {
  if (connector === row.left) return "left";
  if (connector === row.right) return "right";
  return undefined;
}

const opposite = (side: Side): Side => (side === "left" ? "right" : "left");

/**
 * The neighbour mated with `entity`'s `side`: a side of another part in a row. Undefined
 * where the side is free.
 */
export function neighbour(
  model: Model,
  entity: EntityId,
  side: Side,
): ConnectorRef | undefined {
  const own = partRow(model, entity);
  if (!own) return undefined;
  for (const mate of model.entities.get(entity)?.components.mates ?? []) {
    if (mate.connector !== own[side]) continue;
    const theirs = partRow(model, mate.other.entity);
    if (theirs && sideOf(theirs, mate.other.connector)) return mate.other;
  }
  return undefined;
}

/**
 * The parts `entity`'s row reaches from it on `side`, nearest first, following each
 * part's neighbour on that side.
 */
export function beyond(model: Model, entity: EntityId, side: Side): EntityId[] {
  const out: EntityId[] = [];
  const seen = new Set<EntityId>([entity]);
  for (let at = neighbour(model, entity, side); at; ) {
    if (seen.has(at.entity)) break;
    seen.add(at.entity);
    out.push(at.entity);
    at = neighbour(model, at.entity, side);
  }
  return out;
}

/** The parts of `entity`'s row from left to right. */
export function rowParts(model: Model, entity: EntityId): EntityId[] {
  if (!partRow(model, entity)) return [];
  return [
    ...beyond(model, entity, "left").reverse(),
    entity,
    ...beyond(model, entity, "right"),
  ];
}

/**
 * What places a part of a row other than its neighbours: a transform of its own, or a
 * mate with a line or surface, such as a section's back on a wall's junction with the
 * floor, a part on the floor, or a hood on its stove's line. A part with none hangs on
 * its neighbours.
 */
export type Hold =
  | { readonly kind: "transform" }
  | {
      readonly kind: "mate";
      readonly own: string;
      readonly target: ConnectorRef;
    };

export function holdOf(model: Model, entity: EntityId): Hold | undefined {
  const c = model.entities.get(entity)?.components;
  if (!c) return undefined;
  if (c.transform) return { kind: "transform" };
  for (const mate of c.mates ?? []) {
    const def = connectorDefinition(model, mate.other);
    if (def && (def.line || def.surface))
      return { kind: "mate", own: mate.connector, target: mate.other };
  }
  return undefined;
}

/** The part of `parts` that holds them where they are, if any. */
function holderOf(
  model: Model,
  parts: readonly EntityId[],
): EntityId | undefined {
  return parts.find((p) => holdOf(model, p) !== undefined);
}

const solutions = new WeakMap<Model, ReadonlyMap<EntityId, Frame>>();

/** Where everything placed stands in `model`'s world, worked out once per model. */
function placements(model: Model): ReadonlyMap<EntityId, Frame> {
  let found = solutions.get(model);
  if (!found) {
    found = solve(model).placements;
    solutions.set(model, found);
  }
  return found;
}

/** Where `entity` stands in `model`'s world. */
function placed(model: Model, entity: EntityId): Frame | undefined {
  return placements(model).get(entity);
}

/**
 * The command that gives `part` a hold like `holder`'s, keeping it where it stands in
 * `model`: its connector of the same name mated with the same line or surface, at its
 * own place on it, or a transform of its own. Undefined where it cannot.
 */
export function holdLike(
  model: Model,
  holder: EntityId,
  part: EntityId,
): Command | undefined {
  const hold = holdOf(model, holder);
  const at = placed(model, part);
  if (!hold || !at) return undefined;
  if (hold.kind === "transform") {
    const parent = model.entities.get(part)?.components.parent;
    const base = parent === undefined ? undefined : placed(model, parent);
    if (parent !== undefined && !base) return undefined;
    const transform: Transform = base
      ? {
          position: rotateY(sub(at.position, base.position), -base.yaw),
          yaw: normalizeYaw(at.yaw - base.yaw),
        }
      : { position: at.position, yaw: at.yaw };
    return { type: "MoveEntity", entity: part, transform };
  }
  const own = connectorDefinition(model, { entity: part, connector: hold.own });
  const target = connectorDefinition(model, hold.target);
  const targetAt = placed(model, hold.target.entity);
  if (!own || !target || !targetAt) return undefined;
  const ownAt = worldFrame(at, localFrame(own));
  const start = worldFrame(targetAt, localFrame(target, hold.target.at));
  // Where the part's connector is from the line's start, in the axes of the line's part.
  const local = rotateY(sub(ownAt.position, start.position), -targetAt.yaw);
  const from = { entity: part, connector: hold.own };
  if (target.line) {
    return {
      type: "Connect",
      from,
      to: hold.target,
      along: dot(local, unit(target.line.direction)),
    };
  }
  if (!target.surface) return undefined;
  const yaw = normalizeYaw(ownAt.yaw - start.yaw);
  return {
    type: "Connect",
    from,
    to: hold.target,
    along: dot(local, unit(target.surface.direction)),
    up: dot(local, unit(target.surface.up)),
    ...(isLevel(target.surface) && Math.abs(yaw) > 1e-12 ? { yaw } : {}),
  };
}

/**
 * The command that takes away the hold `part` has, or has been given, like `holder`'s
 * (see `holdLike`): its mate with the line or surface, or its transform.
 */
export function release(
  model: Model,
  holder: EntityId,
  part: EntityId,
): Command | undefined {
  const hold = holdOf(model, holder);
  if (!hold) return undefined;
  return hold.kind === "transform"
    ? { type: "ClearTransform", entity: part }
    : {
        type: "Disconnect",
        from: { entity: part, connector: hold.own },
        to: hold.target,
      };
}

/** The side connector of `entity` on `side`. */
function sideRef(model: Model, entity: EntityId, side: Side): ConnectorRef {
  const own = partRow(model, entity) as RunConnectors;
  return { entity, connector: own[side] };
}

/**
 * Leaving: a `Disconnect` of the side of `entity` named in `from` from a neighbour's side,
 * leaving that side free, closes the row up (the owner, 16 Dec 2026: a row always closes
 * up when a part leaves it). The part's other side is cut too, sent first: cutting an end
 * part only stands the rest where it was, on what the part held the row by, if it held it
 * (its reaction). Then the left side of the row stays where it was, stood where it stood
 * if it lost its hold, the right side lets go of its own hold if it had it and joins the
 * left side: its leftmost part's left side mated with the left side's rightmost part's
 * right side, so it shifts along. The part leaving keeps any hold it has itself, for the
 * action to deal with: the rest closing up into its place is refused where parts may not
 * overlap, so an action taking a part that holds its row out of the middle lets go of
 * that hold first and stands the row again where it stood once cut (see `holdLike`).
 * Where it cannot close up, it refuses the command as `row-cannot-close` (the owner,
 * 16 Dec 2026): when the side left behind lost its hold and its part cannot be held the
 * same way (`holdLike`), or when the side that shifts is held in a place of its own.
 */
function leaving(
  command: Disconnect,
  entity: EntityId,
  after: Model,
  params: RunConnectors,
  before: Model,
): Reaction {
  if (command.from.entity !== entity) return [];
  const cut = sideOf(params, command.from.connector);
  const to = partRow(before, command.to.entity);
  if (!cut || !to || !sideOf(to, command.to.connector)) return [];
  // A side still mated with anything, as at a seam being opened or with a reference put
  // in the place of a neighbour, is not left.
  if (
    after.entities
      .get(entity)
      ?.components.mates?.some((m) => m.connector === command.from.connector)
  )
    return [];
  const parts = rowParts(before, entity);
  const holder = holderOf(before, parts);
  const held = holder === entity;
  const other = opposite(cut);
  const next = neighbour(after, entity, other);
  if (!next) {
    // An end part: the rest stands where it was, if the part held it.
    if (!held) return [];
    // Nothing to stand where the rest is held in a place of its own.
    if (
      holdsAmong(after, rowParts(after, command.to.entity), undefined).length >
      0
    )
      return [];
    const stand = holdLike(before, entity, command.to.entity);
    return stand
      ? [stand]
      : cannot(
          before,
          entity,
          "the rest of its row cannot be held where it stands once it leaves",
        );
  }
  const cutOther: Command = {
    type: "Disconnect",
    from: sideRef(before, entity, other),
    to: next,
  };
  // A part with a hold of its own that is not the row's lets go of it while its other
  // side is cut, so that cut does not take it for the row's, and takes it again after.
  let keep: Command | undefined;
  const out: Command[] = [];
  if (!held && holdOf(before, entity)) {
    const let_go = release(before, entity, entity);
    keep = holdLike(before, entity, entity);
    if (!let_go || !keep)
      return cannot(
        before,
        entity,
        "it cannot let go of its row where it stands",
      );
    out.push(let_go);
  }
  out.push(cutOther);
  if (keep) out.push(keep);
  const i = parts.indexOf(entity);
  const left = parts.slice(0, i);
  const right = parts.slice(i + 1);
  const lastLeft = left.at(-1);
  const firstRight = right[0];
  if (lastLeft === undefined || firstRight === undefined) return out;
  // Which way it closes follows what holds the row (the owner, 17 Dec 2026): a side held
  // in a place of its own stays and the other shifts towards it. Held on both sides, as
  // a row between two corners, the gap stays open and the row is two rows; a gap is no
  // reason to refuse. Held on neither, the left side stays, as below.
  // A side the cut of its other side stood where it was, because this part held the row,
  // counts as held too, but only a hold of its own makes the other side shift to it.
  const stoodOn: Side | undefined = held ? other : undefined;
  const ownRight = holdsAmong(before, right, undefined).length > 0;
  const leftHolds =
    holdsAmong(before, left, undefined).length > 0 || stoodOn === "left";
  const rightHolds = ownRight || stoodOn === "right";
  if (leftHolds && rightHolds) return out;
  if (ownRight) {
    out.push({
      type: "Connect",
      from: sideRef(before, lastLeft, "right"),
      to: sideRef(before, firstRight, "left"),
    });
    return out;
  }
  // Where the holds are once the other side is cut: where they were, or, on the side
  // stood where it was by that cut's reaction, the part next to this one.
  const leftHeld =
    holder !== undefined && (left.includes(holder) || stoodOn === "left");
  const rightHolder =
    holder !== undefined && right.includes(holder)
      ? holder
      : stoodOn === "right"
        ? firstRight
        : undefined;
  if (holder !== undefined && !leftHeld) {
    const stand = holdLike(before, holder, lastLeft);
    if (!stand)
      return cannot(
        before,
        entity,
        "the parts before it in its row cannot be held where they stand once it leaves",
      );
    out.push(stand);
  }
  if (holder !== undefined && rightHolder !== undefined) {
    const let_go = release(before, holder, rightHolder);
    if (!let_go)
      return cannot(
        before,
        entity,
        "the parts after it in its row cannot let go of where they stand",
      );
    out.push(let_go);
  }
  out.push({
    type: "Connect",
    from: sideRef(before, firstRight, "left"),
    to: sideRef(before, lastLeft, "right"),
  });
  return out;
}

/**
 * Opening: a `Connect` of another part's side to the side of `entity` already mated with
 * a neighbour's opens the row there. The newcomer goes in between: the neighbour lets go
 * of `entity` and mates with the far end of the newcomer's row on that side, so it and
 * the parts beyond it shift along. Where the parts beyond held the row, `entity` stands
 * where it is instead, on what they held it by, and they let go of it. Where it cannot,
 * it refuses the command as `row-cannot-close`: when `entity` cannot be held the way the
 * parts beyond were, or when they are held in a place of their own besides.
 */
function opening(
  command: Connect,
  entity: EntityId,
  after: Model,
  params: RunConnectors,
  before: Model,
): Reaction {
  const mine =
    command.from.entity === entity
      ? command.from
      : command.to.entity === entity
        ? command.to
        : undefined;
  if (!mine) return [];
  const theirs = mine === command.from ? command.to : command.from;
  const seam = sideOf(params, mine.connector);
  const newcomer = partRow(before, theirs.entity);
  const side = newcomer && sideOf(newcomer, theirs.connector);
  if (!seam || !side) return [];
  const was = neighbour(before, entity, seam);
  if (!was || was.entity === theirs.entity) return [];
  // The newcomer's side was free: it is the one coming in.
  if (neighbour(before, theirs.entity, side)) return [];
  const far = opposite(side);
  const end = beyond(before, theirs.entity, far).at(-1) ?? theirs.entity;
  const out: Command[] = [{ type: "Disconnect", from: mine, to: was }];
  const past = [was.entity, ...beyond(before, was.entity, seam)];
  const holder = holderOf(after, rowParts(before, entity));
  // The parts beyond shift along: held in a place of their own, they cannot.
  if (holdsAmong(after, past, holder).length > 0)
    return cannot(
      after,
      entity,
      "its row is held in more than one place, so it cannot open there",
    );
  if (holder !== undefined && past.includes(holder)) {
    const stand = holdLike(after, holder, entity);
    const let_go = release(after, holder, holder);
    if (!stand || !let_go)
      return cannot(
        after,
        entity,
        "it cannot be held where it stands for its row to open beside it",
      );
    out.push(stand, let_go);
  }
  out.push({ type: "Connect", from: was, to: sideRef(before, end, far) });
  return out;
}

/** How far past its line's ends each part of `entity`'s row stands, by part. */
function pastEnds(model: Model, entity: EntityId): Map<EntityId, number> {
  const out = new Map<EntityId, number>();
  const parts = rowParts(model, entity);
  const holder = holderOf(model, parts);
  const hold = holder === undefined ? undefined : holdOf(model, holder);
  const own = holder === undefined ? undefined : partRow(model, holder);
  // Only a row standing on a line by its back has ends to keep within.
  if (hold?.kind !== "mate" || !own || hold.own !== own.back) return out;
  const def = connectorDefinition(model, hold.target);
  const line = def && alongLine(def);
  const span = line && lineSpan(line);
  const lineAt = placed(model, hold.target.entity);
  if (!def || !line || !span || !lineAt) return out;
  const start = worldFrame(lineAt, localFrame(def, hold.target.at)).position;
  const direction = rotateY(unit(line.direction), lineAt.yaw);
  for (const part of parts) {
    const at = placed(model, part);
    const sides = partRow(model, part);
    if (!at || !sides) continue;
    let past = 0;
    for (const name of [sides.left, sides.right]) {
      const d = connectorDefinition(model, { entity: part, connector: name });
      if (!d) continue;
      const p = worldFrame(at, localFrame(d)).position;
      const along = dot(sub(p, start), direction);
      past = Math.max(past, span[0] - along, along - span[1]);
    }
    out.set(part, past);
  }
  return out;
}

/** Past this, a part stands past its line's end (metres). */
const END_TOLERANCE = 1e-3;

/**
 * Wall ends: the command, with its reactions, takes a part of `entity`'s row further past
 * an end of the line the row stands on by its back than it was (`past-line-end`, decided
 * with the owner 14 Dec 2026), measured at the parts' sides within a millimetre. A row
 * already past its end, as after a wall was made shorter, is not refused for what it was.
 */
function pastLineEnd(
  model: Model,
  after: Model,
  entity: EntityId,
): Violation[] {
  if (!after.entities.has(entity)) return [];
  const now = pastEnds(after, entity);
  const was = pastEnds(model, entity);
  for (const [part, past] of now) {
    if (past <= END_TOLERANCE) continue;
    if (past <= (was.get(part) ?? 0) + 1e-9) continue;
    // Told once for the row, by the part holding it on the line.
    const holder = holderOf(after, rowParts(after, entity)) ?? entity;
    const name = after.entities.get(holder)?.components.label ?? holder;
    return [
      {
        code: "past-line-end",
        message: `${name} would take its row past the end of the line it stands on`,
        entity: holder,
      },
    ];
  }
  return [];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
