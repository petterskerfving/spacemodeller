// A space described in words, for the CLI's text output: its walls with their lengths,
// the widths between facing walls, whether it is closed, and corner flags to check.

import type { EntityId, Model } from "@space-model/core";
import { openingOf, spaceOf } from "./components.js";
import { reportSpace } from "./geometry.js";
import { isDoor, openingSize, openingsOn } from "./openings.js";

const metres = (value: number): string => `${Number(value.toFixed(3))} m`;

const nameOf = (model: Model, id: EntityId): string =>
  model.entities.get(id)?.components.label ?? id;

/** The spaces in a model, by id. */
export function spacesIn(model: Model): EntityId[] {
  return [...model.entities.keys()].filter((id) => spaceOf(model, id));
}

/** A space in words, a line each. */
export function describeSpace(model: Model, space: EntityId): string {
  const report = reportSpace(model, space);
  const lines = [`Space ${nameOf(model, space)}: ${report.status}`];
  for (const wall of report.walls) {
    const length =
      wall.length !== undefined
        ? metres(wall.length)
        : wall.junction !== undefined
          ? "open"
          : "not on the floor";
    lines.push(`  wall ${nameOf(model, wall.wall)}: ${length}`);
    for (const id of openingsOn(model, wall.wall)) {
      const opening = openingOf(model, id);
      const size = openingSize(model, id);
      if (!opening || !size) continue;
      const what = isDoor(model, id)
        ? `door ${model.entities.get(id)?.components.instanceOf}`
        : model.entities.get(id)?.components.parent === wall.wall
          ? "window on its own"
          : "window";
      lines.push(
        `    ${what} ${nameOf(model, id)} at ${metres(opening.along)}: ${metres(size.width)} by ${metres(size.height)}, ${metres(size.sill)} up`,
      );
    }
  }
  for (const { walls, width } of report.widths) {
    lines.push(
      `  width ${nameOf(model, walls[0])} to ${nameOf(model, walls[1])}: ${metres(width)}`,
    );
  }
  for (const m of report.mismatches) {
    lines.push(
      `  warning: corner ${nameOf(model, m.edge)} is stored as ${m.stored} but its walls make it ${m.outline}`,
    );
  }
  return lines.join("\n");
}
