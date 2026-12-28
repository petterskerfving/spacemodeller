// Row types (see "Rows are entities" in the spec, decided with the owner 20 Dec 2026): a
// row is a group entity naming its row type (`rowType`), its parts' parent. A part type
// names the row type it forms (`row.type`); one that gives only the older `run` forms
// rows of the generic row type the core knows, so models using types published before
// row types open into rows without exchanging a part. Pure.

import type {
  BehaviourSpec,
  CatalogRowType,
  CatalogType,
  EntityId,
  Model,
  TypeRef,
} from "./api.js";
import { partRow, typeRowOf } from "./behaviours/row.js";

/** The id of the generic row type, which the core always knows. */
export const GENERIC_ROW_TYPE: TypeRef = "row@1";

/** The generic row type: rows of parts whose type names no row type of its own. */
export const genericRowType: CatalogRowType = {
  id: GENERIC_ROW_TYPE,
  label: "Row",
  behaviours: [{ type: "row-group" }],
  members: [{ type: "row-member" }],
};

/** The row type `id`, installed in `model` or the generic one; undefined if unknown. */
export function rowTypeIn(
  model: Model,
  id: TypeRef,
): CatalogRowType | undefined {
  return (
    model.rowTypes?.get(id) ??
    (id === GENERIC_ROW_TYPE ? genericRowType : undefined)
  );
}

/**
 * The row type parts of `type` form: the one it names, or the generic one where it lines
 * up in rows by `run`; undefined where it does not line up.
 */
export function rowTypeOf(type: CatalogType): TypeRef | undefined {
  if (type.row) return type.row.type;
  return typeRowOf(type) ? GENERIC_ROW_TYPE : undefined;
}

/** A behaviour a row type gives an entity, and which row type. */
export interface RowBehaviour {
  readonly rowType: TypeRef;
  readonly spec: BehaviourSpec;
}

/**
 * The behaviours a row gives `entity` (see "Rows are entities" in the spec): a row carries
 * its row type's behaviours, and a part whose parent is a row carries the row type's
 * `members`; a part in no row carries the `members` of the row type its type forms, so it
 * makes its row when it comes to stand (the owner, 20 Dec 2026). Beside its own type's,
 * so the landing reads them too (see "A row's moves are its row type's landing rules" in
 * the spec).
 */
export function rowBehavioursOf(
  model: Model,
  entity: EntityId,
): readonly RowBehaviour[] {
  const components = model.entities.get(entity)?.components;
  const own = components?.rowType;
  const parent = components?.parent;
  const parentRow =
    parent === undefined
      ? undefined
      : model.entities.get(parent)?.components.rowType;
  // Only a part that lines up is a member: a row's other children, such as legs under its
  // parts, are its own but take no part in its order (see "A row can own parts that do not
  // line up in it" in the spec).
  const way = partRow(model, entity);
  const memberOf = way && (parentRow ?? way.type);
  const from = (
    rowType: TypeRef | undefined,
    list: "behaviours" | "members",
  ): RowBehaviour[] =>
    rowType === undefined
      ? []
      : (rowTypeIn(model, rowType)?.[list] ?? []).map((spec) => ({
          rowType,
          spec,
        }));
  return [...from(own, "behaviours"), ...from(memberOf, "members")];
}
