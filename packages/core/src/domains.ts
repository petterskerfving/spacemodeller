import type {
  BehaviourSpec,
  ConnectorDef,
  DomainModule,
  EntityId,
  Json,
  Model,
  Transform,
  Violation,
} from "./api.js";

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
    const found = module.connectors?.(model, id).find((c) => c.name === name);
    if (found)
      return {
        name: found.name,
        kind: found.kind,
        frame: found.frame,
        ...(found.line ? { line: found.line } : {}),
        ...(found.surface ? { surface: found.surface } : {}),
        ...(found.required === undefined ? {} : { required: found.required }),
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
    (module.connectors?.(model, id) ?? [])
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
