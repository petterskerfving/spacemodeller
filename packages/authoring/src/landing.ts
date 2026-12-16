// Where a moved thing lands (see "One move for everything, by its connectors and
// behaviours" in the spec): the place nearest to where the move asks for, at any distance,
// where all of its required connectors mate at once. Generic: it reads only connectors,
// their kinds and `required`, never what the thing is.

import {
  type Command,
  type ConnectorDef,
  type ConnectorRef,
  connectorsOf,
  type Editor,
  type EntityId,
  type Model,
  type Vec3,
  type Violation,
} from "@space-model/core";
import type { Commands } from "./assembly.js";
import { compatibleKinds, isMated, placement } from "./connectors.js";
import { type Frame, frameOf, frameOnLine, partFor, worldOf } from "./hosts.js";
import { nearestAlong, nearestUp } from "./lines.js";
import { fitOn, partsOf } from "./references.js";
import { type ActionResult, act, type Session } from "./session.js";

/** One place a required connector of the moving thing could mate, and how far off it is. */
export interface Landing {
  /** The moving thing's connector that mates there. */
  readonly connector: string;
  /** What it mates with: a line, a surface or a point of another part. */
  readonly target: ConnectorRef;
  /** On a line or surface, where along it. */
  readonly along?: number;
  /** On a surface, how far up it. */
  readonly up?: number;
  /** From where the move asks the connector to be to where it would be (metres). */
  readonly distance: number;
}

function _rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

function _unit(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
}

/** True when a connector of `kind` is offered by some entity other than those in `except`. */
function offeredElsewhere(
  model: Model,
  kind: string,
  except: ReadonlySet<EntityId>,
): boolean {
  const kinds = compatibleKinds(model, kind);
  for (const [id] of model.entities) {
    if (except.has(id)) continue;
    if (connectorsOf(model, id).some((c) => kinds.has(c.kind))) return true;
  }
  return false;
}

/**
 * The point connectors of `entity` that must be mated wherever it goes: `required: true`,
 * or required when available while something outside it offers a kind it mates with.
 * A connector whose stand-in (`instead`) is mated is met already and left out.
 */
export function requiredOf(model: Model, entity: EntityId): ConnectorDef[] {
  const defs = connectorsOf(model, entity);
  const mates = model.entities.get(entity)?.components.mates ?? [];
  const inside = partsOf(model, entity);
  return defs.filter((def) => {
    if (def.line || def.surface || def.grid || def.snap) return false;
    const stoodInFor = defs.some(
      (d) =>
        d.instead === def.name && mates.some((m) => m.connector === d.name),
    );
    if (stoodInFor) return false;
    if (def.required === true) return true;
    return (
      def.required === "when-available" &&
      offeredElsewhere(model, def.kind, inside)
    );
  });
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

/** Rounds `value` to whole `step`s counted from `from`. */
function stepped(value: number, from: number, step: number): number {
  return from + Math.round((value - from) / step) * step + 0;
}

/**
 * The point of `entity`, in its own axes, that a move is measured by: the middle of its
 * envelope, or, with none (such as a model placed by reference), the middle of
 * `connectors`. A part dragged round a corner turns onto the wall its middle is nearer.
 */
function anchorOf(
  model: Model,
  entity: EntityId,
  connectors: readonly ConnectorDef[],
): Vec3 {
  const type = model.entities.get(entity)?.components.instanceOf;
  const envelope = type ? model.types.get(type)?.envelope : undefined;
  if (envelope) {
    const min = envelope.min ?? [0, 0, 0];
    return [
      min[0] + envelope.size[0] / 2,
      min[1] + envelope.size[1] / 2,
      min[2] + envelope.size[2] / 2,
    ];
  }
  if (connectors.length === 0) return [0, 0, 0];
  const n = connectors.length;
  const mean = (i: 0 | 1 | 2) =>
    connectors.reduce((total, c) => total + c.frame.position[i], 0) / n;
  return [mean(0), mean(1), mean(2)];
}

const gap = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * Every place where one of `connectors` of `entity` (by default its required ones) could
 * mate once `entity` is moved by `by` in the world, nearest first: on each compatible
 * line or surface of a placed part outside it, or on a free compatible point. Measured by
 * its middle (`anchorOf`): the nearest line or surface to where the move asks its middle
 * to be comes first, and on each, turned as it would stand there, the place that puts its
 * middle square to where it is asked, kept within the line's ends. With `step`,
 * places along a line or surface go in whole steps: from where the connector is now on
 * the one it is mated with, from the start on any other. Whether all of its required
 * connectors mate there too is for `landOn` to find out.
 */
export function landingsOf(
  model: Model,
  entity: EntityId,
  by: Vec3,
  options: { connectors?: readonly string[]; step?: number } = {},
): Landing[] {
  const at = placement(model, entity);
  if (!at) return [];
  const inside = partsOf(model, entity);
  const wanted = options.connectors
    ? connectorsOf(model, entity).filter((d) =>
        options.connectors?.includes(d.name),
      )
    : requiredOf(model, entity);
  const anchor = anchorOf(model, entity, wanted);
  const middle = (pose: Frame) =>
    worldOf(pose, { position: anchor, yaw: 0 }).position;
  const now = middle(at);
  const asked: Vec3 = [now[0] + by[0], now[1] + by[1], now[2] + by[2]];
  const mates = model.entities.get(entity)?.components.mates ?? [];
  const out: Landing[] = [];
  for (const own of wanted) {
    const local = frameOf(own);
    const kinds = compatibleKinds(model, own.kind);
    const mine = { entity, connector: own.name };
    const current = mates.find((m) => m.connector === own.name);
    for (const [id] of model.entities) {
      if (inside.has(id) || !placement(model, id)) continue;
      for (const def of connectorsOf(model, id)) {
        if (!kinds.has(def.kind) || def.grid || def.snap) continue;
        const target = { entity: id, connector: def.name };
        if (def.line || def.surface) {
          // Turned as it would stand on this line, where its connector must be for its
          // middle to be where the move asks.
          const start = frameOnLine(model, target, 0);
          if (!start) continue;
          const turned = partFor(start, local);
          const offset = sub(middle(turned), worldOf(turned, local).position);
          const aim = sub(asked, offset);
          let along = nearestAlong(
            model,
            { part: mine, line: target, along: 0 },
            aim,
          );
          let up = def.surface ? nearestUp(model, target, aim) : undefined;
          if (along === undefined || (def.surface && up === undefined))
            continue;
          const same =
            current?.other.entity === id &&
            current.other.connector === def.name;
          if (options.step) {
            along = stepped(
              along,
              same ? (current?.along ?? 0) : 0,
              options.step,
            );
            if (up !== undefined)
              up = stepped(up, same ? (current?.up ?? 0) : 0, options.step);
          }
          // How near: from where the move asks its middle to be to the line or surface
          // itself, so it turns onto another wall once its middle is nearer that wall.
          const nearAlong = nearestAlong(
            model,
            { part: mine, line: target, along: 0 },
            asked,
          );
          const nearUp = def.surface
            ? nearestUp(model, target, asked)
            : undefined;
          const near =
            nearAlong === undefined
              ? undefined
              : frameOnLine(model, target, nearAlong, nearUp);
          if (!near) continue;
          out.push({
            connector: own.name,
            target,
            along,
            ...(up === undefined ? {} : { up }),
            distance: gap(near.position, asked),
          });
        } else {
          if (isMated(model, target)) continue;
          const there = placement(model, id);
          if (!there) continue;
          const pose = partFor(worldOf(there, frameOf(def)), local);
          out.push({
            connector: own.name,
            target,
            distance: gap(middle(pose), asked),
          });
        }
      }
    }
  }
  return out.sort((a, b) => a.distance - b.distance);
}

function fail(code: string, message: string, entity: EntityId) {
  return {
    ok: false as const,
    violations: [{ code, message, entity }] as Violation[],
  };
}

/**
 * Moves `entity` by `by`, to the nearest place where all of its required connectors mate
 * (see `landingsOf`), dispatching on `editor`: every mate it has with the rest is let go,
 * the nearest landing is mated, and its other open connectors are fitted where they meet
 * something they mate with. A landing where a required connector is left open is passed
 * over for the next. With no required connectors it is moved by `by` as asked. Refused as
 * `nowhere-to-mate` when no landing holds it, and as `in-place` when it would not move.
 */
export function landOn(
  editor: Editor,
  entity: EntityId,
  by: Vec3,
  step?: number,
): Commands {
  const model = editor.model;
  const at = placement(model, entity);
  if (!at) return fail("not-placed", `${entity} is not placed`, entity);
  const required = requiredOf(model, entity);
  const sent: Command[] = [];
  const send = (e: Editor, command: Command, out: Command[]) => {
    const r = e.dispatch(command);
    if (r.ok) out.push(command);
    return r;
  };
  if (required.length === 0) {
    const r = send(
      editor,
      {
        type: "MoveEntity",
        entity,
        transform: {
          position: [
            at.position[0] + by[0],
            at.position[1] + by[1],
            at.position[2] + by[2],
          ],
          yaw: at.yaw,
        },
      },
      sent,
    );
    if (!r.ok) return r;
    return { ok: true, commands: [...sent, ...fitOn(editor, entity)] };
  }
  const landings = landingsOf(model, entity, by, step ? { step } : {});
  const names = required.map((d) => d.name);
  // Tried in turn on a fork, so a landing passed over leaves nothing behind.
  for (const landing of landings) {
    const fork = editor.fork();
    const tried: Command[] = [];
    let ok = true;
    for (const m of fork.model.entities.get(entity)?.components.mates ?? []) {
      const r = send(
        fork,
        {
          type: "Disconnect",
          from: { entity, connector: m.connector },
          to: m.other,
        },
        tried,
      );
      if (!r.ok) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    if (fork.model.entities.get(entity)?.components.transform) {
      if (!send(fork, { type: "ClearTransform", entity }, tried).ok) continue;
    }
    const connect: Command = {
      type: "Connect",
      from: { entity, connector: landing.connector },
      to: landing.target,
      ...(landing.along === undefined ? {} : { along: landing.along }),
      ...(landing.up === undefined ? {} : { up: landing.up }),
    };
    if (!send(fork, connect, tried).ok) continue;
    tried.push(...fitOn(fork, entity));
    const mated = new Set(
      (fork.model.entities.get(entity)?.components.mates ?? []).map(
        (m) => m.connector,
      ),
    );
    if (!names.every((n) => mated.has(n))) continue;
    const after = placement(fork.model, entity);
    if (
      after &&
      Math.hypot(
        after.position[0] - at.position[0],
        after.position[1] - at.position[1],
        after.position[2] - at.position[2],
      ) < 1e-9 &&
      Math.abs(after.yaw - at.yaw) < 1e-9
    ) {
      return fail(
        "in-place",
        `${model.entities.get(entity)?.components.label ?? entity} stays where it is: nowhere nearer has what it needs`,
        entity,
      );
    }
    for (const command of tried) {
      const r = editor.dispatch(command);
      if (!r.ok) return r;
    }
    return { ok: true, commands: tried };
  }
  return fail(
    "nowhere-to-mate",
    `${model.entities.get(entity)?.components.label ?? entity} has nowhere to stand where all it needs is met`,
    entity,
  );
}

/** Moves `entity` by `by` as one step, "Move <label>" (see `landOn`). */
export function land(
  session: Session,
  entity: EntityId,
  by: Vec3,
  step?: number,
): ActionResult {
  return act(session, (editor) => {
    const result = landOn(editor, entity, by, step);
    if (!result.ok) return result;
    const label = editor.model.entities.get(entity)?.components.label ?? entity;
    return {
      ok: true,
      commands: result.commands,
      label: `Move ${label}`,
      entity,
    };
  });
}
