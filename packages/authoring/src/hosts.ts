// Parts held on a line of another part (see "Parts held over another part" in the spec):
// a part whose type has a point connector standing in for its run back (`instead`), such
// as a hood, hangs on a matching line of another part, its host, such as the vertical
// line up the wall from the back of a stove. The host becomes its parent, so it follows
// the host wherever the host goes, and the mate with the line keeps it at a place along
// it. Names no domain: what holds what follows from the catalog's connectors and kinds.
// Queries and commands only; the run actions in `runs.ts` decide when to use them.

import {
  type Command,
  type ConnectorDef,
  type ConnectorRef,
  connectorDefinition,
  type EntityId,
  lineSpan,
  type Model,
  type TypeRef,
  typeRowOf,
  type Vec3,
} from "@space-model/core";
import { compatibleKinds, placement } from "./connectors.js";

/** A frame on the floor plan: a position and a yaw (radians about the vertical). */
export interface Frame {
  readonly position: Vec3;
  readonly yaw: number;
}

/** Where a held part hangs: its host, the host's line, and its own connector on it. */
export interface Hosting {
  readonly host: EntityId;
  readonly line: ConnectorRef;
  /** The held part's connector mated with the line. */
  readonly connector: ConnectorRef;
  readonly along: number;
}

/** A line a part could be held on, and where along it. */
export interface HostNear {
  readonly line: ConnectorRef;
  /** Where along the line the part's connector would go, kept within its ends. */
  readonly along: number;
  /** How far the part's connector is from the line, across it on the floor (metres). */
  readonly distance: number;
}

export function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

export function normalizeYaw(yaw: number): number {
  const turn = 2 * Math.PI;
  const r = ((yaw % turn) + turn) % turn;
  return r > Math.PI ? r - turn : r;
}

export function unit(v: Vec3): Vec3 {
  const size = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / size, v[1] / size, v[2] / size];
}

/** A frame given relative to `at`, in the world. */
export function worldOf(at: Frame, local: Frame): Frame {
  const p = rotateY(local.position, at.yaw);
  return {
    position: [
      at.position[0] + p[0],
      at.position[1] + p[1],
      at.position[2] + p[2],
    ],
    yaw: at.yaw + local.yaw,
  };
}

/** Where a part is whose connector (in its own axes `local`) sits at `world`. */
export function partFor(world: Frame, local: Frame): Frame {
  const yaw = world.yaw - local.yaw;
  const p = rotateY(local.position, yaw);
  return {
    position: [
      world.position[0] - p[0],
      world.position[1] - p[1],
      world.position[2] - p[2],
    ],
    yaw,
  };
}

export function frameOf(def: ConnectorDef): Frame {
  return { position: def.frame.position, yaw: def.frame.yaw ?? 0 };
}

/** The frame on a line `along` metres from its start, in its part's axes. */
function onLine(def: ConnectorDef, along: number): Frame {
  const d = unit(def.line?.direction ?? [0, 0, 0]);
  const p = def.frame.position;
  return {
    position: [p[0] + d[0] * along, p[1] + d[1] * along, p[2] + d[2] * along],
    yaw: def.frame.yaw ?? 0,
  };
}

/**
 * The connector of `type` that a part is held by: a point connector standing in for
 * another (`instead`), such as a hood's `stove`. Undefined for a type that is never held.
 */
export function heldConnectorOf(
  model: Model,
  type: TypeRef | undefined,
): ConnectorDef | undefined {
  if (type === undefined) return undefined;
  return model.types
    .get(type)
    ?.connectors?.find(
      (c) => c.instead !== undefined && !c.line && !c.surface && !c.grid,
    );
}

function typeOf(model: Model, entity: EntityId): TypeRef | undefined {
  return model.entities.get(entity)?.components.instanceOf;
}

/** Where `entity` is held on another part's line, or undefined when it is not. */
export function hostOf(model: Model, entity: EntityId): Hosting | undefined {
  const held = heldConnectorOf(model, typeOf(model, entity));
  if (!held) return undefined;
  const mate = model.entities
    .get(entity)
    ?.components.mates?.find(
      (m) => m.connector === held.name && m.along !== undefined,
    );
  if (!mate || mate.along === undefined) return undefined;
  return {
    host: mate.other.entity,
    line: mate.other,
    connector: { entity, connector: held.name },
    along: mate.along,
  };
}

/** Refused so where what a part holds, or is to be held, has no room there. */
export const HELD_NO_ROOM = "held-no-room";

/** The parts held on the lines of `host`, such as the hood over a stove. */
export function heldOn(model: Model, host: EntityId): EntityId[] {
  const out: EntityId[] = [];
  for (const mate of model.entities.get(host)?.components.mates ?? []) {
    const other = mate.other.entity;
    if (hostOf(model, other)?.host === host && !out.includes(other)) {
      out.push(other);
    }
  }
  return out;
}

/** True for a part whose type has lines that parts can be held on, such as a stove. */
export function isHost(model: Model, entity: EntityId): boolean {
  return hostLinesOf(model, entity).length > 0;
}

/** The lines of `entity`'s own type that some type's held connector can mate with. */
function hostLinesOf(model: Model, entity: EntityId): ConnectorDef[] {
  const type = typeOf(model, entity);
  const lines = (type ? model.types.get(type)?.connectors : undefined)?.filter(
    (c) => c.line,
  );
  if (!lines?.length) return [];
  const heldKinds = new Set<string>();
  for (const t of model.types.keys()) {
    const held = heldConnectorOf(model, t);
    if (held) heldKinds.add(held.kind);
  }
  return lines.filter((line) =>
    [...compatibleKinds(model, line.kind)].some((k) => heldKinds.has(k)),
  );
}

/** Where `type`'s connector `connector` is in the world for a part placed at `at`. */
export function connectorAt(
  model: Model,
  type: TypeRef,
  connector: string,
  at: Frame,
): Frame | undefined {
  const def = model.types
    .get(type)
    ?.connectors?.find((c) => c.name === connector);
  return def ? worldOf(at, frameOf(def)) : undefined;
}

/**
 * The free lines a part of `type` could be held on with its held connector at `world`
 * (facing its way), nearest first: lines of placed parts, other than those in `except`,
 * whose kind its held connector mates with, facing the same way within a thousandth of a
 * radian, with nothing held on them yet but `self`. `along` is where the connector is along the
 * line, kept within its ends; `distance` how far it is from the line across the floor.
 */
export function hostsNear(
  model: Model,
  type: TypeRef,
  world: Frame,
  except: ReadonlySet<EntityId> = new Set(),
  self?: EntityId,
): HostNear[] {
  const held = heldConnectorOf(model, type);
  if (!held) return [];
  const kinds = compatibleKinds(model, held.kind);
  const out: HostNear[] = [];
  for (const id of model.entities.keys()) {
    if (except.has(id)) continue;
    const at = placement(model, id);
    if (!at) continue;
    for (const def of hostLinesOf(model, id)) {
      if (!kinds.has(def.kind) || !def.line) continue;
      const line = { entity: id, connector: def.name };
      if (taken(model, line, self)) continue;
      const start = worldOf(at, frameOf(def));
      const facing = normalizeYaw(
        start.yaw - (world.yaw + (held.frame.yaw ?? 0)),
      );
      if (Math.abs(facing) > 1e-3) continue;
      const d = rotateY(unit(def.line.direction), at.yaw);
      const rel: Vec3 = [
        world.position[0] - start.position[0],
        world.position[1] - start.position[1],
        world.position[2] - start.position[2],
      ];
      let along = rel[0] * d[0] + rel[1] * d[1] + rel[2] * d[2];
      const span = lineSpan(def.line);
      if (span) along = Math.min(Math.max(along, span[0]), span[1]);
      // Across the line, on the floor: what is left of the offset once the part along
      // the line is taken away, its height left out.
      const off: Vec3 = [rel[0] - d[0] * along, 0, rel[2] - d[2] * along];
      out.push({ line, along, distance: Math.hypot(off[0], off[2]) });
    }
  }
  return out.sort((a, b) => a.distance - b.distance);
}

/** True when a part other than `self` is already held on `line`. */
function taken(model: Model, line: ConnectorRef, self?: EntityId): boolean {
  return (model.entities.get(line.entity)?.components.mates ?? []).some(
    (m) => m.connector === line.connector && m.other.entity !== self,
  );
}

/**
 * The commands that hang `entity`, not mated by anything else, on `line` with its held
 * connector `along` metres up it: put where the connector meets the line, mated with it,
 * and then with no parent and no transform of its own, so the mate alone places it (see
 * "The tree is composition; mates give the place" in the spec).
 */
export function holdCommands(
  model: Model,
  entity: EntityId,
  line: ConnectorRef,
  along: number,
): Command[] | undefined {
  const held = heldConnectorOf(model, typeOf(model, entity));
  const def = connectorDefinition(model, line);
  const host = placement(model, line.entity);
  if (!held || !def?.line || !host) return undefined;
  const local = partFor(onLine(def, along), frameOf(held));
  const world = worldOf({ position: host.position, yaw: host.yaw ?? 0 }, local);
  const transform = {
    position: world.position,
    yaw: normalizeYaw(world.yaw),
  };
  return [
    model.entities.get(entity)?.components.parent === undefined
      ? { type: "MoveEntity", entity, transform }
      : { type: "SetParent", entity, transform },
    {
      type: "Connect",
      from: { entity, connector: held.name },
      to: line,
      along,
    },
    { type: "ClearTransform", entity },
  ];
}

/**
 * The frame in the world `along` metres along `line` (and, on a surface, `up` metres up
 * it), facing as the line's frame does: where a part's connector mated there would be.
 */
export function frameOnLine(
  model: Model,
  line: ConnectorRef,
  along: number,
  up = 0,
): Frame | undefined {
  const def = connectorDefinition(model, line);
  const at = placement(model, line.entity);
  const direction = def?.line?.direction ?? def?.surface?.direction;
  if (!def || !at || !direction) return undefined;
  const d = unit(direction);
  const u = def.surface ? unit(def.surface.up) : ([0, 0, 0] as Vec3);
  const p = def.frame.position;
  return worldOf(at, {
    position: [
      p[0] + d[0] * along + u[0] * up,
      p[1] + d[1] * along + u[1] * up,
      p[2] + d[2] * along + u[2] * up,
    ],
    yaw: def.frame.yaw ?? 0,
  });
}

/**
 * Where the held connector of a part of `type` would be with its run back at `back` (a
 * frame in the world): for a part about to go somewhere, to ask what could hold it there.
 */
export function heldAt(
  model: Model,
  type: TypeRef,
  back: Frame,
): Frame | undefined {
  const t = model.types.get(type);
  const backDef = t?.connectors?.find(
    (c) => c.name === (t && typeRowOf(t))?.back,
  );
  const held = heldConnectorOf(model, type);
  if (!backDef || !held) return undefined;
  return worldOf(partFor(back, frameOf(backDef)), frameOf(held));
}
