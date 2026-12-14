// Runs along a line (see "Runs along a line" in the spec): parts whose type has `run`
// connectors, such as kitchen sections, stand side by side along a line such as a room's
// wall–floor junction. One part of a run, its root, is mated with the line; each other
// part hangs on its neighbour by its side, so sliding the root moves the whole run along
// the line. A part placed or dropped near the free end of a run snaps to it and joins it.
// Names no domain: what a run is follows from the catalog's `run` connectors.

import {
  type Command,
  type ConnectorRef,
  connectorDefinition,
  type Editor,
  type EntityId,
  lineSpan,
  type Model,
  type RunConnectors,
  type TypeRef,
  type Vec3,
  type Violation,
} from "@space-model/core";
import type { Commands } from "./assembly.js";
import { connectorPosition, placement } from "./connectors.js";
import { lineMatesOf, nearestAlong } from "./lines.js";
import type { ActionResult, Session } from "./session.js";
import { act } from "./session.js";

/**
 * Metres within which a part dropped near the free end of a run snaps to it. A part
 * dropped overlapping the end, by up to half its width, snaps to it as well.
 */
export const RUN_SNAP = 0.3;

/** Where `line` starts and ends along it, or undefined for a line without end. */
function spanOf(model: Model, line: ConnectorRef) {
  const def = connectorDefinition(model, line);
  return def?.line ? lineSpan(def.line) : undefined;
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
  return type ? model.types.get(type)?.run : undefined;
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

/** A run's root: the part mated with the line, and the line. */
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
 * How far along the line a part of `type` would have its left and right connectors,
 * relative to its back connector, standing on `line` (its back on the line, upright).
 */
function sideOffsets(
  model: Model,
  type: TypeRef,
  line: ConnectorRef,
): { left: number; right: number } | undefined {
  const t = model.types.get(type);
  const run = t?.run;
  const lineDef = connectorDefinition(model, line);
  const lineAt = placement(model, line.entity);
  if (!t || !run || !lineDef?.line || !lineAt) return undefined;
  const find = (name: string) => t.connectors?.find((c) => c.name === name);
  const back = find(run.back);
  const left = find(run.left);
  const right = find(run.right);
  if (!back || !left || !right) return undefined;
  // The part takes the line frame's yaw at its back connector (see "Linear connectors").
  const yaw = lineAt.yaw + (lineDef.frame.yaw ?? 0) - (back.frame.yaw ?? 0);
  const d = rotateY(lineDef.line.direction, lineAt.yaw);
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
  return { left: offset(left), right: offset(right) };
}

/** A free end of a run on a line: the end part, its free side and where it is along. */
interface FreeEnd {
  readonly ref: ConnectorRef;
  readonly side: Side;
  readonly along: number;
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
      if (along !== undefined) out.push({ ref, side, along, root: root.root });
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
    const back = t?.connectors?.find((c) => c.name === t.run?.back);
    if (!t?.envelope || !back) continue;
    const min = t.envelope.min?.[2] ?? 0;
    near = Math.min(near, min - back.frame.position[2]);
    far = Math.max(far, min + t.envelope.size[2] - back.frame.position[2]);
  }
  return Number.isFinite(near) ? ([near, far] as const) : ([0, 0] as const);
}

/** Within this much, boxes that only touch do not count as in each other's way. */
const TOUCH = 1e-6;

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
  const lineAt = placement(model, line.entity);
  const start = pointAlong(model, line, 0);
  if (!def?.line || !lineAt || !start) return along;
  const d = rotateY(def.line.direction, lineAt.yaw);
  const flat = Math.hypot(d[0], d[2]);
  if (!(flat > 0)) return along;
  const ux = d[0] / flat;
  const uz = d[2] / flat;
  const facing = lineAt.yaw + (def.frame.yaw ?? 0);
  const nx = Math.sin(facing);
  const nz = Math.cos(facing);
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
    const [x0, , z0] = envelope.min ?? [0, 0, 0];
    const [sx, , sz] = envelope.size;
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

/**
 * Puts the run `moving` on `line` with its root's back `along` metres from the line's
 * start, snapping to the free end of another run within `RUN_SNAP`: then it hangs on that
 * run by its side instead of standing on the line itself. If its other end then comes
 * within `RUN_SNAP` of a further run, that run joins too and the three are one.
 */
function settle(
  editor: Editor,
  moving: Moving,
  line: ConnectorRef,
  along: number,
): Commands {
  const settled = settleOn(editor, moving, line, along);
  if (!settled.ok) return settled;
  return pastLineEnd(editor.model, moving.root) ?? settled;
}

function settleOn(
  editor: Editor,
  moving: Moving,
  line: ConnectorRef,
  along: number,
): Commands {
  const model = editor.model;
  if (moving.parts.size === 1) {
    const inserted = insertInto(editor, moving, line, along);
    if (inserted) return inserted;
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
    const fits =
      overlap <= 0 ? -overlap <= RUN_SNAP : overlap <= (rightAt - leftAt) / 2;
    if (fits && mates(model, own, end.ref)) {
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
        ? { type: "Slide", from: moving.back, to: line, along }
        : { type: "Connect", from: moving.back, to: line, along },
    );
    return done ?? { ok: true, commands };
  }
  // The other side, if a run is there too once snapped to the first.
  const second = snaps.find(
    (s) =>
      s.end.side !== first.end.side &&
      s.end.root !== first.end.root &&
      Math.abs(s.shift - first.shift) <= RUN_SNAP,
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
    const order = [...parts.slice(0, k), self, ...parts.slice(k)];
    // The parts on one side of it yield by its width: those after it, or, where they
    // have no room, those before it (the owner's direction, 14 Dec 2026). At an end of
    // the run the rest stays put if it can.
    const width = self.right - self.left;
    const after = first.left;
    const before = first.left - width;
    const ways = k === 0 ? [before, after] : [after, before];
    let refused: Commands | undefined;
    for (const from of ways) {
      const all: Command[] = [
        ...(moving.onLine
          ? [{ type: "Disconnect", from: moving.back, to: line } as const]
          : []),
        ...unchain(parts, root),
        ...chain(order, line, from),
      ];
      const trial = editor.fork();
      const tried: Command[] = [];
      let failed: Commands | undefined;
      for (const command of all) {
        failed = apply(trial, tried, command);
        if (failed) break;
      }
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
  return {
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
  return {
    ...moving,
    onLine: false,
    ...(offsets
      ? { offsetLeft: offsets.left, offsetRight: offsets.right }
      : {}),
  };
}

/**
 * Places a new part of `type`, which lines up in runs, with its back `along` metres from
 * the start of `line`, such as a room's wall–floor junction. Near the free end of a run
 * on the line it snaps to it and joins it. One step labelled "Add …".
 */
export function placeInRun(
  session: Session,
  type: TypeRef,
  line: ConnectorRef,
  along: number,
): ActionResult {
  const model = session.editor.model;
  const run = model.types.get(type)?.run;
  if (!run) {
    return refuse(
      model.types.has(type) ? "not-a-run-part" : "unknown-type",
      model.types.has(type)
        ? `${type} does not line up in runs`
        : `Type ${type} is not installed`,
    );
  }
  if (!connectorDefinition(model, line)?.line) {
    return refuse(
      "not-a-line",
      `${line.entity}/${line.connector} is not a line`,
    );
  }
  return act(session, (editor, make) => {
    const offsets = sideOffsets(editor.model, type, line);
    if (!offsets) return refuse("no-line", "The line is not placed");
    const part = make.part(type);
    const created = editor.dispatch(part);
    if (!created.ok) return created;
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
      },
      line,
      along,
    );
    if (!settled.ok) return settled;
    return {
      ok: true,
      commands: [part, ...settled.commands],
      label: `Add ${part.label ?? part.id}`,
      entity: part.id,
      created: [part.id],
    };
  });
}

/**
 * Slides the whole run of `entity` along its line so that `entity`'s back is `along`
 * metres from the line's start; given another `line`, such as the junction of the wall
 * round a corner, the run turns to stand on that one instead. Near the free end of another
 * run it snaps to it and the two become one; it stops against the front of something
 * facing along the line. One step labelled "Move …".
 */
export function slideRun(
  session: Session,
  entity: EntityId,
  along: number,
  line?: ConnectorRef,
): ActionResult {
  const model = session.editor.model;
  const root = runRootOf(model, entity);
  const now = runPartAlong(model, entity);
  const rootAt = root ? runPartAlong(model, root.root) : undefined;
  if (!root || now === undefined || rootAt === undefined) {
    return refuse(
      "not-in-a-run",
      `${nameOf(model, entity)} does not stand on a line`,
      entity,
    );
  }
  return act(session, (editor) => {
    const found = movingRun(editor.model, entity);
    if (!found) return refuse("not-in-a-run", "The run is not placed", entity);
    const target = line ?? root.line;
    const commands: Command[] = [];
    const moving = ontoLine(editor, commands, found, root.line, target);
    if ("ok" in moving) return moving;
    const settled = settle(editor, moving, target, rootAt + (along - now));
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
  });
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

/** The commands that let go of every mate holding the run `parts` together and on `line`. */
function unchain(parts: readonly Laid[], root: RunRoot): Command[] {
  const out: Command[] = [];
  const rootRun = parts.find((p) => p.id === root.root)?.run;
  if (rootRun) {
    out.push({
      type: "Disconnect",
      from: { entity: root.root, connector: rootRun.back },
      to: root.line,
    });
  }
  for (let i = 1; i < parts.length; i++) {
    const a = parts[i - 1] as Laid;
    const b = parts[i] as Laid;
    out.push({
      type: "Disconnect",
      from: { entity: b.id, connector: b.run.left },
      to: { entity: a.id, connector: a.run.right },
    });
  }
  return out;
}

/**
 * The commands that stand `parts` side by side on `line` in this order, the first with
 * its left side `from` metres from the line's start and the rest hanging on it.
 */
function chain(
  parts: readonly Laid[],
  line: ConnectorRef,
  from: number,
): Command[] {
  const first = parts[0];
  if (!first) return [];
  const out: Command[] = [
    {
      type: "Connect",
      from: { entity: first.id, connector: first.run.back },
      to: line,
      along: from + (first.back - first.left),
    },
  ];
  for (let i = 1; i < parts.length; i++) {
    const a = parts[i - 1] as Laid;
    const b = parts[i] as Laid;
    out.push({
      type: "Connect",
      from: { entity: b.id, connector: b.run.left },
      to: { entity: a.id, connector: a.run.right },
    });
  }
  return out;
}

/**
 * Moves `entity` alone, so that its back is `along` metres from the start of its line,
 * or, given another `line`, of that one. Any part of a run can move, the middle ones too
 * (decided with the owner 14 Dec 2026):
 * - **Within its row** (on its own line, no further than `RUN_SNAP` from the rest of the
 *   row): it swaps with a neighbour once its back passes the neighbour's, the others
 *   shifting to make room; the row keeps its place. Where its place does not change it is refused as `in-place`.
 * - **Out of its row** (further away, or onto another line): the rest of the row closes
 *   up behind it, keeping its first part where it is, and the part stands where it is
 *   taken, snapping to the free end of a run near it and stopping against the front of
 *   something facing along the line.
 * A part alone simply moves. One step labelled "Move …".
 */
export function slideRunPart(
  session: Session,
  entity: EntityId,
  along: number,
  line?: ConnectorRef,
): ActionResult {
  const model = session.editor.model;
  const root = runRootOf(model, entity);
  if (!root) {
    return refuse(
      "not-in-a-run",
      `${nameOf(model, entity)} does not stand on a line`,
      entity,
    );
  }
  const target = line ?? root.line;
  const label = `Move ${nameOf(model, entity)}`;
  const parts = laidOut(model, entity, root.line);
  const self = parts?.find((p) => p.id === entity);
  if (!parts || !self) {
    return refuse("not-in-a-run", "The run is not placed", entity);
  }
  const rest = parts.filter((p) => p.id !== entity);
  const width = (p: Laid) => p.right - p.left;
  const restFrom = rest[0]?.left ?? 0;
  const restTo = restFrom + rest.reduce((sum, p) => sum + width(p), 0);
  const from = along + (self.left - self.back);
  const to = along + (self.right - self.back);
  const inRow =
    rest.length > 0 &&
    sameRef(target, root.line) &&
    to > restFrom - RUN_SNAP &&
    from < restTo + RUN_SNAP;
  if (inRow) {
    // Its place in the row: after every other part whose back it has passed. The row
    // keeps its first part's left side.
    const rowFrom = parts[0]?.left ?? 0;
    const best = rest.filter((p) => p.back < along).length;
    if (best === parts.indexOf(self)) {
      return refuse(
        "in-place",
        `${nameOf(model, entity)} keeps its place in its row`,
        entity,
      );
    }
    const order = [...rest.slice(0, best), self, ...rest.slice(best)];
    return act(session, (editor) => {
      const commands: Command[] = [];
      for (const command of [
        ...unchain(parts, root),
        ...chain(order, root.line, rowFrom),
      ]) {
        const failed = apply(editor, commands, command);
        if (failed) return failed;
      }
      const past = pastLineEnd(editor.model, entity);
      if (past) return past;
      return { ok: true, commands, label, entity };
    });
  }
  return act(session, (editor) => {
    const commands: Command[] = [];
    if (rest.length > 0) {
      // Out of the row: the rest closes up behind it, its first part staying put.
      for (const command of [
        ...unchain(parts, root),
        ...chain(rest, root.line, restFrom),
      ]) {
        const failed = apply(editor, commands, command);
        if (failed) return failed;
      }
      const type = editor.model.entities.get(entity)?.components.instanceOf;
      const offsets = type
        ? sideOffsets(editor.model, type, target)
        : undefined;
      if (!type || !offsets) {
        return refuse("no-line", "The line is not placed", entity);
      }
      const settled = settle(
        editor,
        {
          parts: new Set([entity]),
          root: entity,
          back: { entity, connector: self.run.back },
          left: { entity, connector: self.run.left },
          right: { entity, connector: self.run.right },
          offsetLeft: offsets.left,
          offsetRight: offsets.right,
          onLine: false,
          depth: depthOf(editor.model, [type]),
        },
        target,
        along,
      );
      if (!settled.ok) return settled;
      return {
        ok: true,
        commands: [...commands, ...settled.commands],
        label,
        entity,
      };
    }
    const found = movingRun(editor.model, entity);
    if (!found) return refuse("not-in-a-run", "The part is not placed", entity);
    const moving = ontoLine(editor, commands, found, root.line, target);
    if ("ok" in moving) return moving;
    const settled = settle(editor, moving, target, along);
    if (!settled.ok) return settled;
    return {
      ok: true,
      commands: [...commands, ...settled.commands],
      label,
      entity,
    };
  });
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
  const root = runRootOf(model, entity);
  if (!isRunPart(model, entity)) {
    return refuse(
      "not-a-run-part",
      `${nameOf(model, entity)} does not line up in runs`,
      entity,
    );
  }
  return act(session, (editor) => {
    const m = editor.model;
    const commands: Command[] = [];
    const steps: Command[] = [];
    if (root) {
      for (const side of ["left", "right"] as const) {
        const neighbour = neighbourOf(m, entity, side);
        if (neighbour === undefined) continue;
        // The side keeps its hold unless the root was the deleted part or beyond it.
        const beyond = runOf(m, entity);
        const index = beyond.indexOf(entity);
        const sideParts =
          side === "left" ? beyond.slice(0, index) : beyond.slice(index + 1);
        if (sideParts.includes(root.root)) continue;
        const theirs = runConnectorsOf(m, neighbour);
        if (!theirs) continue;
        const back = { entity: neighbour, connector: theirs.back };
        const at = connectorAlong(m, root.line, back);
        if (at === undefined) continue;
        steps.push({
          type: "Disconnect",
          from: { entity, connector: runConnectorsOf(m, entity)?.[side] ?? "" },
          to: {
            entity: neighbour,
            connector: side === "left" ? theirs.right : theirs.left,
          },
        });
        steps.push({ type: "Connect", from: back, to: root.line, along: at });
      }
    }
    steps.push({ type: "DeleteEntity", entity });
    for (const command of steps) {
      const failed = apply(editor, commands, command);
      if (failed) return failed;
    }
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
  const back = t?.run && t.connectors?.find((c) => c.name === t.run?.back);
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
      if (!def.line || !fits(def.kind)) continue;
      const line = { entity: id, connector: def.name };
      const along = alongOf(model, line, point);
      if (along === undefined) continue;
      const on = pointAlong(model, line, along);
      if (!on) continue;
      out.push({
        line,
        along,
        distance: Math.hypot(point[0] - on[0], point[2] - on[2]),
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
  const at = placement(model, line.entity);
  if (!def?.line || !at) return undefined;
  const start = rotateY(def.frame.position, at.yaw);
  const d = rotateY(def.line.direction, at.yaw);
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
): ActionResult {
  const near = linesNear(session.editor.model, type, point)[0];
  if (!near || near.distance > reach) {
    return refuse(
      "no-line-near",
      `${session.editor.model.types.get(type)?.label ?? type} stands against a wall; there is none within ${reach} m`,
    );
  }
  return placeInRun(session, type, near.line, near.along);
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
  return act(session, (editor) => {
    const commands: Command[] = [];
    for (const part of parts) {
      const failed = apply(editor, commands, {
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

/** Where a part of a run is to go: the line it is to stand on and where along it. */
export interface RunTarget {
  readonly line: ConnectorRef;
  readonly along: number;
}

/**
 * Where moving `entity` by `by` in the world takes it: along its own line, or onto
 * another line it can stand on within `reach` metres, such as the junction of the wall
 * round a corner, once the part's middle is nearer that line than its own. The back's
 * place along the line is the part's middle, square to the line.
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
  const middle: Vec3 = [
    at.position[0] + by[0],
    at.position[1] + by[1],
    at.position[2] + by[2],
  ];
  const lines = linesNear(model, type, middle);
  const own = lines.find((l) => sameRef(l.line, root.line));
  const nearest = lines[0];
  if (
    nearest &&
    !sameRef(nearest.line, root.line) &&
    nearest.distance <= reach &&
    (own === undefined || nearest.distance < own.distance)
  ) {
    return { line: nearest.line, along: nearest.along };
  }
  const along = runPartAlongAfter(model, entity, by);
  return along === undefined ? undefined : { line: root.line, along };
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
 * stand flush with it, pushing the runs beside it on the same line along as far as they
 * must go. Where the runs on a line no longer fit between its ends, it is refused as
 * `past-line-end`. Runs within their line do not move. For domain actions that change
 * lines, such as moving a wall: they send these commands after their own, in one step.
 */
export function keepRunsWithinLines(editor: Editor): Commands {
  const model = editor.model;
  type Placed = {
    root: EntityId;
    back: ConnectorRef;
    at: number;
    left: number;
    right: number;
  };
  const byLine = new Map<string, { line: ConnectorRef; runs: Placed[] }>();
  const seen = new Set<EntityId>();
  for (const id of model.entities.keys()) {
    if (seen.has(id) || !isRunPart(model, id)) continue;
    const parts = runOf(model, id);
    for (const p of parts) seen.add(p);
    const root = runRootOf(model, id);
    const rootRun = root ? runConnectorsOf(model, root.root) : undefined;
    if (!root || !rootRun || !spanOf(model, root.line)) continue;
    const back = { entity: root.root, connector: rootRun.back };
    const backAt = connectorPosition(model, back);
    const at = backAt ? rawAlong(model, root.line, backAt) : undefined;
    let left = Number.POSITIVE_INFINITY;
    let right = Number.NEGATIVE_INFINITY;
    for (const p of parts) {
      const run = runConnectorsOf(model, p);
      if (!run) continue;
      for (const connector of [run.left, run.right]) {
        const pos = connectorPosition(model, { entity: p, connector });
        const a = pos ? rawAlong(model, root.line, pos) : undefined;
        if (a === undefined) continue;
        left = Math.min(left, a);
        right = Math.max(right, a);
      }
    }
    if (at === undefined || !Number.isFinite(left)) continue;
    const key = `${root.line.entity}/${root.line.connector}`;
    const entry = byLine.get(key) ?? { line: root.line, runs: [] };
    entry.runs.push({ root: root.root, back, at, left, right });
    byLine.set(key, entry);
  }
  const commands: Command[] = [];
  for (const { line, runs } of byLine.values()) {
    const span = spanOf(model, line);
    if (!span) continue;
    runs.sort((a, b) => a.left - b.left);
    const shift = runs.map(() => 0);
    // From the far end back: each run no further than the end or the run after it.
    let limit = span[1];
    for (let i = runs.length - 1; i >= 0; i--) {
      const r = runs[i] as Placed;
      const over = r.right + (shift[i] as number) - limit;
      if (over > 1e-9) shift[i] = (shift[i] as number) - over;
      limit = r.left + (shift[i] as number);
    }
    // From the near end on: each run no nearer than the start or the run before it.
    limit = span[0];
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i] as Placed;
      const under = limit - (r.left + (shift[i] as number));
      if (under > 1e-9) shift[i] = (shift[i] as number) + under;
      limit = r.right + (shift[i] as number);
    }
    const last = runs.at(-1);
    if (
      last &&
      last.right + (shift[runs.length - 1] as number) > span[1] + 1e-6
    ) {
      return refuse(
        "past-line-end",
        `The runs along ${nameOf(model, line.entity)} no longer fit between its ends`,
        last.root,
      );
    }
    // Moving towards the start, the nearest first; towards the end, the furthest first.
    const order = runs
      .map((r, i) => ({ r, by: shift[i] as number }))
      .filter((m) => Math.abs(m.by) > 1e-9);
    order.sort((a, b) =>
      a.by < 0 && b.by < 0
        ? a.r.left - b.r.left
        : a.by > 0 && b.by > 0
          ? b.r.left - a.r.left
          : a.by - b.by,
    );
    for (const { r, by } of order) {
      const failed = apply(editor, commands, {
        type: "Slide",
        from: r.back,
        to: line,
        along: r.at + by,
      });
      if (failed) return failed;
    }
  }
  return { ok: true, commands };
}

/**
 * For showing a part on its way into a row (the owner's direction, 14 Dec 2026): where
 * `entity` goes in between two parts of a row in `after` that stood side by side in
 * `before`, the offset along its line from where it stands in `after` to straddling the
 * seam between those two as they stand in `before`. Undefined where it does not go in
 * between two parts, such as at a row's end, where it is shown where it will stand.
 */
export function seamOffset(
  before: Model,
  after: Model,
  entity: EntityId,
): Vec3 | undefined {
  const order = runOf(after, entity);
  const i = order.indexOf(entity);
  const left = order[i - 1];
  const right = order[i + 1];
  if (i < 0 || left === undefined || right === undefined) return undefined;
  const rest = runOf(before, left).filter((p) => p !== entity);
  const at = rest.indexOf(left);
  if (at < 0 || rest[at + 1] !== right) return undefined;
  const rightRun = runConnectorsOf(before, right);
  const self = runConnectorsOf(after, entity);
  if (!rightRun || !self) return undefined;
  const seam = connectorPosition(before, {
    entity: right,
    connector: rightRun.left,
  });
  const a = connectorPosition(after, { entity, connector: self.left });
  const b = connectorPosition(after, { entity, connector: self.right });
  if (!seam || !a || !b) return undefined;
  const d = [0, 1, 2].map((k) => (b[k] as number) - (a[k] as number));
  const length = Math.hypot(...d);
  if (length === 0) return undefined;
  const along = [0, 1, 2].reduce(
    (sum, k) =>
      sum +
      ((seam[k] as number) - ((a[k] as number) + (b[k] as number)) / 2) *
        ((d[k] as number) / length),
    0,
  );
  return [0, 1, 2].map(
    (k) => (along * (d[k] as number)) / length,
  ) as unknown as Vec3;
}
