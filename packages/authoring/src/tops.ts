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
  isGround,
  isLevel,
  type Model,
  type SlotOn,
  type TemplateSlot,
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
import { landingsOf, neededBy } from "./landing.js";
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
    // A floor is a level surface too, but no top: a chair stands on it, not on a host.
    if (isGround(model, mate.other.entity)) continue;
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
  if (isGround(model, host)) return out;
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
 * then no transform of its own, so the mate alone places it, and as its parent only the
 * set it is a member of, if any (see `parentOnTop`).
 */
export function standOn(
  editor: {
    dispatch(command: Command): { ok: boolean };
    readonly model: Model;
  },
  commands: Command[],
  entity: EntityId,
  connector: string,
  place: TopPlace,
  yaw: number,
) {
  const steps: (() => Command | undefined)[] = [
    () => ({
      type: "Connect",
      from: { entity, connector },
      to: place.top,
      along: place.along,
      up: place.up,
      ...(Math.abs(yaw) > 1e-12 ? { yaw } : {}),
    }),
  ];
  for (const step of steps) {
    const command = step();
    if (!command) continue;
    const result = editor.dispatch(command);
    if (!result.ok) return result as Exclude<ActionResult, { ok: true }>;
    commands.push(command);
  }
  return parentOnTop(editor, commands, entity);
}

/**
 * Gives `entity`, standing on a top by its mate, the parent the tree as composition asks
 * for (see "The tree is composition; mates give the place" in the spec): the set it is a
 * member of, as the plant in a dining set's mating slot is, or none; and no transform of
 * its own, so its mate alone places it. Sent to `editor` as they go. Returns the failure,
 * if any.
 */
export function parentOnTop(
  editor: {
    dispatch(command: Command): { ok: boolean };
    readonly model: Model;
  },
  commands: Command[],
  entity: EntityId,
) {
  // Its set: the one whose mating slot it fills, or the set it is already the child and
  // a member of. Not any other group it may be in, such as an assembly.
  const model = editor.model;
  const parent = model.entities.get(entity)?.components.parent;
  const parentIsItsSet =
    parent !== undefined &&
    model.entities.get(parent)?.components.template !== undefined &&
    (model.entities.get(parent)?.components.members ?? []).includes(entity);
  const set =
    matingSlotOf(model, entity)?.group ?? (parentIsItsSet ? parent : undefined);
  const steps: (() => Command | undefined)[] = [
    () =>
      editor.model.entities.get(entity)?.components.parent === set
        ? undefined
        : set === undefined
          ? { type: "SetParent", entity }
          : { type: "SetParent", entity, parent: set },
    () =>
      editor.model.entities.get(entity)?.components.transform === undefined
        ? undefined
        : { type: "ClearTransform", entity },
  ];
  for (const step of steps) {
    const command = step();
    if (!command) continue;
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
    const joined = joinMatingSlot(editor, commands, part.id, place);
    if (joined) return joined;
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
 * none there the move is refused (`off-the-tops`, decided with the owner). One whose
 * standing connector is required (`neededBy`) goes instead where it lands (`landingsOf`):
 * the nearest place on a top, never refused for being off the tops.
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
  if (neededBy(model, entity).length > 0) {
    // One that must stand on a top wherever it goes, such as an @2 accessory, goes to
    // the nearest place on a top where it fits, however far (see "One move for
    // everything" in the spec): kept within the top it is pulled off, and onto another
    // once nearer to it; where one is refused, as by something in the way, the next.
    let refused: ActionResult | undefined;
    for (const landing of landingsOf(model, entity, [by[0], 0, by[2]])) {
      if (
        landing.target === undefined ||
        landing.along === undefined ||
        landing.up === undefined
      )
        continue;
      const moved = moveOnTopTo(session, entity, {
        top: landing.target,
        along: landing.along,
        up: landing.up,
      });
      if (moved.ok || moved.violations.some((v) => v.code === "in-place"))
        return moved;
      refused ??= moved;
    }
    return (
      refused ??
      refuse(
        "off-the-tops",
        `${nameOf(model, entity)} stands on a table or a counter: there is none to go to`,
        entity,
      )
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
    // Onto another top: off this one, then onto that one facing as it did. Onto
    // another part, it leaves the mating slot it fills (see "Mating slots" in the spec).
    const facing = at.yaw;
    const leaving =
      place.top.entity === on.host
        ? undefined
        : matingSlotOf(editor.model, entity);
    if (leaving) {
      const out: Command = {
        type: "RemoveFromGroup",
        group: leaving.group,
        member: entity,
      };
      const left = editor.dispatch(out);
      if (!left.ok) return left;
      commands.push(out);
    }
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
    if (place.top.entity !== on.host) {
      const joined = joinMatingSlot(editor, commands, entity, place);
      if (joined) return joined;
    }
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

// Mating slots (see "Mating slots" in the spec): a template's slot whose article stands
// on the top of the article filling another slot, its host slot, such as a plant on a
// dining table. Here rather than with templates, since placing and moving on tops use
// them; nothing names a template or a slot.

/** A mating slot of a template group, and the article filling its host slot. */
export interface MatingSlot {
  readonly group: EntityId;
  readonly slot: TemplateSlot & { readonly on: SlotOn };
  readonly host: EntityId;
}

/** The template group `entity` is a member of through its parent, if any. */
function parentGroupOf(model: Model, entity: EntityId): EntityId | undefined {
  const parent = model.entities.get(entity)?.components.parent;
  const group = parent ? model.entities.get(parent)?.components : undefined;
  return group?.template !== undefined && group.members?.includes(entity)
    ? parent
    : undefined;
}

/** The mating slots of the group `host` is in whose host slot `host` fills. */
export function matingSlotsOn(model: Model, host: EntityId): MatingSlot[] {
  const group = parentGroupOf(model, host);
  const components = group ? model.entities.get(group)?.components : undefined;
  const template = components?.template
    ? model.templates.get(components.template)
    : undefined;
  if (!group || !template) return [];
  const filled = components?.slots ?? {};
  const out: MatingSlot[] = [];
  for (const slot of template.slots) {
    const on = slot.on;
    if (on && filled[on.slot] === host)
      out.push({ group, slot: { ...slot, on }, host });
  }
  return out;
}

/** The mating slot `entity` fills, standing on its host's top; undefined for none. */
export function matingSlotOf(
  model: Model,
  entity: EntityId,
): MatingSlot | undefined {
  const on = topOf(model, entity);
  if (!on) return undefined;
  return matingSlotsOn(model, on.host).find(
    (m) =>
      model.entities.get(m.group)?.components.slots?.[m.slot.id] === entity,
  );
}

/**
 * The empty mating slot a part of `type` standing at `place` takes: of those on the
 * part with the top that its categories fit, the one whose place on the top is nearest
 * (the first in the template on a tie); undefined for none.
 */
export function emptyMatingSlotAt(
  model: Model,
  type: TypeRef,
  place: TopPlace,
): MatingSlot | undefined {
  const categories = model.types.get(type)?.categories ?? [];
  let best: { slot: MatingSlot; d: number } | undefined;
  for (const m of matingSlotsOn(model, place.top.entity)) {
    const filled = model.entities.get(m.group)?.components.slots ?? {};
    if (filled[m.slot.id] !== undefined) continue;
    if (!m.slot.categories.some((c) => categories.includes(c))) continue;
    const d = Math.hypot(
      m.slot.on.along - place.along,
      m.slot.on.up - place.up,
    );
    if (!best || d < best.d) best = { slot: m, d };
  }
  return best?.slot;
}

/**
 * Puts `entity`, just stood on `place`, in the empty mating slot there that it fits, if
 * any, sent to `editor`. Returns the failure, if any.
 */
function joinMatingSlot(
  editor: {
    readonly model: Model;
    dispatch(command: Command): { ok: boolean };
  },
  commands: Command[],
  entity: EntityId,
  place: TopPlace,
) {
  const type = typeOf(editor.model, entity);
  const slot = type && emptyMatingSlotAt(editor.model, type, place);
  if (!slot) return undefined;
  const join: Command = {
    type: "AddToGroup",
    group: slot.group,
    member: entity,
    slot: slot.slot.id,
  };
  const result = editor.dispatch(join);
  if (!result.ok) return result as Exclude<ActionResult, { ok: true }>;
  commands.push(join);
  return parentOnTop(editor, commands, entity);
}

/**
 * The top of `host` a part of `type` stands on: its first level surface whose kind the
 * part's standing connector mates with; undefined for none.
 */
export function topFor(
  model: Model,
  host: EntityId,
  type: TypeRef,
): ConnectorRef | undefined {
  const own = standingConnectorOf(model, type);
  const hostType = typeOf(model, host);
  if (!own || !hostType) return undefined;
  const kinds = compatibleKinds(model, own.kind);
  const def = (model.types.get(hostType)?.connectors ?? []).find(
    (d) => isTop(d) && kinds.has(d.kind),
  );
  return def ? { entity: host, connector: def.name } : undefined;
}

/**
 * A `has-parts-on-top` refusal for the first of `entities` with something standing on it
 * in no mating slot of its own (such a part would not come with the new article), or
 * undefined if there is none. Used before an article is exchanged.
 */
export function refuseLooseOnTop(model: Model, entities: readonly EntityId[]) {
  for (const entity of entities) {
    const loose = standingOn(model, entity).filter(
      (p) => matingSlotOf(model, p) === undefined,
    );
    if (loose.length > 0) {
      const what =
        loose.length === 1
          ? nameOf(model, loose[0] as EntityId)
          : `${loose.length} things`;
      return refuse(
        "has-parts-on-top",
        `${nameOf(model, entity)} has ${what} on it: take ${loose.length === 1 ? "it" : "them"} off first`,
        entity,
      );
    }
  }
  return undefined;
}

/** Where a part stood on a top before its host was exchanged. */
export type Rider = OnTop & { readonly entity: EntityId };

/** What stands on `host` in its own mating slots: to stand again on its replacement. */
export function ridersOn(model: Model, host: EntityId): Rider[] {
  const out: Rider[] = [];
  for (const part of standingOn(model, host)) {
    const on = topOf(model, part);
    if (on && matingSlotOf(model, part)) out.push({ ...on, entity: part });
  }
  return out;
}

/**
 * `v` kept within `span` so that a footprint reaching `reach` below and above it stays
 * within too; centred in the span where the footprint is wider than it.
 */
function within(
  v: number,
  span: readonly [number, number] | undefined,
  reach: readonly [number, number],
): number {
  if (!span) return v;
  const lo = span[0] - reach[0];
  const hi = span[1] - reach[1];
  return lo > hi ? (lo + hi) / 2 : Math.min(Math.max(v, lo), hi);
}

/**
 * How far the envelope of a part of `type` reaches along and up a top from its
 * connector `connector` when it stands there at `yaw` relative to the top: the least
 * (negative or zero) and the most, in metres.
 */
function footprintOn(
  model: Model,
  type: TypeRef,
  connector: string,
  surface: NonNullable<ConnectorDef["surface"]>,
  yaw: number,
): { along: [number, number]; up: [number, number] } {
  const t = model.types.get(type);
  const own = t?.connectors?.find((c) => c.name === connector);
  const envelope = t?.envelope;
  if (!envelope || !own) return { along: [0, 0], up: [0, 0] };
  const min = envelope.min ?? [0, 0, 0];
  const origin = own.frame.position;
  const along: [number, number] = [0, 0];
  const up: [number, number] = [0, 0];
  for (const x of [min[0], min[0] + envelope.size[0]]) {
    for (const z of [min[2], min[2] + envelope.size[2]]) {
      const corner = rotateY([x - origin[0], 0, z - origin[2]], yaw);
      const a = dot(corner, unit(surface.direction));
      const u = dot(corner, unit(surface.up));
      along[0] = Math.min(along[0], a);
      along[1] = Math.max(along[1], a);
      up[0] = Math.min(up[0], u);
      up[1] = Math.max(up[1], u);
    }
  }
  return { along, up };
}

/**
 * The `Slide` that moves `entity`, standing on a top, by `by` across the floor (metres,
 * in the world) and turns it by `turnBy` (radians), staying on the same top; undefined
 * for a part standing on none. Used to move a slot type's articles together.
 */
export function slideOnTop(
  model: Model,
  entity: EntityId,
  by: Vec3,
  turnBy: number,
): Command | undefined {
  const on = topOf(model, entity);
  const def = on && connectorDefinition(model, on.top);
  const host = on && placement(model, on.host);
  if (!on || !def?.surface || !host) return undefined;
  const frame = worldOf(host, frameOf(def));
  const local = rotateY([by[0], 0, by[2]], -frame.yaw);
  return {
    type: "Slide",
    from: on.connector,
    to: on.top,
    along: on.along + dot(local, unit(def.surface.direction)),
    up: on.up + dot(local, unit(def.surface.up)),
    yaw: normalizeYaw(on.yaw + turnBy),
  };
}

/**
 * Stands `riders`, which stood on a part now exchanged, on the top of `host`, its
 * replacement, at the same place and yaw, kept within the new top, sent to `editor`
 * (see "Mating slots" in the spec). Refused as `no-top` where the new part has none for
 * them. Returns the failure, if any.
 */
export function reseat(
  editor: { model: Model; dispatch(command: Command): { ok: boolean } },
  commands: Command[],
  riders: readonly Rider[],
  host: EntityId,
) {
  for (const rider of riders) {
    const type = typeOf(editor.model, rider.entity);
    const top = type && topFor(editor.model, host, type);
    const surface = top && connectorDefinition(editor.model, top)?.surface;
    if (!top || !surface) {
      return refuse(
        "no-top",
        `${nameOf(editor.model, host)} has no top for ${nameOf(editor.model, rider.entity)}`,
        rider.entity,
      );
    }
    const reach = footprintOn(
      editor.model,
      type,
      rider.connector.connector,
      surface,
      rider.yaw,
    );
    const place: TopPlace = {
      top,
      along: within(rider.along, surface.ends, reach.along),
      up: within(rider.up, surface.upEnds, reach.up),
    };
    // Deleting the old host left it where it stood, by a transform of its own: the
    // mate places it now.
    if (editor.model.entities.get(rider.entity)?.components.transform) {
      const free: Command = { type: "ClearTransform", entity: rider.entity };
      const cleared = editor.dispatch(free);
      if (!cleared.ok) return cleared as Exclude<ActionResult, { ok: true }>;
      commands.push(free);
    }
    const failed = standOn(
      editor,
      commands,
      rider.entity,
      rider.connector.connector,
      place,
      rider.yaw,
    );
    if (failed) return failed;
  }
  return undefined;
}
