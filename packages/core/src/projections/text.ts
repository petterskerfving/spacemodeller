import type { EntityId, Gap, Model } from "../api.js";
import { solve } from "../placement.js";
import { billOfMaterials } from "./bill-of-materials.js";
import { incomplete } from "./incomplete.js";

function metres(value: number): string {
  const text = value.toFixed(3);
  return text === "-0.000" ? "0.000" : text;
}

function gapText(gap: Gap, name: (id: EntityId) => string): string {
  return gap.kind === "unplaced"
    ? `${name(gap.entity)}: not placed`
    : `${name(gap.entity)}: connector ${gap.connector} is not connected`;
}

/**
 * Describes the entity and what is in it as an indented tree, then what is still
 * missing. Parts show their height: the world y of their origin, above the floor (y = 0).
 */
export function renderText(model: Model, options: { root: EntityId }): string {
  const { root } = options;
  if (!model.entities.has(root)) throw new Error(`Unknown entity ${root}`);
  const placements = solve(model).placements;
  const lines: string[] = [];
  const listed = new Set<EntityId>();

  const name = (id: EntityId) => model.entities.get(id)?.components.label ?? id;
  /** The label and the id, as a heading: "Shelf 2 (01J…)", or the id alone. */
  const heading = (id: EntityId) => {
    const label = model.entities.get(id)?.components.label;
    return label === undefined ? id : `${label} (${id})`;
  };

  const render = (id: EntityId, depth: number) => {
    const entity = model.entities.get(id);
    if (!entity) return;
    const indent = "  ".repeat(depth);
    if (listed.has(id)) {
      lines.push(`${indent}${name(id)} (listed above)`);
      return;
    }
    listed.add(id);

    const { instanceOf, members = [] } = entity.components;
    if (instanceOf === undefined) {
      lines.push(`${indent}${heading(id)}`);
      const parts = billOfMaterials(model, { root: id });
      const summary = parts.map((p) => `${p.count} × ${p.type}`).join(", ");
      lines.push(
        `${indent}  Contains: ${summary === "" ? "nothing" : summary}`,
      );
    } else {
      const placement = placements.get(id);
      const where = placement
        ? `${metres(placement.position[1])} m above the floor`
        : "not placed";
      lines.push(`${indent}${heading(id)}: ${where} (${instanceOf})`);
    }
    for (const member of members) render(member, depth + 1);
  };
  render(root, 0);

  const gaps = incomplete(model, { root });
  if (gaps.length === 0) {
    lines.push("Incomplete: nothing");
  } else {
    lines.push("Incomplete:");
    for (const gap of gaps) lines.push(`  - ${gapText(gap, name)}`);
  }
  return lines.join("\n");
}
