import type {
  ConnectorDef,
  ConnectorLine,
  ConnectorRef,
  ConnectorSurface,
  Frame,
  Model,
  Vec3,
  Violation,
} from "./api.js";
import {
  connectorClashes,
  derivedConnector,
  derivedConnectors,
} from "./domains.js";

export type { Frame } from "./api.js";

/** Rotates a vector about the vertical (y) axis. Positive yaw turns +x towards -z. */
export function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/** Maps an angle to (-pi, pi]. */
export function normalizeYaw(yaw: number): number {
  const turn = 2 * Math.PI;
  let y = ((yaw % turn) + turn) % turn;
  if (y > Math.PI) y -= turn;
  return y;
}

export function refLabel(ref: ConnectorRef): string {
  const at = ref.at ? ` [${ref.at[0]}, ${ref.at[1]}]` : "";
  return `${ref.entity}/${ref.connector}${at}`;
}

/** A vector scaled to length 1. */
export function unit(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / length, v[1] / length, v[2] / length];
}

function scale(v: Vec3, by: number): Vec3 {
  return [v[0] * by, v[1] * by, v[2] * by];
}

/**
 * A connector's frame in its part's local axes. On a lattice, the connector at `at`; on a
 * line, the place `along` metres from its start (the start when `along` is not given); on
 * a surface, the place `along` metres along it and `up` metres up it, turned by `onSurface`,
 * the mate's yaw relative to the surface's frame.
 */
export function localFrame(
  def: ConnectorDef,
  at?: readonly [number, number],
  along?: number,
  up?: number,
  onSurface?: number,
): Frame {
  const yaw = (def.frame.yaw ?? 0) + (def.surface ? (onSurface ?? 0) : 0);
  const base = def.frame.position;
  const [dx, dy, dz] =
    def.grid && at
      ? rotateY([0, at[1] * def.grid.pitch, at[0] * def.grid.pitch], yaw)
      : def.line && along !== undefined
        ? scale(unit(def.line.direction), along)
        : def.surface && along !== undefined
          ? add(
              scale(unit(def.surface.direction), along),
              scale(unit(def.surface.up), up ?? 0),
            )
          : ([0, 0, 0] as const);
  return { position: [base[0] + dx, base[1] + dy, base[2] + dz], yaw };
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

/**
 * The line a connector offers along it: a line connector's own, or a surface's along
 * axis at its foot, with the surface's `ends`. For what works the same on both, such as
 * runs along a wall.
 */
export function alongLine(def: ConnectorDef): ConnectorLine | undefined {
  if (def.line) return def.line;
  if (!def.surface) return undefined;
  return {
    direction: def.surface.direction,
    ...(def.surface.ends ? { ends: def.surface.ends } : {}),
  };
}

/** How far a place along a line may lie past its ends and still count as on it (metres). */
export const LINE_TOLERANCE = 1e-9;

/**
 * Where a line starts and ends, in metres along it: `ends`, or 0..`length`, or undefined
 * for a line without end. A line with only one end known has none here.
 */
export function lineSpan(
  line: ConnectorLine,
): readonly [number, number] | undefined {
  if (line.ends) return line.ends;
  return line.length === undefined ? undefined : [0, line.length];
}

/**
 * Why `along` and `up` cannot be used on this pair of connectors, or undefined when they
 * can: on a line `along` is required and `up` refused; on a surface both are required,
 * except that a slide may leave `up` out (`keepUp`); with neither, both are refused.
 */
export function alongProblem(
  from: { ref: ConnectorRef; def: ConnectorDef },
  to: { ref: ConnectorRef; def: ConnectorDef },
  along: number | undefined,
  up?: number,
  keepUp = false,
): Violation | undefined {
  const entity = from.ref.entity;
  const lines = [from, to].filter((side) => side.def.line || side.def.surface);
  if (lines.length === 2) {
    return violation(
      "line-to-line",
      `${refLabel(from.ref)} and ${refLabel(to.ref)} are both lines or surfaces; they mate with a point connector`,
      entity,
    );
  }
  const line = lines[0];
  if (!line) {
    if (along !== undefined) {
      return violation(
        "not-a-line",
        `Neither ${refLabel(from.ref)} nor ${refLabel(to.ref)} is a line, so there is nothing to place along`,
        entity,
      );
    }
    return up === undefined
      ? undefined
      : violation(
          "not-a-surface",
          `Neither ${refLabel(from.ref)} nor ${refLabel(to.ref)} is a surface, so there is nothing to place up`,
          entity,
        );
  }
  if (along !== undefined && !Number.isFinite(along)) {
    return violation(
      "invalid-along",
      `${along} is not a finite number of metres along ${refLabel(line.ref)}`,
      entity,
    );
  }
  if (along === undefined) {
    return violation(
      "along-required",
      `${refLabel(line.ref)} is a ${line.def.surface ? "surface" : "line"}: say how far along it`,
      entity,
    );
  }
  const surface = line.def.surface;
  if (!surface) {
    if (up !== undefined) {
      return violation(
        "not-a-surface",
        `${refLabel(line.ref)} is a line, not a surface, so there is nothing to place up`,
        entity,
      );
    }
    const span = line.def.line ? lineSpan(line.def.line) : undefined;
    if (
      span !== undefined &&
      (along < span[0] - LINE_TOLERANCE || along > span[1] + LINE_TOLERANCE)
    ) {
      return violation(
        "off-the-line",
        `${along} m is off ${refLabel(line.ref)}, which runs from ${span[0]} to ${span[1]} m`,
        entity,
      );
    }
    return undefined;
  }
  if (up === undefined) {
    return keepUp
      ? undefined
      : violation(
          "up-required",
          `${refLabel(line.ref)} is a surface: say how far up it`,
          entity,
        );
  }
  if (!Number.isFinite(up)) {
    return violation(
      "invalid-up",
      `${up} is not a finite number of metres up ${refLabel(line.ref)}`,
      entity,
    );
  }
  const outside = (v: number, span?: readonly [number, number]) =>
    span !== undefined &&
    (v < span[0] - LINE_TOLERANCE || v > span[1] + LINE_TOLERANCE);
  if (outside(along, surface.ends) || outside(up, surface.upEnds)) {
    const range = (span?: readonly [number, number]) =>
      span ? `${span[0]} to ${span[1]} m` : "without end";
    return violation(
      "off-the-surface",
      `${along} m along and ${up} m up is off ${refLabel(line.ref)}, which runs ${range(surface.ends)} along and ${range(surface.upEnds)} up`,
      entity,
    );
  }
  return undefined;
}

/** Whether a surface lies level: both its directions horizontal, such as a table top. */
export function isLevel(surface: ConnectorSurface): boolean {
  const flat = (v: Vec3) => Math.abs(unit(v)[1]) < 1e-9;
  return flat(surface.direction) && flat(surface.up);
}

/**
 * Why a mate's `yaw` cannot be used on this pair of connectors, or undefined when it can:
 * a part turns only on a level surface, by a finite angle. Left out, it is always fine.
 */
export function yawProblem(
  from: { ref: ConnectorRef; def: ConnectorDef },
  to: { ref: ConnectorRef; def: ConnectorDef },
  yaw: number | undefined,
): Violation | undefined {
  if (yaw === undefined) return undefined;
  const entity = from.ref.entity;
  if (!Number.isFinite(yaw)) {
    return violation(
      "invalid-yaw",
      `${yaw} is not a finite number of radians`,
      entity,
    );
  }
  const side = [from, to].find((s) => s.def.surface);
  if (!side?.def.surface) {
    return violation(
      "not-a-surface",
      `Neither ${refLabel(from.ref)} nor ${refLabel(to.ref)} is a surface, so there is nothing to turn on`,
      entity,
    );
  }
  if (!isLevel(side.def.surface)) {
    return violation(
      "not-level",
      `${refLabel(side.ref)} is not level, so a part on it keeps its facing`,
      entity,
    );
  }
  return undefined;
}

function violation(code: string, message: string, entity: string): Violation {
  return { code, message, entity };
}

/** The definition of an entity's connector, from its type or else its modules. */
function definitionOf(
  model: Model,
  entity: string,
  connector: string,
): ConnectorDef | undefined {
  const typeRef = model.entities.get(entity)?.components.instanceOf;
  return (
    (typeRef
      ? model.types.get(typeRef)?.connectors?.find((c) => c.name === connector)
      : undefined) ?? derivedConnector(model, entity, connector)
  );
}

/**
 * Why a line cannot be used, or undefined when it can: its direction must be finite and
 * not zero, its length, if any, finite and above 0, and its usual place, if any, on it.
 */
export function lineProblem(line: ConnectorLine): string | undefined {
  const { direction, length, usual } = line;
  if (!direction.every(Number.isFinite) || direction.every((c) => c === 0)) {
    return "its direction must be finite and not zero";
  }
  if (length !== undefined && !(Number.isFinite(length) && length > 0)) {
    return "its length must be a finite number above 0";
  }
  const span = lineSpan(line);
  if (
    usual !== undefined &&
    !(
      Number.isFinite(usual) &&
      (!span || (usual >= span[0] && usual <= span[1]))
    )
  ) {
    return "its usual place must be a finite number between its ends";
  }
  return undefined;
}

/**
 * Why a surface cannot be used, or undefined when it can: its directions must be finite,
 * not zero and not parallel, and each pair of ends rising (the upper `upEnds` may be
 * `Infinity` on a derived surface).
 */
export function surfaceProblem(surface: ConnectorSurface): string | undefined {
  const { direction, up } = surface;
  for (const [name, v] of [
    ["direction", direction],
    ["up", up],
  ] as const) {
    if (!v.every(Number.isFinite) || v.every((c) => c === 0)) {
      return `its ${name} must be finite and not zero`;
    }
  }
  const a = unit(direction);
  const b = unit(up);
  const cross = Math.hypot(
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  );
  if (cross < 1e-9) return "its direction and up must not be parallel";
  for (const span of [surface.ends, surface.upEnds]) {
    if (span && !(span[1] > span[0] && Number.isFinite(span[0]))) {
      return "each of its ends must run from a finite number to a higher one";
    }
  }
  return undefined;
}

/**
 * True if connectors of the kinds `a` and `b` fit: either kind lists the other in its
 * `matesWith`. `Connect` refuses any other pair.
 */
export function kindsFit(model: Model, a: string, b: string): boolean {
  return (
    model.connectorKinds.get(a)?.matesWith.includes(b) === true ||
    model.connectorKinds.get(b)?.matesWith.includes(a) === true
  );
}

/**
 * Looks up a connector reference in the model, among its type's connectors and then those
 * its domain modules derive, and validates its lattice coordinates.
 */
export function lookupConnector(
  model: Model,
  ref: ConnectorRef,
): { ok: true; def: ConnectorDef } | { ok: false; violation: Violation } {
  const entity = model.entities.get(ref.entity);
  if (!entity) {
    return {
      ok: false,
      violation: violation(
        "unknown-entity",
        `Entity ${ref.entity} does not exist`,
        ref.entity,
      ),
    };
  }
  const clash = connectorClashes(model, ref.entity).find(
    (c) => c.connector === ref.connector,
  );
  if (clash) return { ok: false, violation: clash.violation };
  const def = definitionOf(model, ref.entity, ref.connector);
  if (!def) {
    return {
      ok: false,
      violation: violation(
        "unknown-connector",
        `${ref.entity} has no connector ${ref.connector}`,
        ref.entity,
      ),
    };
  }
  const badLine = def.line && lineProblem(def.line);
  if (badLine) {
    return {
      ok: false,
      violation: violation(
        "invalid-connector",
        `${refLabel(ref)} is a line, but ${badLine}`,
        ref.entity,
      ),
    };
  }
  const badSurface = def.surface && surfaceProblem(def.surface);
  if (badSurface) {
    return {
      ok: false,
      violation: violation(
        "invalid-connector",
        `${refLabel(ref)} is a surface, but ${badSurface}`,
        ref.entity,
      ),
    };
  }
  const problem = latticeProblem(def, ref);
  if (problem) {
    return {
      ok: false,
      violation: violation("invalid-lattice-coordinate", problem, ref.entity),
    };
  }
  return { ok: true, def };
}

function latticeProblem(
  def: ConnectorDef,
  ref: ConnectorRef,
): string | undefined {
  const label = refLabel(ref);
  if (!def.grid)
    return ref.at ? `${label}: connector has no lattice` : undefined;
  if (!ref.at)
    return `${label}: lattice coordinates [column, row] are required`;
  const [column, row] = ref.at;
  if (!Number.isInteger(column) || !Number.isInteger(row)) {
    return `${label}: lattice coordinates must be integers`;
  }
  if (
    column < 0 ||
    column >= def.grid.columns ||
    row < 0 ||
    row >= def.grid.rows
  ) {
    return `${label}: outside the ${def.grid.columns} x ${def.grid.rows} lattice`;
  }
  return undefined;
}

/**
 * Every connector of an entity: its type's, then those the domain modules derive for it,
 * leaving out names that clash. For actions that look for a connector by what it is, such
 * as a level surface to stand on, rather than by name. Pure.
 */
export function connectorsOf(model: Model, entity: string): ConnectorDef[] {
  const e = model.entities.get(entity);
  if (!e) return [];
  const names = new Set<string>();
  const typeRef = e.components.instanceOf;
  for (const c of (typeRef ? model.types.get(typeRef)?.connectors : []) ?? [])
    names.add(c.name);
  for (const module of model.modules ?? [])
    for (const c of derivedConnectors(model, module, entity)) names.add(c.name);
  const out: ConnectorDef[] = [];
  for (const connector of names) {
    const def = connectorDefinition(model, { entity, connector });
    if (def) out.push(def);
  }
  return out;
}

/**
 * A connector's definition, from the entity's type or derived by a domain module, or
 * undefined when it has none or the name clashes. For a lattice, the definition of the
 * whole lattice, whatever `at` says. For actions and views that need to know what a
 * connector is, such as whether it is a line.
 */
export function connectorDefinition(
  model: Model,
  ref: ConnectorRef,
): ConnectorDef | undefined {
  if (!model.entities.has(ref.entity)) return undefined;
  const clash = connectorClashes(model, ref.entity).some(
    (c) => c.connector === ref.connector,
  );
  return clash ? undefined : definitionOf(model, ref.entity, ref.connector);
}
