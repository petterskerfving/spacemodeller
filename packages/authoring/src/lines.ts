// Linear connectors (see the spec, "Linear connectors"): a part mated with a line slides
// along it. Finds a part's mate with a line, the place along it nearest a point, and
// slides the part there.

import {
  alongLine,
  type ConnectorRef,
  connectorDefinition,
  type Editor,
  type EntityId,
  isGround,
  lineSpan,
  type Model,
  type Vec3,
} from "@space-model/core";
import type { Commands } from "./assembly.js";
import { placement } from "./connectors.js";
import type { ActionResult, Session } from "./session.js";
import { act } from "./session.js";

/**
 * A part's mate with a line, or with a surface along its foot: its own connector, the
 * line's, and where along it it sits (and, on a surface, how far up).
 */
export interface LineMate {
  readonly part: ConnectorRef;
  readonly line: ConnectorRef;
  readonly along: number;
  /** On a surface, how far up it the part sits; undefined on a line. */
  readonly up?: number;
  /** The line's length; undefined for a line without end. */
  readonly length?: number;
  /** Where the line starts and ends along it; undefined for a line without end. */
  readonly span?: readonly [number, number];
}

/**
 * The part's mates with lines and surfaces, where the part is the point side. A surface
 * counts as the line along its foot, with the part's height on it as `up`.
 */
export function lineMatesOf(model: Model, entity: EntityId): LineMate[] {
  const mates = model.entities.get(entity)?.components.mates ?? [];
  const out: LineMate[] = [];
  for (const mate of mates) {
    // A part on the floor mates with a surface too, but does not hang on a line.
    if (mate.along === undefined || isGround(model, mate.other.entity))
      continue;
    const def = connectorDefinition(model, mate.other);
    const line = def && alongLine(def);
    if (!line) continue;
    const span = lineSpan(line);
    out.push({
      part: { entity, connector: mate.connector },
      line: mate.other,
      along: mate.along,
      ...(def?.surface ? { up: mate.up ?? 0 } : {}),
      ...(line.length === undefined ? {} : { length: line.length }),
      ...(span === undefined ? {} : { span }),
    });
  }
  return out;
}

function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/**
 * The place along the line nearest `point` (in the world), kept within a segment's ends:
 * where a part dragged to put its connector at `point` would slide to. Undefined while the
 * line's part is not placed.
 */
export function nearestAlong(
  model: Model,
  mate: LineMate,
  point: Vec3,
): number | undefined {
  const def = connectorDefinition(model, mate.line);
  const line = def && alongLine(def);
  const at = placement(model, mate.line.entity);
  if (!def || !line || !at) return undefined;
  const local = rotateY(def.frame.position, at.yaw);
  const origin: Vec3 = [
    at.position[0] + local[0],
    at.position[1] + local[1],
    at.position[2] + local[2],
  ];
  const [x, y, z] = rotateY(line.direction, at.yaw);
  const size = Math.hypot(x, y, z);
  if (!(size > 0 && Number.isFinite(size))) return undefined;
  const along =
    ((point[0] - origin[0]) * x +
      (point[1] - origin[1]) * y +
      (point[2] - origin[2]) * z) /
    size;
  const span = lineSpan(line);
  return span === undefined
    ? along
    : Math.min(Math.max(along, span[0]), span[1]);
}

/**
 * How far up the surface `surface` a point in the world is, measured square to its along
 * axis and kept within its `upEnds`; undefined when it is not a placed surface. For a wall
 * this is the height above the floor.
 */
export function nearestUp(
  model: Model,
  surface: ConnectorRef,
  point: Vec3,
): number | undefined {
  const def = connectorDefinition(model, surface);
  const at = placement(model, surface.entity);
  if (!def?.surface || !at) return undefined;
  const local = rotateY(def.frame.position, at.yaw);
  const d = rotateY(def.surface.direction, at.yaw);
  const u = rotateY(def.surface.up, at.yaw);
  const unit = (v: Vec3): Vec3 => {
    const n = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / n, v[1] / n, v[2] / n];
  };
  const a = unit(d);
  const b = unit(u);
  // The part of up square to along, so that a place along does not change it.
  const ab = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const square = unit([b[0] - a[0] * ab, b[1] - a[1] * ab, b[2] - a[2] * ab]);
  const rel: Vec3 = [
    point[0] - at.position[0] - local[0],
    point[1] - at.position[1] - local[1],
    point[2] - at.position[2] - local[2],
  ];
  const sb = square[0] * b[0] + square[1] * b[1] + square[2] * b[2];
  const up =
    (rel[0] * square[0] + rel[1] * square[1] + rel[2] * square[2]) / sb;
  const span = def.surface.upEnds;
  return span === undefined ? up : Math.min(Math.max(up, span[0]), span[1]);
}

/**
 * Slides `entity` along the one line it is mated with to `along` metres from the line's
 * start, with everything that moves with it. Refused when it is mated with no line
 * (`no-line`) or with several (`several-lines`), since then it cannot slide on one alone.
 */
export function slideOn(
  editor: Editor,
  entity: EntityId,
  along: number,
): Commands {
  const mates = lineMatesOf(editor.model, entity);
  const only = mates[0];
  if (!only || mates.length > 1) {
    return {
      ok: false,
      violations: [
        only
          ? {
              code: "several-lines",
              message: `${entity} is mated with ${mates.length} lines, so it cannot slide along one`,
              entity,
            }
          : {
              code: "no-line",
              message: `${entity} is not mated with a line`,
              entity,
            },
      ],
    };
  }
  const command = {
    type: "Slide",
    from: only.part,
    to: only.line,
    along,
  } as const;
  const result = editor.dispatch(command);
  return result.ok ? { ok: true, commands: [command] } : result;
}

/** Slides `entity` along its line, as one step labelled "Slide …" (see `slideOn`). */
export function slide(
  session: Session,
  entity: EntityId,
  along: number,
): ActionResult {
  return act(session, (editor) => {
    const result = slideOn(editor, entity, along);
    if (!result.ok) return result;
    const name = editor.model.entities.get(entity)?.components.label ?? entity;
    return {
      ok: true,
      commands: result.commands,
      label: `Slide ${name}`,
      entity,
    };
  });
}

/** Where a ray meets a surface: how far along the ray, and where on the surface. */
export interface SurfaceHit {
  /** Metres along the ray's (unit) direction from its origin. */
  readonly distance: number;
  readonly along: number;
  readonly up: number;
  /** True when the ray comes at the surface from the side its frame faces. */
  readonly fromFront: boolean;
}

/**
 * Where a ray from `origin` along `direction` (in the world) meets the plane of the
 * surface `surface`, such as where a pointer meets a wall; undefined when it is not a
 * placed surface, or the ray runs parallel to it or away from it. Not held within its
 * ends: the caller says what counts.
 */
export function surfaceHit(
  model: Model,
  surface: ConnectorRef,
  origin: Vec3,
  direction: Vec3,
): SurfaceHit | undefined {
  const def = connectorDefinition(model, surface);
  const at = placement(model, surface.entity);
  if (!def?.surface || !at) return undefined;
  const unit = (v: Vec3): Vec3 => {
    const n = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / n, v[1] / n, v[2] / n];
  };
  const dot = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const local = rotateY(def.frame.position, at.yaw);
  const o: Vec3 = [
    at.position[0] + local[0],
    at.position[1] + local[1],
    at.position[2] + local[2],
  ];
  const a = unit(rotateY(def.surface.direction, at.yaw));
  const b = unit(rotateY(def.surface.up, at.yaw));
  const n: Vec3 = [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const d = unit(direction);
  const facing = dot(d, n);
  if (Math.abs(facing) < 1e-9) return undefined;
  const distance =
    dot([o[0] - origin[0], o[1] - origin[1], o[2] - origin[2]], n) / facing;
  if (!(distance > 0)) return undefined;
  const r: Vec3 = [
    origin[0] + d[0] * distance - o[0],
    origin[1] + d[1] * distance - o[1],
    origin[2] + d[2] * distance - o[2],
  ];
  // Along and up need not be square to each other: solve r = along a + up b.
  const ab = dot(a, b);
  const ra = dot(r, a);
  const rb = dot(r, b);
  const det = 1 - ab * ab;
  const yaw = at.yaw + (def.frame.yaw ?? 0);
  const front: Vec3 = [Math.sin(yaw), 0, Math.cos(yaw)];
  return {
    distance,
    along: (ra - ab * rb) / det,
    up: (rb - ab * ra) / det,
    fromFront: dot(d, front) < 0,
  };
}
