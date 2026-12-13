import type {
  ConnectorDef,
  ConnectorRef,
  Frame,
  Model,
  Vec3,
  Violation,
} from "./api.js";
import { connectorClashes, derivedConnector } from "./domains.js";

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
 * line, the place `along` metres from its start (the start when `along` is not given).
 */
export function localFrame(
  def: ConnectorDef,
  at?: readonly [number, number],
  along?: number,
): Frame {
  const yaw = def.frame.yaw ?? 0;
  const base = def.frame.position;
  const [dx, dy, dz] =
    def.grid && at
      ? rotateY([0, at[1] * def.grid.pitch, at[0] * def.grid.pitch], yaw)
      : def.line && along !== undefined
        ? scale(unit(def.line.direction), along)
        : ([0, 0, 0] as const);
  return { position: [base[0] + dx, base[1] + dy, base[2] + dz], yaw };
}

/** How far a place along a line may lie past its ends and still count as on it (metres). */
export const LINE_TOLERANCE = 1e-9;

/** Why `along` cannot be used on this pair of connectors, or undefined when it can. */
export function alongProblem(
  from: { ref: ConnectorRef; def: ConnectorDef },
  to: { ref: ConnectorRef; def: ConnectorDef },
  along: number | undefined,
): Violation | undefined {
  const entity = from.ref.entity;
  const lines = [from, to].filter((side) => side.def.line);
  if (lines.length === 2) {
    return violation(
      "line-to-line",
      `${refLabel(from.ref)} and ${refLabel(to.ref)} are both lines; a line mates with a point connector`,
      entity,
    );
  }
  const line = lines[0];
  if (!line) {
    return along === undefined
      ? undefined
      : violation(
          "not-a-line",
          `Neither ${refLabel(from.ref)} nor ${refLabel(to.ref)} is a line, so there is nothing to place along`,
          entity,
        );
  }
  if (along === undefined) {
    return violation(
      "along-required",
      `${refLabel(line.ref)} is a line: say how far along it`,
      entity,
    );
  }
  const length = line.def.line?.length;
  if (
    length !== undefined &&
    (along < -LINE_TOLERANCE || along > length + LINE_TOLERANCE)
  ) {
    return violation(
      "off-the-line",
      `${along} m is off ${refLabel(line.ref)}, which runs from 0 to ${length} m`,
      entity,
    );
  }
  return undefined;
}

function violation(code: string, message: string, entity: string): Violation {
  return { code, message, entity };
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
  const typeRef = entity.components.instanceOf;
  const clash = connectorClashes(model, ref.entity).find(
    (c) => c.connector === ref.connector,
  );
  if (clash) return { ok: false, violation: clash.violation };
  const def =
    (typeRef
      ? model.types
          .get(typeRef)
          ?.connectors?.find((c) => c.name === ref.connector)
      : undefined) ?? derivedConnector(model, ref.entity, ref.connector);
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
 * A connector's definition, from the entity's type or derived by a domain module, or
 * undefined when it has none (or the name clashes). For actions and views that need to
 * know what a connector is, such as whether it is a line.
 */
export function connectorDefinition(
  model: Model,
  ref: ConnectorRef,
): ConnectorDef | undefined {
  const found = lookupConnector(model, {
    entity: ref.entity,
    connector: ref.connector,
  });
  return found.ok ? found.def : undefined;
}
