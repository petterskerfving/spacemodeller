// How people name things on the command line: an entity by its id or its label, and a
// type by its id or its label. On a shared model ids are ULIDs, so labels ("Shelf 2")
// are what people type.

import type { ConnectorRef, EntityId, Model, TypeRef } from "@space-model/core";
import { CliError } from "./errors.js";

/** The entity whose id is `name`, or else the one whose label is `name` (case ignored). */
export function resolveEntity(model: Model, name: string): EntityId {
  if (model.entities.has(name)) return name;
  const wanted = name.toLowerCase();
  const matches = [...model.entities]
    .filter(([, e]) => e.components.label?.toLowerCase() === wanted)
    .map(([id]) => id);
  if (matches.length === 1) return matches[0] as EntityId;
  if (matches.length === 0) throw new CliError(`no entity ${name}`);
  throw new CliError(
    `${name} names ${matches.length} entities; use an id: ${matches.join(", ")}`,
  );
}

/** The type whose id is `name`, or else the one whose label is `name` (case ignored). */
export function resolveType(model: Model, name: string): TypeRef {
  if (model.types.has(name)) return name;
  const wanted = name.toLowerCase();
  const matches = [...model.types.values()]
    .filter((t) => t.label?.toLowerCase() === wanted)
    .map((t) => t.id);
  if (matches.length === 1) return matches[0] as TypeRef;
  if (matches.length === 0) {
    throw new CliError(
      `no type ${name} (known: ${[...model.types.keys()].join(", ") || "none"})`,
    );
  }
  // Versions of one type, such as door@1 and door@2: the newest, as the palette lists.
  const newest = newestOf(matches);
  if (newest !== undefined) return newest;
  throw new CliError(
    `${name} names ${matches.length} types; use an id: ${matches.join(", ")}`,
  );
}

/**
 * A type or a template named by its id or its label, as `resolveType` does for types: a
 * template first, since the place intent takes either.
 */
export function resolveItem(model: Model, name: string): TypeRef {
  if (model.templates.has(name)) return name;
  const wanted = name.toLowerCase();
  const templates = [...model.templates.values()]
    .filter((t) => t.label?.toLowerCase() === wanted)
    .map((t) => t.id);
  if (templates.length === 1) return templates[0] as TypeRef;
  if (templates.length > 1) {
    throw new CliError(
      `${name} names ${templates.length} templates; use an id: ${templates.join(", ")}`,
    );
  }
  if (model.types.has(name)) return name;
  const types = [...model.types.values()].filter(
    (t) => t.label?.toLowerCase() === wanted,
  );
  if (types.length === 0) {
    const known = [...model.types.keys(), ...model.templates.keys()];
    throw new CliError(
      `no type or template ${name} (known: ${known.join(", ") || "none"})`,
    );
  }
  return resolveType(model, name);
}

/**
 * `entity/connector` or `entity/connector@column,row`, as written; the entity is still
 * a name, resolved against a model by `resolveConnector`. Connector names hold no `/` or
 * `@`, so the entity is everything before the last `/`, and a label such as
 * "Panel 1/2" can be written.
 */
export function parseConnector(text: string): ConnectorRef {
  const match = /^(.+)\/([^/@]+)(?:@(-?\d+),(-?\d+))?$/.exec(text);
  if (!match) {
    throw new CliError(
      `${text}: expected entity/connector or entity/connector@column,row`,
      2,
    );
  }
  const [, entity, connector, column, row] = match as unknown as [
    string,
    string,
    string,
    string | undefined,
    string | undefined,
  ];
  return column === undefined || row === undefined
    ? { entity, connector }
    : { entity, connector, at: [Number(column), Number(row)] };
}

/** The connector with its entity named by id. */
export function resolveConnector(
  model: Model,
  ref: ConnectorRef,
): ConnectorRef {
  return { ...ref, entity: resolveEntity(model, ref.entity) };
}

/**
 * The newest of `ids` when they are all versions `name@N` of one name, N whole digits;
 * otherwise undefined.
 */
function newestOf(ids: readonly TypeRef[]): TypeRef | undefined {
  const parsed = ids.map((id) => /^(.+)@(\d+)$/.exec(id));
  const name = parsed[0]?.[1];
  if (!parsed.every((p) => p !== null && p[1] === name)) return undefined;
  let best: { id: TypeRef; n: number } | undefined;
  for (const [i, p] of parsed.entries()) {
    const n = Number(p?.[2]);
    if (!best || n > best.n) best = { id: ids[i] as TypeRef, n };
  }
  return best?.id;
}
