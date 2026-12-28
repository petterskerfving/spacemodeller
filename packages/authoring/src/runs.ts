// Runs along a line (see "Runs along a line" in the spec): parts whose type has `run`
// connectors, such as kitchen sections, stand side by side along a line such as a room's
// wall–floor junction, or hang side by side on a surface such as the wall above it, at a
// height of their own (see "Surface connectors" in the spec). One part of a run, its root, is mated with the line; each other
// part hangs on its neighbour by its side, so sliding the root moves the whole run along
// the line. A part placed or dropped near the free end of a run snaps to it and joins it.
// Names no domain: what a run is follows from the catalog's `run` connectors.

import {
  alongLine,
  COVERS_HOLE,
  type Command,
  type ConnectorDef,
  type ConnectorRef,
  connectorDefinition,
  connectorsOf,
  derivedConnectors,
  type Editor,
  type EntityId,
  isGround,
  lineSpan,
  type Model,
  type PartRow,
  partRow,
  partsOfRow,
  previewCommand,
  type RunConnectors,
  rowOfPart,
  standMateOf,
  type TypeRef,
  typeRowOf,
  type Vec3,
  type Violation,
  waysOf,
  waysOfPart,
} from "@space-model/core";
import type { Commands } from "./assembly.js";
import { connectorPosition, placement } from "./connectors.js";
import { offGroundOn, ownsGround, regroundOn, standFreeOn } from "./ground.js";
import { type GuidePoint, guideShift, pointGuidesOf } from "./guides.js";
import {
  frameOnLine,
  HELD_NO_ROOM,
  heldAt,
  heldConnectorOf,
  heldOn,
  holdCommands,
  hostOf,
  hostsNear,
  isHost,
  normalizeYaw,
} from "./hosts.js";
import type { Carried, Landing, LandingRules } from "./landing.js";
import { lineMatesOf, nearestAlong, nearestUp } from "./lines.js";
import type { Maker } from "./session.js";

/** The entities `commands` name. */
function touchedBy(commands: readonly Command[]): Set<EntityId> {
  const out = new Set<EntityId>();
  for (const c of commands) {
    const any = c as {
      id?: EntityId;
      entity?: EntityId;
      member?: EntityId;
      from?: { entity: EntityId };
      to?: { entity: EntityId };
    };
    for (const id of [
      any.id,
      any.entity,
      any.member,
      any.from?.entity,
      any.to?.entity,
    ])
      if (id !== undefined) out.add(id);
  }
  return out;
}

/**
 * Takes the room (or, as models made before it have it, a floor) away as the parent of
 * the parts of the runs `touched` are in, as "The tree is composition; mates give the
 * place" in the spec asks: a part placed by its mates rather than a transform of its own,
 * such as a section on a wall's junction or the rest of a free row, has no parent, so its
 * mates alone place it and it moves with its room. A part held by another, such as a hood
 * by its stove (as models made before have it), keeps it. The first part of a free row
 * stands on the floor by itself (see `standFreeOn`).
 */
export function ownRunsOn(
  editor: Editor,
  commands: Command[],
  touched: Iterable<EntityId>,
): Failure | undefined {
  const done = new Set<EntityId>();
  // Rooms and floors: parents this takes away; any other is a holder's.
  const ours = (model: Model, parent: EntityId) =>
    isGround(model, parent) || ownsGround(model, parent);
  for (const id of touched) {
    const model = editor.model;
    if (done.has(id) || !model.entities.has(id) || !isRunPart(model, id))
      continue;
    const run = runOf(model, id);
    for (const p of run) done.add(p);
    for (const p of run) {
      const c = editor.model.entities.get(p)?.components;
      if (!c || c.transform !== undefined || c.parent === undefined) continue;
      if (!ours(editor.model, c.parent)) continue;
      const failed =
        apply(editor, commands, { type: "SetParent", entity: p }) ??
        apply(editor, commands, { type: "ClearTransform", entity: p });
      if (failed) return failed;
    }
  }
  return undefined;
}

/**
 * Metres within which a part dropped near the free end of a run snaps to it. A part
 * dropped overlapping the end, by up to half its width, snaps to it as well.
 */
export const RUN_SNAP = 0.3;

/** Where `line` starts and ends along it, or undefined for a line without end. */
function spanOf(model: Model, line: ConnectorRef) {
  const def = connectorDefinition(model, line);
  const along = def && alongLine(def);
  return along ? lineSpan(along) : undefined;
}

/** True when `line` is a surface, such as a wall, which parts hang on at a height. */
function isSurface(model: Model, line: ConnectorRef): boolean {
  return connectorDefinition(model, line)?.surface !== undefined;
}

/** How far up `line` a part's connector is, when `line` is a surface; else undefined. */
function connectorUp(
  model: Model,
  line: ConnectorRef,
  ref: ConnectorRef,
): number | undefined {
  if (!isSurface(model, line)) return undefined;
  const p = connectorPosition(model, ref);
  return p ? nearestUp(model, line, p) : undefined;
}

/** `{ up }` for a command on a surface, nothing on a line. */
function upField(up: number | undefined): { up?: number } {
  return up === undefined ? {} : { up };
}

/**
 * Why the run of `entity` cannot stand where it is: a part of it past an end of the line
 * it stands on (`past-line-end`, decided with the owner 14 Dec 2026), or undefined.
 * Measured at the parts' side connectors, unclamped, within a millimetre.
 */
function pastLineEnd(model: Model, entity: EntityId) {
  const root = runRootOf(model, entity);
  const span = root ? spanOf(model, root.line) : undefined;
  const start = root ? pointAlong(model, root.line, 0) : undefined;
  const one = root ? pointAlong(model, root.line, 1) : undefined;
  if (!root || !span || !start || !one) return undefined;
  for (const id of runOf(model, entity)) {
    const run = runConnectorsOf(model, id);
    if (!run) continue;
    for (const connector of [run.left, run.right]) {
      const p = connectorPosition(model, { entity: id, connector });
      if (!p) continue;
      let along = 0;
      for (let i = 0; i < 3; i++) {
        along +=
          ((p[i] as number) - (start[i] as number)) *
          ((one[i] as number) - (start[i] as number));
      }
      if (along < span[0] - 1e-3 || along > span[1] + 1e-3) {
        return refuse(
          "past-line-end",
          `${nameOf(model, entity)} would take its run past the end of the line it stands on`,
          entity,
        );
      }
    }
  }
  return undefined;
}

function refuse(code: string, message: string, entity?: EntityId) {
  const violation: Violation =
    entity === undefined ? { code, message } : { code, message, entity };
  return { ok: false as const, violations: [violation] };
}

function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

function sameRef(a: ConnectorRef, b: ConnectorRef): boolean {
  return a.entity === b.entity && a.connector === b.connector;
}

function nameOf(model: Model, entity: EntityId): string {
  return model.entities.get(entity)?.components.label ?? entity;
}

/**
 * The run connectors of `entity` by the way it lines up now (`partRow` in the core), or
 * undefined if it does not line up in runs.
 */
export function runConnectorsOf(
  model: Model,
  entity: EntityId,
): PartRow | undefined {
  return partRow(model, entity);
}

/**
 * The way `entity` lines up on `line`: of the ways its type has, the one whose back mates
 * with it, such as a wall cabinet's feet on a wall's foot and its top on the wall (see "A
 * second way to line up" in the spec); the way it lines up now where none does.
 */
function wayOnto(
  model: Model,
  entity: EntityId,
  line: ConnectorRef,
): PartRow | undefined {
  const ways = waysOfPart(model, entity);
  return (
    (ways.length > 1
      ? ways.find((w) => mates(model, { entity, connector: w.back }, line))
      : undefined) ?? runConnectorsOf(model, entity)
  );
}

/** The way `entity` lines up standing on the floor: by its bottom, if a way has one. */
function floorWayOf(model: Model, entity: EntityId): PartRow | undefined {
  return (
    waysOfPart(model, entity).find((w) => w.bottom !== undefined) ??
    runConnectorsOf(model, entity)
  );
}

/** What a part is measured by along a row: a way it lines up, its connectors and its box. */
interface Shape {
  readonly run: RunConnectors;
  readonly connectors: readonly ConnectorDef[];
  readonly size?: Vec3;
  readonly min: Vec3;
}

/** `entity`'s shape by `run`, by default the way it lines up now. */
function shapeOf(
  model: Model,
  entity: EntityId,
  run: RunConnectors | undefined = runConnectorsOf(model, entity),
): Shape | undefined {
  const ref = model.entities.get(entity)?.components.instanceOf;
  const envelope = ref ? model.types.get(ref)?.envelope : undefined;
  return run === undefined
    ? undefined
    : {
        run,
        connectors: connectorsOf(model, entity),
        ...(envelope ? { size: envelope.size } : {}),
        min: envelope?.min ?? [0, 0, 0],
      };
}

/** True for a part that lines up in runs along a line, such as a kitchen section. */
export function isRunPart(model: Model, entity: EntityId): boolean {
  return runConnectorsOf(model, entity) !== undefined;
}

export type Side = "left" | "right";

/** The part mated with `entity`'s left or right run connector, if any. */
export function neighbourOf(
  model: Model,
  entity: EntityId,
  side: Side,
): EntityId | undefined {
  const run = runConnectorsOf(model, entity);
  if (!run) return undefined;
  const mate = model.entities
    .get(entity)
    ?.components.mates?.find((m) => m.connector === run[side]);
  if (!mate || !isRunPart(model, mate.other.entity)) return undefined;
  return mate.other.entity;
}

/** The parts of `entity`'s run, from left to right as seen facing their fronts. */
export function runOf(model: Model, entity: EntityId): EntityId[] {
  if (!isRunPart(model, entity)) return [];
  const seen = new Set<EntityId>([entity]);
  const left: EntityId[] = [];
  for (let at = neighbourOf(model, entity, "left"); at; ) {
    if (seen.has(at)) break;
    seen.add(at);
    left.unshift(at);
    at = neighbourOf(model, at, "left");
  }
  const right: EntityId[] = [];
  for (let at = neighbourOf(model, entity, "right"); at; ) {
    if (seen.has(at)) break;
    seen.add(at);
    right.push(at);
    at = neighbourOf(model, at, "right");
  }
  return [...left, entity, ...right];
}

/** A run's root: the part mated with the line, and the line (or surface). */
export interface RunRoot {
  readonly root: EntityId;
  readonly line: ConnectorRef;
}

/**
 * The root of `entity`'s run, or undefined if no part of it is mated with a line: the
 * first part of it standing by its back on the line `entity` stands on, or, where
 * `entity` stands on none, on any line. In a row turning a corner, so, each part's root
 * is on its own wall (see "Seventh slice" under "Rows are entities" in the spec).
 */
export function runRootOf(model: Model, entity: EntityId): RunRoot | undefined {
  const own = backLineOf(model, entity);
  for (const part of runOf(model, entity)) {
    const line = backLineOf(model, part);
    if (line && (!own || sameRef(line, own))) return { root: part, line };
  }
  return undefined;
}

/** The line `part` stands on by its back, if any. */
function backLineOf(model: Model, part: EntityId): ConnectorRef | undefined {
  const run = runConnectorsOf(model, part);
  return lineMatesOf(model, part).find((m) => m.part.connector === run?.back)
    ?.line;
}

/**
 * Whether `part` belongs with the parts of its row on `line`: it stands on it by its
 * back, or by its back on nothing yet, as while it is being put there. A part standing
 * by its back elsewhere, as a corner part or the parts on the corner's other wall, does
 * not.
 */
function onLine(model: Model, part: EntityId, line: ConnectorRef): boolean {
  const run = runConnectorsOf(model, part);
  const back = (model.entities.get(part)?.components.mates ?? []).find(
    (m) => m.connector === run?.back,
  );
  return !back || sameRef(back.other, line);
}

/** Where a point in the world is along `line`, or undefined while the line is not placed. */
function alongOf(
  model: Model,
  line: ConnectorRef,
  point: Vec3 | undefined,
): number | undefined {
  if (!point) return undefined;
  return nearestAlong(model, { part: line, line, along: 0 }, point);
}

/** Where a part's connector is along `line`. */
function connectorAlong(
  model: Model,
  line: ConnectorRef,
  ref: ConnectorRef,
): number | undefined {
  return alongOf(model, line, connectorPosition(model, ref));
}

/**
 * How far up the surface its run hangs on `entity`'s back connector is, such as the top
 * line of a row of wall cabinets; undefined for a run on a line or not placed.
 */
export function runPartUp(model: Model, entity: EntityId): number | undefined {
  const root = runRootOf(model, entity);
  const run = runConnectorsOf(model, entity);
  if (!root || !run) return undefined;
  return connectorUp(model, root.line, { entity, connector: run.back });
}

/** Where `entity`'s back connector is along the line its run stands on. */
export function runPartAlong(
  model: Model,
  entity: EntityId,
): number | undefined {
  const root = runRootOf(model, entity);
  const run = runConnectorsOf(model, entity);
  if (!root || !run) return undefined;
  return connectorAlong(model, root.line, { entity, connector: run.back });
}

/**
 * Where `entity` reaches along the line its run stands on: from its nearer side
 * connector to its further one, with the line; undefined for a part in no run on a line.
 */
export function runPartSpan(
  model: Model,
  entity: EntityId,
): { line: ConnectorRef; from: number; to: number } | undefined {
  const root = runRootOf(model, entity);
  const run = runConnectorsOf(model, entity);
  if (!root || !run) return undefined;
  const a = connectorAlong(model, root.line, { entity, connector: run.left });
  const b = connectorAlong(model, root.line, { entity, connector: run.right });
  if (a === undefined || b === undefined) return undefined;
  return { line: root.line, from: Math.min(a, b), to: Math.max(a, b) };
}

/**
 * How far along the line a part of `shape` would have its left and right connectors,
 * relative to its back connector, standing on `line` (its back on the line, upright).
 */
function sideOffsets(
  model: Model,
  shape: Shape | undefined,
  line: ConnectorRef,
): { left: number; right: number } | undefined {
  const left = shape && alongOffset(model, shape, line, shape.run.left);
  const right = shape && alongOffset(model, shape, line, shape.run.right);
  if (left === undefined || right === undefined) return undefined;
  return { left, right };
}

/**
 * How far along the line a part of `shape` would have its connector `name`, relative to
 * its back connector, standing on `line` (its back on the line, upright).
 */
function alongOffset(
  model: Model,
  shape: Shape,
  line: ConnectorRef,
  name: string,
): number | undefined {
  const lineDef = connectorDefinition(model, line);
  const along = lineDef && alongLine(lineDef);
  const lineAt = placement(model, line.entity);
  if (!lineDef || !along || !lineAt) return undefined;
  const find = (n: string) => shape.connectors.find((c) => c.name === n);
  const back = find(shape.run.back);
  const target = find(name);
  if (!back || !target) return undefined;
  // The part takes the line frame's yaw at its back connector (see "Linear connectors").
  const yaw = lineAt.yaw + (lineDef.frame.yaw ?? 0) - (back.frame.yaw ?? 0);
  const d = rotateY(along.direction, lineAt.yaw);
  const size = Math.hypot(d[0], d[1], d[2]);
  const offset = (c: typeof back) => {
    const p = rotateY(
      [
        c.frame.position[0] - back.frame.position[0],
        c.frame.position[1] - back.frame.position[1],
        c.frame.position[2] - back.frame.position[2],
      ],
      yaw,
    );
    return (p[0] * d[0] + p[1] * d[1] + p[2] * d[2]) / size;
  };
  return offset(target);
}

/**
 * The point guides of the parts of `moving` (see "Guides" in the spec), each with how far
 * along `line` it is from the root's back: from the type for the root, and for the other
 * parts from where they stand now in their run.
 */
function guidePointsOf(
  model: Model,
  moving: Moving,
  line: ConnectorRef,
): GuidePoint[] {
  const out: GuidePoint[] = [];
  const rootAt = runPartAlong(model, moving.root);
  for (const part of moving.parts) {
    const type = model.entities.get(part)?.components.instanceOf;
    const guides = pointGuidesOf(model, type);
    const shape = shapeOf(
      model,
      part,
      part === moving.root ? moving.run : undefined,
    );
    if (!shape || guides.length === 0) continue;
    let back = 0;
    if (part !== moving.root) {
      const at = runPartAlong(model, part);
      if (at === undefined || rootAt === undefined) continue;
      back = at - rootAt;
    }
    for (const guide of guides) {
      const offset = alongOffset(model, shape, line, guide.name);
      if (offset !== undefined)
        out.push({ kind: guide.kind, offset: back + offset });
    }
  }
  return out;
}

/**
 * The height of the row on surface `line`, other than `moving`'s own, nearest to `up`
 * within `RUN_SNAP`: where a part lined up by a guide hangs (decided with the owner 14
 * Dec 2026).
 */
function rowUpNear(
  model: Model,
  line: ConnectorRef,
  moving: Moving,
  up: number,
): number | undefined {
  let best: number | undefined;
  for (const id of model.entities.keys()) {
    if (moving.parts.has(id) || !isRunPart(model, id)) continue;
    const root = runRootOf(model, id);
    if (!root || root.root !== id || !sameRef(root.line, line)) continue;
    const rowUp = runPartUp(model, id);
    if (
      rowUp !== undefined &&
      Math.abs(rowUp - up) <= RUN_SNAP &&
      (best === undefined || Math.abs(rowUp - up) < Math.abs(best - up))
    )
      best = rowUp;
  }
  return best;
}

/** A free end of a run on a line: the end part, its free side and where it is along. */
interface FreeEnd {
  readonly ref: ConnectorRef;
  readonly side: Side;
  readonly along: number;
  /** On a surface, how far up it the end's side connector is. */
  readonly up?: number;
  readonly root: EntityId;
  /**
   * Of a part standing elsewhere, as a corner part in a room's corner: a part snapped to
   * it must come to stand on `line` too, or it does not fit there.
   */
  readonly beside?: true;
}

/**
 * The free ends of the runs on `line`, leaving out the parts in `except`; and the other
 * free sides that face along it, of a row turning a corner whose root stands on another
 * line, or of a part standing elsewhere, as a corner part's side along the wall beside
 * its corner (see "Seventh slice" under "Rows are entities" in the spec).
 */
function freeEnds(
  model: Model,
  line: ConnectorRef,
  except: ReadonlySet<EntityId>,
  depth?: number,
): FreeEnd[] {
  const out: FreeEnd[] = [];
  const done = new Set<EntityId>();
  for (const [id] of model.entities) {
    if (done.has(id) || except.has(id) || !isRunPart(model, id)) continue;
    const parts = runOf(model, id);
    for (const p of parts) done.add(p);
    if (parts.some((p) => except.has(p))) continue;
    const root = parts
      .map((p) => ({ p, line: backLineOf(model, p) }))
      .find((r) => r.line && sameRef(r.line, line));
    if (!root) continue;
    const ends: [EntityId | undefined, Side][] = [
      [parts[0], "left"],
      [parts[parts.length - 1], "right"],
    ];
    for (const [end, side] of ends) {
      const run = end === undefined ? undefined : runConnectorsOf(model, end);
      if (end === undefined || !run || !onLine(model, end, line)) continue;
      const ref = { entity: end, connector: run[side] };
      const along = connectorAlong(model, line, ref);
      const up = connectorUp(model, line, ref);
      if (along !== undefined)
        out.push({ ref, side, along, ...upField(up), root: root.p });
    }
  }
  const facing = lineFacing(model, line);
  const start = frameOnLine(model, line, 0)?.position;
  if (facing === undefined || depth === undefined || !start) return out;
  const into: Vec3 = [Math.sin(facing), 0, Math.cos(facing)];
  for (const [id] of model.entities) {
    if (except.has(id) || !isRunPart(model, id)) continue;
    const parts = runOf(model, id);
    if (parts.some((p) => except.has(p))) continue;
    // Of a part in a row: not one held over a part, as a hood over its stove.
    const run = runConnectorsOf(model, id);
    if (!run || rowOfPart(model, id) === undefined) continue;
    for (const side of ["left", "right"] as const) {
      const connector = run[side];
      if (
        out.some((e) => sameRef(e.ref, { entity: id, connector })) ||
        (model.entities.get(id)?.components.mates ?? []).some(
          (m) => m.connector === connector,
        )
      )
        continue;
      const frame = connectorPositionFrame(model, id, connector);
      // Facing along the line, as far out from it as the coming part's side would be.
      if (
        !frame ||
        Math.abs(normalizeYaw(frame.yaw - facing)) > 1e-6 ||
        Math.abs(dot(sub(frame.position, start), into) - depth) > 1e-3
      )
        continue;
      const ref = { entity: id, connector };
      const along = connectorAlong(model, line, ref);
      const up = connectorUp(model, line, ref);
      if (along !== undefined)
        out.push({
          ref,
          side,
          along,
          ...upField(up),
          root: id,
          beside: true,
        });
    }
  }
  return out;
}

/**
 * How far out from the line `moving`'s sides stand once its back is on it: its left
 * side's offset from its back, square to the back.
 */
function sideDepth(model: Model, moving: Moving): number | undefined {
  const side = connectorDefinition(model, moving.left);
  const back = connectorDefinition(model, moving.back);
  if (!side || !back) return undefined;
  const off = rotateY(
    sub(side.frame.position, back.frame.position),
    -(back.frame.yaw ?? 0),
  );
  return off[2];
}

/** Which way `line` faces in the world, as a wall's junction faces into its room. */
function lineFacing(model: Model, line: ConnectorRef): number | undefined {
  const at = placement(model, line.entity);
  const def = connectorDefinition(model, line);
  return at && def ? at.yaw + (def.frame.yaw ?? 0) : undefined;
}

/** A run being put somewhere on a line: its root, its outer connectors and their kinds. */
interface Moving {
  readonly parts: ReadonlySet<EntityId>;
  readonly root: EntityId;
  /** The way the root lines up where it is going. */
  readonly run: RunConnectors;
  readonly back: ConnectorRef;
  /** The left end's left connector and the right end's right connector. */
  readonly left: ConnectorRef;
  readonly right: ConnectorRef;
  /** How far along each is from the root's back connector. */
  readonly offsetLeft: number;
  readonly offsetRight: number;
  /** Whether the root is mated with the line now. */
  readonly onLine: boolean;
  /** How far the parts reach out from the line, nearest and furthest (metres). */
  readonly depth: readonly [number, number];
  /**
   * On a surface, how far up it the root's back connector is to go; on a line, undefined.
   * Its sides are as high (a row hangs from one line, such as its top).
   */
  readonly up?: number;
}

/**
 * How far parts of these shapes reach out from the line they stand on by their back:
 * their envelopes' extent in depth, measured from the back connector.
 */
function depthOf(shapes: readonly (Shape | undefined)[]) {
  let near = Number.POSITIVE_INFINITY;
  let far = Number.NEGATIVE_INFINITY;
  for (const shape of shapes) {
    const back = shape?.connectors.find((c) => c.name === shape.run.back);
    if (!shape?.size || !back) continue;
    const min = shape.min[2];
    near = Math.min(near, min - back.frame.position[2]);
    far = Math.max(far, min + shape.size[2] - back.frame.position[2]);
  }
  return Number.isFinite(near) ? ([near, far] as const) : ([0, 0] as const);
}

/**
 * How far parts of these shapes reach below and above their back connector: their
 * envelopes' extent in height, measured from it.
 */
function heightOf(shapes: readonly (Shape | undefined)[]) {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const shape of shapes) {
    const back = shape?.connectors.find((c) => c.name === shape.run.back);
    if (!shape?.size || !back) continue;
    const min = shape.min[1];
    low = Math.min(low, min - back.frame.position[1]);
    high = Math.max(high, min + shape.size[1] - back.frame.position[1]);
  }
  return Number.isFinite(low) ? ([low, high] as const) : undefined;
}

/** Within this much, boxes that only touch do not count as in each other's way. */
const TOUCH = 1e-6;

/** How much a metre up a surface rises in the world (1 for an upright wall). */
function upwards(
  def: NonNullable<ReturnType<typeof connectorDefinition>>,
): number {
  if (!def.surface) return 0;
  const u = def.surface.up;
  return u[1] / Math.hypot(u[0], u[1], u[2]);
}

/**
 * Where along `line` the run `moving` can stand nearest `along` without running into the
 * front of something facing along the line, such as the last section of a row on the
 * wall round the corner: it stops against that front. Things facing another way are left
 * for no-overlap to judge.
 */
function clearOfFronts(
  model: Model,
  line: ConnectorRef,
  moving: Moving,
  along: number,
): number {
  const def = connectorDefinition(model, line);
  const axis = def && alongLine(def);
  const lineAt = placement(model, line.entity);
  const start = pointAlong(model, line, 0);
  if (!def || !axis || !lineAt || !start) return along;
  const d = rotateY(axis.direction, lineAt.yaw);
  const flat = Math.hypot(d[0], d[2]);
  if (!(flat > 0)) return along;
  const ux = d[0] / flat;
  const uz = d[2] / flat;
  const facing = lineAt.yaw + (def.frame.yaw ?? 0);
  const nx = Math.sin(facing);
  const nz = Math.cos(facing);
  // Only what is level with the moving parts is in their way: a wall cabinet passes over
  // the front of a base section.
  const band = heightOf(
    [...moving.parts].map((p) =>
      shapeOf(model, p, p === moving.root ? moving.run : undefined),
    ),
  );
  const backY = start[1] + (def.surface ? (moving.up ?? 0) * upwards(def) : 0);
  type Block = { from: number; to: number; towards: 1 | -1 };
  const blocks: Block[] = [];
  for (const [id, entity] of model.entities) {
    if (moving.parts.has(id)) continue;
    const ref = entity.components.instanceOf;
    const envelope = ref ? model.types.get(ref)?.envelope : undefined;
    const at = envelope ? placement(model, id) : undefined;
    if (!envelope || !at) continue;
    const c = Math.sin(at.yaw) * ux + Math.cos(at.yaw) * uz;
    if (Math.abs(c) < 0.7) continue;
    const [x0, y0, z0] = envelope.min ?? [0, 0, 0];
    const [sx, sy, sz] = envelope.size;
    if (
      band &&
      (at.position[1] + y0 >= backY + band[1] - TOUCH ||
        at.position[1] + y0 + sy <= backY + band[0] + TOUCH)
    )
      continue;
    let u0 = Number.POSITIVE_INFINITY;
    let u1 = Number.NEGATIVE_INFINITY;
    let v0 = Number.POSITIVE_INFINITY;
    let v1 = Number.NEGATIVE_INFINITY;
    for (const [x, z] of [
      [x0, z0],
      [x0 + sx, z0],
      [x0, z0 + sz],
      [x0 + sx, z0 + sz],
    ] as const) {
      const p = rotateY([x, 0, z], at.yaw);
      const wx = at.position[0] + p[0] - start[0];
      const wz = at.position[2] + p[2] - start[2];
      const u = wx * ux + wz * uz;
      const v = wx * nx + wz * nz;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    if (v1 <= moving.depth[0] + TOUCH || v0 >= moving.depth[1] - TOUCH)
      continue;
    blocks.push({ from: u0, to: u1, towards: c > 0 ? 1 : -1 });
  }
  let at = along;
  for (let tries = 0; tries < blocks.length + 1; tries++) {
    const left = at + moving.offsetLeft;
    const right = at + moving.offsetRight;
    const hit = blocks.find(
      (b) => b.to > left + TOUCH && b.from < right - TOUCH,
    );
    if (!hit) return at;
    at =
      hit.towards > 0
        ? hit.to - moving.offsetLeft
        : hit.from - moving.offsetRight;
  }
  return at;
}

function kindOf(model: Model, ref: ConnectorRef): string | undefined {
  return connectorDefinition(model, ref)?.kind;
}

function mates(model: Model, a: ConnectorRef, b: ConnectorRef): boolean {
  const ka = kindOf(model, a);
  const kb = kindOf(model, b);
  if (ka === undefined || kb === undefined) return false;
  return (
    (model.connectorKinds.get(ka)?.matesWith.includes(kb) ?? false) ||
    (model.connectorKinds.get(kb)?.matesWith.includes(ka) ?? false)
  );
}

/**
 * The commands that take every one of `parts` off the line or surface it stands on by its
 * back, `root` last, so the rest hang on it until it goes too: in a row entity every part
 * stands on its line by its back (see "Every part holds the row by its back" in the spec).
 */
function backsOff(
  model: Model,
  parts: Iterable<EntityId>,
  root: EntityId,
): Command[] {
  const out: Command[] = [];
  const last: Command[] = [];
  for (const p of parts) {
    const back = runConnectorsOf(model, p)?.back;
    for (const mate of lineMatesOf(model, p)) {
      if (mate.part.connector !== back) continue;
      (p === root ? last : out).push({
        type: "Disconnect",
        from: mate.part,
        to: mate.line,
      });
    }
  }
  return [...out, ...last];
}

function apply(editor: Editor, commands: Command[], command: Command) {
  const result = editor.dispatch(command);
  if (!result.ok) return result;
  commands.push(command);
  return undefined;
}

type Failure = { ok: false; violations: readonly Violation[] };

/**
 * Takes `entity` out of its row, the rest closing up behind it and its first part staying
 * where it is (the owner, 16 Dec 2026: a row always closes up when a part leaves it).
 * In a row entity it lets go of what it stands on first, so cutting a side then takes it
 * out of its row, which closes up behind it (see `row-group` in the core). It is then
 * placed by nothing of its row's. Nothing for a part alone.
 */
function leaveRow(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
): Failure | undefined {
  const m = editor.model;
  const run = runConnectorsOf(m, entity);
  if (!run) return undefined;
  const mateOn = (side: Side) =>
    m.entities
      .get(entity)
      ?.components.mates?.find(
        (mate) =>
          mate.connector === run[side] && isRunPart(m, mate.other.entity),
      );
  const next = mateOn("left") ?? mateOn("right");
  if (!next) return undefined;
  const steps: Command[] = [];
  // In a row entity every part stands by its back on its line, or by its bottom on the
  // floor: it lets go of that first, so cutting its side then takes it out of its row and
  // the rest close up behind it (see `row-group` in the core); a side cut while it still
  // stands only splits the row. A part in no row, standing on nothing, is only cut loose.
  const stands =
    rowOfPart(m, entity) === undefined ? undefined : standMateOf(m, entity);
  if (stands)
    steps.push({
      type: "Disconnect",
      from: { entity, connector: stands.connector },
      to: stands.other,
    });
  steps.push({
    type: "Disconnect",
    from: { entity, connector: next.connector },
    to: next.other,
  });
  for (const command of steps) {
    const failed = apply(editor, commands, command);
    if (failed) return failed;
  }
  return undefined;
}

/**
 * Takes `entity` out of its run (see `leaveRow`), the rest closing up behind it, and off
 * the line it stands on by its back. Nothing for a part in no run.
 */
function leaveRun(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
): Failure | undefined {
  const run = runConnectorsOf(editor.model, entity);
  if (!run || !runRootOf(editor.model, entity)) return undefined;
  const left = leaveRow(editor, commands, entity);
  if (left) return left;
  for (const mate of lineMatesOf(editor.model, entity)) {
    if (mate.part.connector !== run.back) continue;
    const failed = apply(editor, commands, {
      type: "Disconnect",
      from: mate.part,
      to: mate.line,
    });
    if (failed) return failed;
  }
  return undefined;
}

/**
 * Puts `self`, a part placed by nothing, in the row of `member` on `line` as its `k`th part
 * from the line's start (the row as it stands, without `self`), with the row's first part's
 * left side `from` metres along the line: the row slides there, and `self` is mated in at
 * its seam, which its row opens (see `row-group` in the core), the parts after it shifting along, or at its
 * front. With no row (`member` undefined) it stands on the line by itself, its back `up`
 * metres up a surface.
 */
function placeIn(
  editor: Editor,
  commands: Command[],
  self: Laid,
  member: EntityId | undefined,
  k: number,
  line: ConnectorRef,
  from: number,
  up: number | undefined,
): Failure | undefined {
  const model = editor.model;
  const ref = (id: EntityId, connector: string) => ({ entity: id, connector });
  if (member === undefined) {
    return apply(editor, commands, {
      type: "Connect",
      from: ref(self.id, self.run.back),
      to: line,
      along: from - (self.left - self.back),
      ...upField(isSurface(model, line) ? up : undefined),
    });
  }
  const parts = laidOut(model, member, line);
  const root = runRootOf(model, member);
  const first = parts?.[0];
  if (!parts || !first || !root)
    return refuse("not-in-a-run", "The run is not placed", member);
  // A stretch of a row turning a corner, held there at one end: the parts towards its
  // open end yield, as the row opens at the seam (see "Seventh slice" under "Rows are
  // entities" in the spec); held at both, as the middle wall of a U, it cannot open.
  const fixed = fixedEnds(model, parts);
  if (fixed.low || fixed.high) {
    if (fixed.low && fixed.high && k > 0 && k < parts.length)
      return refuse(
        "row-cannot-close",
        `${nameOf(model, member)}: its row is held at both ends of this wall, so it cannot open there`,
        member,
      );
    const seam = seamOf(parts, k, fixed);
    return apply(editor, commands, {
      type: "Connect",
      from: ref(self.id, self.run[seam.connector]),
      to: seam.target,
    });
  }
  const want = k === 0 ? from + (self.right - self.left) : from;
  if (Math.abs(want - first.left) > 1e-9) {
    const rootRun = runConnectorsOf(model, root.root);
    const at = runPartAlong(model, root.root);
    if (!rootRun || at === undefined)
      return refuse("not-in-a-run", "The run is not placed", member);
    const failed = apply(editor, commands, {
      type: "Slide",
      from: ref(root.root, rootRun.back),
      to: root.line,
      along: at + (want - first.left),
    });
    if (failed) return failed;
  }
  const before = parts[k - 1];
  return apply(
    editor,
    commands,
    before
      ? {
          type: "Connect",
          from: ref(self.id, self.run.left),
          to: ref(before.id, before.run.right),
        }
      : {
          type: "Connect",
          from: ref(self.id, self.run.right),
          to: ref(first.id, first.run.left),
        },
  );
}

/**
 * Where a stretch of a row on a line is held at its ends by parts standing elsewhere,
 * as a corner part beside it: the connectors its first part's left side and its last
 * part's right side are mated with there.
 */
function fixedEnds(
  model: Model,
  parts: readonly Laid[],
): { readonly low?: ConnectorRef; readonly high?: ConnectorRef } {
  const ids = new Set(parts.map((p) => p.id));
  const held = (part: Laid | undefined, connector: string | undefined) =>
    part === undefined
      ? undefined
      : (model.entities.get(part.id)?.components.mates ?? []).find(
          (m) => m.connector === connector && !ids.has(m.other.entity),
        )?.other;
  const first = parts[0];
  const last = parts[parts.length - 1];
  const low = held(first, first?.run.left);
  const high = held(last, last?.run.right);
  return { ...(low ? { low } : {}), ...(high ? { high } : {}) };
}

/**
 * The seam `k` of a stretch `parts`, as a coming part's side and what it is mated with
 * there. Where the stretch is held at one end (`fixed`), as beside a corner part, that
 * is towards the held end, so the parts towards the open end yield; otherwise the parts
 * after the seam yield.
 */
function seamOf(
  parts: readonly Laid[],
  k: number,
  fixed: { readonly low?: ConnectorRef; readonly high?: ConnectorRef },
): { connector: Side; target: ConnectorRef } {
  const before = parts[k - 1];
  const after = parts[k] as Laid;
  const side = (part: Laid, connector: Side) => ({
    entity: part.id,
    connector: part.run[connector],
  });
  // Held only at its high end, the parts before the seam yield; otherwise those after.
  if (fixed.high && !fixed.low)
    return {
      connector: "right",
      target: k < parts.length ? side(after, "left") : fixed.high,
    };
  if (before) return { connector: "left", target: side(before, "right") };
  if (fixed.low) return { connector: "left", target: fixed.low };
  return { connector: "right", target: side(after, "left") };
}

/** Two parts of a row meet, or one is where it was, within this much (metres). */
const MEETS = 1e-6;

/** A stretch along a line, and how high it reaches in the world. */
interface Stretch {
  readonly left: number;
  readonly right: number;
  readonly height: readonly [number, number];
}

/** Where a part's sides are along the surface behind it. */
interface Spot extends Stretch {
  readonly surface: ConnectorRef;
}

/** A part hanging on a surface that can make way along it. */
interface Hung extends Stretch {
  readonly id: EntityId;
}

/** Whether two stretches are as high at some height, so one is in the other's way. */
const levelWith = (a: Stretch, b: Stretch) =>
  a.height[0] < b.height[1] - TOUCH && b.height[0] < a.height[1] - TOUCH;

const middleOf = (s: Stretch) => (s.left + s.right) / 2;

/** Where `entity`'s sides are along `line`, and how high it reaches, if it is placed. */
function stretchOf(
  model: Model,
  entity: EntityId,
  line: ConnectorRef,
): Stretch | undefined {
  const run = runConnectorsOf(model, entity);
  const height = heightInWorld(model, entity);
  if (!run || !height) return undefined;
  const a = connectorAlong(model, line, { entity, connector: run.left });
  const b = connectorAlong(model, line, { entity, connector: run.right });
  if (a === undefined || b === undefined) return undefined;
  return { left: Math.min(a, b), right: Math.max(a, b), height };
}

/**
 * Where `entity`, held on a line of its host, is along the surface behind it that its
 * back could mate with, such as the wall behind a hood over a stove. Undefined with no
 * such surface within `RUN_SNAP`, as over a stove in the middle of the floor.
 */
function spotOf(model: Model, entity: EntityId): Spot | undefined {
  const run = runConnectorsOf(model, entity);
  const type = model.entities.get(entity)?.components.instanceOf;
  const back = run
    ? connectorPosition(model, { entity, connector: run.back })
    : undefined;
  if (!type || !back) return undefined;
  const surface = linesNear(model, type, back).find(
    (l) => l.up !== undefined && l.distance <= RUN_SNAP,
  )?.line;
  const stretch = surface && stretchOf(model, entity, surface);
  return surface && stretch ? { ...stretch, surface } : undefined;
}

/** A held part on its way to `to`, from `from` where it was held there before the move. */
interface Going {
  readonly entity: EntityId;
  readonly to: Spot;
  readonly from?: Spot;
}

/**
 * The parts hanging on `surface` that make way for what goes there, in order along it:
 * those as high as any of `going`, with the rest of their rows.
 */
function hungBeside(
  model: Model,
  surface: ConnectorRef,
  going: readonly Going[],
): Hung[] {
  const all: Hung[] = [];
  for (const id of model.entities.keys()) {
    if (going.some((g) => g.entity === id) || !isRunPart(model, id)) continue;
    const stand = standMateOf(model, id);
    if (!stand || !sameRef(stand.other, surface)) continue;
    const stretch = stretchOf(model, id, surface);
    if (stretch) all.push({ ...stretch, id });
  }
  const level = all.filter((h) => going.some((g) => levelWith(h, g.to)));
  const rows = new Set(level.flatMap((h) => rowOfPart(model, h.id) ?? []));
  return all
    .filter(
      (h) => level.includes(h) || rows.has(rowOfPart(model, h.id) as EntityId),
    )
    .sort((a, b) => middleOf(a) - middleOf(b));
}

/** How far `g` goes along its surface; none where it was not held there before. */
const travelOf = (g: Going) =>
  g.from && sameRef(g.from.surface, g.to.surface)
    ? middleOf(g.to) - middleOf(g.from)
    : 0;

/** Whether `a` and `b` would be in each other's way. */
const inWay = (a: Stretch, b: Stretch) =>
  levelWith(a, b) && a.left < b.right - MEETS && b.left < a.right - MEETS;

/**
 * Whether `g` goes past `h`: `h` was ahead of it, and `g` goes at least as far as it
 * (`wholly`), or, not quite, comes in its way having left a place wide enough for it, as
 * a wall cabinet hanging a little off a hood that takes its place.
 */
function goesPast(g: Going, h: Hung, wholly = false): boolean {
  const on = travelOf(g);
  if (!g.from || Math.abs(on) <= MEETS) return false;
  const way = Math.sign(on);
  if ((middleOf(h) - middleOf(g.from)) * way <= 0) return false;
  if ((middleOf(g.to) - middleOf(h)) * way >= -MEETS) return true;
  return !wholly && inWay(h, g.to) && Math.abs(on) >= h.right - h.left - MEETS;
}

/**
 * How far those of `hung` that `going` pass shift the other way, into the places left, as
 * the parts of a row do when one is moved past them (decided with the owner 21 Dec 2026):
 * those side by side from beside where one was, or no more than `RUN_SNAP` apart, places
 * others of `going` leave counting as part of the row. Each by the width of what passes.
 */
function shiftsBack(
  hung: readonly Hung[],
  going: readonly Going[],
): Map<EntityId, number> {
  const out = new Map<EntityId, number>();
  for (const g of going) {
    const on = travelOf(g);
    if (!g.from || Math.abs(on) <= MEETS) continue;
    const { from } = g;
    const way = Math.sign(on);
    const near = (s: Stretch) => (way > 0 ? s.left : -s.right);
    const far = (s: Stretch) => (way > 0 ? s.right : -s.left);
    const left = going.flatMap((o) =>
      o !== g && o.from && Math.abs(travelOf(o)) > MEETS ? [o.from] : [],
    );
    let edge = far(from);
    for (const h of [...hung, ...left].sort((a, b) => near(a) - near(b))) {
      if (near(h) < edge - MEETS || !levelWith(h, from)) continue;
      if (near(h) > edge + RUN_SNAP) break;
      if ("id" in h) {
        const { id } = h as Hung;
        if (!goesPast(g, h as Hung)) break;
        out.set(id, (out.get(id) ?? 0) - way * (from.right - from.left));
      }
      edge = far(h);
    }
  }
  return out;
}

/**
 * How far each of `hung` shifts along `surface` to make way for `going`, which go there
 * together: the ways to try, best first, each leaving out the parts that stay. What one
 * passes goes to the side it came from (see `goesPast`); the rest stay on the side of it
 * their middle is on. Where they have no room there, what is passed or in the way of any
 * goes on past another, pushing what it meets, but never back past what wholly passed it.
 * A part that cannot make way itself, such as a tall fridge or a held part that is not
 * going, stops them.
 */
function waysRound(
  model: Model,
  surface: ConnectorRef,
  hung: readonly Hung[],
  going: readonly Going[],
): Map<EntityId, number>[] {
  const span = spanOf(model, surface);
  const order = [...going].sort((a, b) => middleOf(a.to) - middleOf(b.to));
  const back = shiftsBack(hung, going);
  /** Whether `h` is to be before `g` along the surface, if it has room there. */
  const before = (h: Hung, g: Going) => {
    if (goesPast(g, h)) return travelOf(g) > 0;
    // One new there goes in before what is where it goes, as at a row's seam.
    return middleOf(h) - middleOf(g.to) < -MEETS;
  };
  // Each part's place among `going`: how many of them it is after. The one to prefer, and
  // the others it may go to.
  const prefers = hung.map((h) => order.filter((g) => !before(h, g)).length);
  const allowed = hung.map((h, i) => {
    const displaced = order.some((g) => goesPast(g, h) || inWay(h, g.to));
    const places: number[] = [];
    for (let k = 0; k <= order.length; k++) {
      const [lo, hi] = [k, prefers[i] as number].sort((a, b) => a - b);
      const crossed = order.slice(lo, hi);
      if (
        k === prefers[i] ||
        (displaced && !crossed.some((g) => goesPast(g, h, true)))
      )
        places.push(k);
    }
    return places;
  });
  const ids = new Set([
    ...hung.map((h) => h.id),
    ...going.map((g) => g.entity),
  ]);
  type Box = NonNullable<ReturnType<typeof boxAlong>>;
  let standing: Box[] | undefined;
  /** Whether `h` shifted `by` would go past an end, or into what cannot make way. */
  const stopped = (h: Hung, by: number) => {
    const lo = Math.min(h.left, h.left + by);
    const hi = Math.max(h.right, h.right + by);
    if (span && (lo < span[0] - MEETS || hi > span[1] + MEETS)) return true;
    standing ??= [...model.entities.keys()].flatMap((id) =>
      ids.has(id) ? [] : (boxAlong(model, surface, id) ?? []),
    );
    const own = boxAlong(model, surface, h.id);
    return standing.some(
      (b) =>
        own !== undefined &&
        b.y0 < own.y1 - TOUCH &&
        own.y0 < b.y1 - TOUCH &&
        b.v0 < own.v1 - TOUCH &&
        own.v0 < b.v1 - TOUCH &&
        b.u0 < hi - MEETS &&
        lo < b.u1 - MEETS &&
        !(b.u0 < h.right - MEETS && h.left < b.u1 - MEETS),
    );
  };
  /** The shifts with each part at its place in `places`, if they have room. */
  const shifts = (places: readonly number[]) => {
    const at = hung.map((h) => {
      const by = back.get(h.id) ?? 0;
      return { ...h, left: h.left + by, right: h.right + by };
    });
    const push = (i: number, by: number) => {
      const h = at[i] as Hung;
      at[i] = { ...h, left: h.left + by, right: h.right + by };
    };
    for (let k = 0; k <= order.length; k++) {
      const mine = at.flatMap((_, i) => (places[i] === k ? [i] : []));
      const low = order[k - 1]?.to;
      const high = order[k]?.to;
      // On from the one before them, then back from the one after, each no nearer than
      // what is between it and them.
      if (low)
        mine.forEach((i, n) => {
          for (const b of [low, ...mine.slice(0, n).map((j) => at[j] as Hung)])
            if (levelWith(at[i] as Hung, b))
              push(i, Math.max(0, b.right - (at[i] as Hung).left));
        });
      if (high)
        [...mine].reverse().forEach((i, n, all) => {
          for (const b of [high, ...all.slice(0, n).map((j) => at[j] as Hung)])
            if (levelWith(at[i] as Hung, b))
              push(i, Math.min(0, b.left - (at[i] as Hung).right));
        });
    }
    const all: Stretch[] = [...at, ...order.map((g) => g.to)];
    if (at.some((h, i) => all.some((o, j) => j > i && inWay(h, o))))
      return undefined;
    const by = new Map<EntityId, number>();
    hung.forEach((h, i) => {
      const d = (at[i] as Hung).left - h.left;
      if (Math.abs(d) > MEETS) by.set(h.id, d);
    });
    return hung.some((h) => by.has(h.id) && stopped(h, by.get(h.id) as number))
      ? undefined
      : by;
  };
  const ways: { turned: number; far: number; by: Map<EntityId, number> }[] = [];
  /** Every way to place them, in the order they are in, from the `i`th on. */
  const place = (places: readonly number[]): void => {
    const i = places.length;
    if (i < hung.length) {
      for (const k of allowed[i] as number[])
        if (k >= (places[i - 1] ?? 0)) place([...places, k]);
      return;
    }
    const by = shifts(places);
    if (!by) return;
    ways.push({
      turned: places.reduce(
        (sum, k, n) => sum + Math.abs(k - (prefers[n] as number)),
        0,
      ),
      far: [...by.values()].reduce((sum, d) => sum + Math.abs(d), 0),
      by,
    });
  };
  place([]);
  return ways
    .sort((a, b) => a.turned - b.turned || a.far - b.far)
    .map((w) => w.by);
}

/**
 * Shifts parts hanging on a surface along it by `by` metres each, in one command, their
 * rows cut where one goes and its neighbour does not, or goes another way, and those that
 * then meet side by side mated again, in one row. Their row type's behaviours split and
 * join the rows (see `row-group` in the core).
 */
function shiftHung(
  editor: Editor,
  commands: Command[],
  hung: readonly Hung[],
  by: ReadonlyMap<EntityId, number>,
): Failure | undefined {
  if (by.size === 0) return undefined;
  const shiftOf = (id: EntityId) => by.get(id) ?? 0;
  for (const { id } of hung) {
    const run = runConnectorsOf(editor.model, id);
    for (const mate of editor.model.entities.get(id)?.components.mates ?? []) {
      if (mate.connector !== run?.left && mate.connector !== run?.right)
        continue;
      if (Math.abs(shiftOf(id) - shiftOf(mate.other.entity)) <= MEETS) continue;
      // Cut already from its neighbour's side.
      if (
        !editor.model.entities
          .get(id)
          ?.components.mates?.some((m) => m.connector === mate.connector)
      )
        continue;
      const failed = apply(editor, commands, {
        type: "Disconnect",
        from: { entity: id, connector: mate.connector },
        to: mate.other,
      });
      if (failed) return failed;
    }
  }
  const slides = hung.flatMap(({ id }): SlideCommand[] => {
    const stand = standMateOf(editor.model, id);
    return stand && by.has(id)
      ? [
          {
            type: "Slide",
            from: { entity: id, connector: stand.connector },
            to: stand.other,
            along: (stand.along ?? 0) + shiftOf(id),
            ...upField(stand.up),
          },
        ]
      : [];
  });
  for (const slide of together(slides)) {
    const failed = apply(editor, commands, slide);
    if (failed) return failed;
  }
  const model = editor.model;
  const free = (id: EntityId, connector: string) =>
    !model.entities
      .get(id)
      ?.components.mates?.some((m) => m.connector === connector);
  for (const { id } of hung) {
    const run = runConnectorsOf(model, id);
    if (!run || !free(id, run.left)) continue;
    const left = { entity: id, connector: run.left };
    const at = connectorPosition(model, left);
    for (const { id: next } of hung) {
      const other = runConnectorsOf(model, next);
      if (next === id || (!by.has(id) && !by.has(next))) continue;
      if (!other || !free(next, other.right)) continue;
      const right = { entity: next, connector: other.right };
      const there = connectorPosition(model, right);
      if (!at || !there || Math.hypot(...sub(at, there)) > MEETS) continue;
      if (!mates(model, left, right)) continue;
      const failed = apply(editor, commands, {
        type: "Connect",
        from: left,
        to: right,
      });
      if (failed) return failed;
    }
  }
  return undefined;
}

/** A part to be held, placed by nothing: where, and where it was if held before. */
interface ToHold {
  readonly entity: EntityId;
  readonly line: ConnectorRef;
  readonly along: number;
  readonly from?: Spot | undefined;
}

/**
 * Holds each of `parts`, placed by nothing, on its line of a host, as `holdOn` does, what
 * hangs in their way on the surface behind them making way along that (decided with the
 * owner 21 Dec 2026, see "A held part and the row beside it" in the spec): a hood over a
 * stove goes in between wall cabinets, their row opening for it. Several, as over two
 * stoves moved in one row, are made way for together. Refused as `HELD_NO_ROOM` where
 * there is no room.
 */
function holdMakingWay(
  editor: Editor,
  commands: Command[],
  parts: readonly ToHold[],
): Failure | undefined {
  // Where they will be, whatever is in their way there.
  let there: Model | undefined = editor.model;
  for (const { entity, line, along } of parts)
    for (const command of holdCommands(editor.model, entity, line, along) ?? [])
      there = there && previewCommand(there, command);
  const after = there;
  const going = parts.map((part) => {
    const to = after && spotOf(after, part.entity);
    return { part, to };
  });
  // Those behind which is the same surface go together; one with none behind it, alone.
  const groups: (typeof going)[] = [];
  for (const g of going) {
    const group = groups.find(
      ([first]) => g.to && first?.to && sameRef(first.to.surface, g.to.surface),
    );
    if (group) group.push(g);
    else groups.push([g]);
  }
  for (const group of groups) {
    const surface = group[0]?.to?.surface;
    const on = group.flatMap(({ part, to }): Going[] =>
      to
        ? [
            {
              entity: part.entity,
              to,
              ...(part.from ? { from: part.from } : {}),
            },
          ]
        : [],
    );
    const hung = surface ? hungBeside(editor.model, surface, on) : [];
    const ways =
      surface && hung.length > 0
        ? waysRound(editor.model, surface, hung, on)
        : [new Map<EntityId, number>()];
    // Where one of them would cover a window it is kept out of, wherever the rest go,
    // that is why (see "Wall furniture leaves windows clear" in the spec).
    let covers: Failure | undefined;
    const hold = (by: ReadonlyMap<EntityId, number>) => {
      const tried = editor.fork();
      const sent: Command[] = [];
      if (shiftHung(tried, sent, hung, by)) return undefined;
      for (const { part } of group) {
        const failed = holdOn(tried, sent, part.entity, part.line, part.along);
        if (!failed) continue;
        if (
          failed.violations.some(
            (v) =>
              v.code === COVERS_HOLE &&
              group.some((g) => g.part.entity === v.entity),
          )
        )
          covers = failed;
        return undefined;
      }
      return sent;
    };
    let sent: Command[] | undefined;
    for (const by of ways) {
      sent = hold(by);
      if (sent || covers) break;
    }
    if (covers) return covers;
    if (!sent) {
      const { entity, line } = (group[0] as (typeof going)[number]).part;
      return refuse(
        HELD_NO_ROOM,
        `There is no room for ${nameOf(editor.model, entity)} over ${nameOf(editor.model, line.entity)} there`,
        entity,
      );
    }
    const failed = replay(editor, commands, sent);
    if (failed) return failed;
  }
  return undefined;
}

/** Sends `sent`, tried on a fork of `editor`, to it. */
function replay(
  editor: Editor,
  commands: Command[],
  sent: readonly Command[],
): Failure | undefined {
  for (const command of sent) {
    const failed = apply(editor, commands, command);
    if (failed) return failed;
  }
  return undefined;
}

/**
 * Does `run`, then what hangs beside the parts it moved the hosts of makes way for them
 * (decided with the owner 21 Dec 2026, see "A held part and the row beside it" in the
 * spec): a stove moved along its row takes its hood along, and the wall cabinets the hood
 * passes shift into the place it left. The held parts are let go of first, so that
 * nothing is in their way while their hosts move, and held again once room is made. Where
 * nothing is passed or in the way, only `run`.
 */
export function makingWay(
  editor: Editor,
  commands: Command[],
  run: (editor: Editor, commands: Command[]) => Failure | undefined,
): Failure | undefined {
  const before = editor.model;
  const held = [...before.entities.keys()].flatMap((entity) => {
    const hosting = hostOf(before, entity);
    return hosting ? [{ entity, hosting, from: spotOf(before, entity) }] : [];
  });
  if (held.length === 0) return run(editor, commands);
  type Held = (typeof held)[number];
  /** Those of `held` still there whose hosts `after` has elsewhere than they were. */
  const movedIn = (after: Model) => {
    const hosts = new Set(movedHosts(before, after));
    return held.filter(
      (h) => hosts.has(h.hosting.host) && after.entities.has(h.entity),
    );
  };
  const plain = editor.fork();
  const sent: Command[] = [];
  const failed = run(plain, sent);
  const asIs = () => failed ?? replay(editor, commands, sent);
  /** `run` with `of` let go of first, on a fork. */
  const without = (of: readonly Held[]) => {
    const fork = editor.fork();
    const out: Command[] = [];
    for (const h of of)
      if (letGoOfHost(fork, out, h.entity, h.hosting)) return undefined;
    return run(fork, out) ? undefined : { fork, out };
  };
  let moved: readonly Held[];
  if (failed) {
    const free = without(held);
    if (!free) return failed;
    moved = movedIn(free.fork.model);
  } else {
    const after = plain.model;
    moved = movedIn(after).filter((h) => hostOf(after, h.entity));
    const going = moved.flatMap((h): Going[] => {
      const to = spotOf(after, h.entity);
      return h.from && to ? [{ entity: h.entity, to, from: h.from }] : [];
    });
    const passes = going.some(
      ({ to }) =>
        shiftsBack(
          hungBeside(after, to.surface, going),
          going.filter((g) => sameRef(g.to.surface, to.surface)),
        ).size > 0,
    );
    if (!passes) return asIs();
  }
  if (moved.length === 0) return asIs();
  const done = without(moved);
  if (!done) return asIs();
  const { fork, out } = done;
  const refused = holdMakingWay(
    fork,
    out,
    // Unless held again by what `run` did, such as over a stove it came to.
    moved.flatMap(({ entity, hosting, from }) =>
      hostOf(fork.model, entity)
        ? []
        : [{ entity, line: hosting.line, along: hosting.along, from }],
    ),
  );
  if (refused) return failed ? refused : asIs();
  return replay(editor, commands, done.out);
}

/** Lets `entity` go of its host's line, so that nothing places it. */
function letGoOfHost(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
  hosting: { connector: ConnectorRef; line: ConnectorRef },
): Failure | undefined {
  const failed = releaseOn(editor, commands, entity, hosting);
  if (failed) return failed;
  return editor.model.entities.get(entity)?.components.transform
    ? apply(editor, commands, { type: "ClearTransform", entity })
    : undefined;
}

/**
 * Hangs `entity` on another part's line (see "Parts held over another part" in the
 * spec): out of its run, its neighbours staying where they are, so a row it was in the
 * middle of becomes two (decided with the owner 21 Dec 2026), then its held connector is
 * mated `along` the line, what is in its way making way for it.
 */
function hang(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
  line: ConnectorRef,
  along: number,
): Failure | undefined {
  const from = spotOf(editor.model, entity);
  // Its sides cut while it still stands on its line, its row is split, not closed up.
  const run = runConnectorsOf(editor.model, entity);
  for (const mate of editor.model.entities.get(entity)?.components.mates ??
    []) {
    if (mate.connector !== run?.left && mate.connector !== run?.right) continue;
    const cut = apply(editor, commands, {
      type: "Disconnect",
      from: { entity, connector: mate.connector },
      to: mate.other,
    });
    if (cut) return cut;
  }
  return (
    leaveRun(editor, commands, entity) ??
    holdMakingWay(editor, commands, [{ entity, line, along, from }])
  );
}

/** A single part about to settle on `line`, measured as a run of one. */
function single(
  model: Model,
  entity: EntityId,
  line: ConnectorRef,
  up: number | undefined,
): Moving | undefined {
  const run = wayOnto(model, entity, line);
  const shape = shapeOf(model, entity, run);
  const offsets = sideOffsets(model, shape, line);
  if (!run || !offsets) return undefined;
  return {
    parts: new Set([entity]),
    root: entity,
    run,
    back: { entity, connector: run.back },
    left: { entity, connector: run.left },
    right: { entity, connector: run.right },
    offsetLeft: offsets.left,
    offsetRight: offsets.right,
    onLine: false,
    depth: depthOf([shape]),
    ...upField(isSurface(model, line) ? up : undefined),
  };
}

/**
 * Lets go of the part held on `entity`'s lines, as before `entity` is deleted: it comes
 * off the line, leaves its host and hangs where it is on the surface its back mates
 * with, such as the wall behind (decided with the owner 14 Dec 2026), as a part placed
 * there would, joining a row it touches. With no such surface within `RUN_SNAP` it keeps
 * where it is in the world, standing on its own.
 */
export function releaseHeld(
  editor: Editor,
  commands: Command[],
  host: EntityId,
): Failure | undefined {
  for (const entity of heldOn(editor.model, host)) {
    const failed = letGo(editor, commands, entity);
    if (failed) return failed;
  }
  return undefined;
}

/**
 * Takes `entity` off the line of its host, keeping where it is: it is placed by that
 * mate alone, or (as models made before have it) the host's child, so it is given a
 * transform in the world first and then its mate is taken apart.
 */
function releaseOn(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
  hosting: { connector: ConnectorRef; line: ConnectorRef },
): Failure | undefined {
  const at = placement(editor.model, entity);
  const transform = at && { position: at.position, yaw: at.yaw ?? 0 };
  const disconnect: Command = {
    type: "Disconnect",
    from: hosting.connector,
    to: hosting.line,
  };
  const parent = editor.model.entities.get(entity)?.components.parent;
  const steps: Command[] =
    parent !== undefined
      ? [disconnect, { type: "SetParent", entity }]
      : transform
        ? [disconnect, { type: "MoveEntity", entity, transform }]
        : [disconnect];
  for (const command of steps) {
    const failed = apply(editor, commands, command);
    if (failed) return failed;
  }
  return undefined;
}

/** Takes the held part `entity` off its host, onto the surface behind it if any. */
function letGo(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
): Failure | undefined {
  const m = editor.model;
  const hosting = hostOf(m, entity);
  const run = runConnectorsOf(m, entity);
  const type = m.entities.get(entity)?.components.instanceOf;
  if (!hosting || !run || !type) return undefined;
  const back = connectorPosition(m, { entity, connector: run.back });
  const wall = back
    ? linesNear(m, type, back).find(
        (l) => l.up !== undefined && l.distance <= RUN_SNAP,
      )
    : undefined;
  const released = releaseOn(editor, commands, entity, hosting);
  if (released) return released;
  const up = wall && back ? nearestUp(m, wall.line, back) : undefined;
  if (!wall || up === undefined) {
    // No wall to hang on: it stands where it is, on the floor under it.
    return regroundOn(editor, commands, entity);
  }
  const cleared = apply(editor, commands, { type: "ClearTransform", entity });
  if (cleared) return cleared;
  const moving = single(editor.model, entity, wall.line, up);
  if (!moving) return refuse("no-line", "The wall is not placed", entity);
  const settled = settle(editor, moving, wall.line, wall.along);
  if (!settled.ok) return settled;
  commands.push(...settled.commands);
  return undefined;
}

/**
 * Where the part `entity`, with its back at `along` (and `up`) on `line`, could be held
 * instead, such as a hood over a stove: the nearest free line within `RUN_SNAP` of where
 * its held connector would be, leaving out lines of `except`. Undefined for a part that
 * is never held, or with no such line near. Judged where it would stop on `line`, clear
 * of fronts and within the line's ends as `settle` keeps it, so a part put past a wall's
 * end or into a front by a stove there is held as one put where it stops. Never held from
 * a line too short for it.
 */
function hostFor(
  model: Model,
  entity: EntityId,
  line: ConnectorRef,
  along: number,
  up: number | undefined,
  except: ReadonlySet<EntityId>,
) {
  const type = model.entities.get(entity)?.components.instanceOf;
  if (!type || !heldConnectorOf(model, type)) return undefined;
  const moving = single(model, entity, line, up);
  if (moving) {
    along = clearOfFronts(model, line, moving, along);
    const span = spanOf(model, line);
    if (span) {
      const lo = span[0] - moving.offsetLeft;
      const hi = span[1] - moving.offsetRight;
      // On a line too short for it nowhere is within its ends: `settle` refuses it there.
      if (hi < lo) return undefined;
      along = Math.min(Math.max(along, lo), hi);
    }
  }
  const back = frameOnLine(model, line, along, up);
  const held = back && heldAt(model, type, back);
  const near = held && hostsNear(model, type, held, except)[0];
  return near && near.distance <= RUN_SNAP ? near : undefined;
}

/**
 * Takes onto the lines of the parts in `hosts`, such as stoves just placed or moved,
 * the parts that could be held there and are not held yet, such as a hood on the wall
 * above (decided with the owner 14 Dec 2026): each line takes the nearest whose held
 * connector is within `RUN_SNAP` of it across the floor, at its height kept within the
 * line's ends, out of its row if it is in one, the parts beside it staying (see `hang`).
 * Where there is no room for it there, the part stays where it is.
 */
function holdUnder(
  editor: Editor,
  commands: Command[],
  hosts: readonly EntityId[],
): void {
  for (const host of hosts) {
    if (heldOn(editor.model, host).length > 0) continue;
    const m = editor.model;
    let best:
      | {
          entity: EntityId;
          line: ConnectorRef;
          along: number;
          distance: number;
        }
      | undefined;
    for (const [id, e] of m.entities) {
      const type = e.components.instanceOf;
      const held = heldConnectorOf(m, type);
      if (!type || !held || hostOf(m, id) || hosts.includes(id)) continue;
      const at = placement(m, id);
      if (!at) continue;
      const world = connectorPositionFrame(m, id, held.name);
      if (!world) continue;
      const near = hostsNear(m, type, world).find(
        (h) => h.line.entity === host,
      );
      if (!near || near.distance > RUN_SNAP) continue;
      if (best && best.distance <= near.distance) continue;
      best = {
        entity: id,
        line: near.line,
        along: near.along,
        distance: near.distance,
      };
    }
    if (!best) continue;
    const trial = editor.fork();
    const tried: Command[] = [];
    if (hang(trial, tried, best.entity, best.line, best.along)) continue;
    for (const command of tried) {
      if (apply(editor, commands, command)) break;
    }
  }
}

/**
 * Takes onto the lines of `made`, parts just made, what they can hold, as `holdUnder`
 * does for a part moved under it: a stove placed under a hood takes it (decided with the
 * owner 14 Dec 2026). What offers no line to hold on takes nothing.
 */
export function holdUnderMade(
  editor: Editor,
  commands: Command[],
  made: readonly EntityId[],
): void {
  holdUnder(
    editor,
    commands,
    made.filter((id) => isHost(editor.model, id)),
  );
}

/** Where a part's connector is in the world, as a frame facing its way. */
function connectorPositionFrame(
  model: Model,
  entity: EntityId,
  connector: string,
) {
  const at = placement(model, entity);
  const position = connectorPosition(model, { entity, connector });
  const def = connectorDefinition(model, { entity, connector });
  if (!at || !position || !def) return undefined;
  return { position, yaw: at.yaw + (def.frame.yaw ?? 0) };
}

/** The parts in `after` that offer lines to hold parts on and are new or have moved. */
function movedHosts(before: Model, after: Model): EntityId[] {
  const out: EntityId[] = [];
  for (const id of after.entities.keys()) {
    if (!isHost(after, id)) continue;
    const was = before.entities.has(id) ? placement(before, id) : undefined;
    const now = placement(after, id);
    if (!now) continue;
    if (
      !was ||
      Math.hypot(
        now.position[0] - was.position[0],
        now.position[1] - was.position[1],
        now.position[2] - was.position[2],
      ) > 1e-9 ||
      Math.abs(now.yaw - was.yaw) > 1e-9
    ) {
      out.push(id);
    }
  }
  return out;
}

/**
 * How a run being settled is lined up by guides (see "Guides that line parts up" in the
 * spec): given, it is; `from` is where its root's back was along the same line before the
 * move, so that no guide pulls it back to or behind there.
 */
interface Guiding {
  readonly from?: number;
}

/**
 * Puts the run `moving` on `line` with its root's back `along` metres from the line's
 * start, snapping to the free end of another run within `RUN_SNAP`: then it hangs on that
 * run by its side instead of standing on the line itself. If its other end then comes
 * within `RUN_SNAP` of a further run, that run joins too and the three are one. A single
 * part with its back within a run's span goes into it at a seam (`insertInto`), unless
 * `insert` is false, as where the landing offers the seams itself (see `rowLanding`).
 */
function settle(
  editor: Editor,
  moving: Moving,
  line: ConnectorRef,
  along: number,
  guide?: Guiding,
  insert = true,
): Commands {
  const settled = settleOn(editor, moving, line, along, guide, insert);
  if (!settled.ok) return settled;
  return pastLineEnd(editor.model, moving.root) ?? settled;
}

function settleOn(
  editor: Editor,
  moving: Moving,
  line: ConnectorRef,
  along: number,
  guide: Guiding | undefined,
  insert: boolean,
): Commands {
  const model = editor.model;
  if (insert && moving.parts.size === 1) {
    const inserted = insertInto(editor, moving, line, along);
    if (inserted) return inserted;
  }
  // Lined up by a guide within RUN_SNAP, such as a wall cabinet over a base section
  // (decided with the owner 14 Dec 2026): the guide sets its place along the surface and
  // the nearest row within RUN_SNAP its height; it then joins a row only where it
  // touches one's end.
  let guidedTo = false;
  if (guide && moving.up !== undefined) {
    const shift = guideShift(
      model,
      line,
      guidePointsOf(model, moving, line),
      along,
      moving.parts,
      RUN_SNAP,
      guide.from,
    );
    if (shift !== undefined) {
      along += shift;
      guidedTo = true;
      const rowUp = rowUpNear(model, line, moving, moving.up);
      if (rowUp !== undefined) moving = { ...moving, up: rowUp };
    }
  }
  along = clearOfFronts(model, line, moving, along);
  // It stops at the line's ends, as against a front.
  const span = spanOf(model, line);
  if (span) {
    along = Math.min(
      Math.max(along, span[0] - moving.offsetLeft),
      span[1] - moving.offsetRight,
    );
  }
  const ends = freeEnds(model, line, moving.parts, sideDepth(model, moving));
  const leftAt = along + moving.offsetLeft;
  const rightAt = along + moving.offsetRight;
  type Snap = { end: FreeEnd; own: ConnectorRef; shift: number };
  const snaps: Snap[] = [];
  for (const end of ends) {
    // Our left meets a run's right end; our right meets a run's left end.
    const own = end.side === "right" ? moving.left : moving.right;
    const ownAt = end.side === "right" ? leftAt : rightAt;
    const shift = end.along - ownAt;
    // A gap of up to RUN_SNAP closes; so does an overlap of up to half the moving run's
    // width, which pushes it back out to the end (a part dragged into a row).
    const overlap = end.side === "right" ? shift : -shift;
    const fits = guidedTo
      ? Math.abs(shift) <= 1e-3
      : overlap <= 0
        ? -overlap <= RUN_SNAP
        : overlap <= (rightAt - leftAt) / 2;
    // On a surface, only a row about as high (decided with the owner 14 Dec 2026): the
    // part takes the row's height.
    const level =
      end.up === undefined ||
      moving.up === undefined ||
      Math.abs(end.up - moving.up) <= RUN_SNAP;
    if (fits && level && mates(model, own, end.ref)) {
      snaps.push({ end, own, shift });
    }
  }
  snaps.sort((a, b) => Math.abs(a.shift) - Math.abs(b.shift));
  const first = snaps[0];
  const commands: Command[] = [];
  if (!first) {
    const done = apply(
      editor,
      commands,
      moving.onLine
        ? {
            type: "Slide",
            from: moving.back,
            to: line,
            along,
            ...upField(moving.up),
          }
        : {
            type: "Connect",
            from: moving.back,
            to: line,
            along,
            ...upField(moving.up),
          },
    );
    return done ?? { ok: true, commands };
  }
  // The other side, if a run is there too once snapped to the first.
  const second = snaps.find(
    (s) =>
      s.end.side !== first.end.side &&
      s.end.root !== first.end.root &&
      Math.abs(s.shift - first.shift) <= RUN_SNAP &&
      (s.end.up === undefined ||
        first.end.up === undefined ||
        Math.abs(s.end.up - first.end.up) <= RUN_SNAP),
  );
  const lineMate = (root: EntityId): ConnectorRef | undefined => {
    const back = runConnectorsOf(model, root)?.back;
    return back === undefined ? undefined : { entity: root, connector: back };
  };
  const out: Command[] = [];
  if (second) {
    const back = lineMate(second.end.root);
    if (!back) return refuse("no-line", "The run has no part on the line");
    out.push(
      ...backsOff(model, runOf(model, second.end.root), second.end.root),
    );
  }
  if (moving.onLine) {
    out.push(...backsOff(model, moving.parts, moving.root));
  }
  out.push({ type: "Connect", from: first.own, to: first.end.ref });
  if (second) {
    out.push({ type: "Connect", from: second.end.ref, to: second.own });
  }
  for (const command of out) {
    const failed = apply(editor, commands, command);
    if (failed) return failed;
  }
  // Beside a part standing elsewhere, it must have come to stand on the line by its back,
  // as its row stands it where it lies (see `row-group` in the core).
  if (
    (first.end.beside || second?.end.beside) &&
    !lineMatesOf(editor.model, moving.root).some((m) => sameRef(m.line, line))
  )
    return refuse(
      "not-on-line",
      "It would not stand on the wall beside that part",
      moving.root,
    );
  return { ok: true, commands };
}

/**
 * Puts the single part `moving` into a run on `line` whose span its back falls within
 * (decided with the owner 14 Dec 2026): after every part whose back it has passed, the
 * parts after it yielding by its width while the run keeps its first part where it is.
 * Before the first part's back it goes in front of the run, and past the last one's
 * behind it, the run staying put. Undefined where no run on the line spans `along`.
 */
function insertInto(
  editor: Editor,
  moving: Moving,
  line: ConnectorRef,
  along: number,
): Commands | undefined {
  const model = editor.model;
  const roots = new Set<EntityId>();
  for (const id of model.entities.keys()) {
    if (moving.parts.has(id) || !isRunPart(model, id)) continue;
    const root = runRootOf(model, id);
    if (root && sameRef(root.line, line)) roots.add(root.root);
  }
  for (const rootId of roots) {
    const root = runRootOf(model, rootId);
    const parts = root ? laidOut(model, rootId, line) : undefined;
    const first = parts?.[0];
    const last = parts?.at(-1);
    if (!root || !parts || !first || !last) continue;
    if (!(along > first.left && along < last.right)) continue;
    // On a surface, only a row about as high; the part takes its height.
    const rowUp = connectorUp(model, line, {
      entity: first.id,
      connector: first.run.back,
    });
    if (
      rowUp !== undefined &&
      moving.up !== undefined &&
      Math.abs(rowUp - moving.up) > RUN_SNAP
    )
      continue;
    const self: Laid = {
      id: moving.root,
      run: moving.run,
      back: 0,
      left: moving.offsetLeft,
      right: moving.offsetRight,
    };
    // At the seam nearest its middle, the row's two ends counting as seams too (the
    // owner's direction, 14 Dec 2026: what a drop does is plain from where it shows).
    const middle = along + (moving.offsetLeft + moving.offsetRight) / 2;
    const seams = [...parts.map((p) => p.left), last.right];
    let k = 0;
    for (let j = 1; j < seams.length; j++) {
      if (
        Math.abs(middle - (seams[j] as number)) <
        Math.abs(middle - (seams[k] as number))
      )
        k = j;
    }
    // The parts on one side of it yield by its width: those after it, or, where they
    // have no room, those before it (the owner's direction, 14 Dec 2026). At an end of
    // the run the rest stays put if it can.
    const width = self.right - self.left;
    const after = first.left;
    const before = first.left - width;
    const ways = k === 0 ? [before, after] : [after, before];
    let refused: Commands | undefined;
    for (const from of ways) {
      const trial = editor.fork();
      const tried: Command[] = [];
      let failed: Commands | undefined =
        (moving.onLine
          ? backsOff(trial.model, moving.parts, moving.root).reduce<
              Commands | undefined
            >((f, c) => f ?? apply(trial, tried, c), undefined)
          : undefined) ??
        placeIn(trial, tried, self, first.id, k, line, from, rowUp);
      failed ??= pastLineEnd(trial.model, moving.root);
      if (failed) {
        refused ??= failed;
        continue;
      }
      const commands: Command[] = [];
      for (const command of tried) {
        const again = apply(editor, commands, command);
        if (again) return again;
      }
      return { ok: true, commands };
    }
    return refused;
  }
  return undefined;
}

/** The run of `entity` as a whole, ready to settle somewhere else on its line. */
function movingRun(model: Model, entity: EntityId): Moving | undefined {
  const parts = runOf(model, entity);
  const root = runRootOf(model, entity);
  const leftEnd = parts[0];
  const rightEnd = parts[parts.length - 1];
  if (!root || leftEnd === undefined || rightEnd === undefined)
    return undefined;
  const rootRun = runConnectorsOf(model, root.root);
  const leftRun = runConnectorsOf(model, leftEnd);
  const rightRun = runConnectorsOf(model, rightEnd);
  if (!rootRun || !leftRun || !rightRun) return undefined;
  const back = { entity: root.root, connector: rootRun.back };
  const left = { entity: leftEnd, connector: leftRun.left };
  const right = { entity: rightEnd, connector: rightRun.right };
  const at = connectorAlong(model, root.line, back);
  const l = connectorAlong(model, root.line, left);
  const r = connectorAlong(model, root.line, right);
  if (at === undefined || l === undefined || r === undefined) return undefined;
  const up = connectorUp(model, root.line, back);
  return {
    ...upField(up),
    parts: new Set(parts),
    root: root.root,
    run: rootRun,
    back,
    left,
    right,
    offsetLeft: l - at,
    offsetRight: r - at,
    onLine: true,
    depth: depthOf(parts.map((p) => shapeOf(model, p))),
  };
}

/**
 * `moving`, taken off its line when it is to stand on another one: its root lets go of the
 * line it is on, and a single part's sides are measured along the new line.
 */
function ontoLine(
  editor: Editor,
  commands: Command[],
  moving: Moving,
  from: ConnectorRef,
  to: ConnectorRef,
): Moving | { ok: false; violations: readonly Violation[] } {
  if (sameRef(from, to)) return moving;
  for (const command of backsOff(editor.model, moving.parts, moving.root)) {
    const failed = apply(editor, commands, command);
    if (failed) return failed;
  }
  const offsets =
    moving.parts.size === 1
      ? sideOffsets(
          editor.model,
          shapeOf(editor.model, moving.root, moving.run),
          to,
        )
      : undefined;
  const { up, ...rest } = moving;
  return {
    ...rest,
    onLine: false,
    // Its height goes with it onto another surface, such as round a corner.
    ...upField(isSurface(editor.model, to) ? up : undefined),
    ...(offsets
      ? { offsetLeft: offsets.left, offsetRight: offsets.right }
      : {}),
  };
}

/**
 * Slides the whole run of `entity`, standing on a line, so that `entity`'s back is
 * `along` metres from the line's start; given another `line`, such as the junction of the
 * wall round a corner, the run turns to stand on that one instead. On a surface, given
 * `up`, the run is raised or lowered so that `entity`'s back is `up` metres up it; left
 * out, it keeps its height. Near the free end of another run it snaps to it and the two
 * become one; it stops against the front of something facing along the line. Sends the
 * commands to `editor` and adds them to `commands` (as `slideRun` did until 17 Dec 2026).
 */
function slideRunOn(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
  along: number,
  line?: ConnectorRef,
  up?: number,
): Failure | undefined {
  const model = editor.model;
  const root = runRootOf(model, entity);
  const now = runPartAlong(model, entity);
  const nowUp = runPartUp(model, entity);
  const rootAt = root ? runPartAlong(model, root.root) : undefined;
  const rootUp = root ? runPartUp(model, root.root) : undefined;
  const found = movingRun(model, entity);
  if (!root || now === undefined || rootAt === undefined || !found)
    return refuse("not-in-a-run", "The run is not placed", entity);
  const target = line ?? root.line;
  if (!standsAlike(model, entity, target)) {
    // Another way to line up there, as a row of wall cabinets taken down to the floor.
    const order = runOf(model, entity);
    const laid = laidOut(model, entity, root.line);
    const at = (id: EntityId | undefined) => laid?.find((p) => p.id === id);
    const [first, self] = [at(order[0]), at(entity)];
    if (!first || !self || laid?.length !== order.length)
      return refuse(
        "row-turns-a-corner",
        "A row turning a corner cannot be stood another way",
        entity,
      );
    return (
      standOtherWay(editor, commands, order, target) ??
      settleRow(
        editor,
        commands,
        order,
        { line: target, along, ...upField(up) },
        Math.abs(self.back - first.back),
      )
    );
  }
  const onto = ontoLine(editor, commands, found, root.line, target);
  if ("ok" in onto) return onto;
  const moving =
    up !== undefined &&
    onto.up !== undefined &&
    nowUp !== undefined &&
    rootUp !== undefined
      ? { ...onto, up: rootUp + (up - nowUp) }
      : onto;
  // Lined up by guides when moved along or onto another line, not when only raised.
  const sameLine = sameRef(target, root.line);
  const guide: Guiding | undefined = !sameLine
    ? {}
    : Math.abs(along - now) > 1e-9
      ? { from: rootAt }
      : undefined;
  const settled = settle(editor, moving, target, rootAt + (along - now), guide);
  if (!settled.ok) return settled;
  commands.push(...settled.commands);
  return undefined;
}

/** Whether `entity` lines up on `line` the way it lines up now. */
function standsAlike(
  model: Model,
  entity: EntityId,
  line: ConnectorRef,
): boolean {
  return (
    wayOnto(model, entity, line)?.back === runConnectorsOf(model, entity)?.back
  );
}

/**
 * Takes the row `order` (from the left) off what it stands on and mates its parts side by
 * side the way they line up on `line`, standing on nothing yet, as a row of wall cabinets
 * hanging by their tops becomes one standing by their feet. Refused where a part has no
 * such way, as a base section's on a wall.
 */
function standOtherWay(
  editor: Editor,
  commands: Command[],
  order: readonly EntityId[],
  line: ConnectorRef,
): Failure | undefined {
  const before = editor.model;
  const ways = new Map<EntityId, PartRow>();
  for (const id of order) {
    const way = wayOnto(before, id, line);
    if (!way || !mates(before, { entity: id, connector: way.back }, line))
      return refuse(
        "row-fits-not-there",
        `${nameOf(before, id)} cannot stand there with its row`,
        id,
      );
    ways.set(id, way);
  }
  for (const id of order) {
    const left = letGoOfAll(editor, commands, id);
    if (left) return left;
    const off = offGroundOn(editor, commands, id);
    if (off) return off;
    if (editor.model.entities.get(id)?.components.transform) {
      const cleared = apply(editor, commands, {
        type: "ClearTransform",
        entity: id,
      });
      if (cleared) return cleared;
    }
  }
  for (let i = 1; i < order.length; i++) {
    const [a, b] = [order[i - 1] as EntityId, order[i] as EntityId];
    const failed = apply(editor, commands, {
      type: "Connect",
      from: { entity: b, connector: (ways.get(b) as PartRow).left },
      to: { entity: a, connector: (ways.get(a) as PartRow).right },
    });
    if (failed) return failed;
  }
  return undefined;
}

/** A part of a run as it stands along its line: where its back and sides are. */
interface Laid {
  readonly id: EntityId;
  readonly run: RunConnectors;
  readonly back: number;
  readonly left: number;
  readonly right: number;
}

/** The parts of `entity`'s run as they stand along `line`, from its start. */
function laidOut(
  model: Model,
  entity: EntityId,
  line: ConnectorRef,
): Laid[] | undefined {
  const out: Laid[] = [];
  for (const id of runOf(model, entity)) {
    // In a row turning a corner, only its stretch on `line`.
    if (!onLine(model, id, line)) continue;
    const run = runConnectorsOf(model, id);
    if (!run) return undefined;
    const at = (connector: string) =>
      connectorAlong(model, line, { entity: id, connector });
    const back = at(run.back);
    const left = at(run.left);
    const right = at(run.right);
    if (back === undefined || left === undefined || right === undefined)
      return undefined;
    out.push({ id, run, back, left, right });
  }
  return out.sort((a, b) => a.left - b.left);
}

/**
 * Lets `entity` go of whatever places it, before it goes somewhere else alone: out of its
 * row, which closes up behind it (`leaveRow`); off its host's line, such as a hood off a
 * stove; off the line it stands on by its back; and of a transform of its own.
 */
function letGoOfAll(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
): Failure | undefined {
  if (runOf(editor.model, entity).length > 1)
    return leaveRow(editor, commands, entity);
  const hosting = hostOf(editor.model, entity);
  if (hosting) {
    const released = releaseOn(editor, commands, entity, hosting);
    if (released) return released;
  }
  const back = runConnectorsOf(editor.model, entity)?.back;
  for (const mate of lineMatesOf(editor.model, entity)) {
    if (mate.part.connector !== back) continue;
    const failed = apply(editor, commands, {
      type: "Disconnect",
      from: mate.part,
      to: mate.line,
    });
    if (failed) return failed;
  }
  if (editor.model.entities.get(entity)?.components.transform)
    return apply(editor, commands, { type: "ClearTransform", entity });
  return undefined;
}

/**
 * A row's own landing rules, as its `row-group`'s (decided with the owner 20 Dec 2026,
 * the fourth slice of "Rows are entities"): moved as one, it lands where its parts' backs
 * can mate again, as a whole row selected with a part did (`wholeRowLandings`), carried
 * out on its parts' backs; the row then stands where its first part does (see `row-group`
 * in the core). It lets go of nothing of its own.
 */
export const rowGroupLanding: LandingRules = {
  leave() {
    return { ok: true, commands: [] };
  },
  refusal(model, row) {
    const parts = partsOfRow(model, row);
    const turning = parts.filter((p) => turnsCorner(model, p, parts));
    return turning.length > 1
      ? {
          code: "row-turns-twice",
          message: "A row turning two corners cannot be moved as a whole yet",
          entity: row,
        }
      : undefined;
  },
  nowhere(model, row) {
    const parts = partsOfRow(model, row);
    return parts.some((p) => turnsCorner(model, p, parts))
      ? {
          code: "row-fits-no-corner",
          message:
            "A row turning a corner goes only into another corner, and none nearer has room for it",
          entity: row,
        }
      : undefined;
  },
  landings(model, row, by, found, _moving, turn) {
    const parts = partsOfRow(model, row);
    const any = parts[0];
    if (any === undefined) return [...found];
    // A row turning a corner (see "Seventh slice" under "Rows are entities" in the
    // spec): an L goes only into another corner; a U is refused (`refusal`).
    const corner = parts.find((p) => turnsCorner(model, p, parts));
    if (corner !== undefined)
      return cornerLandings(model, corner, parts, found);
    const order = runOf(model, any);
    const first = order[0];
    if (first === undefined) return [...found];
    return wholeRowLandings(model, first, by, found, order, turn);
  },
};

/**
 * Whether `part` is where its row turns a corner: it stands by its back on a point, as a
 * corner section in a room's corner, or on less than another part of its row stands on,
 * as a corner wall cabinet up its corner's edge while the rest hang on walls' surfaces.
 */
function turnsCorner(
  model: Model,
  part: EntityId,
  parts: readonly EntityId[],
): boolean {
  const own = standReach(model, part);
  if (own === undefined) return false;
  return (
    own === 0 ||
    parts.some((p) => p !== part && (standReach(model, p) ?? -1) > own)
  );
}

/** What `part` stands on by its back: 0 a point, 1 a line, 2 a surface; none if nothing. */
function standReach(model: Model, part: EntityId): number | undefined {
  const mate = standMateOf(model, part);
  const def = mate && connectorDefinition(model, mate.other);
  if (!def) return undefined;
  return def.surface ? 2 : def.line ? 1 : 0;
}

/**
 * The places of a whole row turning one corner at `corner` (an L), from those found for
 * its parts: each other point its corner part's back can stand on, as another room
 * corner of its angle, the row turned with it there, or each place up the line it stands
 * on, as a corner's edge, and up another such line. Every part lets go of what it stands
 * on, the corner part stands there, and the row stands its other parts on the
 * walls they then lie along (see `row-group`); where one lies along none, as past a
 * wall's end, it does not fit there.
 */
function cornerLandings(
  model: Model,
  corner: EntityId,
  parts: readonly EntityId[],
  found: readonly Landing[],
): Landing[] {
  const back = runConnectorsOf(model, corner)?.back;
  const now = standMateOf(model, corner)?.other;
  const out: Landing[] = [];
  for (const l of found) {
    if (
      l.part !== corner ||
      l.connector !== back ||
      !l.target ||
      (!l.pose && l.along === undefined) ||
      // Another point, or anywhere up the line it stands on, as a corner's edge.
      (l.pose && now && sameRef(l.target, now))
    )
      continue;
    const target = l.target;
    out.push({
      ...l,
      movesAll: true,
      carry: carried((editor, commands) => {
        for (const command of backsOff(editor.model, parts, corner)) {
          const failed = apply(editor, commands, command);
          if (failed) return failed;
        }
        const mate = standMateOf(editor.model, corner);
        if (mate) {
          const failed = apply(editor, commands, {
            type: "Disconnect",
            from: { entity: corner, connector: mate.connector },
            to: mate.other,
          });
          if (failed) return failed;
        }
        const failed = apply(editor, commands, {
          type: "Connect",
          from: { entity: corner, connector: back as string },
          to: target,
          ...(l.along === undefined ? {} : { along: l.along }),
          ...(l.up === undefined ? {} : { up: l.up }),
        });
        if (failed) return failed;
        const loose = parts.find(
          (p) => standMateOf(editor.model, p) === undefined,
        );
        return loose === undefined
          ? undefined
          : refuse(
              "row-does-not-fit",
              `${nameOf(editor.model, loose)} would stand on no wall there`,
              loose,
            );
      }),
    });
  }
  return out;
}

/**
 * A landing's carrying out as a row's (see `rowLanding`): `run`, then taking onto the
 * lines of the parts it moved what they can hold, such as a hood over a stove moved under
 * it (`holdUnder`), and giving the parts of the rows it touched their parents.
 */
function carried(
  run: (editor: Editor, commands: Command[]) => Failure | undefined,
): (editor: Editor) => Commands {
  return (editor) => {
    const before = editor.model;
    const commands: Command[] = [];
    const failed = makingWay(editor, commands, run);
    if (failed) return failed;
    holdUnder(editor, commands, movedHosts(before, editor.model));
    const owned = ownRunsOn(editor, commands, touchedBy(commands));
    if (owned) return owned;
    return { ok: true, commands };
  };
}

/** The rows standing on `line` by their backs, each by its root, leaving out `except`. */
function rowsOn(
  model: Model,
  line: ConnectorRef,
  except: EntityId,
): EntityId[] {
  const roots = new Set<EntityId>();
  for (const id of model.entities.keys()) {
    if (id === except || !isRunPart(model, id)) continue;
    const root = runRootOf(model, id);
    if (root && sameRef(root.line, line)) roots.add(root.root);
  }
  return [...roots];
}

/**
 * The `row-member` behaviour's landing rules (see "One move for everything" and "A row's
 * moves are its row type's landing rules" in the spec): how a part that lines up in rows
 * lands, when moved alone. Its back's places on each line or
 * surface (as `landingsOf` finds them, nearest line first) become, on that line:
 * - **Over a part that can hold it**, such as a hood over a stove within `RUN_SNAP` of
 *   where it would stop: held there, and nothing else on that line.
 * - **Its place in its own row**, while it is moved along its own line no further than
 *   `RUN_SNAP` from the rest of the row (decided with the owner 14 Dec 2026): after every
 *   other part whose back it has passed, the row keeping its place. Where that is where
 *   it is, it moves nowhere (`in-place`).
 * - **Where it is taken**: out of its row, which closes up behind it, standing on the line
 *   as `settle` puts it, lined up by guides, stopping against fronts and at the line's
 *   ends, and snapping to the free end of a row near it.
 * - **Each seam of each row on the line** about as high, its ends included, nearest its
 *   middle first: mated in there, the row opening, the parts after it yielding, or where
 *   they have no room, those before it (decided with the owner 14 Dec 2026). Tried where
 *   the places before are refused, such as one standing over the parts of a row.
 * Its other landings, such as a hood's over a stove, stay as found.
 */
export const rowLanding: LandingRules = {
  leave(editor, entity) {
    const commands: Command[] = [];
    return leaveRow(editor, commands, entity) ?? { ok: true, commands };
  },

  // Click to add offers a part joining a row, at a seam or an end, before one standing
  // alone (decided with the owner 18 Dec 2026, see "Click to add" in the spec).
  optionRank(model, entity) {
    return [runOf(model, entity).length > 1 ? 0 : 1];
  },

  // Every part of a row turning a corner moving together: only the row entity goes into
  // another corner (see `rowGroupLanding`), so it is said to choose that (fixed after
  // review, 20 Dec 2026).
  refusal(model, entity, moving) {
    const row = rowOfPart(model, entity);
    if (row === undefined) return undefined;
    const parts = partsOfRow(model, row);
    if (
      parts.length < 2 ||
      !parts.every((p) => moving.has(p)) ||
      !parts.some((p) => turnsCorner(model, p, parts))
    )
      return undefined;
    return {
      code: "row-turns-a-corner",
      message:
        "A row turning a corner moves as a whole only as its row: choose the row and move that",
      entity,
    };
  },

  landings(model, entity, by, found, moving, turn, everywhere) {
    const now = runConnectorsOf(model, entity);
    const type = model.entities.get(entity)?.components.instanceOf;
    if (!now || !type) return [...found];
    // Its whole row moving with it: the row's places, not the part's.
    const row = runOf(model, entity);
    if (row.length > 1 && row.every((p) => moving.has(p)))
      return wholeRowLandings(model, entity, by, found, row, turn);
    const ways = waysOfPart(model, entity);
    // On the floor: its places in rows on the floor. Where nothing needs its back, such
    // as a section with no wall in the model or a table that joins others end to end,
    // these are where it goes; where a wall needs it, they leave the back open, so the
    // landing takes them only where no wall has room for it (the owner, 17 Dec 2026).
    const floor = upOffTheFloor(model, entity, found)
      ? []
      : floorLandings(model, entity, by, turn);
    const mine = (
      l: Landing,
    ): l is Landing & {
      readonly target: ConnectorRef;
      readonly along: number;
    } =>
      l.part === entity &&
      ways.some((w) => w.back === l.connector) &&
      l.target !== undefined &&
      l.along !== undefined;
    const out: Landing[] = found.filter((l) => !mine(l));
    const root = runRootOf(model, entity);
    const parts = root ? laidOut(model, entity, root.line) : undefined;
    const self = parts?.find((p) => p.id === entity);
    const index = self && parts ? parts.indexOf(self) : -1;
    const rest = parts?.filter((p) => p.id !== entity) ?? [];
    const width = (p: { left: number; right: number }) => p.right - p.left;
    const ownUp = runPartUp(model, entity);
    for (const l of found) {
      if (!mine(l)) continue;
      const line = l.target;
      const along = l.along as number;
      const up = l.up;
      // The way it lines up there, which need not be the way it does now, as a wall
      // cabinet taken down onto its legs (see "A second way to line up" in the spec).
      const run = ways.find((w) => w.back === l.connector) as PartRow;
      const offsets = sideOffsets(model, shapeOf(model, entity, run), line);
      if (!offsets) continue;
      const near = { part: entity, distance: l.distance };
      // Over a part that can hold it, such as a hood over a stove, it is held there.
      const host = hostFor(model, entity, line, along, up, new Set([entity]));
      const held = heldConnectorOf(model, type);
      if (host && held) {
        out.push({
          ...near,
          connector: held.name,
          target: host.line,
          along: host.along,
          ownLine: root !== undefined && sameRef(line, root.line),
          carry: carried(
            (editor, commands) =>
              letGoOfAll(editor, commands, entity) ??
              holdMakingWay(editor, commands, [
                { entity, line: host.line, along: host.along },
              ]),
          ),
        });
        continue;
      }
      const sameLine = root !== undefined && sameRef(line, root.line);
      // Lined up by guides when moved along or onto another line, not when only raised.
      const guide: Guiding | undefined = !sameLine
        ? {}
        : self && Math.abs(along - self.back) > 1e-9
          ? { from: self.back }
          : self
            ? undefined
            : {};
      // Its own row, while it is moved along it no further than RUN_SNAP from the rest.
      let inRow = false;
      if (sameLine && root && self && rest.length > 0) {
        const restFrom = rest[0]?.left ?? 0;
        const restTo = restFrom + rest.reduce((sum, p) => sum + width(p), 0);
        const from = along + (self.left - self.back);
        const to = along + (self.right - self.back);
        const toUp = up ?? ownUp;
        inRow =
          to > restFrom - RUN_SNAP &&
          from < restTo + RUN_SNAP &&
          (toUp === undefined ||
            ownUp === undefined ||
            Math.abs(toUp - ownUp) <= RUN_SNAP);
        if (inRow) {
          // After every other part whose back it has passed; the row keeps its first
          // part's left side.
          const best = rest.filter((p) => p.back < along).length;
          const rowFrom = parts?.[0]?.left ?? 0;
          const rowUp = runPartUp(model, root.root);
          const first = rest[0] as Laid;
          const seam = seamOf(rest, best, fixedEnds(model, parts ?? []));
          out.push({
            ...near,
            connector: run[seam.connector],
            target: seam.target,
            ownLine: true,
            rank: [0],
            carry: carried((editor, commands) =>
              best === index
                ? undefined
                : (leaveRow(editor, commands, entity) ??
                  placeIn(
                    editor,
                    commands,
                    self,
                    first.id,
                    best,
                    root.line,
                    rowFrom,
                    rowUp,
                  ) ??
                  pastLineEnd(editor.model, entity)),
            ),
          });
        }
      }
      // Where it is taken, out of its row.
      out.push({
        ...l,
        ownLine: sameLine,
        rank: [1],
        carry: carried((editor, commands) => {
          let moving: Moving | undefined;
          if (runOf(editor.model, entity).length > 1) {
            const left = leaveRow(editor, commands, entity);
            if (left) return left;
            moving = single(editor.model, entity, line, up);
          } else if (root && run.back === now.back) {
            const whole = movingRun(editor.model, entity);
            if (!whole)
              return refuse("not-in-a-run", "The part is not placed", entity);
            const onto = ontoLine(editor, commands, whole, root.line, line);
            if ("ok" in onto) return onto;
            moving =
              up !== undefined && onto.up !== undefined
                ? { ...onto, up }
                : onto;
          } else {
            const left = letGoOfAll(editor, commands, entity);
            if (left) return left;
            moving = single(editor.model, entity, line, up);
          }
          if (!moving)
            return refuse("no-line", "The line is not placed", entity);
          const settled = settle(editor, moving, line, along, guide, false);
          if (!settled.ok) return settled;
          commands.push(...settled.commands);
          return undefined;
        }),
      });
      // Each seam of each row on the line about as high, nearest its middle first.
      const middle = along + (offsets.left + offsets.right) / 2;
      const coming: Laid = {
        id: entity,
        run,
        back: 0,
        left: offsets.left,
        right: offsets.right,
      };
      const ownRoot = root?.root;
      for (const rowRoot of rowsOn(model, line, entity)) {
        let row = laidOut(model, rowRoot, line)?.filter((p) => p.id !== entity);
        if (!row || row.length === 0) continue;
        if (ownRoot !== undefined && runOf(model, rowRoot).includes(entity)) {
          // Its own row, which it has left: closed up behind it, its first part staying.
          if (inRow) continue;
          const shift = index > 0 && self ? width(self) : 0;
          row = row.map((p, i) =>
            i >= index && shift > 0
              ? {
                  ...p,
                  left: p.left - shift,
                  right: p.right - shift,
                  back: p.back - shift,
                }
              : p,
          );
        }
        const first = row[0] as Laid;
        const last = row[row.length - 1] as Laid;
        const rowUp = connectorUp(model, line, {
          entity: first.id,
          connector: first.run.back,
        });
        // On a surface, only a row about as high (decided with the owner 14 Dec 2026),
        // unless every place is asked for, as for click to add.
        if (
          !everywhere &&
          rowUp !== undefined &&
          up !== undefined &&
          Math.abs(rowUp - up) > RUN_SNAP
        )
          continue;
        const seams = [...row.map((p) => p.left), last.right];
        const w = offsets.right - offsets.left;
        const fixed = fixedEnds(model, row);
        seams.forEach((seam, k) => {
          const at = seamOf(row, k, fixed);
          const ways =
            k === 0
              ? [first.left - w, first.left]
              : [first.left, first.left - w];
          ways.forEach((from, way) => {
            out.push({
              ...near,
              connector: run[at.connector],
              target: at.target,
              ownLine: sameLine,
              rank: [2, Math.abs(seam - middle), way],
              carry: carried(
                (editor, commands) =>
                  letGoOfAll(editor, commands, entity) ??
                  placeIn(
                    editor,
                    commands,
                    coming,
                    first.id,
                    k,
                    line,
                    from,
                    rowUp,
                  ) ??
                  pastLineEnd(editor.model, entity),
              ),
            });
          });
        });
      }
    }
    // On the floor, its row's places are where it goes, not the floor's own for what it
    // stands on, which would move or turn it alone out of its row (see "Every part stands
    // on the floor by its bottom" in the spec).
    const stand = standMateOf(model, entity)?.connector;
    const onFloor =
      floor.length > 0 && stand !== undefined && stand !== now.back
        ? out.filter((l) => !(l.part === entity && l.connector === stand))
        : out;
    return [...onFloor, ...floor];
  },
};

/**
 * Whether `found`, the places for `entity`'s backs, has one it lines up at another way than
 * on the floor, such as hanging on a wall: it is asked for up there, as its behaviours
 * let it go only where it is asked for low or high enough (`LandingRules.allows`), so the
 * floor is not where it goes.
 */
function upOffTheFloor(
  model: Model,
  entity: EntityId,
  found: readonly Landing[],
): boolean {
  const others = waysOfPart(model, entity).filter(
    (w) => w.back !== floorWayOf(model, entity)?.back,
  );
  return found.some(
    (l) => l.part === entity && others.some((w) => w.back === l.connector),
  );
}

/**
 * The places of the whole row `row` of `entity`, moving together by `by` (decided with
 * the owner 17 Dec 2026, the twelfth slice of "One move for everything"), from those
 * found for `entity`'s back on lines and surfaces (`found`): on each, the row slid along
 * it or turned onto it, `entity`'s back where the landing puts it (`slideRunOn`), or from
 * the floor stood on it (`moveFreeOn`); and, for a row on the floor, on the floor where
 * it is asked, joining a row as `settleFree` says. Where a wall needs its back, that one
 * leaves the back open, so the landing takes it only where no wall has room for the row
 * (the owner, 17 Dec 2026). Each moves the whole row (`movesAll`); places found for the
 * other parts of the row are left out, others stay as found.
 */
function wholeRowLandings(
  model: Model,
  entity: EntityId,
  by: Vec3,
  found: readonly Landing[],
  row: readonly EntityId[],
  turn = 0,
): Landing[] {
  const label = `${turn ? "Turn" : "Move"} the run of ${row.length} with ${nameOf(model, entity)}`;
  const named =
    (run: (editor: Editor, commands: Command[]) => Failure | undefined) =>
    (editor: Editor): Carried => {
      const done = carried(run)(editor);
      return done.ok ? { ...done, label } : done;
    };
  const inRow = new Set(row);
  const out: Landing[] = found.filter((l) => !inRow.has(l.part));
  const free = isFreeRun(model, entity);
  const ways = waysOfPart(model, entity);
  for (const l of found) {
    if (
      l.part !== entity ||
      !ways.some((w) => w.back === l.connector) ||
      l.target === undefined ||
      l.along === undefined
    )
      continue;
    const line = l.target;
    const along = l.along;
    const up = l.up;
    const stands = runRootOf(model, entity)?.line;
    out.push({
      ...l,
      movesAll: true,
      ownLine: stands !== undefined && sameRef(line, stands),
      carry: named((editor, commands) =>
        free
          ? moveFreeOn(editor, commands, entity, [0, 0, 0], {
              line,
              along,
              ...upField(up),
            })
          : slideRunOn(editor, commands, entity, along, line, up),
      ),
    });
  }
  if (free && !upOffTheFloor(model, entity, found)) {
    // Turned where it is asked, about `entity`'s origin, as a turn of the whole row
    // about its middle comes to (see `transform`).
    out.push({
      part: entity,
      distance: 0,
      movesAll: true,
      turns: true,
      carry: named((editor, commands) =>
        moveFreeOn(
          editor,
          commands,
          entity,
          [by[0], 0, by[2]],
          undefined,
          turn,
        ),
      ),
    });
  }
  return out;
}

/**
 * The places of `entity`, a part of a row standing on the floor, moved alone by `by` (its
 * height left out), as a row's landings (see `rowLanding`), each counted as where it is
 * asked (decided with the owner 17 Dec 2026, the eleventh slice of "One move for
 * everything"; as `moveFree` moved a part alone, decided with the owner 14 Dec 2026):
 * - **Its place in its own row**, while it stays within its reach of the row's line
 *   (`reachOf`) and `RUN_SNAP` of the rest along it: after every other part whose middle
 *   it has passed, the row staying put. Where that is where it is, it moves nowhere.
 * - **Where it is taken**: out of its row, which closes up behind it keeping its first
 *   part where it is, then into a row on the floor at the seam nearest it, onto a row's
 *   end, or standing on its own, as `settleFree` says.
 */
function floorLandings(
  model: Model,
  entity: EntityId,
  by: Vec3,
  turn = 0,
): Landing[] {
  const row = freeRowOf(model, entity);
  const self = row?.parts.find((p) => p.id === entity);
  if (!row || !self) return [];
  const flat: Vec3 = [by[0], 0, by[2]];
  const rest = row.parts.filter((p) => p.id !== entity);
  const out: Landing[] = [];
  const first = rest[0];
  if (first) {
    const { total: width } = widthsOf(model, [entity]);
    const restWidth = widthsOf(
      model,
      rest.map((p) => p.id),
    ).total;
    const middle = (self.left + self.right) / 2 + dot(flat, row.axis);
    if (
      across(flat, row.axis) <= reachOf(model, [entity]) + 1e-9 &&
      middle >= first.left - RUN_SNAP - width / 2 &&
      middle <= first.left + restWidth + RUN_SNAP + width / 2
    ) {
      // After every other part whose middle it has passed; the row stays put.
      let at = first.left;
      let k = 0;
      for (const p of rest) {
        const w = p.right - p.left;
        if (at + w / 2 < middle) k++;
        at += w;
      }
      const now = row.parts.indexOf(self);
      out.push({
        part: entity,
        distance: 0,
        rank: [0],
        carry: carried((editor, commands) =>
          k === now
            ? undefined
            : (leaveRow(editor, commands, entity) ??
              placeInFree(editor, commands, entity, first.id, k, row.origin)),
        ),
      });
    }
  }
  // Alone in its row, it turns where it is asked, about its origin; leaving a row, it
  // does not, as its row's other parts are not turned with it.
  const left = add(row.origin, scale(row.axis, self.left));
  const at = placement(model, entity);
  const turns = !first && turn !== 0 && at !== undefined;
  out.push({
    part: entity,
    distance: 0,
    rank: [1],
    ...(turns ? { turns } : {}),
    carry: carried(
      (editor, commands) =>
        (first ? leaveRow(editor, commands, entity) : undefined) ??
        // Turned, it joins no row it comes near (see `moveFreeOn`).
        (turns && at
          ? rebuildFree(
              editor,
              commands,
              [entity],
              new Set([entity]),
              turnedAbout(left, at.position, flat, turn),
              row.yaw + turn,
            )
          : settleFree(
              editor,
              commands,
              [entity],
              new Set([entity]),
              add(left, flat),
              row.yaw,
            )),
    ),
  });
  return out;
}

/** Holds `entity`, placed by nothing, on `line` of a host `along` it, such as a hood on a stove. */
function holdOn(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
  line: ConnectorRef,
  along: number,
): Failure | undefined {
  const hold = holdCommands(editor.model, entity, line, along);
  if (!hold) return refuse("no-line", "The line is not placed", entity);
  for (const command of hold) {
    const failed = apply(editor, commands, command);
    if (failed) return failed;
  }
  return undefined;
}

/** A line a part of a run could stand on, and where along it a point is. */
export interface LineNear {
  readonly line: ConnectorRef;
  /** Where along the line the point is, square to it. */
  readonly along: number;
  /** How far the point is from the line, along the floor (metres). */
  readonly distance: number;
  /**
   * For a surface, such as a wall, how far up it the point is (kept within its ends);
   * undefined for a line.
   */
  readonly up?: number;
}

/**
 * The lines, catalog or derived (such as a room's wall–floor junctions), that a part of
 * `type` can stand on by its back connector, each placed, with where `point` is along it.
 * Nearest first.
 */
export function linesNear(
  model: Model,
  type: TypeRef,
  point: Vec3,
): LineNear[] {
  const t = model.types.get(type);
  const back =
    t &&
    typeRowOf(t) &&
    t.connectors?.find((c) => c.name === (t && typeRowOf(t))?.back);
  if (!back) return [];
  const fits = (kind: string) =>
    (model.connectorKinds.get(back.kind)?.matesWith.includes(kind) ?? false) ||
    (model.connectorKinds.get(kind)?.matesWith.includes(back.kind) ?? false);
  const out: LineNear[] = [];
  for (const [id, entity] of model.entities) {
    const own = entity.components.instanceOf
      ? (model.types.get(entity.components.instanceOf)?.connectors ?? [])
      : [];
    const derived = (model.modules ?? []).flatMap((m) =>
      derivedConnectors(model, m, id),
    );
    for (const def of [...own, ...derived]) {
      if (!alongLine(def) || !fits(def.kind)) continue;
      const line = { entity: id, connector: def.name };
      const along = alongOf(model, line, point);
      if (along === undefined) continue;
      const on = pointAlong(model, line, along);
      if (!on) continue;
      const up = def.surface ? nearestUp(model, line, point) : undefined;
      out.push({
        line,
        along,
        distance: Math.hypot(point[0] - on[0], point[2] - on[2]),
        ...upField(up),
      });
    }
  }
  return out.sort((a, b) => a.distance - b.distance);
}

/** The point `along` metres from the start of `line`, in the world. */
function pointAlong(
  model: Model,
  line: ConnectorRef,
  along: number,
): Vec3 | undefined {
  const def = connectorDefinition(model, line);
  const axis = def && alongLine(def);
  const at = placement(model, line.entity);
  if (!def || !axis || !at) return undefined;
  const start = rotateY(def.frame.position, at.yaw);
  const d = rotateY(axis.direction, at.yaw);
  const size = Math.hypot(d[0], d[1], d[2]);
  return [
    at.position[0] + start[0] + (d[0] / size) * along,
    at.position[1] + start[1] + (d[1] / size) * along,
    at.position[2] + start[2] + (d[2] / size) * along,
  ];
}

/** Where a part of a run is to go: the line it is to stand on and where along it. */
export interface RunTarget {
  readonly line: ConnectorRef;
  readonly along: number;
  /** On a surface, how far up it the back is to go; undefined on a line. */
  readonly up?: number;
}

/** Where `point` is along `line` from its start, in metres, not held within its ends. */
function rawAlong(
  model: Model,
  line: ConnectorRef,
  point: Vec3,
): number | undefined {
  const start = pointAlong(model, line, 0);
  const one = pointAlong(model, line, 1);
  if (!start || !one) return undefined;
  let along = 0;
  for (let i = 0; i < 3; i++) {
    along +=
      ((point[i] as number) - (start[i] as number)) *
      ((one[i] as number) - (start[i] as number));
  }
  return along;
}

/**
 * Slides every run that stands past an end of its line back within it, as after a wall
 * was shortened (decided with the owner 14 Dec 2026): a run past an end comes back to
 * stand flush with it, pushing the runs beside it along as far as they must go. Runs on
 * the lines of one part, such as a wall's junction with the floor and the wall above it,
 * share where they are along it, and push each other where they overlap in height, such
 * as a built-in fridge and a wall cabinet beside it (asked for by the owner 14 Dec 2026);
 * a low base cabinet passes under a wall cabinet. Where the runs no longer fit between
 * the ends, it is refused as `past-line-end`. Runs within their line do not move. For
 * domain actions that change lines, such as moving a wall: they send these commands
 * after their own, in one step.
 */
export function keepRunsWithinLines(editor: Editor): Commands {
  const commands: Command[] = [];
  // A corner part moved off its stretches with its corner, as a wall moved out: they
  // close up to it again first (fixed after review, 20 Dec 2026).
  for (const slide of closingAtCorners(editor.model)) {
    const failed = apply(editor, commands, slide);
    if (failed) return failed;
  }
  const planned = runsWithinLines(editor.model);
  if (!planned.ok) return planned;
  for (const slide of together(planned.slides)) {
    const failed = apply(editor, commands, slide);
    if (failed) return failed;
  }
  return { ok: true, commands };
}

/**
 * The slides that bring each stretch of a row turning a corner back to its corner part,
 * where the part has moved off it with its corner, as when a wall is moved: the stretch's
 * part beside the corner part slides along its line until their sides meet again, its
 * stretch with it (see `row-member` in the core).
 */
function closingAtCorners(model: Model): SlideCommand[] {
  const out: SlideCommand[] = [];
  for (const [row, entity] of model.entities) {
    if (entity.components.rowType === undefined) continue;
    const parts = partsOfRow(model, row);
    for (const corner of parts.filter((p) => turnsCorner(model, p, parts))) {
      const run = runConnectorsOf(model, corner);
      if (!run) continue;
      for (const mate of model.entities.get(corner)?.components.mates ?? []) {
        if (mate.connector !== run.left && mate.connector !== run.right)
          continue;
        const next = mate.other.entity;
        const stand = standMateOf(model, next);
        if (!parts.includes(next) || !stand) continue;
        const held = connectorAlong(model, stand.other, {
          entity: corner,
          connector: mate.connector,
        });
        const own = connectorAlong(model, stand.other, mate.other);
        if (held === undefined || own === undefined) continue;
        const by = held - own;
        if (Math.abs(by) < 1e-9) continue;
        out.push({
          type: "Slide",
          from: { entity: next, connector: stand.connector },
          to: stand.other,
          along: (stand.along ?? 0) + by,
          ...(stand.up === undefined ? {} : { up: stand.up }),
        });
      }
    }
  }
  return out;
}

/**
 * The slides as one command (decided with the owner 14 Dec 2026): rows that touch on both
 * sides, such as wall cabinets between a fridge and a hood, cannot move one at a time.
 */
function together(slides: readonly SlideCommand[]): Command[] {
  const [first, ...rest] = slides;
  if (!first) return [];
  return rest.length === 0
    ? [first]
    : [
        {
          ...first,
          with: rest.map(({ from, to, along, up }) => ({
            from,
            to,
            along,
            ...(up === undefined ? {} : { up }),
          })),
        },
      ];
}

type SlideCommand = Extract<Command, { type: "Slide" }>;

/**
 * Sends `change`, such as moving a wall, together with the slides that keep the runs
 * within their lines and clear of each other afterwards. Where the change would carry a
 * part into a run on another line, such as a built-in fridge brought out by its wall into
 * a wall cabinet on the wall round the corner (asked for by the owner 14 Dec 2026), that
 * run is slid out of its way first: the slides are worked out on the model as the change
 * leaves it, and sent before it. Refused as the change or a slide is refused.
 */
export function changeKeepingRuns(
  editor: Editor,
  change: readonly Command[],
): Commands {
  const commands: Command[] = [];
  // Most changes go through as they are, with the runs set right after.
  const fork = editor.fork();
  let plain: Commands | undefined;
  {
    const sent: Command[] = [];
    let failed: Failure | undefined;
    for (const command of change) {
      failed = apply(fork, sent, command);
      if (failed) break;
    }
    if (!failed) {
      const kept = keepRunsWithinLines(fork);
      plain = kept.ok
        ? { ok: true, commands: [...sent, ...kept.commands] }
        : kept;
    } else plain = failed;
  }
  if (plain.ok) {
    for (const command of plain.commands) {
      const failed = apply(editor, commands, command);
      if (failed) return failed;
    }
    return { ok: true, commands };
  }
  // Otherwise: what the change leaves, the runs set right there, slid first.
  let after: Model | undefined = editor.model;
  for (const command of change) after = after && previewCommand(after, command);
  // What the change carries, such as the parts on a moved wall, pushes the rest.
  const carried = new Set<EntityId>();
  if (after) {
    for (const id of after.entities.keys()) {
      const was = placement(editor.model, id);
      const now = placement(after, id);
      if (
        was &&
        now &&
        (Math.hypot(...now.position.map((c, i) => c - (was.position[i] ?? 0))) >
          1e-9 ||
          Math.abs(now.yaw - was.yaw) > 1e-9)
      )
        carried.add(id);
    }
  }
  const planned = after ? runsWithinLines(after, carried) : undefined;
  if (!planned?.ok) return plain;
  const tried = editor.fork();
  const sent: Command[] = [];
  for (const command of [...together(planned.slides), ...change]) {
    if (apply(tried, sent, command)) return plain;
  }
  const kept = keepRunsWithinLines(tried);
  if (!kept.ok) return plain;
  for (const command of [...sent, ...kept.commands]) {
    const failed = apply(editor, commands, command);
    if (failed) return failed;
  }
  return { ok: true, commands };
}

/**
 * The slides that bring every run on `model` within its line and clear of the others on
 * its wall, and of the `pushers` from other walls, such as a part its wall carried out.
 */
function runsWithinLines(
  model: Model,
  pushers: ReadonlySet<EntityId> = new Set(),
): { ok: true; slides: SlideCommand[] } | Failure {
  /** A part of a run: where its sides are along the line, and how high it reaches. */
  type Piece = {
    left: number;
    right: number;
    height?: readonly [number, number];
  };
  type Placed = {
    root: EntityId;
    back: ConnectorRef;
    line: ConnectorRef;
    span: readonly [number, number];
    at: number;
    left: number;
    right: number;
    pieces: Piece[];
    parts: readonly EntityId[];
  };
  const byPart = new Map<EntityId, Placed[]>();
  const seen = new Set<EntityId>();
  for (const id of model.entities.keys()) {
    if (seen.has(id) || !isRunPart(model, id)) continue;
    const parts = runOf(model, id);
    for (const p of parts) seen.add(p);
    const root = runRootOf(model, id);
    const rootRun = root ? runConnectorsOf(model, root.root) : undefined;
    const span = root ? spanOf(model, root.line) : undefined;
    if (!root || !rootRun || !span) continue;
    const back = { entity: root.root, connector: rootRun.back };
    const backAt = connectorPosition(model, back);
    const at = backAt ? rawAlong(model, root.line, backAt) : undefined;
    const pieces: Piece[] = [];
    const held: EntityId[] = [];
    for (const p of parts) {
      const run = runConnectorsOf(model, p);
      if (!run) continue;
      const sides: number[] = [];
      for (const connector of [run.left, run.right]) {
        const pos = connectorPosition(model, { entity: p, connector });
        const a = pos ? rawAlong(model, root.line, pos) : undefined;
        if (a !== undefined) sides.push(a);
      }
      if (sides.length === 0) continue;
      const height = heightInWorld(model, p);
      pieces.push({
        left: Math.min(...sides),
        right: Math.max(...sides),
        ...(height ? { height } : {}),
      });
      // What a part holds, such as a hood over a stove, moves with its run.
      for (const h of heldOn(model, p)) {
        const box = boxAlong(model, root.line, h);
        if (!box) continue;
        held.push(h);
        pieces.push({ left: box.u0, right: box.u1, height: [box.y0, box.y1] });
      }
    }
    if (at === undefined || pieces.length === 0) continue;
    const runs = byPart.get(root.line.entity) ?? [];
    runs.push({
      root: root.root,
      back,
      line: root.line,
      span,
      at,
      left: Math.min(...pieces.map((p) => p.left)),
      right: Math.max(...pieces.map((p) => p.right)),
      pieces,
      parts: [...parts, ...held],
    });
    byPart.set(root.line.entity, runs);
  }
  // Two parts get in each other's way where they overlap in height; one whose height is
  // not known gets in every part's way.
  const meet = (a: Piece, b: Piece) =>
    !a.height ||
    !b.height ||
    (a.height[0] < b.height[1] - 1e-6 && b.height[0] < a.height[1] - 1e-6);
  const slides: SlideCommand[] = [];
  for (const runs of byPart.values()) {
    // Which run must stay before which along the line, and with how much room: run `a`
    // has a part before a part of run `b` in its way, `room` metres apart at the least.
    const before: { a: number; b: number; room: number }[] = [];
    for (let i = 0; i < runs.length; i++) {
      for (let j = 0; j < runs.length; j++) {
        if (i === j) continue;
        let room = Number.POSITIVE_INFINITY;
        for (const p of (runs[i] as Placed).pieces) {
          for (const q of (runs[j] as Placed).pieces) {
            if (meet(p, q) && p.right <= q.left + 1e-6)
              room = Math.min(room, q.left - p.right);
          }
        }
        if (Number.isFinite(room)) before.push({ a: i, b: j, room });
      }
    }
    // What stands in a run's way from another wall, such as a fridge on the wall round the
    // corner brought out by its own wall: how far back (`low`) and on (`high`) the run may
    // go so that none of its parts runs into it.
    const ours = new Set(runs.flatMap((r) => r.parts));
    const low = runs.map(() => Number.NEGATIVE_INFINITY);
    const high = runs.map(() => Number.POSITIVE_INFINITY);
    runs.forEach((r, i) => {
      for (const part of r.parts) {
        const mine = boxAlong(model, r.line, part);
        if (!mine) continue;
        for (const other of pushers) {
          if (ours.has(other)) continue;
          const o = boxAlong(model, r.line, other);
          if (!o || Math.abs(o.facing) < 0.7) continue;
          if (
            o.y0 >= mine.y1 - TOUCH ||
            o.y1 <= mine.y0 + TOUCH ||
            o.v0 >= mine.v1 - TOUCH ||
            o.v1 <= mine.v0 + TOUCH
          )
            continue;
          // Before it or after it along the line, by where their middles are.
          if (o.u0 + o.u1 < mine.u0 + mine.u1)
            low[i] = Math.max(low[i] as number, o.u1 - mine.u0);
          else high[i] = Math.min(high[i] as number, o.u0 - mine.u1);
        }
      }
    });
    const shift = runs.map(() => 0);
    const by = (i: number) => shift[i] as number;
    // From the far end back: each run no further than its end, nor than a run after it in
    // its way; until nothing more moves.
    for (let round = 0; round <= runs.length; round++) {
      let moved = false;
      runs.forEach((r, i) => {
        const over = Math.max(
          r.right + by(i) - r.span[1],
          by(i) - (high[i] as number),
        );
        if (over > 1e-9) {
          shift[i] = by(i) - over;
          moved = true;
        }
      });
      for (const { a, b, room } of before) {
        const over = by(a) - by(b) - room;
        if (over > 1e-9) {
          shift[a] = by(a) - over;
          moved = true;
        }
      }
      if (!moved) break;
    }
    // From the near end on, likewise.
    for (let round = 0; round <= runs.length; round++) {
      let moved = false;
      runs.forEach((r, i) => {
        const under = Math.max(
          r.span[0] - (r.left + by(i)),
          (low[i] as number) - by(i),
        );
        if (under > 1e-9) {
          shift[i] = by(i) + under;
          moved = true;
        }
      });
      for (const { a, b, room } of before) {
        const over = by(a) - by(b) - room;
        if (over > 1e-9) {
          shift[b] = by(b) + over;
          moved = true;
        }
      }
      if (!moved) break;
    }
    // Still past an end, or in another's way: they no longer fit.
    const stuck = runs.findIndex(
      (r, i) =>
        r.right + by(i) > r.span[1] + 1e-6 ||
        r.left + by(i) < r.span[0] - 1e-6 ||
        by(i) > (high[i] as number) + 1e-6 ||
        by(i) < (low[i] as number) - 1e-6,
    );
    const crossed = before.find(
      ({ a, b, room }) => by(a) - by(b) > room + 1e-6,
    );
    if (stuck >= 0 || crossed) {
      const r = runs[stuck >= 0 ? stuck : (crossed?.a ?? 0)] as Placed;
      return refuse(
        "past-line-end",
        `The runs along ${nameOf(model, r.line.entity)} no longer fit between its ends`,
        r.root,
      );
    }
    // All in one command (see `together`), so the order does not matter.
    const order = runs
      .map((r, i) => ({ r, by: by(i) }))
      .filter((m) => Math.abs(m.by) > 1e-9);
    for (const { r, by: along } of order) {
      slides.push({
        type: "Slide",
        from: r.back,
        to: r.line,
        along: r.at + along,
      });
    }
  }
  return { ok: true, slides };
}

/**
 * Where `entity`'s envelope is in the frame of `line`: from where to where along it (`u`),
 * out from it into the room (`v`) and up in the world (`y`), and how much it faces along
 * the line (`facing`, from -1 to 1).
 */
function boxAlong(model: Model, line: ConnectorRef, entity: EntityId) {
  const type = model.entities.get(entity)?.components.instanceOf;
  const envelope = type ? model.types.get(type)?.envelope : undefined;
  const at = envelope ? placement(model, entity) : undefined;
  const def = connectorDefinition(model, line);
  const axis = def && alongLine(def);
  const lineAt = placement(model, line.entity);
  const start = pointAlong(model, line, 0);
  if (!envelope || !at || !def || !axis || !lineAt || !start) return undefined;
  const d = rotateY(axis.direction, lineAt.yaw);
  const flat = Math.hypot(d[0], d[2]);
  if (!(flat > 0)) return undefined;
  const ux = d[0] / flat;
  const uz = d[2] / flat;
  const faces = lineAt.yaw + (def.frame.yaw ?? 0);
  const nx = Math.sin(faces);
  const nz = Math.cos(faces);
  const [x0, y0, z0] = envelope.min ?? [0, 0, 0];
  const [sx, sy, sz] = envelope.size;
  let u0 = Number.POSITIVE_INFINITY;
  let u1 = Number.NEGATIVE_INFINITY;
  let v0 = Number.POSITIVE_INFINITY;
  let v1 = Number.NEGATIVE_INFINITY;
  for (const [x, z] of [
    [x0, z0],
    [x0 + sx, z0],
    [x0, z0 + sz],
    [x0 + sx, z0 + sz],
  ] as const) {
    const p = rotateY([x, 0, z], at.yaw);
    const wx = at.position[0] + p[0] - start[0];
    const wz = at.position[2] + p[2] - start[2];
    const u = wx * ux + wz * uz;
    const v = wx * nx + wz * nz;
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  const y = at.position[1] + y0;
  const facing = Math.sin(at.yaw) * ux + Math.cos(at.yaw) * uz;
  return { u0, u1, v0, v1, y0: y, y1: y + sy, facing };
}

/** How high `entity` reaches in the world, bottom and top, from its envelope. */
function heightInWorld(
  model: Model,
  entity: EntityId,
): readonly [number, number] | undefined {
  const type = model.entities.get(entity)?.components.instanceOf;
  const envelope = type ? model.types.get(type)?.envelope : undefined;
  const at = placement(model, entity);
  if (!envelope || !at) return undefined;
  const bottom = at.position[1] + (envelope.min?.[1] ?? 0);
  return [bottom, bottom + envelope.size[1]];
}

// Runs standing free on the floor (decided with the owner 14 Dec 2026). With no line to
// stand on, such as before a room is drawn, a run stands on the floor: its leftmost part
// has a transform of its own and every other part hangs on its neighbour by its side, so
// moving or turning the first part moves the row. A run part's back is required only
// when a line it could stand on is in the model (`required: "when-available"`).

/** A refusal, from a helper that adds to `commands` as it goes. */
type Refusal = { ok: false; violations: readonly Violation[] };

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The horizontal distance of `v` from a line along the unit vector `axis`. */
const across = (v: Vec3, axis: Vec3) =>
  Math.abs(v[0] * axis[2] - v[2] * axis[0]);

/**
 * True for a type whose back must always be mated (`required: true`), such as a wall
 * cabinet: it never stands free on the floor (decided with the owner 14 Dec 2026).
 */
export function needsALine(model: Model, type: TypeRef): boolean {
  const t = model.types.get(type);
  const back = t?.connectors?.find((c) => c.name === (t && typeRowOf(t))?.back);
  return back?.required === true;
}

/** True for a run part none of whose run stands on a line: it stands on the floor. */
export function isFreeRun(model: Model, entity: EntityId): boolean {
  return (
    isRunPart(model, entity) &&
    runRootOf(model, entity) === undefined &&
    hostOf(model, entity) === undefined
  );
}

/**
 * Where the run connectors `entity` lines up by on the floor (`floorWayOf`) are in its own
 * axes, and its width between its sides.
 */
function runShape(model: Model, entity: EntityId) {
  const run = floorWayOf(model, entity);
  const connectors = connectorsOf(model, entity);
  const find = (name: string | undefined) =>
    connectors.find((c) => c.name === name)?.frame.position;
  const back = find(run?.back);
  const left = find(run?.left);
  const right = find(run?.right);
  if (!back || !left || !right) return undefined;
  const span = sub(right as Vec3, left as Vec3);
  const width = Math.hypot(...span);
  if (width === 0) return undefined;
  return {
    back: back as Vec3,
    left: left as Vec3,
    width,
    /** The way from left to right, in the part's own axes. */
    axis: scale(span, 1 / width),
  };
}

/** A run on the floor: its parts from the left, where it starts and the way it runs. */
interface FreeRow {
  readonly parts: readonly Laid[];
  readonly yaw: number;
  /** The first part's left connector, and its back connector. */
  readonly origin: Vec3;
  readonly backAt: Vec3;
  /** Unit vector from left to right along the row, in the world. */
  readonly axis: Vec3;
}

/** `entity`'s run as it stands on the floor, or undefined unless it is a placed free run. */
function freeRowOf(model: Model, entity: EntityId): FreeRow | undefined {
  if (!isFreeRun(model, entity)) return undefined;
  const ids = runOf(model, entity);
  const first = ids[0];
  const at = first === undefined ? undefined : placement(model, first);
  const run = first === undefined ? undefined : floorWayOf(model, first);
  const shape = first === undefined ? undefined : runShape(model, first);
  if (first === undefined || !at || !run || !shape) return undefined;
  const axis = rotateY(shape.axis, at.yaw);
  const origin = connectorPosition(model, {
    entity: first,
    connector: run.left,
  });
  const backAt = connectorPosition(model, {
    entity: first,
    connector: run.back,
  });
  if (!origin || !backAt) return undefined;
  const parts: Laid[] = [];
  for (const id of ids) {
    const r = floorWayOf(model, id);
    const pos = (c: string | undefined) =>
      c === undefined
        ? undefined
        : connectorPosition(model, { entity: id, connector: c });
    const b = pos(r?.back);
    const l = pos(r?.left);
    const rt = pos(r?.right);
    if (!r || !b || !l || !rt) return undefined;
    parts.push({
      id,
      run: r,
      back: dot(sub(b, origin), axis),
      left: dot(sub(l, origin), axis),
      right: dot(sub(rt, origin), axis),
    });
  }
  return { parts, yaw: at.yaw, origin, backAt, axis };
}

/** The free rows in the model, leaving out any with a part in `except`. */
function freeRows(model: Model, except: ReadonlySet<EntityId>): FreeRow[] {
  const out: FreeRow[] = [];
  const done = new Set<EntityId>();
  for (const id of model.entities.keys()) {
    if (done.has(id) || !isRunPart(model, id)) continue;
    const ids = runOf(model, id);
    for (const p of ids) done.add(p);
    if (ids.some((p) => except.has(p))) continue;
    const row = freeRowOf(model, id);
    if (row) out.push(row);
  }
  return out;
}

/**
 * The commands that make `order` one row on the floor, from the left, its first part's
 * left connector at `left` and facing `yaw`: side mates that do not belong are let go
 * (also those with parts in `involved` outside the row), the first part takes the
 * transform and the others lose theirs and hang on their left neighbours.
 */
function rebuildFree(
  editor: Editor,
  commands: Command[],
  order: readonly EntityId[],
  involved: ReadonlySet<EntityId>,
  left: Vec3,
  yaw: number,
): Refusal | undefined {
  const model = editor.model;
  const first = order[0];
  const shape = first === undefined ? undefined : runShape(model, first);
  if (first === undefined || !shape)
    return refuse("not-a-run-part", "Not a run part");
  const wanted = new Set<string>();
  for (let i = 1; i < order.length; i++) {
    wanted.add(`${order[i - 1]}>${order[i]}`);
  }
  // Every part of the row leaves the floor first: the first stands on it again below,
  // the others hang on their left neighbours.
  for (const id of order) {
    const off = offGroundOn(editor, commands, id);
    if (off) return off;
  }
  const out: Command[] = [];
  const seen = new Set<string>();
  for (const id of new Set([...involved, ...order])) {
    const run = floorWayOf(model, id);
    for (const m of model.entities.get(id)?.components.mates ?? []) {
      if (!run || (m.connector !== run.left && m.connector !== run.right))
        continue;
      const other = m.other.entity;
      if (!isRunPart(model, other)) continue;
      const pair =
        m.connector === run.right ? `${id}>${other}` : `${other}>${id}`;
      if (wanted.has(pair) || seen.has(pair)) continue;
      seen.add(pair);
      out.push({
        type: "Disconnect",
        from: { entity: id, connector: m.connector },
        to: m.other,
      });
    }
  }
  for (const id of order.slice(1)) {
    if (editor.model.entities.get(id)?.components.transform !== undefined) {
      // It hangs on its neighbour now.
      out.push({ type: "ClearTransform", entity: id });
    }
  }
  for (const command of out.splice(0)) {
    const failed = apply(editor, commands, command);
    if (failed) return failed;
  }
  // The first part stands on the floor under it, or in the world outside every room.
  const stood = standFreeOn(editor, commands, first, {
    position: sub(left, rotateY(shape.left, yaw)),
    yaw,
  });
  if (stood) return stood;
  for (let i = 1; i < order.length; i++) {
    const a = order[i - 1] as EntityId;
    const b = order[i] as EntityId;
    if (seen.has(`${a}>${b}`)) continue;
    const ra = floorWayOf(model, a);
    const rb = floorWayOf(model, b);
    const already = (model.entities.get(b)?.components.mates ?? []).some(
      (m) => m.connector === rb?.left && m.other.entity === a,
    );
    if (!ra || !rb || already) continue;
    out.push({
      type: "Connect",
      from: { entity: b, connector: rb.left },
      to: { entity: a, connector: ra.right },
    });
  }
  for (const command of out) {
    const failed = apply(editor, commands, command);
    if (failed) return failed;
  }
  return undefined;
}

/**
 * Puts `self` in the row on the floor of `member` as its `k`th part from the left (the row
 * as it stands, without `self`), with the row's first part's left connector at `left`:
 * the row moves there, every part standing on the floor again, and `self`, taken off the
 * floor, is mated in at its seam, which its row opens, or at its front.
 */
function placeInFree(
  editor: Editor,
  commands: Command[],
  self: EntityId,
  member: EntityId,
  k: number,
  left: Vec3,
): Refusal | undefined {
  const row = freeRowOf(editor.model, member);
  const first = row?.parts[0];
  if (!row || !first)
    return refuse("not-in-a-run", "The row is not placed", member);
  const { total: width } = widthsOf(editor.model, [self]);
  const want = k === 0 ? add(left, scale(row.axis, width)) : left;
  const by = sub(want, row.origin);
  if (Math.hypot(...by) > 1e-9) {
    // Every part of it stands on the floor (see "Rows are entities" in the spec, the
    // sixth slice), so it moves as a whole, each part standing again where it goes.
    const ids = row.parts.map((p) => p.id);
    const moved = rebuildFree(
      editor,
      commands,
      ids,
      new Set(ids),
      want,
      row.yaw,
    );
    if (moved) return moved;
  }
  const off = offGroundOn(editor, commands, self);
  if (off) return off;
  if (editor.model.entities.get(self)?.components.transform !== undefined) {
    const cleared = apply(editor, commands, {
      type: "ClearTransform",
      entity: self,
    });
    if (cleared) return cleared;
  }
  const own = floorWayOf(editor.model, self);
  const before = row.parts[k - 1];
  if (!own) return refuse("not-a-run-part", "Not a run part", self);
  return apply(
    editor,
    commands,
    before
      ? {
          type: "Connect",
          from: { entity: self, connector: own.left },
          to: { entity: before.id, connector: before.run.right },
        }
      : {
          type: "Connect",
          from: { entity: self, connector: own.right },
          to: { entity: first.id, connector: first.run.left },
        },
  );
}

/** Tries `build` on a fork of `editor`; where it works, does it on `editor` too. */
function tryOn(
  editor: Editor,
  commands: Command[],
  build: (trial: Editor, out: Command[]) => Refusal | undefined,
): Refusal | undefined {
  const trial = editor.fork();
  const tried: Command[] = [];
  const failed = build(trial, tried);
  if (failed) return failed;
  for (const command of tried) {
    const again = apply(editor, commands, command);
    if (again) return again;
  }
  return undefined;
}

/** Widths of the parts `ids`, and their sum. */
function widthsOf(model: Model, ids: readonly EntityId[]) {
  const widths = ids.map((id) => runShape(model, id)?.width ?? 0);
  return { widths, total: widths.reduce((a, b) => a + b, 0) };
}

/**
 * Puts the parts `order` (a row, from the left; one part, or a whole row) on the floor
 * with their first part's left connector at `left`, facing `yaw`. As on a line, a single
 * part whose back lands on another row's back line within that row goes in at the seam
 * nearest its middle, the parts on one side yielding; near the free end of a row, within
 * `RUN_SNAP` (or overlapping it by up to half their width), they join it, turning to
 * face its way; elsewhere they stand where they are put.
 */
/**
 * How far off a row's line, front to back, the parts `ids` still join it or keep their
 * place in it: half their depth (decided with the owner 14 Dec 2026: 45 cm for kitchen
 * sections), with no wall to line them up, and never less than `RUN_SNAP`.
 */
function reachOf(model: Model, ids: readonly EntityId[]): number {
  const [near, far] = depthOf(
    ids.map((p) => shapeOf(model, p, floorWayOf(model, p))),
  );
  return Number.isFinite(far - near)
    ? Math.max(RUN_SNAP, (far - near) / 2)
    : RUN_SNAP;
}

function settleFree(
  editor: Editor,
  commands: Command[],
  order: readonly EntityId[],
  involved: ReadonlySet<EntityId>,
  left: Vec3,
  yaw: number,
): Refusal | undefined {
  const model = editor.model;
  const shape = runShape(model, order[0] as EntityId);
  if (!shape) return refuse("not-a-run-part", "Not a run part");
  const { total: width } = widthsOf(model, order);
  const axis = rotateY(shape.axis, yaw);
  const middle = add(left, scale(axis, width / 2));
  // How far in front of its back line a part's middle stands, whichever way it faces.
  const ahead = sub(
    add(shape.left, scale(shape.axis, shape.width / 2)),
    shape.back,
  );
  const moving = new Set(order);
  const reach = reachOf(model, order);
  // Where each moving part would stand, put down as it is: its footprint on the floor.
  const footprints: Vec2[][] = [];
  {
    let at = left;
    for (const id of order) {
      const type = model.entities.get(id)?.components.instanceOf;
      const own = runShape(model, id);
      if (!type || !own) continue;
      const position = sub(at, rotateY(own.left, yaw));
      const f = footprint(model, type, { position, yaw });
      if (f) footprints.push(f);
      at = add(at, scale(axis, own.width));
    }
  }
  /** How far the moving parts' middle is from the line through `row`'s parts' middles. */
  const offLine = (row: FreeRow) =>
    across(sub(middle, add(row.backAt, rotateY(ahead, row.yaw))), row.axis);
  /** Whether the moving parts, put down as they are, would overlap one of `row`'s parts. */
  const onRow = (row: FreeRow) =>
    row.parts.some((p) => {
      const at = placement(model, p.id);
      const type = model.entities.get(p.id)?.components.instanceOf;
      const theirs = at && type ? footprint(model, type, at) : undefined;
      return (
        theirs !== undefined && footprints.some((f) => overlaps(f, theirs))
      );
    });
  /**
   * Whether the moving parts would join `row`: their middle within `reach` of its line,
   * or put down where they would overlap one of its parts (decided with the owner 14 Dec
   * 2026), however far off its line that is.
   */
  const inLine = (row: FreeRow) => offLine(row) <= reach + 1e-9 || onRow(row);
  // The rows in the order they are tried: those the parts would overlap first, then by
  // how near their line is, so with two rows close by the one dropped onto wins; where
  // that one refuses, the next is tried.
  const rows = freeRows(model, moving)
    .filter(inLine)
    .map((row) => ({ row, on: onRow(row), off: offLine(row) }))
    .sort((a, b) => Number(b.on) - Number(a.on) || a.off - b.off)
    .map(({ row }) => row);
  let refused: Refusal | undefined;
  // Into a row, at the seam nearest its middle.
  if (order.length === 1) {
    for (const row of rows) {
      const first = row.parts[0];
      const last = row.parts.at(-1);
      if (!first || !last) continue;
      const along = dot(sub(middle, row.origin), row.axis);
      if (!(along > first.left && along < last.right)) continue;
      const seams = [...row.parts.map((p) => p.left), last.right];
      let k = 0;
      for (let j = 1; j < seams.length; j++) {
        if (
          Math.abs(along - (seams[j] as number)) <
          Math.abs(along - (seams[k] as number))
        )
          k = j;
      }
      const after = row.origin;
      const before = sub(row.origin, scale(row.axis, width));
      const ways = k === 0 ? [before, after] : [after, before];
      for (const at of ways) {
        const failed = tryOn(editor, commands, (trial, out) =>
          placeInFree(trial, out, order[0] as EntityId, first.id, k, at),
        );
        if (!failed) return undefined;
        refused ??= failed;
      }
    }
  }
  // Onto a row's end.
  type Snap = { order: EntityId[]; left: Vec3; row: FreeRow; gap: number };
  const snaps: Snap[] = [];
  for (const row of rows) {
    const first = row.parts[0];
    const last = row.parts.at(-1);
    if (!first || !last) continue;
    // Our ends, were we to face the row's way, about our middle.
    const along = dot(sub(middle, row.origin), row.axis);
    const ownLeft = along - width / 2;
    const ownRight = along + width / 2;
    const ids = row.parts.map((p) => p.id);
    // Dropped onto the row, however deep, it joins at the end it is nearer (decided with
    // the owner 14 Dec 2026), as a single part does at the seam.
    const on = onRow(row);
    const fits = (gap: number) =>
      gap >= 0 ? gap <= RUN_SNAP : on || -gap <= width / 2;
    const gapRight = ownLeft - last.right;
    if (fits(gapRight)) {
      snaps.push({
        order: [...ids, ...order],
        left: row.origin,
        row,
        gap: Math.abs(gapRight),
      });
    }
    const gapLeft = first.left - ownRight;
    if (fits(gapLeft)) {
      snaps.push({
        order: [...order, ...ids],
        left: sub(row.origin, scale(row.axis, width)),
        row,
        gap: Math.abs(gapLeft),
      });
    }
  }
  snaps.sort((a, b) => a.gap - b.gap);
  for (const snap of snaps) {
    const failed = tryOn(editor, commands, (trial, out) =>
      rebuildFree(
        trial,
        out,
        snap.order,
        new Set([...involved, ...snap.order]),
        snap.left,
        snap.row.yaw,
      ),
    );
    if (!failed) return undefined;
    refused ??= failed;
  }
  // Meant to join a row, it could not: refused as the first row it was tried in refused it.
  if (refused) return refused;
  return rebuildFree(editor, commands, order, involved, left, yaw);
}

/**
 * Moves the whole row on the floor of `entity`, a part of it, by `by` in the world, the
 * row keeping together. Where it lands it joins a row as `settleFree` says. Given `onto`,
 * a line, it stands on that line instead, `entity`'s back `onto.along` along it, as a run
 * placed there would. Sends the commands to `editor` and adds them to `commands` (as
 * `moveFree` did until 17 Dec 2026).
 */
function moveFreeOn(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
  by: Vec3,
  onto?: { line: ConnectorRef; along: number; up?: number },
  turn = 0,
): Failure | undefined {
  const row = freeRowOf(editor.model, entity);
  const self = row?.parts.find((p) => p.id === entity);
  if (!row || !self)
    return refuse("not-in-a-run", "The row is not placed", entity);
  const at = placement(editor.model, entity);
  const order = row.parts.map((p) => p.id);
  if (onto) {
    // `onto.along` is where the dragged part's back goes; the first part's is found from it.
    const offset = self.back - (row.parts[0] as Laid).back;
    return ontoLineFromFloor(editor, commands, order, onto, offset);
  }
  // Turned, it is stood where the turn puts it and joins no row it comes near, as a
  // turn only turns (after review, 17 Dec 2026); moved, it joins as `settleFree` says.
  if (turn && at)
    return rebuildFree(
      editor,
      commands,
      order,
      new Set(order),
      turnedAbout(row.origin, at.position, by, turn),
      row.yaw + turn,
    );
  return settleFree(
    editor,
    commands,
    order,
    new Set(order),
    add(row.origin, by),
    row.yaw,
  );
}

/**
 * Where `point` goes when what it belongs to is turned by `turn` about `pivot` and
 * moved by `by`: the pivot moves by `by`, and the point turns about it.
 */
function turnedAbout(point: Vec3, pivot: Vec3, by: Vec3, turn: number): Vec3 {
  return add(add(pivot, by), rotateY(sub(point, pivot), turn));
}

/**
 * Stands the row `order` (from the left), now on the floor, on `onto.line` with the back
 * of the part `offset` metres along the row from its first part's back `onto.along`
 * metres from the line's start, joining runs there as any run put on the line does.
 */
function ontoLineFromFloor(
  editor: Editor,
  commands: Command[],
  order: readonly EntityId[],
  onto: { line: ConnectorRef; along: number; up?: number },
  offset: number,
): Refusal | undefined {
  const first = order[0] as EntityId;
  // Another way to line up there, as a row of wall cabinets hung up from the floor.
  if (!standsAlike(editor.model, first, onto.line))
    return (
      standOtherWay(editor, commands, order, onto.line) ??
      settleRow(editor, commands, order, onto, offset)
    );
  // It stops standing on the floor, every part of it, as each stands on it by its
  // bottom; the line holds it once settled.
  for (const id of order) {
    const off = offGroundOn(editor, commands, id);
    if (off) return off;
  }
  if (editor.model.entities.get(first)?.components.transform !== undefined) {
    const failed = apply(editor, commands, {
      type: "ClearTransform",
      entity: first,
    });
    if (failed) return failed;
  }
  return settleRow(editor, commands, order, onto, offset);
}

/**
 * Puts the row `order` (from the left), mated side by side and standing on nothing, on
 * `onto.line` (on a surface, `onto.up` metres up it), with the back of the part `offset`
 * metres along the row from its first part's back `onto.along` metres from the line's start.
 */
function settleRow(
  editor: Editor,
  commands: Command[],
  order: readonly EntityId[],
  onto: { line: ConnectorRef; along: number; up?: number },
  offset: number,
): Refusal | undefined {
  const model = editor.model;
  const first = order[0] as EntityId;
  const last = order.at(-1) as EntityId;
  const runFirst = wayOnto(model, first, onto.line);
  const runLast = wayOnto(model, last, onto.line);
  const offsets = sideOffsets(
    model,
    shapeOf(model, first, runFirst),
    onto.line,
  );
  if (!offsets || !runFirst || !runLast)
    return refuse("no-line", "The line is not placed");
  const { total } = widthsOf(model, order);
  // Which way the row runs along the line: left to right with it, or against it.
  const sign = Math.sign(offsets.right - offsets.left) || 1;
  const settled = settle(
    editor,
    {
      parts: new Set(order),
      root: first,
      run: runFirst,
      back: { entity: first, connector: runFirst.back },
      left: { entity: first, connector: runFirst.left },
      right: { entity: last, connector: runLast.right },
      offsetLeft: offsets.left,
      offsetRight: offsets.left + sign * total,
      onLine: false,
      depth: depthOf(
        order.map((p) => shapeOf(model, p, wayOnto(model, p, onto.line))),
      ),
      ...upField(isSurface(model, onto.line) ? onto.up : undefined),
    },
    onto.line,
    onto.along - sign * offset,
  );
  if (!settled.ok) return settled;
  commands.push(...settled.commands);
  return undefined;
}

type Vec2 = readonly [number, number];

/** The corners of a part's envelope on the floor, standing at `at`, anticlockwise. */
function footprint(
  model: Model,
  type: TypeRef,
  at: { readonly position: Vec3; readonly yaw: number },
): Vec2[] | undefined {
  const envelope = model.types.get(type)?.envelope;
  if (!envelope) return undefined;
  const min = envelope.min ?? [0, 0, 0];
  const [x0, z0] = [min[0], min[2]];
  const [x1, z1] = [min[0] + envelope.size[0], min[2] + envelope.size[2]];
  return [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ].map(([x, z]) => {
    const p = rotateY([x as number, 0, z as number], at.yaw);
    return [p[0] + at.position[0], p[2] + at.position[2]] as Vec2;
  });
}

/**
 * Whether two convex footprints overlap by more than a millimetre (separating axes):
 * parts that only touch, side by side in a row, do not.
 */
function overlaps(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i] as Vec2;
      const q = poly[(i + 1) % poly.length] as Vec2;
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (length === 0) continue;
      const n: Vec2 = [-(q[1] - p[1]) / length, (q[0] - p[0]) / length];
      const span = (poly2: readonly Vec2[]) => {
        const d = poly2.map((v) => v[0] * n[0] + v[1] * n[1]);
        return [Math.min(...d), Math.max(...d)] as const;
      };
      const [a0, a1] = span(a);
      const [b0, b1] = span(b);
      if (a1 - b0 <= 1e-3 || b1 - a0 <= 1e-3) return false;
    }
  }
  return true;
}

/**
 * Exchanges `entity`, a part that lines up in runs, for a new part of `type` where it
 * stands, sending the commands to `editor` (see "Exchanging articles" in the spec). In a
 * row, on a line, a surface or the floor, the new part takes its place between the same
 * neighbours: the row keeps its first part where it is and the parts after it close up or
 * yield by the difference in width; where they have no room (they would run into
 * something or past the line's end), the row keeps its last part where it is instead.
 * Refused where neither has room. A part held over another, such as a hood over a stove,
 * is exchanged for one held at the same place. What it held, such as a hood, is let go
 * and taken onto the new part if that can hold it.
 */
export function exchangeRunPart(
  editor: Editor,
  make: Maker,
  entity: EntityId,
  type: TypeRef,
): { ok: true; commands: Command[]; id: EntityId } | Failure {
  const before = editor.model;
  const commands: Command[] = [];
  // The way it lines up as the old part does, such as standing on legs.
  const def = before.types.get(type);
  const ways = def ? waysOf(def) : [];
  const now = runConnectorsOf(before, entity)?.type;
  const run = ways.find((w) => w.type === now) ?? ways[0];
  if (!run) {
    return refuse(
      "not-a-run-part",
      `${before.types.get(type)?.label ?? type} does not line up in runs`,
      entity,
    );
  }
  const part = make.part(type);
  // The new part as it is once made, to measure it by.
  const made = editor.fork();
  apply(made, [], part);
  const done = (): { ok: true; commands: Command[]; id: EntityId } => {
    holdUnder(editor, commands, movedHosts(before, editor.model));
    return { ok: true, commands, id: part.id };
  };
  const hosting = hostOf(before, entity);
  if (hosting) {
    const failed =
      apply(editor, commands, {
        type: "Disconnect",
        from: hosting.connector,
        to: hosting.line,
      }) ??
      apply(editor, commands, { type: "DeleteEntity", entity }) ??
      apply(editor, commands, part) ??
      hang(editor, commands, part.id, hosting.line, hosting.along);
    return failed ?? done();
  }
  const released = releaseHeld(editor, commands, entity);
  if (released) return released;
  const root = runRootOf(editor.model, entity);
  if (root) {
    const m = editor.model;
    const parts = laidOut(m, entity, root.line);
    const offsets = sideOffsets(
      made.model,
      shapeOf(made.model, part.id, run),
      root.line,
    );
    if (!parts || !offsets) {
      return refuse("not-in-a-run", "The run is not placed", entity);
    }
    const rowUp = runPartUp(m, root.root);
    const fresh: Laid = {
      id: part.id,
      run,
      back: 0,
      left: offsets.left,
      right: offsets.right,
    };
    const order = parts.map((p) => (p.id === entity ? fresh : p));
    const width = (ps: readonly Laid[]) =>
      ps.reduce((sum, p) => sum + (p.right - p.left), 0);
    const rowFrom = parts[0]?.left ?? 0;
    const rowTo = rowFrom + width(parts);
    const at = parts.findIndex((p) => p.id === entity);
    const other = parts.find((p) => p.id !== entity)?.id;
    // The old part leaves its row, which closes up, and the new one goes in at its place.
    const lay = (from: number) => (on: Editor, sent: Command[]) =>
      makingWay(
        on,
        sent,
        (trial, out) =>
          leaveRun(trial, out, entity) ??
          apply(trial, out, { type: "DeleteEntity", entity }) ??
          apply(trial, out, part) ??
          placeIn(trial, out, fresh, other, at, root.line, from, rowUp) ??
          pastLineEnd(trial.model, part.id),
      );
    const keptStart = tryOn(editor, commands, lay(rowFrom));
    if (keptStart) {
      const keptEnd = tryOn(editor, commands, lay(rowTo - width(order)));
      if (keptEnd) return keptStart;
    }
    return done();
  }
  const row = freeRowOf(editor.model, entity);
  if (row) {
    const ids = row.parts.map((p) => (p.id === entity ? part.id : p.id));
    const shape = runShape(made.model, part.id);
    if (!shape) return refuse("not-a-run-part", "Not a run part", entity);
    const oldWidth = row.parts.reduce((sum, p) => sum + (p.right - p.left), 0);
    const newWidth =
      oldWidth -
      row.parts
        .filter((p) => p.id === entity)
        .reduce((sum, p) => sum + (p.right - p.left), 0) +
      shape.width;
    const at = ids.indexOf(part.id);
    const other = row.parts.find((p) => p.id !== entity)?.id;
    // The old part leaves its row, which closes up, and the new one goes in at its place.
    const lay = (left: Vec3) => (trial: Editor, out: Command[]) =>
      leaveRow(trial, out, entity) ??
      apply(trial, out, { type: "DeleteEntity", entity }) ??
      apply(trial, out, part) ??
      (other === undefined
        ? rebuildFree(trial, out, [part.id], new Set([part.id]), left, row.yaw)
        : placeInFree(trial, out, part.id, other, at, left));
    const keptStart = tryOn(editor, commands, lay(row.origin));
    if (keptStart) {
      const keptEnd = tryOn(
        editor,
        commands,
        lay(add(row.origin, scale(row.axis, oldWidth - newWidth))),
      );
      if (keptEnd) return keptStart;
    }
    return done();
  }
  return refuse(
    "not-placed",
    `${nameOf(before, entity)} is not placed in a run`,
    entity,
  );
}
