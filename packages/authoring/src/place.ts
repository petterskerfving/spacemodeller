// The place intent (see "Three intents, and where behaviour code lives" in the spec):
// one function every client calls to put a catalog item in the model, whatever it is.
// Placing is creating, then landing: the item is made where it is asked to go, and lands
// as a moved one would, so placing and transforming agree about every spot. Nothing here
// asks what a thing is to choose what to do.

import type {
  Command,
  ConnectorDef,
  ConnectorRef,
  EntityId,
  TypeRef,
  Vec3,
  Violation,
} from "@space-model/core";
import { connectorsOf, covers, isLevel, type Model } from "@space-model/core";
import { compatibleKinds, placement } from "./connectors.js";
import { normalizeYaw, rotateY, unit } from "./hosts.js";
import { landOn } from "./landing.js";
import { surfaceHit } from "./lines.js";
import { holdUnderMade } from "./runs.js";
import { type ActionResult, act, type Session } from "./session.js";
import { fillTemplate } from "./templates.js";

/** Why a part made where it is asked cannot stay there until it lands. */
const IN_THE_WAY = new Set(["parts-overlap", "crosses-obstacle"]);

/** A ray in the world, such as the one under a pointer: where from, and which way. */
export interface Ray {
  readonly origin: Vec3;
  readonly direction: Vec3;
}

/** How a client asks for a place: what its gesture gives. */
export interface PlaceAsk {
  /** Where it is asked to go, as a point in the world (metres). */
  readonly at?: Vec3;
  /**
   * Where it is asked to go, as a ray, such as the pointer's: where the ray first meets
   * a surface it can stand by. Used where it meets one; otherwise `at`.
   */
  readonly aim?: Ray;
  /** Which way it faces, anticlockwise seen from above (radians); +z by default. */
  readonly yaw?: number;
  /** The step the asked point snaps to along a surface (metres), if it does. */
  readonly step?: number;
  /** Whether places near where it goes draw it in, as a set's free slot does. */
  readonly snap?: boolean;
  /**
   * The connector it is asked to mate with, such as the side of a section to go into
   * the row's seam beside it (see `LandingAsk.onto`): where the landing offers places
   * mating with it, it goes to the nearest of those.
   */
  readonly onto?: ConnectorRef;
}

/**
 * Puts a new `item`, a type or a template, in the model, as one step (decided with the
 * owner 18 Dec 2026, see "The place intent" in the spec): it is made where it is asked to
 * go, facing `yaw`, and lands as a moved one would (`landOn`), at the nearest place where
 * all its required connectors mate.
 */
export function place(
  session: Session,
  item: TypeRef,
  ask: PlaceAsk,
): ActionResult {
  const model = session.editor.model;
  const template = model.templates.get(item);
  const type = model.types.get(item);
  if (!template && !type)
    return refusal("unknown-type", `${item} is not installed`);
  const yaw = normalizeYaw(ask.yaw ?? 0);
  const aimed = ask.aim && aimedAt(session, item, ask.aim, yaw, ask.step);
  const at = aimed?.at ?? ask.at;
  if (!at)
    return refusal(
      "nowhere-asked",
      `${template?.label ?? type?.label ?? item}: point at where it goes`,
    );
  return act(session, (editor, make) => {
    // Made where it is asked to go; where something is in the way there, past
    // everything in the model instead, and moved back by the landing, as a moved one
    // would be. Made once, past everything, and then put where it is asked to go.
    const away = pastEverything(model);
    const scratch = editor.fork();
    const commands: Command[] = [];
    const created: EntityId[] = [];
    let id: EntityId;
    const transform = { position: [away, at[1], at[2]] as Vec3, yaw };
    if (template) {
      const group = fillTemplate(scratch, make, commands, created, item, {
        transform,
      });
      if (typeof group !== "string") return group;
      id = group;
    } else {
      const part = make.part(item, { transform });
      const result = scratch.dispatch(part);
      if (!result.ok) return result;
      commands.push(part);
      created.push(part.id);
      id = part.id;
    }
    const there = commands.map((c) =>
      c.type === "CreateEntity" && c.id === id
        ? { ...c, transform: { position: at, yaw } }
        : c,
    );
    const tried = editor.fork();
    const fits = sendAll(tried, there);
    // In the way of another part, or of a wall it would cross (see "Walls keep
    // furniture out" in the spec), until it lands.
    if (fits && !fits.violations.some((v) => IN_THE_WAY.has(v.code)))
      return fits;
    const making = fits ? commands : there;
    const failed = sendAll(editor, making);
    if (failed) return failed;
    commands.splice(0, commands.length, ...making);
    const by: Vec3 = fits ? [at[0] - away, 0, 0] : [0, 0, 0];
    const landed = landOn(editor, id, by, ask.step, false, {
      ...(ask.snap ? { snap: true } : {}),
      ...(ask.onto ? { onto: ask.onto } : {}),
      ...(aimed ? { aimed: aimed.on } : {}),
      made: true,
    });
    if (!landed.ok) return landed;
    // What it can hold and was there first, such as a hood over a stove placed under it,
    // it takes as one moved there would.
    const held: Command[] = [];
    holdUnderMade(editor, held, created);
    const label = editor.model.entities.get(id)?.components.label ?? id;
    // Named as the landing names where it went, as "Add Chair 3 to Dining set 1".
    return {
      ok: true,
      commands: [...commands, ...landed.commands, ...held],
      label: landed.label?.replace(/^Move /, "Add ") ?? `Add ${label}`,
      entity: id,
      created,
    };
  });
}

/**
 * Where `item`, facing `yaw`, is asked to go by `ray`: where the ray first meets, from
 * its front and within its ends, a surface that a point connector of the item (or of a
 * part its template fills) mates with, such as a top for a vase, a wall for a wall
 * cabinet or the floor for a chair, along and up it in whole `step`s from the surface's
 * own place; its middle there, seen along the surface, so it is drawn round the pointer.
 * With it, the connector met there (`on`). Undefined where the ray meets no such surface.
 */
function aimedAt(
  session: Session,
  item: TypeRef,
  ray: Ray,
  yaw: number,
  step?: number,
): { at: Vec3; on: ConnectorRef } | undefined {
  const model = session.editor.model;
  const template = model.templates.get(item);
  const types = template
    ? template.slots.flatMap((s) => (s.fill === undefined ? [] : [s.fill]))
    : [item];
  const kinds = new Set<string>();
  for (const type of types)
    for (const def of model.types.get(type)?.connectors ?? [])
      if (!def.line && !def.surface && !def.grid && !def.snap)
        for (const k of compatibleKinds(model, def.kind)) kinds.add(k);
  let best:
    | {
        distance: number;
        along: number;
        up: number;
        axes: Axes;
        foot: boolean;
        on: ConnectorRef;
      }
    | undefined;
  for (const [id] of model.entities) {
    const offered = connectorsOf(model, id);
    for (const mine of offered) {
      // A surface it mates is met where the ray meets it. A line it mates is met through
      // the surface rising from it, the two sharing a start and a direction, as a wall
      // rises from its foot along the floor: the ray's point brought down to the line.
      const foot = mine.line !== undefined;
      const def = foot ? risingFrom(offered, mine) : mine;
      if (!def?.surface || !kinds.has(mine.kind)) continue;
      const ref = { entity: id, connector: def.name };
      const hit = surfaceHit(model, ref, ray.origin, ray.direction);
      // A level surface, such as a top or a floor, is met from above; another, such as
      // a wall, from the side it faces.
      const front = isLevel(def.surface)
        ? unit(ray.direction)[1] < 0
        : hit?.fromFront;
      if (!hit || !front || (best && best.distance <= hit.distance)) continue;
      const [lo, hi] = def.surface.ends ?? [-Infinity, Infinity];
      const [low, high] = def.surface.upEnds ?? [-Infinity, Infinity];
      if (hit.along < lo || hit.along > hi || hit.up < low || hit.up > high)
        continue;
      // Where its own domain says the surface reaches, as a room's floor ends at its
      // walls: a storey's floor is not met beside its room.
      const d = unit(ray.direction);
      const point: Vec3 = [
        ray.origin[0] + d[0] * hit.distance,
        ray.origin[1] + d[1] * hit.distance,
        ray.origin[2] + d[2] * hit.distance,
      ];
      if (!covers(model, ref, point)) continue;
      const on = { entity: id, connector: mine.name };
      best = { ...hit, axes: axesOf(model, ref), foot, on };
    }
  }
  if (!best) return undefined;
  const d = unit(ray.direction);
  const { a, b, n } = best.axes;
  const met = best.foot ? 0 : best.up;
  const hit: Vec3 = [
    ray.origin[0] + d[0] * best.distance - (best.up - met) * b[0],
    ray.origin[1] + d[1] * best.distance - (best.up - met) * b[1],
    ray.origin[2] + d[2] * best.distance - (best.up - met) * b[2],
  ];
  // Its middle there, seen along the surface: off it by the middle's part along it.
  const envelope = template ? undefined : model.types.get(item)?.envelope;
  let off: Vec3 = [0, 0, 0];
  if (envelope) {
    const min = envelope.min ?? [0, 0, 0];
    const c = rotateY(
      [
        min[0] + envelope.size[0] / 2,
        min[1] + envelope.size[1] / 2,
        min[2] + envelope.size[2] / 2,
      ],
      yaw,
    );
    // On a line, only its middle's part along the line.
    const k = dot(c, n);
    const j = best.foot ? dot(c, b) : 0;
    off = [
      c[0] - k * n[0] - j * b[0],
      c[1] - k * n[1] - j * b[1],
      c[2] - k * n[2] - j * b[2],
    ];
  }
  // Its origin in whole steps along and up the surface; on a line, along it only.
  const along = best.along - dot(off, a);
  const up = best.foot ? 0 : met - dot(off, b);
  const round = (v: number) => (step ? Math.round(v / step) * step + 0 - v : 0);
  const da = round(along);
  const db = round(up);
  const at: Vec3 = [
    hit[0] - off[0] + da * a[0] + db * b[0],
    hit[1] - off[1] + da * a[1] + db * b[1],
    hit[2] - off[2] + da * a[2] + db * b[2],
  ];
  return { at, on: best.on };
}

const dot = (p: Vec3, q: Vec3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];

/**
 * The surface among `offered` that rises from `line`: one starting where it starts, in its
 * direction, at its yaw. Read from the connectors alone, whatever offers them.
 */
function risingFrom(
  offered: readonly ConnectorDef[],
  line: ConnectorDef,
): ConnectorDef | undefined {
  const same = (p: Vec3, q: Vec3) =>
    Math.abs(p[0] - q[0]) < 1e-9 &&
    Math.abs(p[1] - q[1]) < 1e-9 &&
    Math.abs(p[2] - q[2]) < 1e-9;
  return offered.find(
    (o) =>
      o.surface !== undefined &&
      line.line !== undefined &&
      same(o.frame.position, line.frame.position) &&
      Math.abs((o.frame.yaw ?? 0) - (line.frame.yaw ?? 0)) < 1e-9 &&
      same(o.surface.direction, line.line.direction),
  );
}

/** Sends `commands` to `editor` in turn; the first refusal, if any. */
function sendAll(
  editor: { dispatch(command: Command): ActionResultLike },
  commands: readonly Command[],
): { ok: false; violations: readonly Violation[] } | undefined {
  for (const command of commands) {
    const r = editor.dispatch(command);
    if (!r.ok) return r;
  }
  return undefined;
}

type ActionResultLike =
  | { ok: true }
  | { ok: false; violations: readonly Violation[] };

/** An x past everything placed in `model` (metres), by a margin: out of the way. */
function pastEverything(model: Model): number {
  let x = 0;
  for (const [id] of model.entities) {
    const at = placement(model, id);
    if (at) x = Math.max(x, Math.abs(at.position[0]));
  }
  return x + 1000;
}

/** A placed surface's directions in the world: along it, up it, and its normal. */
interface Axes {
  readonly a: Vec3;
  readonly b: Vec3;
  readonly n: Vec3;
}

/** The directions of the placed surface `ref` in the world. */
function axesOf(
  model: Model,
  ref: { entity: EntityId; connector: string },
): Axes {
  const def = connectorsOf(model, ref.entity).find(
    (d) => d.name === ref.connector,
  );
  const yaw = placement(model, ref.entity)?.yaw ?? 0;
  const a = unit(rotateY(def?.surface?.direction ?? [1, 0, 0], yaw));
  const b = unit(rotateY(def?.surface?.up ?? [0, 0, 1], yaw));
  const n = unit([
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]);
  return { a, b, n };
}

function refusal(
  code: string,
  message: string,
  entity?: EntityId,
): { ok: false; violations: readonly Violation[] } {
  return {
    ok: false,
    violations: [
      { code, message, ...(entity === undefined ? {} : { entity }) },
    ],
  };
}
