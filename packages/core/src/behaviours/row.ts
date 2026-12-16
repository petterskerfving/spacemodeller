import type {
  Behaviour,
  BehaviourSpec,
  CatalogType,
  Model,
  RunConnectors,
  TypeRef,
} from "../api.js";

/**
 * Lining up in a row along a line, side by side (see "Runs along a line" in the spec):
 * a behaviour a type carries, with parameters naming its back, the connector it stands
 * on the line by, and its left and right sides, which mate with its neighbours, and
 * optionally `up`, its default height on a surface. The row code reads a part's row from
 * here (`rowOf`), never from what the part is. A type's `run` is shorthand for it
 * (decided with the owner 16 Dec 2026, "One move for everything" card): such a type
 * carries `row` with the same parameters. It has no hooks yet: opening a row and closing
 * it up is still done by the authoring row code, and is to become its reactions.
 */
export const row: Behaviour<RunConnectors> = {
  type: "row",
  parse(spec) {
    const name = (key: string) =>
      typeof spec[key] === "string" && spec[key] !== ""
        ? (spec[key] as string)
        : undefined;
    const back = name("back");
    const left = name("left");
    const right = name("right");
    if (!back || !left || !right) {
      return {
        ok: false,
        error: "row needs back, left and right, each naming a connector",
      };
    }
    const up = spec.up;
    if (up !== undefined && (typeof up !== "number" || !Number.isFinite(up))) {
      return { ok: false, error: "row's up must be a number" };
    }
    return {
      ok: true,
      params: { back, left, right, ...(up === undefined ? {} : { up }) },
    };
  },
};

/** The behaviours a type carries: its own, and `row` for its `run` shorthand. */
export function typeBehaviours(type: CatalogType): readonly BehaviourSpec[] {
  const own = type.behaviours ?? [];
  if (!type.run || own.some((b) => b.type === row.type)) return own;
  return [...own, { type: row.type, ...type.run }];
}

/** The row a type lines up in, if it carries one (see `row`). */
export function typeRowOf(type: CatalogType): RunConnectors | undefined {
  const spec = typeBehaviours(type).find((b) => b.type === row.type);
  if (!spec) return undefined;
  const parsed = row.parse(spec);
  return parsed.ok ? parsed.params : undefined;
}

/** The row parts of `type` line up in, if they do (see `row`). */
export function rowOf(
  model: Model,
  type: TypeRef | undefined,
): RunConnectors | undefined {
  const t = type === undefined ? undefined : model.types.get(type);
  return t ? typeRowOf(t) : undefined;
}
