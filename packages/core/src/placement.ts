import type {
  ConnectorRef,
  EntityId,
  Mate,
  Model,
  Transform,
  Vec3,
} from "./api.js";
import {
  type Frame,
  localFrame,
  lookupConnector,
  normalizeYaw,
  refLabel,
  rotateY,
} from "./connectors.js";

/** Loops must close within this distance (metres) ... */
export const POSITION_TOLERANCE = 1e-4;
/** ... and this angle (radians). */
export const ANGLE_TOLERANCE = 1e-6;

export interface Inconsistency {
  a: ConnectorRef;
  b: ConnectorRef;
  message: string;
}

export interface Solution {
  placements: Map<EntityId, Frame>;
  /** For each placed entity, the anchored entity its placement was derived from. */
  anchors: Map<EntityId, EntityId>;
  inconsistencies: Inconsistency[];
}

function ref(entity: EntityId, mate: Mate): ConnectorRef {
  return mate.at
    ? { entity, connector: mate.connector, at: mate.at }
    : { entity, connector: mate.connector };
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function worldFrame(placement: Frame, local: Frame): Frame {
  return {
    position: add(placement.position, rotateY(local.position, placement.yaw)),
    yaw: placement.yaw + local.yaw,
  };
}

/** The placement of a part whose connector (local frame `local`) must sit at `world`. */
function placementFor(world: Frame, local: Frame): Frame {
  const yaw = world.yaw - local.yaw;
  const offset = rotateY(local.position, yaw);
  return {
    position: [
      world.position[0] - offset[0],
      world.position[1] - offset[1],
      world.position[2] - offset[2],
    ],
    yaw,
  };
}

function connectorFrame(model: Model, r: ConnectorRef): Frame | undefined {
  const found = lookupConnector(model, r);
  return found.ok ? localFrame(found.def, r.at) : undefined;
}

/**
 * Walks the mate graph from every anchored entity (one with an explicit transform) and
 * places what it reaches. Mates that reach an already placed entity are loop closures;
 * those that disagree beyond the tolerance are reported. Pure.
 */
export function solve(model: Model): Solution {
  const placements = new Map<EntityId, Frame>();
  const anchors = new Map<EntityId, EntityId>();
  const inconsistencies: Inconsistency[] = [];
  const reported = new Set<string>();
  const queue: EntityId[] = [];

  for (const entity of model.entities.values()) {
    const transform = entity.components.transform;
    if (transform) {
      placements.set(entity.id, {
        position: transform.position,
        yaw: normalizeYaw(transform.yaw ?? 0),
      });
      anchors.set(entity.id, entity.id);
      queue.push(entity.id);
    }
  }

  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const placement = placements.get(next);
    const mates = model.entities.get(next)?.components.mates ?? [];
    if (!placement) continue;

    for (const mate of mates) {
      const mine = ref(next, mate);
      const theirs = mate.other;
      const mineLocal = connectorFrame(model, mine);
      const theirsLocal = connectorFrame(model, theirs);
      if (!mineLocal || !theirsLocal) continue;

      // The connector frames coincide, so the other part's placement follows.
      const expected = placementFor(
        worldFrame(placement, mineLocal),
        theirsLocal,
      );
      const existing = placements.get(theirs.entity);
      if (!existing) {
        placements.set(theirs.entity, {
          ...expected,
          yaw: normalizeYaw(expected.yaw),
        });
        anchors.set(theirs.entity, anchors.get(next) as EntityId);
        queue.push(theirs.entity);
        continue;
      }

      const gap = distance(existing.position, expected.position);
      const turn = Math.abs(normalizeYaw(existing.yaw - expected.yaw));
      const key = [refLabel(mine), refLabel(theirs)].sort().join(" | ");
      if (
        (gap > POSITION_TOLERANCE || turn > ANGLE_TOLERANCE) &&
        !reported.has(key)
      ) {
        reported.add(key);
        const first = anchors.get(next) as EntityId;
        const second = anchors.get(theirs.entity) as EntityId;
        const where =
          first === second
            ? `Both are placed from ${first}, whose mates form a loop that does not close.`
            : `They are placed from different anchored parts, ${first} and ${second}: check where those are placed.`;
        inconsistencies.push({
          a: mine,
          b: theirs,
          message: `${refLabel(mine)} and ${refLabel(theirs)} do not meet: ${gap.toFixed(4)} m and ${turn.toFixed(4)} rad off. ${where}`,
        });
      }
    }
  }
  return { placements, anchors, inconsistencies };
}

/** Where an entity is in the world, derived from its mates. Throws if it is not placed. */
export function worldTransform(
  model: Model,
  id: EntityId,
): Required<Transform> {
  if (!model.entities.has(id)) throw new Error(`Unknown entity ${id}`);
  const placement = solve(model).placements.get(id);
  if (!placement) throw new Error(`Entity ${id} is not placed`);
  return placement;
}
