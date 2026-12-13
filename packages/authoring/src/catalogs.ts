// Adding catalogs to a model that already exists, such as a shared model made before a
// catalog was offered: only what the model lacks is installed, as one step. See
// "Products domain: catalogs behind an API" in the spec.

import type { Catalog, Command, Model } from "@space-model/core";
import { type ActionResult, act, type Session } from "./session.js";

/**
 * The part of `catalog` that `model` lacks: its types and templates the model does not
 * have (a newer version of a type is a type of its own), with the connector kinds; or
 * undefined if the model has it all.
 */
export function missingFrom(
  model: Model,
  catalog: Catalog,
): Catalog | undefined {
  const types = catalog.types.filter((t) => !model.types.has(t.id));
  const templates = (catalog.templates ?? []).filter(
    (t) => !model.templates.has(t.id),
  );
  if (types.length === 0 && templates.length === 0) return undefined;
  return {
    name: catalog.name,
    connectorKinds: catalog.connectorKinds,
    types,
    ...(templates.length === 0 ? {} : { templates }),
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
  const missing = catalogs.flatMap((c) => {
    const part = missingFrom(session.editor.model, c);
    return part ? [part] : [];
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
