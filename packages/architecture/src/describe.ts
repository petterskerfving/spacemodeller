// A space described in words, for the CLI's text output: its walls with their lengths,
// the widths between facing walls, whether it is closed, and corner flags to check.

import type { EntityId, Model } from "@space-model/core";
import { doorMatchOf, spaceOf, windowGroupOf } from "./components.js";
import { reportSpace } from "./geometry.js";
import { isDoor, openingOf, openingSize, openingsOn } from "./openings.js";
import { reportStorey, roomOfDoor, TURN_TOLERANCE } from "./storeys.js";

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
        : windowGroupOf(model, model.entities.get(id)?.components.parent ?? "")
          ? "window"
          : "window on its own";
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

/** A storey in words, a line each: its rooms, its matched doors, and its warnings. */
export function describeStorey(model: Model, storey: EntityId): string {
  const report = reportStorey(model, storey);
  const building = model.entities.get(storey)?.components.parent;
  const lines = [
    `Storey ${nameOf(model, storey)}${building === undefined ? "" : ` of ${nameOf(model, building)}`}: ${report.rooms.map((r) => nameOf(model, r)).join(", ")}`,
  ];
  for (const id of report.matches) {
    const match = doorMatchOf(model, id);
    if (!match) continue;
    const [a, b] = match.doors;
    lines.push(
      `  door ${nameOf(model, a)} (${roomOfDoor(model, a) ?? "?"}) matched with ${nameOf(model, b)} (${roomOfDoor(model, b) ?? "?"}), ${metres(match.depth)} deep`,
    );
  }
  for (const d of report.drifts) {
    lines.push(
      `  warning: the two sides of ${nameOf(model, d.match)} are ${metres(d.apart)} out${d.turned > TURN_TOLERANCE ? ` and turned ${Number(((d.turned * 180) / Math.PI).toFixed(1))}°` : ""}`,
    );
  }
  for (const o of report.overlaps) {
    lines.push(
      `  warning: the walls of ${nameOf(model, o.rooms[0])} and ${nameOf(model, o.rooms[1])} cut into each other`,
    );
  }
  for (const l of report.offLevel) {
    lines.push(
      `  warning: the floor of ${nameOf(model, l.room)} is ${metres(l.height)} off the storey's height`,
    );
  }
  return lines.join("\n");
}
