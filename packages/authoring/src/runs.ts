// Runs along a line (see "Runs along a line" in the spec): parts whose type has `run`
// connectors, such as kitchen sections, stand side by side along a line such as a room's
// wall–floor junction, or hang side by side on a surface such as the wall above it, at a
// height of their own (see "Surface connectors" in the spec). One part of a run, its root, is mated with the line; each other
// part hangs on its neighbour by its side, so sliding the root moves the whole run along
// the line. A part placed or dropped near the free end of a run snaps to it and joins it.
// Names no domain: what a run is follows from the catalog's `run` connectors.

import {
  alongLine,
  type Command,
  type ConnectorRef,
  connectorDefinition,
  type Editor,
  type EntityId,
  holdLike,
  holdOf,
  isGround,
  lineSpan,
  type Model,
  previewCommand,
  type RunConnectors,
  releaseHold,
  rowOf,
  rowParts,
  type TypeRef,
  typeRowOf,
  type Vec3,
  type Violation,
} from "@space-model/core";
import type { Commands } from "./assembly.js";
import { connectorPosition, placement } from "./connectors.js";
import { offGroundOn, ownsGround, regroundOn, standFreeOn } from "./ground.js";
import { type GuidePoint, guideShift, pointGuidesOf } from "./guides.js";
import {
  frameOnLine,
  heldAt,
  heldConnectorOf,
  heldOn,
  holdCommands,
  hostOf,
  hostsNear,
  isHost,
} from "./hosts.js";
import { type Landing, type LandingRules, landingsOf } from "./landing.js";
import { lineMatesOf, nearestAlong, nearestUp, surfaceHit } from "./lines.js";
import type { ActionResult, Maker, Session } from "./session.js";
import { act } from "./session.js";
import { deleteStandingOn } from "./tops.js";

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
function ownRunsOn(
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

/** A run action as one step (see `act`), its runs' parts given their parents after. */
function actRun(
  session: Session,
  run: Parameters<typeof act>[1],
): ActionResult {
  return act(session, (editor, make) => {
    const result = run(editor, make);
    if (!result.ok) return result;
    const commands = [...result.commands];
    const failed = ownRunsOn(editor, commands, touchedBy(result.commands));
    return failed ?? { ...result, commands };
  });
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

/** The run connectors of `entity`'s type, or undefined if it does not line up in runs. */
export function runConnectorsOf(
  model: Model,
  entity: EntityId,
): RunConnectors | undefined {
  const type = model.entities.get(entity)?.components.instanceOf;
  return type ? rowOf(model, type) : undefined;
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

/** The root of `entity`'s run, or undefined if no part of it is mated with a line. */
export function runRootOf(model: Model, entity: EntityId): RunRoot | undefined {
  for (const part of runOf(model, entity)) {
    const run = runConnectorsOf(model, part);
    const mate = lineMatesOf(model, part).find(
      (m) => m.part.connector === run?.back,
    );
    if (mate) return { root: part, line: mate.line };
  }
  return undefined;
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
 * How far along the line a part of `type` would have its left and right connectors,
 * relative to its back connector, standing on `line` (its back on the line, upright).
 */
function sideOffsets(
  model: Model,
  type: TypeRef,
  line: ConnectorRef,
): { left: number; right: number } | undefined {
  const run = rowOf(model, type);
  const left = run && alongOffset(model, type, line, run.left);
  const right = run && alongOffset(model, type, line, run.right);
  if (left === undefined || right === undefined) return undefined;
  return { left, right };
}

/**
 * How far along the line a part of `type` would have its connector `name`, relative to
 * its back connector, standing on `line` (its back on the line, upright).
 */
function alongOffset(
  model: Model,
  type: TypeRef,
  line: ConnectorRef,
  name: string,
): number | undefined {
  const t = model.types.get(type);
  const run = t && typeRowOf(t);
  const lineDef = connectorDefinition(model, line);
  const along = lineDef && alongLine(lineDef);
  const lineAt = placement(model, line.entity);
  if (!t || !run || !lineDef || !along || !lineAt) return undefined;
  const find = (n: string) => t.connectors?.find((c) => c.name === n);
  const back = find(run.back);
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
    if (!type || guides.length === 0) continue;
    let back = 0;
    if (part !== moving.root) {
      const at = runPartAlong(model, part);
      if (at === undefined || rootAt === undefined) continue;
      back = at - rootAt;
    }
    for (const guide of guides) {
      const offset = alongOffset(model, type, line, guide.name);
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
}

/** The free ends of the runs on `line`, leaving out the parts in `except`. */
function freeEnds(
  model: Model,
  line: ConnectorRef,
  except: ReadonlySet<EntityId>,
): FreeEnd[] {
  const out: FreeEnd[] = [];
  const done = new Set<EntityId>();
  for (const [id] of model.entities) {
    if (done.has(id) || except.has(id) || !isRunPart(model, id)) continue;
    const parts = runOf(model, id);
    for (const p of parts) done.add(p);
    if (parts.some((p) => except.has(p))) continue;
    const root = runRootOf(model, id);
    if (!root || !sameRef(root.line, line)) continue;
    const ends: [EntityId | undefined, Side][] = [
      [parts[0], "left"],
      [parts[parts.length - 1], "right"],
    ];
    for (const [end, side] of ends) {
      const run = end === undefined ? undefined : runConnectorsOf(model, end);
      if (end === undefined || !run) continue;
      const ref = { entity: end, connector: run[side] };
      const along = connectorAlong(model, line, ref);
      const up = connectorUp(model, line, ref);
      if (along !== undefined)
        out.push({ ref, side, along, ...upField(up), root: root.root });
    }
  }
  return out;
}

/** A run being put somewhere on a line: its root, its outer connectors and their kinds. */
interface Moving {
  readonly parts: ReadonlySet<EntityId>;
  readonly root: EntityId;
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
 * How far parts of these types reach out from the line they stand on by their back:
 * their envelopes' extent in depth, measured from the back connector.
 */
function depthOf(model: Model, types: readonly (TypeRef | undefined)[]) {
  let near = Number.POSITIVE_INFINITY;
  let far = Number.NEGATIVE_INFINITY;
  for (const ref of types) {
    const t = ref === undefined ? undefined : model.types.get(ref);
    const back = t?.connectors?.find(
      (c) => c.name === (t && typeRowOf(t))?.back,
    );
    if (!t?.envelope || !back) continue;
    const min = t.envelope.min?.[2] ?? 0;
    near = Math.min(near, min - back.frame.position[2]);
    far = Math.max(far, min + t.envelope.size[2] - back.frame.position[2]);
  }
  return Number.isFinite(near) ? ([near, far] as const) : ([0, 0] as const);
}

/**
 * How far parts of these types reach below and above their back connector: their
 * envelopes' extent in height, measured from it.
 */
function heightOf(model: Model, types: readonly (TypeRef | undefined)[]) {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const ref of types) {
    const t = ref === undefined ? undefined : model.types.get(ref);
    const back = t?.connectors?.find(
      (c) => c.name === (t && typeRowOf(t))?.back,
    );
    if (!t?.envelope || !back) continue;
    const min = t.envelope.min?.[1] ?? 0;
    low = Math.min(low, min - back.frame.position[1]);
    high = Math.max(high, min + t.envelope.size[1] - back.frame.position[1]);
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
    model,
    [...moving.parts].map((p) => model.entities.get(p)?.components.instanceOf),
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
 * A part holding its row, on a line or the floor, lets go of it first, and the row is
 * then stood where it stood by that part's neighbour (on its left, else its right) once
 * cut, so that the rest closes up into its place; the row behaviour closes it up when
 * one of the part's sides is cut (see `row` in the core). It is then placed by nothing of
 * its row's. Nothing for a part alone.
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
  let stand: Command | undefined;
  // Only a part holding the row alone hands its hold over; any other hold it has, such
  // as a hood's on its stove, it keeps, and a row held besides needs none.
  const holds = rowParts(m, entity).filter((p) => holdOf(m, p) !== undefined);
  if (holds.length === 1 && holds[0] === entity) {
    // Worked out where the neighbour stands now, and sent once the row is cut.
    stand = holdLike(m, entity, next.other.entity);
    const letGo = releaseHold(m, entity, entity);
    if (!stand || !letGo) {
      const name = m.entities.get(entity)?.components.label ?? entity;
      return refuse(
        "row-cannot-close",
        `${name}: the rest of its row cannot be held where it stands once it leaves`,
        entity,
      );
    }
    steps.push(letGo);
  }
  steps.push({
    type: "Disconnect",
    from: { entity, connector: next.connector },
    to: next.other,
  });
  if (stand) steps.push(stand);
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
 * its seam, which the row behaviour opens, the parts after it shifting along, or at its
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
 * Hangs `entity` on another part's line (see "Parts held over another part" in the
 * spec): out of its run, its neighbours staying put, then the line's part becomes its
 * parent and its held connector is mated `along` the line.
 */
function hang(
  editor: Editor,
  commands: Command[],
  entity: EntityId,
  line: ConnectorRef,
  along: number,
): Failure | undefined {
  const left = leaveRun(editor, commands, entity);
  if (left) return left;
  const hold = holdCommands(editor.model, entity, line, along);
  if (!hold) return refuse("no-line", "The line is not placed", entity);
  for (const command of hold) {
    const failed = apply(editor, commands, command);
    if (failed) return failed;
  }
  return undefined;
}

/** A single part about to settle on `line`, measured as a run of one. */
function single(
  model: Model,
  entity: EntityId,
  line: ConnectorRef,
  up: number | undefined,
): Moving | undefined {
  const type = model.entities.get(entity)?.components.instanceOf;
  const run = runConnectorsOf(model, entity);
  const offsets = type ? sideOffsets(model, type, line) : undefined;
  if (!type || !run || !offsets) return undefined;
  return {
    parts: new Set([entity]),
    root: entity,
    back: { entity, connector: run.back },
    left: { entity, connector: run.left },
    right: { entity, connector: run.right },
    offsetLeft: offsets.left,
    offsetRight: offsets.right,
    onLine: false,
    depth: depthOf(model, [type]),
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
function releaseHeld(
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
 * line's ends. Where the core refuses that, such as a hood that would run into a wall
 * cabinet, the part stays where it is.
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

type Acting = Parameters<typeof act>[1];

/**
 * `run`, followed by taking onto the lines of the parts it placed or moved what they can
 * hold, such as a stove placed under a hood (see `holdUnder`), in the same step.
 */
function holding(run: Acting): Acting {
  return (editor, make) => {
    const before = editor.model;
    const result = run(editor, make);
    if (!result.ok) return result;
    const more: Command[] = [];
    holdUnder(editor, more, movedHosts(before, editor.model));
    return more.length === 0
      ? result
      : { ...result, commands: [...result.commands, ...more] };
  };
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
  const ends = freeEnds(model, line, moving.parts);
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
    out.push({ type: "Disconnect", from: back, to: line });
  }
  if (moving.onLine) {
    out.push({ type: "Disconnect", from: moving.back, to: line });
  }
  out.push({ type: "Connect", from: first.own, to: first.end.ref });
  if (second) {
    out.push({ type: "Connect", from: second.end.ref, to: second.own });
  }
  for (const command of out) {
    const failed = apply(editor, commands, command);
    if (failed) return failed;
  }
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
    const run = runConnectorsOf(model, moving.root);
    if (!run) return refuse("not-a-run-part", "Not a run part", moving.root);
    const self: Laid = {
      id: moving.root,
      run,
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
          ? apply(trial, tried, {
              type: "Disconnect",
              from: moving.back,
              to: line,
            })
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
    back,
    left,
    right,
    offsetLeft: l - at,
    offsetRight: r - at,
    onLine: true,
    depth: depthOf(
      model,
      parts.map((p) => model.entities.get(p)?.components.instanceOf),
    ),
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
  const failed = apply(editor, commands, {
    type: "Disconnect",
    from: moving.back,
    to: from,
  });
  if (failed) return failed;
  const type = editor.model.entities.get(moving.root)?.components.instanceOf;
  const offsets =
    moving.parts.size === 1 && type
      ? sideOffsets(editor.model, type, to)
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
 * Places a new part of `type`, which lines up in runs, with its back `along` metres from
 * the start of `line`, such as a room's wall–floor junction. On a surface, such as the wall
 * above it, its back goes `up` metres up it, or as high as its type's `run.up` says. Near
 * the free end of a run on the line (on a surface, one about as high) it snaps to it and
 * joins it. One step labelled "Add …".
 */
export function placeInRun(
  session: Session,
  type: TypeRef,
  line: ConnectorRef,
  along: number,
  up?: number,
): ActionResult {
  const model = session.editor.model;
  const run = rowOf(model, type);
  if (!run) {
    return refuse(
      model.types.has(type) ? "not-a-run-part" : "unknown-type",
      model.types.has(type)
        ? `${type} does not line up in runs`
        : `Type ${type} is not installed`,
    );
  }
  const lineDef = connectorDefinition(model, line);
  if (!lineDef || !alongLine(lineDef)) {
    return refuse(
      "not-a-line",
      `${line.entity}/${line.connector} is not a line`,
    );
  }
  const height = lineDef.surface ? (up ?? run.up) : undefined;
  if (lineDef.surface && height === undefined) {
    return refuse(
      "up-required",
      `${type} hangs on a surface: say how high, or give its type a run height`,
    );
  }
  return actRun(
    session,
    holding((editor, make) => {
      const offsets = sideOffsets(editor.model, type, line);
      if (!offsets) return refuse("no-line", "The line is not placed");
      const part = make.part(type);
      const created = editor.dispatch(part);
      if (!created.ok) return created;
      // Over a part that can hold it, such as a hood over a stove, it is held there.
      const host = hostFor(
        editor.model,
        part.id,
        line,
        along,
        height,
        new Set([part.id]),
      );
      if (host) {
        const commands: Command[] = [part];
        const failed = hang(editor, commands, part.id, host.line, host.along);
        if (failed) return failed;
        return {
          ok: true,
          commands,
          label: `Add ${part.label ?? part.id}`,
          entity: part.id,
          created: [part.id],
        };
      }
      const settled = settle(
        editor,
        {
          parts: new Set([part.id]),
          root: part.id,
          back: { entity: part.id, connector: run.back },
          left: { entity: part.id, connector: run.left },
          right: { entity: part.id, connector: run.right },
          offsetLeft: offsets.left,
          offsetRight: offsets.right,
          onLine: false,
          depth: depthOf(editor.model, [type]),
          ...upField(height),
        },
        line,
        along,
        {},
      );
      if (!settled.ok) return settled;
      return {
        ok: true,
        commands: [part, ...settled.commands],
        label: `Add ${part.label ?? part.id}`,
        entity: part.id,
        created: [part.id],
      };
    }),
  );
}

/**
 * Slides the whole run of `entity` along its line so that `entity`'s back is `along`
 * metres from the line's start; given another `line`, such as the junction of the wall
 * round a corner, the run turns to stand on that one instead. On a surface, given `up`,
 * the run is raised or lowered so that `entity`'s back is `up` metres up it; left out, it
 * keeps its height. Near the free end of another run it snaps to it and the two become
 * one; it stops against the front of something facing along the line. One step labelled
 * "Move …".
 */
export function slideRun(
  session: Session,
  entity: EntityId,
  along: number,
  line?: ConnectorRef,
  up?: number,
): ActionResult {
  const model = session.editor.model;
  const root = runRootOf(model, entity);
  const now = runPartAlong(model, entity);
  const nowUp = runPartUp(model, entity);
  const rootAt = root ? runPartAlong(model, root.root) : undefined;
  const rootUp = root ? runPartUp(model, root.root) : undefined;
  if (!root || now === undefined || rootAt === undefined) {
    return refuse(
      "not-in-a-run",
      `${nameOf(model, entity)} does not stand on a line`,
      entity,
    );
  }
  return actRun(
    session,
    holding((editor) => {
      const found = movingRun(editor.model, entity);
      if (!found)
        return refuse("not-in-a-run", "The run is not placed", entity);
      const target = line ?? root.line;
      const commands: Command[] = [];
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
      const settled = settle(
        editor,
        moving,
        target,
        rootAt + (along - now),
        guide,
      );
      if (!settled.ok) return settled;
      const parts = moving.parts.size;
      return {
        ok: true,
        commands: [...commands, ...settled.commands],
        label:
          parts === 1
            ? `Move ${nameOf(model, entity)}`
            : `Move the run of ${parts} with ${nameOf(model, entity)}`,
        entity,
      };
    }),
  );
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
    const failed = run(editor, commands);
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
 * The `row` behaviour's landing rules (see "One move for everything" in the spec): how a
 * part that lines up in rows lands, when moved alone. Its back's places on each line or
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

  landings(model, entity, _by, found) {
    const run = runConnectorsOf(model, entity);
    const type = model.entities.get(entity)?.components.instanceOf;
    if (!run || !type) return [...found];
    const mine = (
      l: Landing,
    ): l is Landing & {
      readonly target: ConnectorRef;
      readonly along: number;
    } =>
      l.part === entity &&
      l.connector === run.back &&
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
      const offsets = sideOffsets(model, type, line);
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
          carry: carried(
            (editor, commands) =>
              letGoOfAll(editor, commands, entity) ??
              holdOn(editor, commands, entity, host.line, host.along),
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
          const before = rest[best - 1];
          const first = rest[0] as Laid;
          out.push({
            ...near,
            ...(before
              ? {
                  connector: run.left,
                  target: { entity: before.id, connector: before.run.right },
                }
              : {
                  connector: run.right,
                  target: { entity: first.id, connector: first.run.left },
                }),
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
        rank: [1],
        carry: carried((editor, commands) => {
          let moving: Moving | undefined;
          if (runOf(editor.model, entity).length > 1) {
            const left = leaveRow(editor, commands, entity);
            if (left) return left;
            moving = single(editor.model, entity, line, up);
          } else if (root) {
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
        // On a surface, only a row about as high (decided with the owner 14 Dec 2026).
        if (
          rowUp !== undefined &&
          up !== undefined &&
          Math.abs(rowUp - up) > RUN_SNAP
        )
          continue;
        const seams = [...row.map((p) => p.left), last.right];
        const w = offsets.right - offsets.left;
        seams.forEach((seam, k) => {
          const before = row[k - 1];
          const ways =
            k === 0
              ? [first.left - w, first.left]
              : [first.left, first.left - w];
          ways.forEach((from, way) => {
            out.push({
              ...near,
              ...(before
                ? {
                    connector: run.left,
                    target: { entity: before.id, connector: before.run.right },
                  }
                : {
                    connector: run.right,
                    target: { entity: first.id, connector: first.run.left },
                  }),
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
    return out;
  },
};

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

/**
 * Deletes a part of a run, as one step. The parts on either side stay where they are: a
 * side that lost its hold on the line stands on it by its nearest part.
 */
export function removeRunPart(
  session: Session,
  entity: EntityId,
): ActionResult {
  const model = session.editor.model;
  if (!isRunPart(model, entity)) {
    return refuse(
      "not-a-run-part",
      `${nameOf(model, entity)} does not line up in runs`,
      entity,
    );
  }
  return actRun(session, (editor) => {
    const commands: Command[] = [];
    const failed =
      releaseHeld(editor, commands, entity) ??
      leaveRun(editor, commands, entity) ??
      deleteStandingOn(editor, commands, entity) ??
      apply(editor, commands, { type: "DeleteEntity", entity });
    if (failed) return failed;
    return {
      ok: true,
      commands,
      label: `Delete ${nameOf(model, entity)}`,
      entity,
    };
  });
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
    const derived = (model.modules ?? []).flatMap(
      (m) => m.connectors?.(model, id) ?? [],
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

/**
 * Places a new part of `type` against the nearest line it can stand on within `reach`
 * metres of `point` on the floor, square to where `point` is (see `placeInRun`). Refused
 * as `no-line-near` when there is none, such as with no wall drawn.
 */
export function placeInRunNear(
  session: Session,
  type: TypeRef,
  point: Vec3,
  reach: number,
  up?: number,
): ActionResult {
  const near = linesNear(session.editor.model, type, point)[0];
  if (!near || near.distance > reach) {
    return refuse(
      "no-line-near",
      `${session.editor.model.types.get(type)?.label ?? type} stands against a wall; there is none within ${reach} m`,
    );
  }
  return placeInRun(session, type, near.line, near.along, up);
}

/**
 * Where `entity`'s back would be along its line once moved by `by` in the world: the part
 * of the move along the line, the rest left out.
 */
export function runPartAlongAfter(
  model: Model,
  entity: EntityId,
  by: Vec3,
): number | undefined {
  const root = runRootOf(model, entity);
  const run = runConnectorsOf(model, entity);
  const at = run && connectorPosition(model, { entity, connector: run.back });
  if (!root || !at) return undefined;
  return alongOf(model, root.line, [
    at[0] + by[0],
    at[1] + by[1],
    at[2] + by[2],
  ]);
}

/** Deletes every part of `entity`'s run, as one step. */
export function removeRun(session: Session, entity: EntityId): ActionResult {
  const model = session.editor.model;
  const parts = runOf(model, entity);
  if (parts.length === 0) {
    return refuse(
      "not-a-run-part",
      `${nameOf(model, entity)} does not line up in runs`,
      entity,
    );
  }
  return actRun(session, (editor) => {
    const commands: Command[] = [];
    // What the parts hold, such as a hood over a stove, stays on the wall.
    for (const part of parts) {
      const failed = releaseHeld(editor, commands, part);
      if (failed) return failed;
    }
    for (const part of parts) {
      const failed =
        deleteStandingOn(editor, commands, part) ??
        apply(editor, commands, {
          type: "DeleteEntity",
          entity: part,
        });
      if (failed) return failed;
    }
    return {
      ok: true,
      commands,
      label:
        parts.length === 1
          ? `Delete ${nameOf(model, entity)}`
          : `Delete the run of ${parts.length} with ${nameOf(model, entity)}`,
      entity,
    };
  });
}

/**
 * Moves `entity`, a part held on another part's line such as a hood over a stove, by `by`
 * in the world (decided with the owner 14 Dec 2026). Taken no further than `RUN_SNAP`
 * from its line across the floor, it stays held, going up or down the line by the part of
 * `by` along it, kept within the line's ends (`in-place` where that changes nothing).
 * Taken further, it comes off: onto another free line that could hold it within
 * `RUN_SNAP`, or else onto the surface its back mates with within `reach`, such as the
 * wall, as a part placed there would (`no-line-near` with none). One step labelled
 * "Move …".
 */
export function moveHeld(
  session: Session,
  entity: EntityId,
  by: Vec3,
  reach: number,
): ActionResult {
  const model = session.editor.model;
  const hosting = hostOf(model, entity);
  const type = model.entities.get(entity)?.components.instanceOf;
  const run = runConnectorsOf(model, entity);
  const held =
    hosting &&
    connectorPositionFrame(model, entity, hosting.connector.connector);
  const back = run && connectorPosition(model, { entity, connector: run.back });
  if (!hosting || !type || !run || !held || !back) {
    return refuse(
      "not-held",
      `${nameOf(model, entity)} is not held on another part`,
      entity,
    );
  }
  const label = `Move ${nameOf(model, entity)}`;
  const moved = (p: Vec3): Vec3 => [p[0] + by[0], p[1] + by[1], p[2] + by[2]];
  const target = { position: moved(held.position), yaw: held.yaw };
  const near = hostsNear(model, type, target, new Set([entity]), entity);
  const own = near.find((h) => sameRef(h.line, hosting.line));
  const other = near.find(
    (h) => !sameRef(h.line, hosting.line) && h.distance <= RUN_SNAP,
  );
  if (own && own.distance <= RUN_SNAP) {
    if (Math.abs(own.along - hosting.along) < 1e-9) {
      const aside = Math.hypot(by[0], by[2]) > 0 && by[1] === 0;
      return refuse(
        "in-place",
        aside
          ? `${nameOf(model, entity)} stays over ${nameOf(model, hosting.host)}; it comes off only when taken more than ${RUN_SNAP * 100} cm aside`
          : `${nameOf(model, entity)} is as ${by[1] > 0 ? "high" : "low"} as it goes over ${nameOf(model, hosting.host)}`,
        entity,
      );
    }
  }
  const to = moved(back);
  const wall = linesNear(model, type, to).find(
    (l) => l.up !== undefined && l.distance <= reach,
  );
  const up = wall ? nearestUp(model, wall.line, to) : undefined;
  // Judged where it would stop on the wall too, as a part placed there would be.
  const onWall =
    wall && up !== undefined
      ? hostFor(model, entity, wall.line, wall.along, up, new Set([entity]))
      : undefined;
  const stay = own && own.distance <= RUN_SNAP ? own : (other ?? onWall);
  if (stay) {
    return actRun(session, (editor) => {
      const commands: Command[] = [];
      const failed =
        apply(editor, commands, {
          type: "Disconnect",
          from: hosting.connector,
          to: hosting.line,
        }) ?? hang(editor, commands, entity, stay.line, stay.along);
      if (failed) return failed;
      return { ok: true, commands, label, entity };
    });
  }
  if (!wall || up === undefined) {
    return refuse(
      "no-line-near",
      `${model.types.get(type)?.label ?? type} hangs on a wall; there is none within ${reach} m`,
      entity,
    );
  }
  return actRun(session, (editor) => {
    const commands: Command[] = [];
    const released =
      releaseOn(editor, commands, entity, hosting) ??
      apply(editor, commands, { type: "ClearTransform", entity });
    if (released) return released;
    const moving = single(editor.model, entity, wall.line, up);
    if (!moving) return refuse("no-line", "The wall is not placed", entity);
    const settled = settle(editor, moving, wall.line, wall.along);
    if (!settled.ok) return settled;
    return {
      ok: true,
      commands: [...commands, ...settled.commands],
      label,
      entity,
    };
  });
}

/** Where a part of a run is to go: the line it is to stand on and where along it. */
export interface RunTarget {
  readonly line: ConnectorRef;
  readonly along: number;
  /** On a surface, how far up it the back is to go; undefined on a line. */
  readonly up?: number;
}

/**
 * Where moving `entity` by `by` in the world takes it: along its own line, or onto
 * another line it can stand on within `reach` metres, such as the junction of the wall
 * round a corner, once the part's middle, moved by `by`, is nearer that line than its own
 * (see `landingsOf`), with its middle square to where the move asks for it.
 */
export function runMoveTarget(
  model: Model,
  entity: EntityId,
  by: Vec3,
  reach: number,
): RunTarget | undefined {
  const root = runRootOf(model, entity);
  const type = model.entities.get(entity)?.components.instanceOf;
  const at = placement(model, entity);
  if (!root || !type || !at) return undefined;
  // Which line or surface: the nearest where its back would mate, as for anything moved
  // (see `landingsOf`); how far along its own is worked out for the run below.
  const run0 = runConnectorsOf(model, entity);
  const lines = run0
    ? landingsOf(model, entity, by, { connectors: [run0.back] })
        .flatMap((l) =>
          l.target === undefined ? [] : [{ ...l, target: l.target }],
        )
        .filter((l) => l.along !== undefined)
        .map((l) => ({
          line: l.target,
          along: l.along as number,
          distance: l.distance,
        }))
    : [];
  const own = lines.find((l) => sameRef(l.line, root.line));
  const nearest = lines[0];
  // On a surface the part keeps its height, raised or lowered by the move.
  const run = runConnectorsOf(model, entity);
  const back = run && connectorPosition(model, { entity, connector: run.back });
  const raised: Vec3 | undefined = back && [
    back[0] + by[0],
    back[1] + by[1],
    back[2] + by[2],
  ];
  const upOn = (line: ConnectorRef) =>
    raised && isSurface(model, line)
      ? nearestUp(model, line, raised)
      : undefined;
  if (
    nearest &&
    !sameRef(nearest.line, root.line) &&
    nearest.distance <= reach &&
    (own === undefined || nearest.distance < own.distance)
  ) {
    return {
      line: nearest.line,
      along: nearest.along,
      ...upField(upOn(nearest.line)),
    };
  }
  const along = runPartAlongAfter(model, entity, by);
  return along === undefined
    ? undefined
    : { line: root.line, along, ...upField(upOn(root.line)) };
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
  const planned = runsWithinLines(editor.model);
  if (!planned.ok) return planned;
  const commands: Command[] = [];
  for (const slide of together(planned.slides)) {
    const failed = apply(editor, commands, slide);
    if (failed) return failed;
  }
  return { ok: true, commands };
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

/** Where a type's run connectors are in its own axes, and its width between its sides. */
function runShape(model: Model, type: TypeRef) {
  const t = model.types.get(type);
  const run = t && typeRowOf(t);
  const find = (name: string | undefined) =>
    t?.connectors?.find((c) => c.name === name)?.frame.position;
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
  const run = first === undefined ? undefined : runConnectorsOf(model, first);
  const type =
    first === undefined
      ? undefined
      : model.entities.get(first)?.components.instanceOf;
  const shape = type ? runShape(model, type) : undefined;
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
    const r = runConnectorsOf(model, id);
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
  const type =
    first === undefined
      ? undefined
      : model.entities.get(first)?.components.instanceOf;
  const shape = type ? runShape(model, type) : undefined;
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
    const run = runConnectorsOf(model, id);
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
    const ra = runConnectorsOf(model, a);
    const rb = runConnectorsOf(model, b);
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
 * the row moves there, its part holding it standing on the floor again, and `self`, taken
 * off the floor, is mated in at its seam, which the row behaviour opens, or at its front.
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
    const holder = row.parts.find((p) => holdOf(editor.model, p.id))?.id;
    const at =
      holder === undefined ? undefined : placement(editor.model, holder);
    if (holder === undefined || !at)
      return refuse("not-in-a-run", "The row is not placed", member);
    const moved = standFreeOn(editor, commands, holder, {
      position: add(at.position, by),
      yaw: at.yaw,
    });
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
  const own = runConnectorsOf(editor.model, self);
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
  const widths = ids.map((id) => {
    const type = model.entities.get(id)?.components.instanceOf;
    return (type ? runShape(model, type)?.width : undefined) ?? 0;
  });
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
    model,
    ids.map((p) => model.entities.get(p)?.components.instanceOf),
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
  const firstType = model.entities.get(order[0] as EntityId)?.components
    .instanceOf;
  const shape = firstType ? runShape(model, firstType) : undefined;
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
      const own = type ? runShape(model, type) : undefined;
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
 * Places a new part of `type`, which lines up in runs, on the floor with its origin at
 * `position`, facing `yaw`: it joins a row it is dropped into or next to (see
 * `settleFree`). For a model with no line it could stand on. One step labelled "Add …".
 */
export function placeFree(
  session: Session,
  type: TypeRef,
  position: Vec3,
  yaw = 0,
): ActionResult {
  const model = session.editor.model;
  const shape = runShape(model, type);
  if (!shape) {
    return refuse(
      model.types.has(type) ? "not-a-run-part" : "unknown-type",
      model.types.has(type)
        ? `${type} does not line up in runs`
        : `Type ${type} is not installed`,
    );
  }
  if (needsALine(model, type)) {
    return refuse(
      "needs-a-line",
      `${model.types.get(type)?.label ?? type} cannot stand on the floor: it hangs on a line or surface, and there is none`,
    );
  }
  return actRun(
    session,
    holding((editor, make) => {
      const part = make.part(type);
      const created = editor.dispatch(part);
      if (!created.ok) return created;
      const commands: Command[] = [part];
      const left = add(position, rotateY(shape.left, yaw));
      const failed = settleFree(
        editor,
        commands,
        [part.id],
        new Set([part.id]),
        left,
        yaw,
      );
      if (failed) return failed;
      return {
        ok: true,
        commands,
        label: `Add ${part.label ?? part.id}`,
        entity: part.id,
        created: [part.id],
      };
    }),
  );
}

/**
 * Moves `entity`, a part of a run on the floor, by `by` in the world: with `whole`, its
 * whole row; alone, to another place in its row when it stays within its reach of the
 * row's line (`reachOf`, as for joining a row) and `RUN_SNAP` of the rest along the row
 * (`in-place` where its place does not change), or out of it, the row
 * closing up behind it and keeping its first part where it is. Where it lands it joins a
 * row as `settleFree` says. Given `onto`, a line within reach such as a wall drawn since,
 * it stands on that line instead, as a run placed there would. One step labelled "Move …".
 */
export function moveFree(
  session: Session,
  entity: EntityId,
  by: Vec3,
  whole = false,
  onto?: { line: ConnectorRef; along: number },
): ActionResult {
  const model = session.editor.model;
  const row = freeRowOf(model, entity);
  if (!row) {
    return refuse(
      "not-in-a-run",
      `${nameOf(model, entity)} does not stand free on the floor`,
      entity,
    );
  }
  const ids = row.parts.map((p) => p.id);
  const alone = !whole && ids.length > 1;
  const order = alone ? [entity] : ids;
  const self = row.parts.find((p) => p.id === entity) as Laid;
  const label =
    alone || ids.length === 1
      ? `Move ${nameOf(model, entity)}`
      : `Move the run of ${ids.length} with ${nameOf(model, entity)}`;
  return actRun(
    session,
    holding((editor) => {
      const commands: Command[] = [];
      const moving = new Set(order);
      if (alone) {
        const rest = row.parts.filter((p) => p.id !== entity);
        const { total: width } = widthsOf(model, [entity]);
        const restLeft = (rest[0] as Laid).left;
        const restWidth = widthsOf(
          model,
          rest.map((p) => p.id),
        ).total;
        const middle = (self.left + self.right) / 2 + dot(by, row.axis);
        const off = across(by, row.axis);
        const inRow =
          !onto &&
          off <= reachOf(model, [entity]) + 1e-9 &&
          middle >= restLeft - RUN_SNAP - width / 2 &&
          middle <= restLeft + restWidth + RUN_SNAP + width / 2;
        if (inRow) {
          // To the place among the rest whose middles it has passed; the row stays put.
          let at = restLeft;
          let k = 0;
          for (const p of rest) {
            const w = p.right - p.left;
            if (at + w / 2 < middle) k++;
            at += w;
          }
          const now = ids.indexOf(entity);
          if (k === now) {
            return refuse(
              "in-place",
              `${nameOf(model, entity)} is already in that place in its row`,
              entity,
            );
          }
          // It leaves the row, which closes up, and goes in again at its new place.
          const failed =
            leaveRow(editor, commands, entity) ??
            placeInFree(
              editor,
              commands,
              entity,
              (rest[0] as Laid).id,
              k,
              row.origin,
            );
          if (failed) return failed;
          return { ok: true, commands, label, entity };
        }
        // Out of the row: the rest closes up, keeping its first part where it is.
        const failed = leaveRow(editor, commands, entity);
        if (failed) return failed;
      }
      if (onto) {
        // `onto.along` is where the dragged part's back goes; the first part's is found from it.
        const offset = alone ? 0 : self.back - (row.parts[0] as Laid).back;
        const failed = ontoLineFromFloor(editor, commands, order, onto, offset);
        if (failed) return failed;
        return { ok: true, commands, label, entity };
      }
      const firstLeft = add(
        add(row.origin, scale(row.axis, alone ? self.left : 0)),
        by,
      );
      const failed = settleFree(
        editor,
        commands,
        order,
        moving,
        firstLeft,
        row.yaw,
      );
      if (failed) return failed;
      return { ok: true, commands, label, entity };
    }),
  );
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
  onto: { line: ConnectorRef; along: number },
  offset: number,
): Refusal | undefined {
  const model = editor.model;
  const first = order[0] as EntityId;
  const last = order.at(-1) as EntityId;
  const type = model.entities.get(first)?.components.instanceOf;
  const offsets = type ? sideOffsets(model, type, onto.line) : undefined;
  const runFirst = runConnectorsOf(model, first);
  const runLast = runConnectorsOf(model, last);
  if (!type || !offsets || !runFirst || !runLast)
    return refuse("no-line", "The line is not placed");
  // It stops standing on its own; the line holds it once settled.
  const off = offGroundOn(editor, commands, first);
  if (off) return off;
  if (editor.model.entities.get(first)?.components.transform !== undefined) {
    const failed = apply(editor, commands, {
      type: "ClearTransform",
      entity: first,
    });
    if (failed) return failed;
  }
  const { total } = widthsOf(model, order);
  // Which way the row runs along the line: left to right with it, or against it.
  const sign = Math.sign(offsets.right - offsets.left) || 1;
  const settled = settle(
    editor,
    {
      parts: new Set(order),
      root: first,
      back: { entity: first, connector: runFirst.back },
      left: { entity: first, connector: runFirst.left },
      right: { entity: last, connector: runLast.right },
      offsetLeft: offsets.left,
      offsetRight: offsets.left + sign * total,
      onLine: false,
      depth: depthOf(
        model,
        order.map((p) => model.entities.get(p)?.components.instanceOf),
      ),
    },
    onto.line,
    onto.along - sign * offset,
  );
  if (!settled.ok) return settled;
  commands.push(...settled.commands);
  return undefined;
}

/**
 * Turns `entity`'s row on the floor by `by` radians about its middle (anticlockwise seen
 * from above): with `whole` or when it is alone in its row. A part in a row of several is
 * turned with its whole row (`turn-the-row` otherwise). One step labelled "Turn …".
 */
export function turnFree(
  session: Session,
  entity: EntityId,
  by: number,
  whole = false,
): ActionResult {
  const model = session.editor.model;
  const row = freeRowOf(model, entity);
  if (!row) {
    return refuse(
      "not-in-a-run",
      `${nameOf(model, entity)} does not stand free on the floor`,
      entity,
    );
  }
  const ids = row.parts.map((p) => p.id);
  if (!whole && ids.length > 1) {
    return refuse(
      "turn-the-row",
      `${nameOf(model, entity)} stands in a row of ${ids.length}: select the whole row to turn it`,
      entity,
    );
  }
  return actRun(
    session,
    holding((editor) => {
      const { total } = widthsOf(model, ids);
      const middle = add(row.origin, scale(row.axis, total / 2));
      const axis = rotateY(row.axis, by);
      const commands: Command[] = [];
      const failed = rebuildFree(
        editor,
        commands,
        ids,
        new Set(ids),
        sub(middle, scale(axis, total / 2)),
        row.yaw + by,
      );
      if (failed) return failed;
      return {
        ok: true,
        commands,
        label:
          ids.length === 1
            ? `Turn ${nameOf(model, entity)}`
            : `Turn the run of ${ids.length} with ${nameOf(model, entity)}`,
        entity,
      };
    }),
  );
}

/**
 * Deletes `entity` from its row on the floor, keeping the parts on either side where they
 * are: those after it stand on their own as a row of their own. One step.
 */
export function removeFreeRunPart(
  session: Session,
  entity: EntityId,
): ActionResult {
  const model = session.editor.model;
  const row = freeRowOf(model, entity);
  if (!row) {
    return refuse(
      "not-in-a-run",
      `${nameOf(model, entity)} does not stand free on the floor`,
      entity,
    );
  }
  return actRun(session, (editor) => {
    const commands: Command[] = [];
    const released = releaseHeld(editor, commands, entity);
    if (released) return released;
    const failed =
      leaveRow(editor, commands, entity) ??
      deleteStandingOn(editor, commands, entity) ??
      apply(editor, commands, {
        type: "DeleteEntity",
        entity,
      });
    if (failed) return failed;
    return {
      ok: true,
      commands,
      label: `Delete ${nameOf(model, entity)}`,
      entity,
    };
  });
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

/** A place on a surface, such as a wall, that a pointer aims at. */
export interface SurfaceAim {
  readonly line: ConnectorRef;
  readonly along: number;
  /** How far up the surface the part's back connector goes. */
  readonly up: number;
  /** Metres from the ray's origin to where it meets the surface. */
  readonly distance: number;
}

/**
 * The surface, such as a wall, that a part of `type` can hang on by its back and that a
 * ray from `origin` along `direction` meets first from its front, within its ends: where
 * a pointer aims at a wall. `along` is where the ray meets it, and `up` puts the part's
 * middle there, so a part placed there is drawn round the pointer. Undefined when the ray
 * meets no such surface.
 */
export function surfaceAimedAt(
  model: Model,
  type: TypeRef,
  origin: Vec3,
  direction: Vec3,
): SurfaceAim | undefined {
  const height = heightOf(model, [type]);
  let best: SurfaceAim | undefined;
  for (const near of linesNear(model, type, origin)) {
    if (near.up === undefined) continue;
    const def = connectorDefinition(model, near.line);
    const hit = surfaceHit(model, near.line, origin, direction);
    if (!def?.surface || !hit?.fromFront) continue;
    const [lo, hi] = def.surface.ends ?? [-Infinity, Infinity];
    const [low, high] = def.surface.upEnds ?? [-Infinity, Infinity];
    if (hit.along < lo || hit.along > hi || hit.up < low || hit.up > high) {
      continue;
    }
    if (best && best.distance <= hit.distance) continue;
    const middle = height ? (height[0] + height[1]) / 2 : 0;
    const rise = upwards(def) || 1;
    best = {
      line: near.line,
      along: hit.along,
      up: Math.max(low, Math.min(high, hit.up - middle / rise)),
      distance: hit.distance,
    };
  }
  return best;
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
  const run = rowOf(before, type);
  if (!run) {
    return refuse(
      "not-a-run-part",
      `${before.types.get(type)?.label ?? type} does not line up in runs`,
      entity,
    );
  }
  const part = make.part(type);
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
    const offsets = sideOffsets(m, type, root.line);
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
    const lay = (from: number) => (trial: Editor, out: Command[]) =>
      leaveRun(trial, out, entity) ??
      apply(trial, out, { type: "DeleteEntity", entity }) ??
      apply(trial, out, part) ??
      placeIn(trial, out, fresh, other, at, root.line, from, rowUp) ??
      pastLineEnd(trial.model, part.id);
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
    const shape = runShape(editor.model, type);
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
