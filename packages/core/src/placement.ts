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
import { domainPlacement } from "./domains.js";

/** Loops must close within this distance (metres) ... */
export const POSITION_TOLERANCE = 1e-4;
/** ... and this angle (radians). */
export const ANGLE_TOLERANCE = 1e-6;

export interface Inconsistency {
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

/** A frame given relative to `placement`, expressed in the world. */
export function worldFrame(placement: Frame, local: Frame): Frame {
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

/** A connector's local frame; on a line or surface, at the mate's place (and turn) on it. */
function connectorFrame(
  model: Model,
  r: ConnectorRef,
  along?: number,
  up?: number,
  turn?: number,
): Frame | undefined {
  const found = lookupConnector(model, r);
  return found.ok ? localFrame(found.def, r.at, along, up, turn) : undefined;
}

/** `world` expressed relative to `placement`: the inverse of `worldFrame`. */
export function relativeFrame(placement: Frame, world: Frame): Frame {
  return {
    position: rotateY(
      [
        world.position[0] - placement.position[0],
        world.position[1] - placement.position[1],
        world.position[2] - placement.position[2],
      ],
      -placement.yaw,
    ),
    yaw: normalizeYaw(world.yaw - placement.yaw),
  };
}

/** How far apart two placements are, or undefined when they agree within tolerance. */
function disagreement(a: Frame, b: Frame): string | undefined {
  const gap = distance(a.position, b.position);
  const turn = Math.abs(normalizeYaw(a.yaw - b.yaw));
  return gap > POSITION_TOLERANCE || turn > ANGLE_TOLERANCE
    ? `${gap.toFixed(4)} m and ${turn.toFixed(4)} rad off`
    : undefined;
}

/**
 * Walks the mate graph and transform parent links from every anchored entity (one with an
 * explicit transform and no parent) and places what it reaches. A child is placed from its
 * parent by its transform, or where a domain module places it when it has none (see
 * `DomainModule.place`), never the other way round. Mates or parent links that reach an
 * already placed entity close a loop; those that disagree beyond the tolerance are
 * reported. Pure.
 */
export function solve(model: Model): Solution {
  const placements = new Map<EntityId, Frame>();
  const anchors = new Map<EntityId, EntityId>();
  const inconsistencies: Inconsistency[] = [];
  const reported = new Set<string>();
  const queue: EntityId[] = [];
  const children = new Map<EntityId, EntityId[]>();

  for (const entity of model.entities.values()) {
    const { transform, parent } = entity.components;
    if (parent !== undefined) {
      children.set(parent, [...(children.get(parent) ?? []), entity.id]);
      continue;
    }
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
      const mineLocal = connectorFrame(
        model,
        mine,
        mate.along,
        mate.up,
        mate.turn,
      );
      const theirsLocal = connectorFrame(
        model,
        theirs,
        mate.along,
        mate.up,
        mate.turn,
      );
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

      const off = disagreement(existing, expected);
      const key = [refLabel(mine), refLabel(theirs)].sort().join(" | ");
      if (off && !reported.has(key)) {
        reported.add(key);
        const first = anchors.get(next) as EntityId;
        const second = anchors.get(theirs.entity) as EntityId;
        const where =
          first === second
            ? `Both are placed from ${first}, whose mates form a loop that does not close.`
            : `They are placed from different anchored parts, ${first} and ${second}: check where those are placed.`;
        inconsistencies.push({
          message: `${refLabel(mine)} and ${refLabel(theirs)} do not meet: ${off}. ${where}`,
        });
      }
    }

    for (const child of children.get(next) ?? []) {
      // A child without a transform may be placed by a domain module instead.
      const local =
        model.entities.get(child)?.components.transform ??
        domainPlacement(model, child);
      if (!local) continue;
      const expected = worldFrame(placement, {
        position: local.position,
        yaw: local.yaw ?? 0,
      });
      const existing = placements.get(child);
      if (!existing) {
        placements.set(child, { ...expected, yaw: normalizeYaw(expected.yaw) });
        anchors.set(child, anchors.get(next) as EntityId);
        queue.push(child);
        continue;
      }
      const off = disagreement(existing, expected);
      if (off) {
        inconsistencies.push({
          message: `${child} is not where its transform relative to its parent ${next} puts it: ${off}. Its mates place it from ${anchors.get(child)}.`,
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
