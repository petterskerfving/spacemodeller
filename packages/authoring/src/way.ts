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
 * through a wall: the refusal if so.
 */
export function wayTo(
  before: Model,
  after: Model,
  parts: readonly EntityId[],
): Violation | undefined {
  for (const id of parts) {
    const from = placement(before, id)?.position;
    const to = placement(after, id)?.position;
    if (!from || !to) continue;
    const by: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const blocked = obstacleOnTheWay(before, [id], by);
    if (blocked) return refusalFor(before, blocked);
  }
  return undefined;
}
