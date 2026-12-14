// Guides (see "Guides" in the spec): connectors marked `snap` that are never mated and
// only line parts up while they are placed or moved. A line guide on one part, such as
// the vertical line up the wall from the middle of a base section's back, draws a point
// guide on another, such as the middle of a wall cabinet's back, to the same place along
// the wall. Names no domain: what guides what follows from the catalog's kinds.

import type {
  ConnectorDef,
  ConnectorRef,
  EntityId,
  Model,
  TypeRef,
  Vec3,
} from "@space-model/core";
import { compatibleKinds, placement } from "./connectors.js";
import {
  frameOf,
  frameOnLine,
  normalizeYaw,
  rotateY,
  unit,
  worldOf,
} from "./hosts.js";

/** How far off the surface a line guide may lie and still count (metres). */
export const GUIDE_OFF = 0.05;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The point guides of `type`: snap connectors that are neither lines nor surfaces. */
export function pointGuidesOf(
  model: Model,
  type: TypeRef | undefined,
): ConnectorDef[] {
  if (type === undefined) return [];
  return (
    model.types
      .get(type)
      ?.connectors?.filter((c) => c.snap && !c.line && !c.surface && !c.grid) ??
    []
  );
}

/**
 * Where along `line` (a line or a surface) the line guides of placed parts other than
 * those in `except` cross it, for a point guide of kind `kind`: guides of a kind it mates
 * with, square to the line, facing its way within a thousandth of a radian, and lying on
 * it within `GUIDE_OFF`, such as base sections' guides under the wall a cabinet hangs on.
 */
export function guidesAlong(
  model: Model,
  line: ConnectorRef,
  kind: string,
  except: ReadonlySet<EntityId>,
): number[] {
  const origin = frameOnLine(model, line, 0);
  const one = frameOnLine(model, line, 1);
  if (!origin || !one) return [];
  const dir = unit([
    one.position[0] - origin.position[0],
    one.position[1] - origin.position[1],
    one.position[2] - origin.position[2],
  ]);
  const kinds = compatibleKinds(model, kind);
  const out: number[] = [];
  for (const [id, entity] of model.entities) {
    if (except.has(id)) continue;
    const type = entity.components.instanceOf;
    const guides = (
      type ? model.types.get(type)?.connectors : undefined
    )?.filter((c) => c.snap && c.line && kinds.has(c.kind));
    if (!guides?.length) continue;
    const at = placement(model, id);
    if (!at) continue;
    for (const def of guides) {
      if (!def.line) continue;
      const start = worldOf(at, frameOf(def));
      if (Math.abs(normalizeYaw(start.yaw - origin.yaw)) > 1e-3) continue;
      const g = rotateY(unit(def.line.direction), at.yaw);
      if (Math.abs(dot(g, dir)) > 1e-3) continue;
      const rel: Vec3 = [
        start.position[0] - origin.position[0],
        start.position[1] - origin.position[1],
        start.position[2] - origin.position[2],
      ];
      const along = dot(rel, dir);
      const up = dot(rel, g);
      const off = Math.hypot(
        rel[0] - dir[0] * along - g[0] * up,
        rel[1] - dir[1] * along - g[1] * up,
        rel[2] - dir[2] * along - g[2] * up,
      );
      if (off <= GUIDE_OFF) out.push(along);
    }
  }
  return out;
}

/** A point guide of a moving part: its kind and how far along it is from the root's back. */
export interface GuidePoint {
  readonly kind: string;
  readonly offset: number;
}

/**
 * The shift along `line` that brings the nearest of `points` (with the root's back
 * `along` metres along it) onto a guide, no further than `reach`; undefined with none so
 * near. Given `from`, where the root's back was before a move, a guide counts only where
 * lining up with it leaves the part moved on from there the way it was moved, never back
 * to or behind where it was: so a part steps off a guide in small moves, as with the
 * arrow keys, and a drag past a guide still snaps back onto it.
 */
export function guideShift(
  model: Model,
  line: ConnectorRef,
  points: readonly GuidePoint[],
  along: number,
  except: ReadonlySet<EntityId>,
  reach: number,
  from?: number,
): number | undefined {
  let best: number | undefined;
  for (const point of points) {
    for (const guide of guidesAlong(model, line, point.kind, except)) {
      const shift = guide - (along + point.offset);
      // Never back to or behind where it was before the move.
      if (from !== undefined && (along + shift - from) * (along - from) <= 1e-9)
        continue;
      if (
        Math.abs(shift) <= reach &&
        (best === undefined || Math.abs(shift) < Math.abs(best))
      )
        best = shift;
    }
  }
  return best;
}
