// Arrangements: how the articles of a slot group move together when the group is
// transformed (decided with the owner 20 Dec 2026, see "Moving a whole slot type" in the
// spec). A slot group's `arrangement` names a registered behaviour whose `moved`
// lifecycle function says where each article goes; `moveMembers` turns that into the
// commands, moving each article's transform and its mates on a floor or a top together.
// A slot group that names none takes `rigid`, which the core always knows. Pure.

import type {
  Behaviour,
  Command,
  ConnectorRef,
  Entity,
  EntityId,
  Mate,
  Model,
  Reaction,
  Transform,
  Vec3,
  Violation,
} from "./api.js";
import {
  connectorDefinition,
  isLevel,
  normalizeYaw,
  rotateY,
} from "./connectors.js";
import { solve } from "./placement.js";

/** A place in the world: a position and a yaw. */
export type Place = Required<Transform>;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
};

function refusal(code: string, message: string, entity: EntityId): Reaction {
  const violation: Violation = { code, message, entity };
  return { refuse: [violation] };
}

/** A place given relative to `frame`, in the world. */
function inWorld(frame: Place, local: Place): Place {
  const p = rotateY(local.position, frame.yaw);
  return {
    position: [
      frame.position[0] + p[0],
      frame.position[1] + p[1],
      frame.position[2] + p[2],
    ],
    yaw: frame.yaw + local.yaw,
  };
}

/** `world` relative to `frame`. */
function relative(frame: Place, world: Place): Transform {
  return {
    position: rotateY(sub(world.position, frame.position), -frame.yaw),
    yaw: normalizeYaw(world.yaw - frame.yaw),
  };
}

const placeOf = (t: Transform | undefined): Place | undefined =>
  t && { position: t.position, yaw: t.yaw ?? 0 };

/**
 * Where on the line or surface `other` the connector `own` of a part standing at `at`
 * sits, as a mate stores it; undefined where `other` is neither a line nor a surface.
 */
function mateAt(
  model: Model,
  places: ReadonlyMap<EntityId, Place>,
  own: ConnectorRef,
  other: ConnectorRef,
  at: Place,
): { along: number; up?: number; yaw?: number } | undefined {
  const ownDef = connectorDefinition(model, own);
  const otherDef = connectorDefinition(model, other);
  const host = places.get(other.entity);
  if (!ownDef || !otherDef || !host) return undefined;
  const flat = otherDef.surface ?? otherDef.line;
  if (!flat) return undefined;
  const frame = inWorld(host, placeOf(otherDef.frame) as Place);
  const point = inWorld(at, placeOf(ownDef.frame) as Place);
  const local = rotateY(sub(point.position, frame.position), -frame.yaw);
  const along = dot(local, unit(flat.direction));
  if (!otherDef.surface) return { along };
  const up = dot(local, unit(otherDef.surface.up));
  const yaw = normalizeYaw(point.yaw - frame.yaw);
  return isLevel(otherDef.surface) && Math.abs(yaw) > 1e-12
    ? { along, up, yaw }
    : { along, up };
}

const refOf = (entity: EntityId, mate: Mate): ConnectorRef =>
  mate.at
    ? { entity, connector: mate.connector, at: mate.at }
    : { entity, connector: mate.connector };

/**
 * The commands that move each article of `group` to the place `to` gives it, from where
 * it stands in the world: for one with a transform of its own, its mates on a line or a
 * surface (a floor, a top) are let go of, its transform moved, and the mates made again
 * where it now stands; for one placed by such a mate alone, the mate slides there, all
 * such in one `Slide`. Its other mates stay. Refused for an article that is not placed,
 * or is placed by nothing these can move. For arrangements to share.
 */
export function moveMembers(
  model: Model,
  group: EntityId,
  to: (world: Place, member: EntityId) => Place,
): Reaction {
  const { placements } = solve(model);
  const members = model.entities.get(group)?.components.members ?? [];
  const next = new Map<EntityId, Place>();
  for (const member of members) {
    const at = placements.get(member);
    if (!at) return refusal("not-placed", `${member} is not placed`, member);
    const place = to({ position: at.position, yaw: at.yaw }, member);
    next.set(member, {
      position: place.position,
      yaw: normalizeYaw(place.yaw),
    });
  }
  // What a member's mates meet is where it stands after the move, if it moves too.
  const after = new Map<EntityId, Place>(placements);
  for (const [member, place] of next) after.set(member, place);

  const commands: Command[] = [];
  const slides: {
    from: ConnectorRef;
    to: ConnectorRef;
    along: number;
    up?: number;
    yaw?: number;
  }[] = [];
  for (const member of members) {
    const place = next.get(member) as Place;
    const c = model.entities.get(member)?.components;
    const moving = (c?.mates ?? []).flatMap((mate) => {
      const own = refOf(member, mate);
      const where = mateAt(model, after, own, mate.other, place);
      return where ? [{ own, other: mate.other, where }] : [];
    });
    if (c?.transform) {
      const parent =
        c.parent === undefined ? undefined : placements.get(c.parent);
      if (c.parent !== undefined && !parent)
        return refusal("not-placed", `${c.parent} is not placed`, c.parent);
      for (const m of moving)
        commands.push({ type: "Disconnect", from: m.own, to: m.other });
      commands.push({
        type: "MoveEntity",
        entity: member,
        transform: parent
          ? relative(parent, place)
          : { position: place.position, yaw: place.yaw },
      });
      for (const m of moving)
        commands.push({
          type: "Connect",
          from: m.own,
          to: m.other,
          ...m.where,
        });
      continue;
    }
    if (moving.length === 0)
      return refusal(
        "not-movable",
        `${member} is placed by nothing that can move it with ${group}`,
        member,
      );
    for (const m of moving)
      slides.push({ from: m.own, to: m.other, ...m.where });
  }
  const [first, ...rest] = slides;
  if (first)
    commands.push({
      type: "Slide",
      ...first,
      ...(rest.length > 0 ? { with: rest } : {}),
    });
  return commands;
}

/**
 * The arrangement a slot group takes when its template names none: its articles move
 * rigidly with the group, by `by`, and turned about the group's origin by `turn`. It has
 * no front of its own, so it refuses `forward` (`no-forward`).
 */
export const rigid: Behaviour<Record<string, never>> = {
  type: "rigid",
  parse: () => ({ ok: true, params: {} }),
  moved(entity: Entity, model: Model, _params, ask) {
    if (ask.forward)
      return refusal(
        "no-forward",
        `${entity.components.label ?? entity.id} has no arrangement that says which way is forward, so it does not move forward or back`,
        entity.id,
      );
    const origin = solve(model).placements.get(entity.id);
    if (!origin)
      return refusal("not-placed", `${entity.id} is not placed`, entity.id);
    const turn = ask.turn ?? 0;
    return moveMembers(model, entity.id, (world) => {
      const off = rotateY(sub(world.position, origin.position), turn);
      return {
        position: [
          origin.position[0] + off[0] + ask.by[0],
          origin.position[1] + off[1] + ask.by[1],
          origin.position[2] + off[2] + ask.by[2],
        ],
        yaw: world.yaw + turn,
      };
    });
  },
};

/** The arrangement `entity` takes, if it is a slot group: its own, or `rigid`. */
export function arrangementOf(entity: Entity): string | undefined {
  const c = entity.components;
  return c.slotType === undefined ? undefined : (c.arrangement ?? rigid.type);
}
