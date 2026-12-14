// Parts standing on the level top of another part (see "Accessories on tops" in the spec):
// a type with a point connector that mates with a level surface connector, such as a
// vase with a table's top, stands on such a top. The part with the top, its host, becomes
// its parent, and the mate alone places it, so it moves and turns with the host, and
// moving or turning it on the top is one `Slide`. Names no domain: what stands on what
// follows from the catalog's connectors and kinds.

import {
  type Command,
  type ConnectorDef,
  type ConnectorRef,
  connectorDefinition,
  type EntityId,
  isLevel,
  type Model,
  type TypeRef,
  type Vec3,
  type Violation,
} from "@space-model/core";
import { compatibleKinds, placement } from "./connectors.js";
import {
  type Frame,
  frameOf,
  normalizeYaw,
  partFor,
  rotateY,
  unit,
  worldOf,
} from "./hosts.js";
import { type ActionResult, act, type Session } from "./session.js";

/** A place on a top: the top, and where on it, as a mate with it stores. */
export interface TopPlace {
  readonly top: ConnectorRef;
  /** Metres along the top's `direction` from its start. */
  readonly along: number;
  /** Metres along the top's `up` from its start. */
  readonly up: number;
}

/** Where a part stands on a top: its host, the place, and its yaw relative to the top. */
export interface OnTop extends TopPlace {
  readonly host: EntityId;
  /** The part's own connector mated with the top. */
  readonly connector: ConnectorRef;
  readonly yaw: number;
}

function refuse(code: string, message: string, entity?: EntityId) {
  const violation: Violation =
    entity === undefined ? { code, message } : { code, message, entity };
  return { ok: false as const, violations: [violation] };
}

function nameOf(model: Model, entity: EntityId): string {
  return model.entities.get(entity)?.components.label ?? entity;
}

function typeOf(model: Model, entity: EntityId): TypeRef | undefined {
  return model.entities.get(entity)?.components.instanceOf;
}

/** True when `def` is a level surface, such as the top of a table. */
function isTop(def: ConnectorDef | undefined): boolean {
  return def?.surface !== undefined && isLevel(def.surface);
}

/** Kinds of the level surface connectors of the installed types. */
function topKinds(model: Model): Set<string> {
  const out = new Set<string>();
  for (const type of model.types.values()) {
    for (const def of type.connectors ?? []) if (isTop(def)) out.add(def.kind);
  }
  return out;
}

/**
 * The connector a part of `type` stands on a top by: its first point connector whose
 * kind mates with the kind of a level surface of an installed type. Undefined for a type
 * that does not stand on tops.
 */
export function standingConnectorOf(
  model: Model,
  type: TypeRef,
): ConnectorDef | undefined {
  const tops = topKinds(model);
  return (model.types.get(type)?.connectors ?? []).find(
    (def) =>
      !def.line &&
      !def.surface &&
      !def.grid &&
      !def.snap &&
      [...compatibleKinds(model, def.kind)].some((k) => tops.has(k)),
  );
}

/** True for a type whose parts stand on tops, such as an accessory. */
export function standsOnTops(model: Model, type: TypeRef): boolean {
  return standingConnectorOf(model, type) !== undefined;
}

/** Where `entity` stands on a top, or undefined when it stands on none. */
export function topOf(model: Model, entity: EntityId): OnTop | undefined {
  for (const mate of model.entities.get(entity)?.components.mates ?? []) {
    if (!isTop(connectorDefinition(model, mate.other))) continue;
    return {
      host: mate.other.entity,
      top: mate.other,
      connector: { entity, connector: mate.connector },
      along: mate.along ?? 0,
      up: mate.up ?? 0,
      yaw: mate.yaw ?? 0,
    };
  }
  return undefined;
}

/** The parts standing on the tops of `host`. */
export function standingOn(model: Model, host: EntityId): EntityId[] {
  const out: EntityId[] = [];
  for (const mate of model.entities.get(host)?.components.mates ?? []) {
    const def = connectorDefinition(model, {
      entity: host,
      connector: mate.connector,
    });
    if (isTop(def) && !out.includes(mate.other.entity))
      out.push(mate.other.entity);
  }
  return out;
}

/** A top of a placed part, with its frame in the world. */
interface PlacedTop {
  readonly ref: ConnectorRef;
  readonly def: ConnectorDef;
  readonly frame: Frame;
}

/** The tops of placed parts a part of `type` can stand on, leaving out `skip`. */
function topsFor(
  model: Model,
  type: TypeRef,
  skip: ReadonlySet<EntityId>,
): PlacedTop[] {
  const own = standingConnectorOf(model, type);
  if (!own) return [];
  const kinds = compatibleKinds(model, own.kind);
  const out: PlacedTop[] = [];
  for (const entity of model.entities.values()) {
    if (skip.has(entity.id)) continue;
    const t = entity.components.instanceOf;
    const defs = t ? (model.types.get(t)?.connectors ?? []) : [];
    const tops = defs.filter((d) => isTop(d) && kinds.has(d.kind));
    if (tops.length === 0) continue;
    const at = placement(model, entity.id);
    if (!at) continue;
    for (const def of tops) {
      out.push({
        ref: { entity: entity.id, connector: def.name },
        def,
        frame: worldOf(at, frameOf(def)),
      });
    }
  }
  return out;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Where a world point is on `top`, along and up it, ignoring height; undefined off it. */
function onTop(top: PlacedTop, point: Vec3): TopPlace | undefined {
  const surface = top.def.surface;
  if (!surface) return undefined;
  const d: Vec3 = [
    point[0] - top.frame.position[0],
    0,
    point[2] - top.frame.position[2],
  ];
  const local = rotateY(d, -top.frame.yaw);
  const along = dot(local, unit(surface.direction));
  const up = dot(local, unit(surface.up));
  const within = (v: number, span?: readonly [number, number]) =>
    !span || (v >= span[0] - 1e-9 && v <= span[1] + 1e-9);
  return within(along, surface.ends) && within(up, surface.upEnds)
    ? { top: top.ref, along, up }
    : undefined;
}

/**
 * The top a part of `type` would stand on at the world point `point`, seen from above:
 * `prefer` if the point is on it, otherwise the highest top under the point. Parts in
 * `skip`, such as the part itself, offer none.
 */
export function topAt(
  model: Model,
  type: TypeRef,
  point: Vec3,
  skip: ReadonlySet<EntityId> = new Set(),
  prefer?: ConnectorRef,
): TopPlace | undefined {
  const found = topsFor(model, type, skip)
    .map((top) => ({ top, place: onTop(top, point) }))
    .filter((f) => f.place !== undefined)
    .sort((a, b) => b.top.frame.position[1] - a.top.frame.position[1]);
  const preferred = found.find(
    (f) =>
      prefer !== undefined &&
      f.top.ref.entity === prefer.entity &&
      f.top.ref.connector === prefer.connector,
  );
  return (preferred ?? found[0])?.place;
}

/**
 * The top a ray, such as the one under the pointer, meets first, and where on it: what a
 * part of `type` is placed on when the pointer is on a table or a counter.
 */
export function topAimedAt(
  model: Model,
  type: TypeRef,
  origin: Vec3,
  direction: Vec3,
  skip: ReadonlySet<EntityId> = new Set(),
): TopPlace | undefined {
  let best: { t: number; place: TopPlace } | undefined;
  for (const top of topsFor(model, type, skip)) {
    if (Math.abs(direction[1]) < 1e-12) continue;
    const t = (top.frame.position[1] - origin[1]) / direction[1];
    if (t <= 0 || (best && t >= best.t)) continue;
    const hit: Vec3 = [
      origin[0] + t * direction[0],
      top.frame.position[1],
      origin[2] + t * direction[2],
    ];
    const place = onTop(top, hit);
    if (place) best = { t, place };
  }
  return best?.place;
}

/** The yaw relative to `top` that makes a part stood on it face `world` in the world. */
function yawOn(model: Model, top: ConnectorRef, world: number): number {
  const def = connectorDefinition(model, top);
  const at = placement(model, top.entity);
  const frameYaw = (at?.yaw ?? 0) + (def?.frame.yaw ?? 0);
  return normalizeYaw(world - frameYaw);
}

/**
 * The commands, sent to `editor` as they go, that stand `entity`, standing on no top, on
 * `place` by its connector `connector`, at the yaw `yaw` relative to the top: the mate,
 * then the top's part as its parent, and no transform of its own, so the mate places it.
 */
function standOn(
  editor: { dispatch(command: Command): { ok: boolean } },
  commands: Command[],
  entity: EntityId,
  connector: string,
  place: TopPlace,
  yaw: number,
) {
  for (const command of [
    {
      type: "Connect",
      from: { entity, connector },
      to: place.top,
      along: place.along,
      up: place.up,
      ...(Math.abs(yaw) > 1e-12 ? { yaw } : {}),
    },
    { type: "SetParent", entity, parent: place.top.entity },
    { type: "ClearTransform", entity },
  ] as Command[]) {
    const result = editor.dispatch(command);
    if (!result.ok) return result as Exclude<ActionResult, { ok: true }>;
    commands.push(command);
  }
  return undefined;
}

/**
 * Adds a part of `type` standing on `place`, facing `facing` in the world (radians, as
 * yaw; 0 faces +z), as one step labelled "Add …".
 */
export function placeOnTop(
  session: Session,
  type: TypeRef,
  place: TopPlace,
  facing = 0,
): ActionResult {
  const model = session.editor.model;
  if (!model.types.has(type))
    return refuse("unknown-type", `Type ${type} is not installed`);
  const own = standingConnectorOf(model, type);
  if (!own) {
    return refuse(
      "not-on-tops",
      `${model.types.get(type)?.label ?? type} does not stand on a top`,
    );
  }
  const yaw = yawOn(model, place.top, facing);
  return act(session, (editor, make) => {
    const part = make.part(type);
    const created = editor.dispatch(part);
    if (!created.ok) return created;
    const commands: Command[] = [part];
    const failed = standOn(editor, commands, part.id, own.name, place, yaw);
    if (failed) return failed;
    return {
      ok: true,
      commands,
      label: `Add ${part.label ?? part.id} on ${nameOf(editor.model, place.top.entity)}`,
      entity: part.id,
      created: [part.id],
    };
  });
}

/** The world frame of `entity`'s connector mated with its top. */
function standingFrame(model: Model, on: OnTop): Frame | undefined {
  const at = placement(model, on.connector.entity);
  const def = connectorDefinition(model, on.connector);
  return at && def ? worldOf(at, frameOf(def)) : undefined;
}

/**
 * Moves `entity`, standing on a top, by `by` (metres, in the world; only across the
 * floor counts), as one step: along its own top, or onto the highest other top under
 * where it goes, keeping the way it faces in the world. It never leaves the tops: with
 * none there the move is refused (`off-the-tops`, decided with the owner).
 */
export function moveOnTop(
  session: Session,
  entity: EntityId,
  by: Vec3,
): ActionResult {
  const model = session.editor.model;
  const on = topOf(model, entity);
  const type = typeOf(model, entity);
  const from = on && standingFrame(model, on);
  if (!on || !type || !from) {
    return refuse(
      "not-on-a-top",
      `${nameOf(model, entity)} does not stand on a top`,
      entity,
    );
  }
  const to: Vec3 = [
    from.position[0] + by[0],
    from.position[1],
    from.position[2] + by[2],
  ];
  const place = topAt(model, type, to, new Set([entity]), on.top);
  if (!place) {
    return refuse(
      "off-the-tops",
      `${nameOf(model, entity)} stands on a table or a counter: there is none there`,
      entity,
    );
  }
  return moveOnTopTo(session, entity, place);
}

/**
 * Moves `entity`, standing on a top, to `place`, keeping the way it faces in the world,
 * as one step: a slide on its own top, or onto another top, whose part becomes its
 * parent.
 */
export function moveOnTopTo(
  session: Session,
  entity: EntityId,
  place: TopPlace,
): ActionResult {
  const model = session.editor.model;
  const on = topOf(model, entity);
  const at = placement(model, entity);
  if (!on || !at) {
    return refuse(
      "not-on-a-top",
      `${nameOf(model, entity)} does not stand on a top`,
      entity,
    );
  }
  const label = `Move ${nameOf(model, entity)}`;
  const same =
    place.top.entity === on.top.entity &&
    place.top.connector === on.top.connector;
  if (
    same &&
    Math.abs(place.along - on.along) < 1e-9 &&
    Math.abs(place.up - on.up) < 1e-9
  ) {
    return refuse(
      "in-place",
      `${nameOf(model, entity)} stays where it is`,
      entity,
    );
  }
  return act(session, (editor) => {
    const commands: Command[] = [];
    if (same) {
      const slide: Command = {
        type: "Slide",
        from: on.connector,
        to: on.top,
        along: place.along,
        up: place.up,
      };
      const result = editor.dispatch(slide);
      if (!result.ok) return result;
      commands.push(slide);
      return { ok: true, commands, label, entity };
    }
    // Onto another top: off this one, then onto that one facing as it did.
    const facing = at.yaw;
    const off: Command = {
      type: "Disconnect",
      from: on.connector,
      to: on.top,
    };
    const result = editor.dispatch(off);
    if (!result.ok) return result;
    commands.push(off);
    const failed = standOn(
      editor,
      commands,
      entity,
      on.connector.connector,
      place,
      yawOn(editor.model, place.top, facing),
    );
    if (failed) return failed;
    return {
      ok: true,
      commands,
      label: `${label} onto ${nameOf(editor.model, place.top.entity)}`,
      entity,
    };
  });
}

/**
 * Turns `entity`, standing on a top, by `by` (radians, anticlockwise seen from above)
 * about its standing connector, as one step: the mate's yaw changes, so it keeps turning
 * with its host (see "Accessories on tops" in the spec).
 */
export function turnOnTop(
  session: Session,
  entity: EntityId,
  by: number,
): ActionResult {
  const model = session.editor.model;
  const on = topOf(model, entity);
  if (!on) {
    return refuse(
      "not-on-a-top",
      `${nameOf(model, entity)} does not stand on a top`,
      entity,
    );
  }
  return act(session, (editor) => {
    const slide: Command = {
      type: "Slide",
      from: on.connector,
      to: on.top,
      along: on.along,
      yaw: normalizeYaw(on.yaw + by),
    };
    const result = editor.dispatch(slide);
    if (!result.ok) return result;
    return {
      ok: true,
      commands: [slide],
      label: `Turn ${nameOf(model, entity)}`,
      entity,
    };
  });
}

/**
 * Deletes what stands on the tops of `host`, sent to `editor` as it goes: what is done
 * before a part is deleted, since what stands on it goes with it (decided with the
 * owner). Returns the failure, if any.
 */
export function deleteStandingOn(
  editor: { model: Model; dispatch(command: Command): { ok: boolean } },
  commands: Command[],
  host: EntityId,
) {
  for (const part of standingOn(editor.model, host)) {
    const command: Command = { type: "DeleteEntity", entity: part };
    const result = editor.dispatch(command);
    if (!result.ok) return result as Exclude<ActionResult, { ok: true }>;
    commands.push(command);
  }
  return undefined;
}

/** Where a part of `type` stands when its connector is at `place`: for a ghost. */
export function partOnTop(
  model: Model,
  type: TypeRef,
  place: TopPlace,
  facing = 0,
): Frame | undefined {
  const own = standingConnectorOf(model, type);
  const def = connectorDefinition(model, place.top);
  const at = placement(model, place.top.entity);
  if (!own || !def?.surface || !at) return undefined;
  const s = def.surface;
  const local: Frame = {
    position: [
      def.frame.position[0] +
        unit(s.direction)[0] * place.along +
        unit(s.up)[0] * place.up,
      def.frame.position[1] +
        unit(s.direction)[1] * place.along +
        unit(s.up)[1] * place.up,
      def.frame.position[2] +
        unit(s.direction)[2] * place.along +
        unit(s.up)[2] * place.up,
    ],
    yaw: def.frame.yaw ?? 0,
  };
  const world = worldOf(at, local);
  return partFor({ position: world.position, yaw: facing }, frameOf(own));
}
