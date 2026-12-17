// When mated parts separate (see "When do mated parts separate?" in the spec): a mate of
// a kind that says the one way it releases (`ConnectorKind.releases`), such as a brick's
// studs, holds the part beyond it in every other way, so that part comes along. Pure:
// it reads connectors, their kinds and frames, never what a thing is.

import {
  type ConnectorRef,
  connectorDefinition,
  type EntityId,
  type Model,
  type Vec3,
} from "@space-model/core";
import { heldBy } from "./assembly.js";
import { placement } from "./connectors.js";
import { frameOf, worldOf } from "./hosts.js";
import { partsOf } from "./references.js";

/** A mate between a part that moves and one that stays, and the way it releases. */
interface Crossing {
  /** The moving part's connector. */
  readonly mine: ConnectorRef;
  /** The connector of the part that stays. */
  readonly theirs: ConnectorRef;
  /** The way the moving part comes away from it, a unit vector in the world. */
  readonly way: Vec3;
}

/**
 * The way a part mated with `ref` comes away from it, in the world, if its kind says
 * (`releases`): straight up, straight down, or the way the connector's frame faces.
 * Undefined for a kind that says nothing, whose mates come apart any way.
 */
export function releaseOf(model: Model, ref: ConnectorRef): Vec3 | undefined {
  const def = connectorDefinition(model, ref);
  const releases = def && model.connectorKinds.get(def.kind)?.releases;
  if (!def || releases === undefined) return undefined;
  if (releases === "up") return [0, 1, 0];
  if (releases === "down") return [0, -1, 0];
  const at = placement(model, ref.entity);
  if (!at) return undefined;
  const yaw = worldOf(at, frameOf(def)).yaw;
  return [Math.sin(yaw), 0, Math.cos(yaw)];
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const same = (a: Vec3, b: Vec3) => dot(a, b) > 1 - 1e-9;

/** The mates between `inside` and the rest whose kind says how they release. */
function crossingOf(model: Model, inside: ReadonlySet<EntityId>): Crossing[] {
  const out: Crossing[] = [];
  for (const part of inside) {
    for (const m of model.entities.get(part)?.components.mates ?? []) {
      if (inside.has(m.other.entity)) continue;
      const way = releaseOf(model, m.other);
      if (way === undefined) continue;
      out.push({
        mine: { entity: part, connector: m.connector },
        theirs: m.other,
        way,
      });
    }
  }
  return out;
}

/** What moves when `inside` is moved by `by`, or why it cannot be (see `whatMoves`). */
export type Moving =
  | { readonly ok: true; readonly inside: ReadonlySet<EntityId> }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly entity: EntityId;
    };

/**
 * What moves when `inside` is moved by `by` (metres, in the world), decided with the
 * owner 14 and 17 Dec 2026 (see "When do mated parts separate?" in the spec). Each mate
 * between what moves and the rest whose kind says how it releases is judged: the move
 * is pulled the way, among theirs, nearest to it (not against it), so a brick dragged
 * sideways off its studs lifts off them; the mates that release that way open, and every
 * other holds, so the part beyond it, with everything in it, comes along. That repeats
 * until every such mate at the edge opens. Mates whose kind says nothing open any way.
 * Refused as `held-in-place` where what comes along cannot move on its own, such as a
 * bookcase's side panel, or is not placed.
 */
export function whatMoves(
  model: Model,
  inside: ReadonlySet<EntityId>,
  by: Vec3,
): Moving {
  const out = new Set(inside);
  const length = Math.hypot(by[0], by[1], by[2]);
  const toward: Vec3 =
    length === 0 ? [0, 0, 0] : [by[0] / length, by[1] / length, by[2] / length];
  let pull: Vec3 | undefined;
  for (;;) {
    const crossing = crossingOf(model, out);
    if (crossing.length === 0) return { ok: true, inside: out };
    // The way it is pulled: of those at the edge, the nearest to the move, not against
    // it; once chosen it stays, so what is clamped on the other side comes along.
    if (pull === undefined) {
      const ways = crossing
        .map((c) => c.way)
        .filter((w) => dot(w, toward) > -1e-9)
        .sort(
          (a, b) =>
            dot(b, toward) - dot(a, toward) ||
            b[1] - a[1] ||
            b[0] - a[0] ||
            b[2] - a[2],
        );
      pull = ways[0];
    }
    const held = crossing.filter(
      (c) => pull === undefined || !same(c.way, pull),
    );
    if (held.length === 0) return { ok: true, inside: out };
    for (const { theirs, mine } of held) {
      const other = theirs.entity;
      const holder = heldBy(model, other);
      if (holder !== undefined || !placement(model, other)) {
        const label = (id: EntityId) =>
          model.entities.get(id)?.components.label ?? id;
        return {
          ok: false,
          code: "held-in-place",
          message: `${label(mine.entity)} is held by ${label(other)}, which cannot move with it`,
          entity: mine.entity,
        };
      }
      for (const part of partsOf(model, other)) out.add(part);
    }
  }
}
