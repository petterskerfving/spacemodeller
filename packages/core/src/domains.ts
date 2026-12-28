import type {
  BehaviourSpec,
  ConnectorDef,
  DerivedConnector,
  DomainModule,
  EntityId,
  Json,
  Model,
  Transform,
  Violation,
} from "./api.js";

// Derived connectors, worked out once per model, module and entity: a model is never
// changed once made (every command makes a new one), and a module derives its connectors
// from the model alone, so the answer cannot go stale (see "Placement is derived, not
// stored" in the spec).
const derivedCache = new WeakMap<
  Model,
  Map<DomainModule, Map<EntityId, readonly DerivedConnector[]>>
>();

/**
 * The connectors `module` derives for `id` in `model` (see `DomainModule.connectors`),
 * worked out once per model. The list is shared: never change it. Pure.
 */
export function derivedConnectors(
  model: Model,
  module: DomainModule,
  id: EntityId,
): readonly DerivedConnector[] {
  if (!module.connectors) return [];
  let byModule = derivedCache.get(model);
  if (!byModule) {
    byModule = new Map();
    derivedCache.set(model, byModule);
  }
  let byId = byModule.get(module);
  if (!byId) {
    byId = new Map();
    byModule.set(module, byId);
  }
  let found = byId.get(id);
  if (!found) {
    found = module.connectors(model, id);
    byId.set(id, found);
  }
  return found;
}

/** The module owning a component name, among those the model carries. */
export function moduleFor(
  model: Model,
  component: string,
): DomainModule | undefined {
  return model.modules?.find((m) => Object.hasOwn(m.components, component));
}

/**
 * Reads a component's value with its module's parse function: the value to store, or
 * why it cannot be written (`unknown-component`, `invalid-component`).
 */
export function parseComponent(
  model: Model,
  entity: EntityId,
  component: string,
  value: Json,
): { ok: true; value: Json } | { ok: false; violation: Violation } {
  const module = moduleFor(model, component);
  const parse = module?.components[component];
  if (!parse) {
    return {
      ok: false,
      violation: {
        code: "unknown-component",
        message: `No domain module of this editor has the component ${component}`,
        entity,
      },
    };
  }
  try {
    return { ok: true, value: parse(value) };
  } catch (error) {
    return {
      ok: false,
      violation: {
        code: "invalid-component",
        message: `${entity}: ${component}: ${error instanceof Error ? error.message : String(error)}`,
        entity,
      },
    };
  }
}

/**
 * The rules modules give an entity for the components it holds, and for `adding`, a
 * component it is being given.
 */
export function rulesFor(
  model: Model,
  components: Iterable<string>,
): BehaviourSpec[] {
  const specs: BehaviourSpec[] = [];
  for (const component of components) {
    specs.push(...(moduleFor(model, component)?.rules?.[component] ?? []));
  }
  return specs;
}

/** Where a module places an entity relative to its parent, if one does. */
export function domainPlacement(
  model: Model,
  id: EntityId,
): Transform | undefined {
  for (const module of model.modules ?? []) {
    const placed = module.place?.(model, id);
    if (placed) return placed;
  }
  return undefined;
}

/** A connector the modules derive for an entity, as a connector definition. */
export function derivedConnector(
  model: Model,
  id: EntityId,
  name: string,
): ConnectorDef | undefined {
  for (const module of model.modules ?? []) {
    const found = derivedConnectors(model, module, id).find(
      (c) => c.name === name,
    );
    if (found)
      return {
        name: found.name,
        kind: found.kind,
        frame: found.frame,
        ...(found.line ? { line: found.line } : {}),
        ...(found.surface ? { surface: found.surface } : {}),
        ...(found.required === undefined ? {} : { required: found.required }),
        ...(found.instead === undefined ? {} : { instead: found.instead }),
      };
  }
  return undefined;
}

/**
 * Derived connectors of an entity whose names its type's connectors already use: a clash
 * is refused, never hidden (`connector-name-clash`).
 */
export function connectorClashes(
  model: Model,
  id: EntityId,
): { connector: string; violation: Violation }[] {
  const typeRef = model.entities.get(id)?.components.instanceOf;
  const own = new Set(
    (typeRef ? (model.types.get(typeRef)?.connectors ?? []) : []).map(
      (c) => c.name,
    ),
  );
  if (own.size === 0) return [];
  return (model.modules ?? []).flatMap((module) =>
    derivedConnectors(model, module, id)
      .filter((c) => own.has(c.name))
      .map((c) => ({
        connector: c.name,
        violation: {
          code: "connector-name-clash",
          message: `${id}: module ${module.name} derives a connector ${c.name}, which its type ${typeRef} already has`,
          entity: id,
        },
      })),
  );
}

/**
 * Checks a set of modules before an editor takes them: unique names, component names
 * that start with their module's name and a slash.
 */
export function checkModules(modules: readonly DomainModule[]): void {
  const names = new Set<string>();
  for (const module of modules) {
    if (names.has(module.name)) {
      throw new Error(`Domain module ${module.name} is given twice`);
    }
    names.add(module.name);
    for (const component of Object.keys(module.rules ?? {})) {
      if (!Object.hasOwn(module.components, component)) {
        throw new Error(
          `Module ${module.name} has rules for ${component}, which is not one of its components`,
        );
      }
    }
    for (const component of Object.keys(module.components)) {
      if (!component.startsWith(`${module.name}/`)) {
        throw new Error(
          `Component ${component} of module ${module.name} must start with ${module.name}/`,
        );
      }
    }
  }
}
