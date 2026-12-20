import type { Behaviour, Change, DomainModule, Model } from "./api.js";

/** A model with nothing in it, carrying the given domain modules if any. */
export function emptyModel(
  modules?: readonly DomainModule[],
  behaviours?: ReadonlyMap<string, Behaviour>,
): Model {
  return {
    entities: new Map(),
    types: new Map(),
    templates: new Map(),
    connectorKinds: new Map(),
    ...(modules && modules.length > 0 ? { modules } : {}),
    ...(behaviours ? { behaviours } : {}),
  };
}

/** Applies resolved changes to a model, returning a new one. Used for apply and replay. */
export function applyChanges(model: Model, changes: readonly Change[]): Model {
  const entities = new Map(model.entities);
  const types = new Map(model.types);
  const templates = new Map(model.templates);
  const checks = new Map(model.checks ?? []);
  const exchangeGroups = new Map(model.exchangeGroups ?? []);
  const rowTypes = new Map(model.rowTypes ?? []);
  const connectorKinds = new Map(model.connectorKinds);
  for (const change of changes) {
    switch (change.kind) {
      case "set": {
        const existing = entities.get(change.entity)?.components ?? {};
        entities.set(change.entity, {
          id: change.entity,
          components: { ...existing, ...change.set },
        });
        break;
      }
      case "unset": {
        const existing = entities.get(change.entity);
        if (!existing) break;
        const components = { ...existing.components };
        for (const key of change.components) delete components[key];
        entities.set(change.entity, { id: change.entity, components });
        break;
      }
      case "removed":
        entities.delete(change.entity);
        break;
      case "type-added":
        types.set(change.type.id, change.type);
        break;
      case "template-added":
        templates.set(change.template.id, change.template);
        break;
      case "check-added":
        checks.set(change.check.id, change.check);
        break;
      case "exchange-group-added":
        exchangeGroups.set(change.group.id, change.group);
        break;
      case "row-type-added":
        rowTypes.set(change.rowType.id, change.rowType);
        break;
      case "connector-kind-added":
        connectorKinds.set(change.name, change.definition);
        break;
    }
  }
  return {
    entities,
    types,
    templates,
    ...(checks.size > 0 ? { checks } : {}),
    ...(exchangeGroups.size > 0 ? { exchangeGroups } : {}),
    ...(rowTypes.size > 0 ? { rowTypes } : {}),
    connectorKinds,
    ...(model.modules ? { modules: model.modules } : {}),
    ...(model.behaviours ? { behaviours: model.behaviours } : {}),
  };
}
