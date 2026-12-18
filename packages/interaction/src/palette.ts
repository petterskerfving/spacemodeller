// The palette's data (see "The palette reads only from the products SDK" in the spec):
// what the catalogs on offer bring, grouped by catalog. Nothing here reads a model, so
// a type installed in a model but no longer on offer is not listed.

import type { Catalog, Model } from "@space-model/core";

/**
 * Something the palette offers: a type attached to a connector (`part`), a template
 * placed as a set (`set`), or an article placed on its own (`article`, a type with
 * categories).
 */
export interface PaletteItem {
  readonly id: string;
  readonly label: string;
  /** The name of the catalog on offer that brings it. */
  readonly catalog: string;
  readonly kind: "part" | "set" | "article";
}

/** What one catalog on offer brings, headed by its label (its name if it has none). */
export interface PaletteGroup {
  /** The catalog's name. */
  readonly key: string;
  readonly label: string;
  readonly items: readonly PaletteItem[];
}

/** `name@N`, N whole digits, as its name and version; any other id gives undefined. */
function versionOf(id: string): { name: string; version: number } | undefined {
  const match = /^(.+)@(\d+)$/.exec(id);
  return match
    ? { name: match[1] ?? "", version: Number(match[2]) }
    : undefined;
}

/** False for `name@N` when `ids` has `name@M` with a larger M. */
function newestAmong(ids: readonly string[]): (id: string) => boolean {
  const newest = new Map<string, number>();
  for (const id of ids) {
    const v = versionOf(id);
    if (v && v.version > (newest.get(v.name) ?? Number.NEGATIVE_INFINITY))
      newest.set(v.name, v.version);
  }
  return (id) => {
    const v = versionOf(id);
    return !v || v.version >= (newest.get(v.name) ?? v.version);
  };
}

/**
 * The palette's groups, one for each catalog on offer, in the order they are offered:
 * its templates, then its types, in catalog order; only the newest version of each id
 * across all of them; an id a catalog before it brings is left out; groups with nothing
 * in them are left out.
 */
export function paletteOf(catalogs: readonly Catalog[]): PaletteGroup[] {
  const isNewest = newestAmong(
    catalogs.flatMap((c) => [
      ...(c.templates ?? []).map((t) => t.id),
      ...c.types.map((t) => t.id),
    ]),
  );
  const seen = new Set<string>();
  const groups: PaletteGroup[] = [];
  for (const c of catalogs) {
    const items: PaletteItem[] = [];
    const add = (
      id: string,
      label: string | undefined,
      kind: PaletteItem["kind"],
    ) => {
      if (seen.has(id) || !isNewest(id)) return;
      seen.add(id);
      items.push({ id, label: label ?? id, catalog: c.name, kind });
    };
    for (const t of c.templates ?? []) add(t.id, t.label, "set");
    for (const t of c.types)
      add(t.id, t.label, (t.categories ?? []).length > 0 ? "article" : "part");
    if (groups.some((g) => g.key === c.name)) continue;
    if (items.length > 0)
      groups.push({ key: c.name, label: c.label ?? c.name, items });
  }
  return groups;
}

/**
 * What a palette view places for the offered `id` in `model` (decided with the owner
 * 18 Dec 2026: Products decides what is offered, the palette view how it is shown and
 * used): the newest version of its name that the model has installed, as a type or a
 * template, so a model whose newer catalog could not be added, or that installed a newer
 * version than is offered, places what it has; undefined when it has none, and the item
 * cannot be placed there. An id not of the form `name@N` must be installed as it is.
 */
export function installedVersionIn(
  model: Model,
  id: string,
): string | undefined {
  const name = versionOf(id)?.name;
  if (name === undefined)
    return model.types.has(id) || model.templates.has(id) ? id : undefined;
  let best: { id: string; version: number } | undefined;
  for (const installed of [...model.types.keys(), ...model.templates.keys()]) {
    const v = versionOf(installed);
    if (v?.name === name && v.version > (best?.version ?? -1))
      best = { id: installed, version: v.version };
  }
  return best?.id;
}
