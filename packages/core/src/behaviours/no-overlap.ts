import type {
  Behaviour,
  EntityId,
  Model,
  Obstacle,
  ObstacleHole,
  Vec3,
  Violation,
} from "../api.js";
import { type Frame, lookupConnector, rotateY } from "../connectors.js";
import { rulesFor } from "../domains.js";
import { solve } from "../placement.js";

/**
 * The code of the refusal of a part that would cover a hole it is kept out of, such as a
 * wall cabinet in front of a window.
 */
export const COVERS_HOLE = "covers-hole";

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
 * Whether a part is kept out of obstacles: it has no-overlap, by its type, its own
 * behaviours or a rule of a domain component it holds, as the pipeline gives them.
 */
function keptOut(model: Model, id: EntityId): boolean {
  const entity = model.entities.get(id);
  if (!entity) return false;
  const type = entity.components.instanceOf
    ? model.types.get(entity.components.instanceOf)
    : undefined;
  return [
    ...(type?.behaviours ?? []),
    ...(entity.components.behaviours ?? []),
    ...rulesFor(model, Object.keys(entity.components.ext ?? {})),
  ].some((b) => b.type === "no-overlap");
}

/** The obstacles the domain modules give (see `DomainModule.obstacles`). */
function obstaclesOf(model: Model): readonly Obstacle[] {
  return model.modules?.flatMap((m) => m.obstacles?.(model) ?? []) ?? [];
}

/**
 * Whether `box` cuts into `obstacle` by more than touching: the stretch of its foot
 * inside the box, seen from above, and the heights both reach, not all within a hole.
 */
function crossing(box: Box, obstacle: Obstacle): boolean {
  const p: [number, number] = [obstacle.from[0], obstacle.from[2]];
  const q: [number, number] = [obstacle.to[0], obstacle.to[2]];
  const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (length <= TOUCH) return false;
  const d: [number, number] = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
  // Where along the foot it is inside the box shrunk by touching, each axis in turn.
  let t0 = 0;
  let t1 = length;
  for (const [axis, half] of [
    [box.u, box.hx],
    [box.v, box.hz],
  ] as const) {
    const h = half - TOUCH;
    if (h <= 0) return false;
    const at = (p[0] - box.cx) * axis[0] + (p[1] - box.cz) * axis[1];
    const rate = d[0] * axis[0] + d[1] * axis[1];
    if (Math.abs(rate) < 1e-12) {
      if (Math.abs(at) >= h) return false;
      continue;
    }
    const a = (-h - at) / rate;
    const b = (h - at) / rate;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t1 <= t0) return false;
  }
  const foot = Math.min(obstacle.from[1], obstacle.to[1]);
  const lo = Math.max(box.y0 + TOUCH, foot) - foot;
  const hi =
    Math.min(
      box.y1 - TOUCH,
      obstacle.height === undefined ? Infinity : foot + obstacle.height,
    ) - foot;
  if (hi <= lo) return false;
  // Within a hole, it passes.
  return !(obstacle.holes ?? []).some(
    (hole) =>
      hole.from <= t0 + TOUCH &&
      hole.to >= t1 - TOUCH &&
      hole.bottom <= lo + TOUCH &&
      hole.top >= hi - TOUCH,
  );
}

/**
 * Whether `box` covers `hole` of `obstacle` by more than touching, seen square to the
 * obstacle: its stretch along the obstacle's foot and its heights overlap the hole's, by
 * more than touching. How far it stands from the obstacle does not count.
 */
function covering(box: Box, obstacle: Obstacle, hole: ObstacleHole): boolean {
  const p: [number, number] = [obstacle.from[0], obstacle.from[2]];
  const q: [number, number] = [obstacle.to[0], obstacle.to[2]];
  const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (length <= TOUCH) return false;
  const d: [number, number] = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
  const middle = (box.cx - p[0]) * d[0] + (box.cz - p[1]) * d[1];
  const half =
    box.hx * Math.abs(box.u[0] * d[0] + box.u[1] * d[1]) +
    box.hz * Math.abs(box.v[0] * d[0] + box.v[1] * d[1]);
  const foot = Math.min(obstacle.from[1], obstacle.to[1]);
  return (
    Math.min(middle + half, hole.to) - Math.max(middle - half, hole.from) >
      TOUCH &&
    Math.min(box.y1, foot + hole.top) - Math.max(box.y0, foot + hole.bottom) >
      TOUCH
  );
}

/**
 * The first hole of `obstacles` that `id`, in `box`, is kept out of and covers, of those
 * `judge` says to judge.
 */
function coveredBy(
  obstacles: readonly Obstacle[],
  id: EntityId,
  box: Box,
  judge: (o: Obstacle, hole: ObstacleHole) => boolean,
): { obstacle: Obstacle; hole: ObstacleHole } | undefined {
  for (const obstacle of obstacles)
    for (const hole of obstacle.holes ?? [])
      if (
        hole.keepsOut?.includes(id) &&
        judge(obstacle, hole) &&
        covering(box, obstacle, hole)
      )
        return { obstacle, hole };
  return undefined;
}

/** Whether two holes are the same rectangle, the same thing. */
const sameHole = (a: ObstacleHole, b: ObstacleHole) =>
  a.from === b.from &&
  a.to === b.to &&
  a.bottom === b.bottom &&
  a.top === b.top &&
  a.entity === b.entity;

/**
 * How far to push `ids`, each where it is moved by `by`, across the floor so the first
 * obstacle one of them crosses no longer holds it: square to the obstacle, to the side
 * `origin` (in the world) is on, or the part's middle without one, until it only touches
 * it. Undefined where none crosses one. Pushed once, a part may cross another obstacle,
 * such as the wall round a corner: ask again from there.
 */
export function obstacleShift(
  model: Model,
  ids: readonly EntityId[],
  by: Vec3,
  origin?: Vec3,
): Vec3 | undefined {
  return firstCrossing(model, ids, by, origin)?.shift;
}

/**
 * How far along `by` the parts `ids` (those with no-overlap) can go before one would
 * cross an obstacle on its way, as a fraction of `by` where it first would, with the
 * part and the obstacle; undefined where the whole way is clear (see "Walls keep
 * furniture out" in the spec: a move never passes through a wall, but where it fits
 * through a hole). Each part is followed in steps no longer than half its width, so it
 * cannot step over an obstacle, which has no thickness.
 */
export function obstacleOnTheWay(
  model: Model,
  ids: readonly EntityId[],
  by: Vec3,
): { fraction: number; entity: EntityId; obstacle: EntityId } | undefined {
  const length = Math.hypot(by[0], by[2]);
  if (length < 1e-9) return undefined;
  const obstacles = obstaclesOf(model);
  if (obstacles.length === 0) return undefined;
  const placements = solve(model).placements;
  let first:
    | { fraction: number; entity: EntityId; obstacle: EntityId }
    | undefined;
  for (const id of ids) {
    if (!keptOut(model, id)) continue;
    const at = placements.get(id);
    if (!at) continue;
    const boxAt = (k: number) =>
      boxOf(model, id, {
        position: [
          at.position[0] + by[0] * k,
          at.position[1] + by[1] * k,
          at.position[2] + by[2] * k,
        ],
        yaw: at.yaw,
      });
    const start = boxAt(0);
    if (!start) continue;
    const step = Math.max(Math.min(start.hx, start.hz), 0.005);
    const count = Math.ceil(length / step);
    for (const o of obstacles) {
      if (o.lets?.includes(id)) continue;
      // Already crossing where it starts, it is not stopped by what it stands in.
      if (crossing(start, o)) continue;
      const crosses = (k: number) => {
        const box = boxAt(k);
        return box !== undefined && crossing(box, o);
      };
      let hit: number | undefined;
      for (let i = 1; i <= count; i++) {
        const k = Math.min(i / count, 1);
        if (first && k >= first.fraction) break;
        if (crosses(k)) {
          hit = k;
          break;
        }
      }
      if (hit === undefined) continue;
      // Where it first crosses, to within 0.1 mm.
      let lo = Math.max(0, hit - 1 / count);
      let hi = hit;
      while ((hi - lo) * length > 1e-4) {
        const mid = (lo + hi) / 2;
        if (crosses(mid)) hi = mid;
        else lo = mid;
      }
      if (!first || hi < first.fraction)
        first = { fraction: hi, entity: id, obstacle: o.entity };
    }
  }
  return first;
}

/**
 * The refusal for moving `ids` by `by` into an obstacle, worded as no-overlap words it,
 * or undefined where the move crosses none: for a move that cannot go any way along.
 */
export function obstacleRefusal(
  model: Model,
  ids: readonly EntityId[],
  by: Vec3,
): Violation | undefined {
  const c = firstCrossing(model, ids, by);
  return (
    c && {
      code: "crosses-obstacle",
      message: `${labelOf(model, c.entity)} would go through ${labelOf(model, c.obstacle)}`,
      entity: c.entity,
    }
  );
}

/** The first of `ids` that would cross an obstacle moved by `by`, and the push clear. */
function firstCrossing(
  model: Model,
  ids: readonly EntityId[],
  by: Vec3,
  origin?: Vec3,
): { entity: EntityId; obstacle: EntityId; shift: Vec3 } | undefined {
  const obstacles = obstaclesOf(model);
  if (obstacles.length === 0) return undefined;
  const placements = solve(model).placements;
  for (const id of ids) {
    const at = placements.get(id);
    if (!at) continue;
    const box = boxOf(model, id, {
      position: [
        at.position[0] + by[0],
        at.position[1] + by[1],
        at.position[2] + by[2],
      ],
      yaw: at.yaw,
    });
    if (!box) continue;
    for (const o of obstacles) {
      if (o.lets?.includes(id) || !crossing(box, o)) continue;
      const dx = o.to[0] - o.from[0];
      const dz = o.to[2] - o.from[2];
      const length = Math.hypot(dx, dz);
      const n: [number, number] = [-dz / length, dx / length];
      const off = (box.cx - o.from[0]) * n[0] + (box.cz - o.from[2]) * n[1];
      const by = origin
        ? (origin[0] - o.from[0]) * n[0] + (origin[2] - o.from[2]) * n[1]
        : off;
      const side = by < 0 ? -1 : 1;
      const reach =
        box.hx * Math.abs(box.u[0] * n[0] + box.u[1] * n[1]) +
        box.hz * Math.abs(box.v[0] * n[0] + box.v[1] * n[1]);
      const push = reach - side * off + TOUCH;
      return {
        entity: id,
        obstacle: o.entity,
        shift: [side * n[0] * push, 0, side * n[1] * push],
      };
    }
  }
  return undefined;
}

/**
 * Every part with no-overlap that crosses an obstacle as the model stands, with the
 * first obstacle it crosses: for a report, since replay never re-runs behaviours, so a
 * model saved before a rule, or changed outside it, can hold one (see "Walls keep
 * furniture out" in the spec).
 */
export function crossedObstacles(
  model: Model,
): { entity: EntityId; obstacle: EntityId }[] {
  const obstacles = obstaclesOf(model);
  if (obstacles.length === 0) return [];
  const out: { entity: EntityId; obstacle: EntityId }[] = [];
  for (const [id, at] of solve(model).placements) {
    if (!keptOut(model, id)) continue;
    const box = boxOf(model, id, at);
    if (!box) continue;
    const o = obstacles.find((o) => !o.lets?.includes(id) && crossing(box, o));
    if (o) out.push({ entity: id, obstacle: o.entity });
  }
  return out.sort((a, b) => (a.entity < b.entity ? -1 : 1));
}

/**
 * Every part with no-overlap covering a hole as the model stands, with the hole and the
 * obstacle it is in: those kept out of it (`refused`), as in a model saved before the
 * rule, and those only advised not to (see "Wall furniture leaves windows clear" in the
 * spec). For a report, one line per part and hole.
 */
export function coveredHoles(model: Model): {
  entity: EntityId;
  obstacle: EntityId;
  hole?: EntityId;
  refused: boolean;
}[] {
  const obstacles = obstaclesOf(model);
  const out: ReturnType<typeof coveredHoles> = [];
  if (!obstacles.some((o) => o.holes?.some((h) => h.keepsOut || h.advises)))
    return out;
  for (const [id, at] of solve(model).placements) {
    if (!keptOut(model, id)) continue;
    const box = boxOf(model, id, at);
    if (!box) continue;
    for (const o of obstacles)
      for (const hole of o.holes ?? []) {
        const refused = hole.keepsOut?.includes(id) ?? false;
        if (!refused && !hole.advises?.includes(id)) continue;
        if (!covering(box, o, hole)) continue;
        out.push({
          entity: id,
          obstacle: o.entity,
          ...(hole.entity !== undefined ? { hole: hole.entity } : {}),
          refused,
        });
      }
  }
  return out.sort((a, b) =>
    a.entity === b.entity
      ? (a.hole ?? "") < (b.hole ?? "")
        ? -1
        : 1
      : a.entity < b.entity
        ? -1
        : 1,
  );
}

/**
 * Whether two obstacles are the same rectangle with the same holes in it: which parts it
 * lets through or keeps out of a hole does not count, so a part coming onto a wall does
 * not have every part judged again.
 */
function sameObstacle(a: Obstacle, b: Obstacle): boolean {
  const near = (x: Vec3, y: Vec3) =>
    Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) <= 1e-9;
  const holes = (o: Obstacle) =>
    JSON.stringify(
      (o.holes ?? []).map((h) => [h.from, h.to, h.bottom, h.top, h.entity]),
    );
  return (
    near(a.from, b.from) &&
    near(a.to, b.to) &&
    a.height === b.height &&
    holes(a) === holes(b)
  );
}

const labelOf = (model: Model, id: EntityId) =>
  model.entities.get(id)?.components.label ?? id;

/**
 * The parts crossing obstacles after a change from `before` to `after` (see "Walls keep
 * furniture out" in the spec): each part the change moved against every obstacle, and
 * each obstacle it made or changed against every placed part, but for the parts an
 * obstacle lets through; only parts with no-overlap count. One violation
 * (`crosses-obstacle`) per part, worked out once per change however often asked. With `movedParts`
 * false, only the obstacles made or changed are judged, as when a wall moves.
 */
export function obstacleCrossings(
  before: Model,
  after: Model,
  { movedParts = true }: { movedParts?: boolean } = {},
): Violation[] {
  // Asked once by each part with no-overlap a command moves, and by each wall it
  // changes: worked out once per change.
  const key = movedParts ? "moved" : "obstacles";
  const known = judged.get(after)?.get(before)?.[key];
  if (known) return known;
  const found = crossingsAfter(before, after, movedParts);
  const byBefore = judged.get(after) ?? new WeakMap();
  byBefore.set(before, { ...byBefore.get(before), [key]: found });
  judged.set(after, byBefore);
  return found;
}

/** What `obstacleCrossings` found, by the model after and before a change. */
const judged = new WeakMap<
  Model,
  WeakMap<Model, { moved?: Violation[]; obstacles?: Violation[] }>
>();

function crossingsAfter(
  before: Model,
  after: Model,
  movedParts: boolean,
): Violation[] {
  const obstacles = obstaclesOf(after);
  if (obstacles.length === 0) return [];
  const was = solve(before).placements;
  const placements = solve(after).placements;
  const old = new Map<EntityId, Obstacle[]>();
  for (const o of obstaclesOf(before))
    old.set(o.entity, [...(old.get(o.entity) ?? []), o]);
  const violations: Violation[] = [];
  for (const [id, now] of placements) {
    const then = was.get(id);
    const moved =
      movedParts &&
      (!then ||
        Math.hypot(...now.position.map((c, i) => c - (then.position[i] ?? 0))) >
          1e-9 ||
        Math.abs(now.yaw - then.yaw) > 1e-9);
    if (!keptOut(after, id)) continue;
    const box = boxOf(after, id, now);
    if (!box) continue;
    const changed = (o: Obstacle) =>
      !(old.get(o.entity) ?? []).some((b) => sameObstacle(o, b));
    const through = obstacles.find(
      (o) => !o.lets?.includes(id) && (moved || changed(o)) && crossing(box, o),
    );
    if (through) {
      violations.push({
        code: "crosses-obstacle",
        message: `${labelOf(after, id)} would go through ${labelOf(after, through.entity)}`,
        entity: id,
      });
      continue;
    }
    // Kept out of a hole, such as a wall cabinet out of a window, it may not cover it:
    // judged where it moved, the hole changed or it was not kept out of it before, as a
    // hood just held again by its stove where it already was.
    const keptOutBefore = (o: Obstacle, hole: ObstacleHole) =>
      (old.get(o.entity) ?? []).some(
        (b) =>
          sameObstacle(o, b) &&
          (b.holes ?? []).some(
            (h) => sameHole(h, hole) && h.keepsOut?.includes(id),
          ),
      );
    const covered = coveredBy(
      obstacles,
      id,
      box,
      (o, hole) => moved || !keptOutBefore(o, hole),
    );
    if (covered)
      violations.push({
        code: COVERS_HOLE,
        message: `${labelOf(after, id)} would cover ${labelOf(after, covered.hole.entity ?? covered.obstacle.entity)}`,
        entity: id,
      });
  }
  return violations;
}

/**
 * Parts with an envelope may not overlap: `{ type, margin? }`, where `margin` (metres,
 * default 0) is the clearance required. Checks every part the command places or moves,
 * against every other placed part with an envelope, except a part it is mated with on a
 * surface (its host, or what stands on it) and a part a domain module says it is one
 * thing with (`together`, such as the two sides of a matched door). A flat part (a type
 * with `flat`, such as a rug) is checked only against other flat parts. Touching is
 * allowed. Parts are also kept from crossing the obstacles domain modules give, such as
 * walls (`obstacleCrossings`).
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

  // Judged where things end up once the command's reactions are done, such as a row
  // opening to let a part in (decided with the owner 16 Dec 2026).
  validate(_command, _entity, model, { margin }, after) {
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
    return [...violations, ...obstacleCrossings(model, after)];
  },
};
