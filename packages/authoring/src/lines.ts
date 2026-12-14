// Linear connectors (see the spec, "Linear connectors"): a part mated with a line slides
// along it. Finds a part's mate with a line, the place along it nearest a point, and
// slides the part there.

import {
  type ConnectorRef,
  connectorDefinition,
  type Editor,
  type EntityId,
  lineSpan,
  type Model,
  type Vec3,
} from "@space-model/core";
import type { Commands } from "./assembly.js";
import { placement } from "./connectors.js";
import type { ActionResult, Session } from "./session.js";
import { act } from "./session.js";

/** A part's mate with a line: its own connector, the line's, and where along it it sits. */
export interface LineMate {
  readonly part: ConnectorRef;
  readonly line: ConnectorRef;
  readonly along: number;
  /** The line's length; undefined for a line without end. */
  readonly length?: number;
  /** Where the line starts and ends along it; undefined for a line without end. */
  readonly span?: readonly [number, number];
}

/** The part's mates with lines, where the part is the point side. */
export function lineMatesOf(model: Model, entity: EntityId): LineMate[] {
  const mates = model.entities.get(entity)?.components.mates ?? [];
  const out: LineMate[] = [];
  for (const mate of mates) {
    if (mate.along === undefined) continue;
    const def = connectorDefinition(model, mate.other);
    if (!def?.line) continue;
    const span = lineSpan(def.line);
    out.push({
      part: { entity, connector: mate.connector },
      line: mate.other,
      along: mate.along,
      ...(def.line.length === undefined ? {} : { length: def.line.length }),
      ...(span === undefined ? {} : { span }),
    });
  }
  return out;
}

function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/**
 * The place along the line nearest `point` (in the world), kept within a segment's ends:
 * where a part dragged to put its connector at `point` would slide to. Undefined while the
 * line's part is not placed.
 */
export function nearestAlong(
  model: Model,
  mate: LineMate,
  point: Vec3,
): number | undefined {
  const def = connectorDefinition(model, mate.line);
  const at = placement(model, mate.line.entity);
  if (!def?.line || !at) return undefined;
  const local = rotateY(def.frame.position, at.yaw);
  const origin: Vec3 = [
    at.position[0] + local[0],
    at.position[1] + local[1],
    at.position[2] + local[2],
  ];
  const [x, y, z] = rotateY(def.line.direction, at.yaw);
  const size = Math.hypot(x, y, z);
  if (!(size > 0 && Number.isFinite(size))) return undefined;
  const along =
    ((point[0] - origin[0]) * x +
      (point[1] - origin[1]) * y +
      (point[2] - origin[2]) * z) /
    size;
  const span = lineSpan(def.line);
  return span === undefined
    ? along
    : Math.min(Math.max(along, span[0]), span[1]);
}

/**
 * Slides `entity` along the one line it is mated with to `along` metres from the line's
 * start, with everything that moves with it. Refused when it is mated with no line
 * (`no-line`) or with several (`several-lines`), since then it cannot slide on one alone.
 */
export function slideOn(
  editor: Editor,
  entity: EntityId,
  along: number,
): Commands {
  const mates = lineMatesOf(editor.model, entity);
  const only = mates[0];
  if (!only || mates.length > 1) {
    return {
      ok: false,
      violations: [
        only
          ? {
              code: "several-lines",
              message: `${entity} is mated with ${mates.length} lines, so it cannot slide along one`,
              entity,
            }
          : {
              code: "no-line",
              message: `${entity} is not mated with a line`,
              entity,
            },
      ],
    };
  }
  const command = {
    type: "Slide",
    from: only.part,
    to: only.line,
    along,
  } as const;
  const result = editor.dispatch(command);
  return result.ok ? { ok: true, commands: [command] } : result;
}

/** Slides `entity` along its line, as one step labelled "Slide …" (see `slideOn`). */
export function slide(
  session: Session,
  entity: EntityId,
  along: number,
): ActionResult {
  return act(session, (editor) => {
    const result = slideOn(editor, entity, along);
    if (!result.ok) return result;
    const name = editor.model.entities.get(entity)?.components.label ?? entity;
    return {
      ok: true,
      commands: result.commands,
      label: `Slide ${name}`,
      entity,
    };
  });
}
