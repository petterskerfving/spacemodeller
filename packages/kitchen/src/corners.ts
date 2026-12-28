// Where click to add puts a kitchen section first (decided with the owner 23 Dec 2026, see
// "A domain chooses the first place" under "Click to add" in the spec): a kitchen is
// planned from a corner and out, and a tall unit goes in a corner. The catalog attaches
// these behaviours to the sections that want them; nothing here asks what a section is.
// It reads only where the places are: the line a section stands on by its back, where
// that line ends, and what else stands on it.

import type { PlaceOption } from "@space-model/authoring";
import {
  type Behaviour,
  type ConnectorRef,
  connectorDefinition,
  connectorsOf,
  type DomainModule,
  type Entity,
  type EntityId,
  lineSpan,
  type Model,
  rowOf,
  type Vec3,
  worldTransform,
} from "@space-model/core";

/** The behaviours' names, as the catalog attaches them. */
export const FROM_CORNER = "kitchen/from-corner";
export const IN_CORNER = "kitchen/in-corner";

/** How near two points or an end must be to count as one (metres). */
const NEAR = 1e-3;

/** A line in the world: where `t` along it is `origin + t·direction`, within `span`. */
interface WorldLine {
  readonly ref: ConnectorRef;
  readonly kind: string;
  readonly origin: Vec3;
  readonly direction: Vec3;
  readonly span: readonly [number, number];
}

function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function at(line: WorldLine, t: number): Vec3 {
  const { origin: o, direction: d } = line;
  return [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
}

/** The bounded line connector `ref` in the world; undefined for any other connector. */
function worldLine(model: Model, ref: ConnectorRef): WorldLine | undefined {
  const def = connectorDefinition(model, ref);
  const span = def?.line && lineSpan(def.line);
  if (!def?.line || !span?.every(Number.isFinite)) return undefined;
  const where = worldTransform(model, ref.entity);
  // A line runs along its direction in the axes of the part it is on.
  const d = rotateY(def.line.direction, where.yaw);
  const n = Math.hypot(...d);
  const p = rotateY(def.frame.position, where.yaw);
  return {
    ref,
    kind: def.kind,
    origin: [
      where.position[0] + p[0],
      where.position[1] + p[1],
      where.position[2] + p[2],
    ],
    direction: [d[0] / n, d[1] / n, d[2] / n],
    span,
  };
}

/** Every bounded line in `model` of connector kind `kind`. */
function linesOfKind(model: Model, kind: string): WorldLine[] {
  const out: WorldLine[] = [];
  for (const [entity] of model.entities)
    for (const def of connectorsOf(model, entity)) {
      if (def.kind !== kind) continue;
      const line = worldLine(model, { entity, connector: def.name });
      if (line) out.push(line);
    }
  return out;
}

/** Where `entity`'s envelope reaches along `line`, from below to above; undefined without one. */
function extentOn(
  model: Model,
  entity: EntityId,
  line: WorldLine,
): readonly [number, number] | undefined {
  const type = model.entities.get(entity)?.components.instanceOf;
  const envelope =
    type === undefined ? undefined : model.types.get(type)?.envelope;
  if (!envelope) return undefined;
  const where = worldTransform(model, entity);
  const { size, min = [0, 0, 0] } = envelope;
  const ts = [min[0], min[0] + size[0]].flatMap((x) =>
    [min[2], min[2] + size[2]].map((z) => {
      const p = rotateY([x, 0, z], where.yaw);
      return dot(
        sub(
          [where.position[0] + p[0], 0, where.position[2] + p[2]],
          [line.origin[0], 0, line.origin[2]],
        ),
        line.direction,
      );
    }),
  );
  return [Math.min(...ts), Math.max(...ts)];
}

/** The line `entity` stands on by its row's back, in the world, if it is a bounded line. */
function standingLine(model: Model, entity: EntityId): WorldLine | undefined {
  const e = model.entities.get(entity);
  const back = rowOf(model, e?.components.instanceOf)?.back;
  const mate = e?.components.mates?.find((m) => m.connector === back);
  return mate && worldLine(model, mate.other);
}

/** A corner: where `line` ends at `end` (an end of its span), square to another line. */
interface Corner {
  readonly line: WorldLine;
  readonly end: number;
  readonly other: WorldLine;
  readonly otherEnd: number;
  readonly point: Vec3;
}

/**
 * The square corners at the ends of `line`: where another line of its kind ends within a
 * millimetre of one of its ends and runs square to it, such as two walls' feet meeting.
 */
function cornersOf(model: Model, line: WorldLine): Corner[] {
  const out: Corner[] = [];
  const others = linesOfKind(model, line.kind).filter(
    (l) =>
      l.ref.entity !== line.ref.entity ||
      l.ref.connector !== line.ref.connector,
  );
  for (const end of line.span) {
    const point = at(line, end);
    for (const other of others) {
      if (Math.abs(dot(line.direction, other.direction)) > NEAR) continue;
      const otherEnd = other.span.find(
        (e) => Math.hypot(...sub(at(other, e), point)) < NEAR,
      );
      if (otherEnd !== undefined)
        out.push({ line, end, other, otherEnd, point });
    }
  }
  return out;
}

/**
 * How far `line` runs free from its end `end` (metres): to the first part standing on it
 * other than `except`, doors included, as a door stands on a wall's foot as a section does
 * (the owner, 23 Dec 2026); its whole span with none.
 */
function freeFrom(
  model: Model,
  line: WorldLine,
  end: number,
  except: EntityId,
): number {
  const [from, to] = line.span;
  const fromStart = Math.abs(end - from) < NEAR;
  let free = to - from;
  for (const [id, e] of model.entities) {
    if (id === except) continue;
    const on = (e.components.mates ?? []).some(
      (m) =>
        m.other.entity === line.ref.entity &&
        m.other.connector === line.ref.connector,
    );
    if (!on) continue;
    const reach = extentOn(model, id, line) ?? [m0(e, line), m0(e, line)];
    free = Math.min(
      free,
      Math.max(0, fromStart ? reach[0] - from : to - reach[1]),
    );
  }
  return free;
}

/** Where a part without an envelope meets `line`: its mate's place along it. */
function m0(e: Entity, line: WorldLine): number {
  const mate = e.components.mates?.find(
    (m) =>
      m.other.entity === line.ref.entity &&
      m.other.connector === line.ref.connector,
  );
  return mate?.along ?? 0;
}

/**
 * The corner `option`'s item stands in, with its side against an end of the line it stands
 * on, where that end is a square corner; undefined where it stands in none.
 */
function cornerOf(option: PlaceOption): Corner | undefined {
  const model = option.preview.editor.model;
  const line = standingLine(model, option.entity);
  const reach = line && extentOn(model, option.entity, line);
  if (!line || !reach) return undefined;
  return cornersOf(model, line).find((c) =>
    Math.abs(c.end - line.span[0]) < NEAR
      ? Math.abs(reach[0] - c.end) < NEAR
      : Math.abs(reach[1] - c.end) < NEAR,
  );
}

/** How much free wall a corner leaves, along both its lines, `except` not counted. */
function roomAt(model: Model, corner: Corner, except: EntityId): number {
  return (
    freeFrom(model, corner.line, corner.end, except) +
    freeFrom(model, corner.other, corner.otherEnd, except)
  );
}

/** How many sides `option`'s item joins a row by: 0 standing alone, 1 at a row's end. */
function sidesJoined(option: PlaceOption): number {
  const model = option.preview.editor.model;
  const e = model.entities.get(option.entity);
  const row = rowOf(model, e?.components.instanceOf);
  if (!row) return 0;
  const sides = new Set([row.left, row.right]);
  return new Set(
    (e?.components.mates ?? [])
      .filter((m) => sides.has(m.connector))
      .map((m) => m.connector),
  ).size;
}

/**
 * Of `options`, the place in the square corner with the most free wall along both its
 * walls; the earliest of those that tie. Undefined where none is in a corner.
 */
function bestCorner(options: readonly PlaceOption[]): number | undefined {
  let best: { i: number; room: number } | undefined;
  options.forEach((option, i) => {
    const corner = cornerOf(option);
    if (!corner) return;
    const room = roomAt(option.preview.editor.model, corner, option.entity);
    if (!best || room > best.room + NEAR) best = { i, room };
  });
  return best?.i;
}

/**
 * From a corner: with nothing by the selection and no row to join, the place in the
 * square corner with the most free wall. With a row to join, the kitchen grows out from
 * where it is, as click to add already orders it.
 */
export const fromCorner: Behaviour<Record<string, never>> = {
  type: FROM_CORNER,
  parse: () => ({ ok: true, params: {} }),
  firstPlace(_model, options) {
    if (options.some((o) => o.bySelection || sidesJoined(o) > 0))
      return undefined;
    return bestCorner(options);
  },
};

/**
 * In a corner, for a tall unit: with nothing by the selection and no row to join, as
 * from a corner; with one, a row's free end in a corner, else the free end of a row
 * nearest a corner, so it stays with the kitchen at an end, never between two sections.
 */
export const inCorner: Behaviour<Record<string, never>> = {
  type: IN_CORNER,
  parse: () => ({ ok: true, params: {} }),
  firstPlace(_model, options) {
    if (options.some((o) => o.bySelection)) return undefined;
    const ends = options
      .map((option, i) => ({ option, i }))
      .filter(({ option }) => sidesJoined(option) === 1);
    if (ends.length === 0) return bestCorner(options);
    const cornered = ends.find(({ option }) => cornerOf(option));
    if (cornered) return cornered.i;
    let nearest: { i: number; far: number } | undefined;
    for (const { option, i } of ends) {
      const model = option.preview.editor.model;
      const line = standingLine(model, option.entity);
      if (!line) continue;
      const where = worldTransform(model, option.entity).position;
      const corners = linesOfKind(model, line.kind).flatMap((l) =>
        cornersOf(model, l),
      );
      const far = Math.min(
        ...corners.map((c) =>
          Math.hypot(c.point[0] - where[0], c.point[2] - where[2]),
        ),
      );
      if (Number.isFinite(far) && (!nearest || far < nearest.far - NEAR))
        nearest = { i, far };
    }
    return nearest?.i;
  },
};

/** The kitchen's code, for each editor a client or the server creates. */
export const kitchenModule: DomainModule = {
  name: "kitchen",
  components: {},
  behaviours: [fromCorner, inCorner] as readonly Behaviour[],
};
