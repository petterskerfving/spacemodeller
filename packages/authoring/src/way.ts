// The way a move goes, judged against walls (see "Walls keep furniture out" in the
// spec): a move never passes through one, but where it fits through a hole. Shared by
// the landing and by moving a whole slot type. Pure.

import {
  type EntityId,
  type Model,
  obstacleOnTheWay,
  type Vec3,
  type Violation,
} from "@space-model/core";
import { placement } from "./connectors.js";
import { normalizeYaw } from "./hosts.js";

/** The refusal for a wall on the way, worded as no-overlap words a crossing. */
export function refusalFor(
  model: Model,
  blocked: { entity: EntityId; obstacle: EntityId },
): Violation {
  const label = (id: EntityId) =>
    model.entities.get(id)?.components.label ?? id;
  return {
    code: "crosses-obstacle",
    message: `${label(blocked.entity)} would go through ${label(blocked.obstacle)}`,
    entity: blocked.entity,
  };
}

/**
 * Whether the way each of `parts` went from `before` to `after`, in a straight line, is
 * through a wall: the refusal if so. A part turned on the way, as a row turning a corner
 * goes into another corner, turns halfway: the first half as it was, the second as it
 * lands, so it is not judged at its old turn where it lands, nor at its new where it was
 * (fixed after review, 20 Dec 2026).
 */
export function wayTo(
  before: Model,
  after: Model,
  parts: readonly EntityId[],
): Violation | undefined {
  for (const id of parts) {
    const was = placement(before, id);
    const now = placement(after, id);
    const from = was?.position;
    const to = now?.position;
    if (!from || !to || !was || !now) continue;
    const by: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const turned = Math.abs(normalizeYaw(now.yaw - was.yaw)) > 1e-9;
    const half: Vec3 = [by[0] / 2, by[1] / 2, by[2] / 2];
    const blocked = turned
      ? (obstacleOnTheWay(before, [id], half) ??
        obstacleOnTheWay(after, [id], [-half[0], -half[1], -half[2]]))
      : obstacleOnTheWay(before, [id], by);
    if (blocked) return refusalFor(before, blocked);
  }
  return undefined;
}
