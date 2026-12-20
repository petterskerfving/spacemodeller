// Adding catalogs to a model that already exists, such as a shared model made before a
// catalog was offered: only what the model lacks is installed, as one step. See
// "Products domain: catalogs behind an API" in the spec.

import type { Catalog, Command, Model } from "@space-model/core";
import { type ActionResult, act, type Session } from "./session.js";

/**
 * The part of `catalog` that `model` lacks: its types, templates, checks, exchange
 * groups and row types the model does not have (a newer version of a type is a type of its own), with
 * the connector kinds; or undefined if the model has it all.
 */
export function missingFrom(
  model: Model,
  catalog: Catalog,
): Catalog | undefined {
  const types = catalog.types.filter((t) => !model.types.has(t.id));
  const templates = (catalog.templates ?? []).filter(
    (t) => !model.templates.has(t.id),
  );
  const checks = (catalog.checks ?? []).filter((c) => !model.checks?.has(c.id));
  const exchangeGroups = (catalog.exchangeGroups ?? []).filter(
    (g) => !model.exchangeGroups?.has(g.id),
  );
  const rowTypes = (catalog.rowTypes ?? []).filter(
    (r) => !model.rowTypes?.has(r.id),
  );
  if (
    types.length === 0 &&
    templates.length === 0 &&
    checks.length === 0 &&
    exchangeGroups.length === 0 &&
    rowTypes.length === 0
  ) {
    return undefined;
  }
  return {
    name: catalog.name,
    ...(catalog.label === undefined ? {} : { label: catalog.label }),
    connectorKinds: catalog.connectorKinds,
    types,
    ...(templates.length === 0 ? {} : { templates }),
    ...(checks.length === 0 ? {} : { checks }),
    ...(exchangeGroups.length === 0 ? {} : { exchangeGroups }),
    ...(rowTypes.length === 0 ? {} : { rowTypes }),
  };
}

/**
 * Installs what `model` lacks of each of `catalogs`, as one step labelled like "Add
 * catalogs dining and living". Refused, with nothing to do, if it lacks nothing.
 */
export function addCatalogs(
  session: Session,
  catalogs: readonly Catalog[],
): ActionResult {
  // What each catalog adds, leaving out what an earlier one in this step already adds.
  const taken = new Set<string>();
  const missing = catalogs.flatMap((c) => {
    const part = missingFrom(session.editor.model, c);
    if (!part) return [];
    const types = part.types.filter((t) => !taken.has(t.id));
    const templates = (part.templates ?? []).filter((t) => !taken.has(t.id));
    const checks = (part.checks ?? []).filter((c) => !taken.has(c.id));
    const exchangeGroups = (part.exchangeGroups ?? []).filter(
      (g) => !taken.has(g.id),
    );
    const rowTypes = (part.rowTypes ?? []).filter((r) => !taken.has(r.id));
    for (const item of [
      ...types,
      ...templates,
      ...checks,
      ...exchangeGroups,
      ...rowTypes,
    ])
      taken.add(item.id);
    if (
      types.length === 0 &&
      templates.length === 0 &&
      checks.length === 0 &&
      exchangeGroups.length === 0 &&
      rowTypes.length === 0
    ) {
      return [];
    }
    const {
      checks: _,
      exchangeGroups: __,
      templates: ___,
      rowTypes: ____,
      ...rest
    } = part;
    return [
      {
        ...rest,
        types,
        ...(templates.length === 0 ? {} : { templates }),
        ...(checks.length === 0 ? {} : { checks }),
        ...(exchangeGroups.length === 0 ? {} : { exchangeGroups }),
        ...(rowTypes.length === 0 ? {} : { rowTypes }),
      },
    ];
  });
  if (missing.length === 0) {
    return {
      ok: false,
      violations: [
        {
          code: "nothing-missing",
          message: "The model already has every catalog on offer",
        },
      ],
    };
  }
  const names = missing.map((c) => c.name);
  const list =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return act(session, (editor) => {
    const commands: Command[] = missing.map((catalog) => ({
      type: "InstallCatalog",
      catalog,
    }));
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) return result;
    }
    return {
      ok: true,
      commands,
      label: `Add catalog${names.length === 1 ? "" : "s"} ${list}`,
      entity: "",
    };
  });
}
