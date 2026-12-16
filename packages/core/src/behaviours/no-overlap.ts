import type { Behaviour, EntityId, Model, Vec3, Violation } from "../api.js";
import { type Frame, lookupConnector, rotateY } from "../connectors.js";
import { solve } from "../placement.js";
import { previewCommand } from "../preview.js";

/** Penetration (metres) that still counts as touching. */
const TOUCH = 1e-6;

interface Params {
  margin: number;
}

interface Box {
  /** Centre in the xz plane. */
  cx: number;
  cz: number;
  /** Half sizes along the box's own axes. */
  hx: number;
  hz: number;
  /** Unit axes in the xz plane. */
  u: readonly [number, number];
  v: readonly [number, number];
  /** Vertical extent. */
  y0: number;
  y1: number;
}

function boxOf(model: Model, id: EntityId, placement: Frame): Box | undefined {
  const typeRef = model.entities.get(id)?.components.instanceOf;
  const envelope = typeRef ? model.types.get(typeRef)?.envelope : undefined;
  if (!envelope) return undefined;
  const [sx, sy, sz] = envelope.size;
  const [mx, my, mz]: Vec3 = envelope.min ?? [0, 0, 0];
  const u = rotateY([1, 0, 0], placement.yaw);
  const v = rotateY([0, 0, 1], placement.yaw);
  const centre = rotateY([mx + sx / 2, 0, mz + sz / 2], placement.yaw);
  return {
    cx: placement.position[0] + centre[0],
    cz: placement.position[2] + centre[2],
    hx: sx / 2,
    hz: sz / 2,
    u: [u[0], u[2]],
    v: [v[0], v[2]],
    y0: placement.position[1] + my,
    y1: placement.position[1] + my + sy,
  };
}

/**
 * Whether one of the two parts stands on, or hangs on, a surface of the other: a mate
 * between them in which one side is a surface connector. Such a part is not checked
 * against its host, so an accessory can stand on a counter below the host's envelope top.
 */
function onSurfaceOf(model: Model, a: EntityId, b: EntityId): boolean {
  const mates = model.entities.get(a)?.components.mates ?? [];
  return mates.some((mate) => {
    if (mate.other.entity !== b) return false;
    const mine = lookupConnector(model, {
      entity: a,
      connector: mate.connector,
      ...(mate.at ? { at: mate.at } : {}),
    });
    const theirs = lookupConnector(model, mate.other);
    return (
      (mine.ok && mine.def.surface !== undefined) ||
      (theirs.ok && theirs.def.surface !== undefined)
    );
  });
}

/** Whether `id`'s type lies flat on the floor, such as a rug. */
function flat(model: Model, id: EntityId): boolean {
  const type = model.entities.get(id)?.components.instanceOf;
  return (type ? model.types.get(type)?.flat : undefined) === true;
}

/** Separating axis test: true if the boxes are apart by at least `margin` (less touching). */
function apart(a: Box, b: Box, margin: number): boolean {
  const threshold = TOUCH - margin;
  if (Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) <= threshold) return true;
  const dx = b.cx - a.cx;
  const dz = b.cz - a.cz;
  for (const axis of [a.u, a.v, b.u, b.v]) {
    const radius = (box: Box) =>
      box.hx * Math.abs(axis[0] * box.u[0] + axis[1] * box.u[1]) +
      box.hz * Math.abs(axis[0] * box.v[0] + axis[1] * box.v[1]);
    const overlap =
      radius(a) + radius(b) - Math.abs(axis[0] * dx + axis[1] * dz);
    if (overlap <= threshold) return true;
  }
  return false;
}

/**
 * Parts with an envelope may not overlap: `{ type, margin? }`, where `margin` (metres,
 * default 0) is the clearance required. Checks every part the command places or moves,
 * against every other placed part with an envelope, except a part it is mated with on a
 * surface (its host, or what stands on it) and a part a domain module says it is one
 * thing with (`together`, such as the two sides of a matched door). A flat part (a type
 * with `flat`, such as a rug) is checked only against other flat parts. Touching is
 * allowed.
 */
export const noOverlap: Behaviour<Params> = {
  type: "no-overlap",

  parse(spec) {
    const { margin = 0 } = spec;
    if (typeof margin !== "number" || !Number.isFinite(margin) || margin < 0) {
      return {
        ok: false,
        error: "no-overlap margin must be a number of at least 0",
      };
    }
    return { ok: true, params: { margin } };
  },

  validate(command, _entity, model, { margin }) {
    const after = previewCommand(model, command);
    if (!after) return []; // the core reports an invalid command
    const before = solve(model).placements;
    const placements = solve(after).placements;

    const moved = [...placements].filter(([id, now]) => {
      const was = before.get(id);
      return (
        !was ||
        Math.hypot(...now.position.map((c, i) => c - (was.position[i] ?? 0))) >
          1e-9 ||
        Math.abs(now.yaw - was.yaw) > 1e-9
      );
    });

    const violations: Violation[] = [];
    const seen = new Set<string>();
    for (const [id, placement] of moved) {
      const box = boxOf(after, id, placement);
      if (!box) continue;
      for (const [otherId, otherPlacement] of placements) {
        if (otherId === id) continue;
        const key = [id, otherId].sort().join("|");
        if (seen.has(key)) continue;
        if (onSurfaceOf(after, id, otherId)) continue;
        // A flat part, such as a rug, lies under anything but another flat part.
        if (flat(after, id) !== flat(after, otherId)) continue;
        if (after.modules?.some((m) => m.together?.(after, id, otherId))) {
          continue;
        }
        const other = boxOf(after, otherId, otherPlacement);
        if (other && !apart(box, other, margin)) {
          seen.add(key);
          violations.push({
            code: "parts-overlap",
            message: `${id} overlaps ${otherId}`,
            entity: id,
          });
        }
      }
    }
    return violations;
  },
};
