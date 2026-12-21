import type {
  Behaviour,
  BehaviourSpec,
  Change,
  Command,
  Entity,
  EntityId,
  Model,
  Reaction,
  Transform,
  TransformAsk,
  Violation,
} from "./api.js";
import { arrangementOf } from "./arrangements.js";
import { resolve } from "./commands.js";
import { rulesFor } from "./domains.js";
import { descendants } from "./hierarchies.js";
import { applyChanges } from "./model.js";
import { solve } from "./placement.js";
import { rowBehavioursOf } from "./rows.js";

export type Registry = ReadonlyMap<string, Behaviour>;

export type Execution =
  | { ok: true; model: Model; changes: readonly Change[] }
  | { ok: false; violations: readonly Violation[] };

/** How many reactions may trigger further reactions before a command is rejected. */
const MAX_REACTION_DEPTH = 16;

/**
 * What gives an entity a behaviour: its type, itself (`own`, by `AttachBehaviour`), a
 * domain's rule for a component it holds, a slot group's arrangement, the template it was
 * placed from, or a row type. `name` is the type, component, template or row type; an
 * entity's own and an arrangement's have none, the behaviour itself being all there is.
 */
export interface BehaviourSource {
  readonly kind: "type" | "own" | "rule" | "arrangement" | "template" | "row";
  readonly name?: string;
}

/**
 * A behaviour an entity carries: its implementation, its parameters, and what gives it.
 * An entity has a behaviour once, so one it is given in several ways has several sources.
 */
export interface Attached {
  readonly behaviour: Behaviour;
  readonly params: unknown;
  readonly sources: readonly BehaviourSource[];
}

function fail(code: string, message: string, entity?: string): Execution {
  return {
    ok: false,
    violations: [
      entity === undefined ? { code, message } : { code, message, entity },
    ],
  };
}

/** Looks a spec up in the registry and reads its parameters. */
function attach(
  registry: Registry,
  spec: BehaviourSpec,
  where: string,
  sources: readonly BehaviourSource[] = [],
): Attached | Violation {
  const behaviour = registry.get(spec.type);
  if (!behaviour) {
    return {
      code: "unknown-behaviour",
      message: `${where}: no behaviour ${spec.type} is registered`,
    };
  }
  const parsed = behaviour.parse(spec);
  if (!parsed.ok)
    return { code: "invalid-behaviour", message: `${where}: ${parsed.error}` };
  return { behaviour, params: parsed.params, sources };
}

function isViolation(x: Attached | Violation): x is Violation {
  return "code" in x;
}

/**
 * The entity and every other entity whose placement would change if it had `transform`:
 * what hangs off it by mates or as children. Unplaced entities that become placed count.
 */
function movedBy(model: Model, id: string, transform: Transform): string[] {
  if (!model.entities.has(id)) return [id];
  return movedByChanges(model, id, [
    { kind: "set", entity: id, set: { transform } },
  ]);
}

/**
 * The entity and every other entity whose placement the changes would change, become
 * placed or stop being placed.
 */
function movedByChanges(
  model: Model,
  id: string,
  changes: readonly Change[],
): string[] {
  const before = solve(model).placements;
  const after = solve(applyChanges(model, changes)).placements;
  const moved = [...new Set([...before.keys(), ...after.keys()])].filter(
    (other) => {
      const was = before.get(other);
      const now = after.get(other);
      if (other === id) return false;
      if (!was || !now) return true;
      return (
        Math.hypot(
          now.position[0] - was.position[0],
          now.position[1] - was.position[1],
          now.position[2] - was.position[2],
        ) > 1e-9 || Math.abs(now.yaw - was.yaw) > 1e-9
      );
    },
  );
  return [id, ...moved];
}

/** The given entities, each followed by everything that moves with it, each once. */
function withDescendants(model: Model, ...ids: string[]): string[] {
  return [...new Set(ids.flatMap((id) => [id, ...descendants(model, id)]))];
}

/** The entities a command is about. A created entity is represented by what it will be. */
function affectedEntities(model: Model, command: Command): Entity[] {
  const existing = (...ids: string[]) =>
    ids.flatMap((id) => {
      const e = model.entities.get(id);
      return e ? [e] : [];
    });
  switch (command.type) {
    case "CreateEntity":
      return [
        model.entities.get(command.id) ?? {
          id: command.id,
          components: {
            ...(command.instanceOf ? { instanceOf: command.instanceOf } : {}),
            ...(command.ext ? { ext: command.ext } : {}),
          },
        },
      ];
    case "AddToGroup":
    case "RemoveFromGroup":
      return existing(command.group, command.member);
    // Parts that move with the ones a command places or moves are affected too, so
    // behaviours such as no-overlap judge them.
    case "Connect":
      return existing(
        ...withDescendants(model, command.from.entity, command.to.entity),
      );
    case "Disconnect":
      return existing(command.from.entity, command.to.entity);
    case "Slide": {
      // The parts sliding and everything that moves with them.
      const resolved = resolve(model, command);
      const moves = [command, ...(command.with ?? [])];
      return existing(
        ...new Set([
          ...moves.flatMap((m) => [m.from.entity, m.to.entity]),
          ...(resolved.ok
            ? movedByChanges(model, command.from.entity, resolved.changes)
            : []),
        ]),
      );
    }
    case "MoveEntity":
      return existing(...movedBy(model, command.entity, command.transform));
    case "ClearTransform":
      return existing(...withDescendants(model, command.entity));
    case "SetSelectsFirst":
      return existing(command.entity);
    case "SetArrangement":
      return existing(command.group);
    case "SetContainer":
      return existing(
        command.entity,
        ...(command.container === undefined ? [] : [command.container]),
      );
    case "SetDomainComponent": {
      // A component can move what a domain places, what moves with it and what is mated
      // to its derived connectors.
      const resolved = resolve(model, command);
      return existing(
        ...new Set([
          ...withDescendants(model, command.entity),
          ...(resolved.ok
            ? movedByChanges(model, command.entity, resolved.changes)
            : []),
        ]),
      );
    }
    case "SetParent":
      return existing(
        ...withDescendants(model, command.entity),
        ...(command.parent === undefined ? [] : [command.parent]),
      );
    case "AttachBehaviour":
    case "DetachBehaviour":
    case "DeleteEntity":
      return existing(command.entity);
    case "SetSlotTypeArticle":
    case "SetSlotFollows":
      return existing(command.group);
    case "InstallCatalog":
      return [];
  }
}

/** See `Editor.moving`. */
export function moving(
  model: Model,
  registry: Registry,
  selection: readonly EntityId[],
  ask: TransformAsk,
): EntityId[] {
  const out = [...new Set(selection)];
  for (let i = 0; i < out.length; i++) {
    const entity = model.entities.get(out[i] as EntityId);
    if (!entity) continue;
    const attached = behavioursOf(model, registry, entity);
    if (attached.some(isViolation)) continue;
    for (const { behaviour, params } of attached as Attached[])
      for (const id of behaviour.transformed?.(entity, model, params, ask) ??
        [])
        if (!out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * How `id` moves when transformed as `ask` says, by the `moved` lifecycle functions of
 * its behaviours: their commands in turn, or the first refusal; `undefined` where none
 * says (see `Editor.movedBy`).
 */
export function movesBy(
  model: Model,
  registry: Registry,
  id: EntityId,
  ask: TransformAsk,
): Reaction | undefined {
  const entity = model.entities.get(id);
  if (!entity) return undefined;
  const unarranged = unknownArrangement(registry, entity);
  if (unarranged) return { refuse: [unarranged] };
  const attached = behavioursOf(model, registry, entity);
  if (attached.some(isViolation)) return undefined;
  let commands: Command[] | undefined;
  for (const { behaviour, params } of attached as Attached[]) {
    const said = behaviour.moved?.(entity, model, params, ask);
    if (said === undefined) continue;
    if ("refuse" in said) return said;
    commands = [...(commands ?? []), ...(said as readonly Command[])];
  }
  return commands;
}

/**
 * Behaviours of an entity: those of its type first, then its own, then the rules of the
 * domain components it holds, or is being given (`adding`), then a slot group's
 * arrangement where this editor knows it (see `arrangementOf`).
 */
function behavioursOf(
  model: Model,
  registry: Registry,
  entity: Entity,
  adding: readonly string[] = [],
): Attached[] | Violation[] {
  const attached = given(model, registry, entity, adding);
  const problems = attached.filter(isViolation);
  return problems.length > 0 ? problems : (attached as Attached[]);
}

/** What `behavioursOf` lists, each behaviour as attached or why it cannot be. */
function given(
  model: Model,
  registry: Registry,
  entity: Entity,
  adding: readonly string[],
): (Attached | Violation)[] {
  const type = entity.components.instanceOf
    ? model.types.get(entity.components.instanceOf)
    : undefined;
  const components = new Set([
    ...Object.keys(entity.components.ext ?? {}),
    ...adding,
  ]);
  // An entity has a behaviour once, however many ways it is given it, such as by its
  // type and by a domain component it holds; it then has each of those sources.
  const specs = new Map<
    string,
    { spec: BehaviourSpec; sources: BehaviourSource[] }
  >();
  const give = (list: readonly BehaviourSpec[], source: BehaviourSource) => {
    for (const spec of list) {
      const key = JSON.stringify(spec);
      const before = specs.get(key);
      if (before) before.sources.push(source);
      else specs.set(key, { spec, sources: [source] });
    }
  };
  if (type) give(type.behaviours ?? [], { kind: "type", name: type.id });
  give(entity.components.behaviours ?? [], { kind: "own" });
  for (const component of components)
    give(rulesFor(model, [component]), { kind: "rule", name: component });
  give(arrangementSpecs(registry, entity), { kind: "arrangement" });
  const template = entity.components.template;
  if (template !== undefined)
    give(setSpecs(registry), { kind: "template", name: template });
  for (const { rowType, spec } of rowBehavioursOf(model, entity.id))
    give([spec], { kind: "row", name: rowType });
  return [...specs.values()].map(({ spec, sources }) =>
    attach(registry, spec, entity.id, sources),
  );
}

/**
 * The behaviours `id` carries in `model`, by the registry the model carries (see
 * `Model.behaviours`), however it is given them (`Attached.sources`): by its type, its
 * own, its domain's rules, its arrangement, a set's, and its row's. None where the model
 * carries no registry, or one names a behaviour it does not know.
 */
export function behavioursOn(model: Model, id: EntityId): readonly Attached[] {
  const entity = model.entities.get(id);
  if (entity === undefined || model.behaviours === undefined) return [];
  const attached = behavioursOf(model, model.behaviours, entity);
  return attached.filter((a): a is Attached => !isViolation(a));
}

/**
 * What `id` is given in `model`, also where some of it cannot be run: the behaviours the
 * registry knows, and why each other one is not among them. For showing an entity as it
 * is, such as in an inspector; what runs behaviours asks `behavioursOn`, which gives none
 * where there is a problem, as commands are then refused.
 */
export function behavioursGiven(
  model: Model,
  id: EntityId,
): {
  readonly behaviours: readonly Attached[];
  readonly problems: readonly Violation[];
} {
  const entity = model.entities.get(id);
  if (entity === undefined || model.behaviours === undefined)
    return { behaviours: [], problems: [] };
  const all = given(model, model.behaviours, entity, []);
  const unarranged = unknownArrangement(model.behaviours, entity);
  return {
    behaviours: all.filter((a): a is Attached => !isViolation(a)),
    problems: [...all.filter(isViolation), ...(unarranged ? [unarranged] : [])],
  };
}

/**
 * A slot group's arrangement says how its articles move; one this editor does not know,
 * as in a model opened without the module that registers it, cannot move them.
 */
function unknownArrangement(
  registry: Registry,
  entity: Entity,
): Violation | undefined {
  const arrangement = arrangementOf(entity);
  return arrangement === undefined || registry.has(arrangement)
    ? undefined
    : {
        code: "unknown-arrangement",
        message: `${entity.id} is arranged as ${arrangement}, which this editor does not know`,
        entity: entity.id,
      };
}

/** What a group placed from a template is given: it is a set (see the `set` behaviour). */
function setSpecs(registry: Registry): BehaviourSpec[] {
  return registry.has("set") ? [{ type: "set" }] : [];
}

function arrangementSpecs(registry: Registry, entity: Entity): BehaviourSpec[] {
  const arrangement = arrangementOf(entity);
  return arrangement !== undefined && registry.has(arrangement)
    ? [{ type: arrangement }]
    : [];
}

function specProblems(registry: Registry, command: Command): Violation[] {
  const specs: [string, BehaviourSpec][] =
    command.type === "InstallCatalog"
      ? [
          ...command.catalog.types.flatMap((t) =>
            (t.behaviours ?? []).map((s): [string, BehaviourSpec] => [t.id, s]),
          ),
          ...(command.catalog.rowTypes ?? []).flatMap((r) =>
            [...(r.behaviours ?? []), ...(r.members ?? [])].map(
              (s): [string, BehaviourSpec] => [r.id, s],
            ),
          ),
        ]
      : command.type === "AttachBehaviour"
        ? [[command.entity, command.behaviour]]
        : [];
  return specs
    .map(([where, spec]) => attach(registry, spec, where))
    .filter(isViolation);
}

function dedupe(violations: Violation[]): Violation[] {
  const seen = new Set<string>();
  return violations.filter((v) => {
    const key = JSON.stringify(v);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

type Plan = { entity: Entity; attached: Attached[] }[];

/** The entities a command is about, each with its behaviours, or why those are invalid. */
function planFor(
  model: Model,
  registry: Registry,
  command: Command,
): { ok: true; plan: Plan } | { ok: false; violations: Violation[] } {
  const plan: Plan = [];
  for (const entity of affectedEntities(model, command)) {
    const adding =
      command.type === "SetDomainComponent" &&
      command.entity === entity.id &&
      command.value !== undefined
        ? [command.component]
        : [];
    const attached = behavioursOf(model, registry, entity, adding);
    if (attached.some(isViolation))
      return { ok: false, violations: attached as Violation[] };
    plan.push({ entity, attached: attached as Attached[] });
  }
  return { ok: true, plan };
}

/**
 * The command pipeline on a model, without authorisation or logging (the editor does
 * those): behaviours adjust the command, it is checked against the schema, applied, and
 * behaviours react with follow-on commands, which go through the same pipeline; then
 * behaviours validate it, seeing where things end up. Pure; all or nothing.
 */
export function execute(
  model: Model,
  registry: Registry,
  command: Command,
  depth = 0,
  deletedCalled = false,
  prepared = false,
): Execution {
  if (depth > MAX_REACTION_DEPTH) {
    return fail(
      "reaction-depth-exceeded",
      `Reactions to ${command.type} nest too deeply`,
    );
  }
  const problems = specProblems(registry, command);
  if (problems.length > 0) return { ok: false, violations: problems };

  const first = planFor(model, registry, command);
  if (!first.ok) return first;

  // Behaviours prepare for the command: what they send runs first, and the command then
  // runs on where that leaves the model, as one step.
  if (!prepared) {
    let now = model;
    const before: Change[] = [];
    for (const { entity, attached } of first.plan) {
      for (const { behaviour, params } of attached) {
        const sent =
          behaviour.prepare?.(
            command,
            now.entities.get(entity.id) ?? entity,
            now,
            params,
          ) ?? [];
        if ("refuse" in sent)
          return { ok: false, violations: [...sent.refuse] };
        for (const c of sent) {
          const result = execute(now, registry, c, depth + 1);
          if (!result.ok) return result;
          now = result.model;
          before.push(...result.changes);
        }
      }
    }
    if (before.length > 0) {
      const rest = execute(now, registry, command, depth, deletedCalled, true);
      if (!rest.ok) return rest;
      return {
        ok: true,
        model: rest.model,
        changes: [...before, ...rest.changes],
      };
    }
  }

  // Behaviours adjust the command.
  let adjusted = command;
  for (const { entity, attached } of first.plan) {
    for (const { behaviour, params } of attached) {
      if (behaviour.adjust)
        adjusted = behaviour.adjust(adjusted, entity, model, params);
    }
  }

  // An adjusted move may carry other parts than the one sent, so those are judged.
  const planned =
    adjusted === command ? first : planFor(model, registry, adjusted);
  if (!planned.ok) return planned;
  const plan = planned.plan;

  // An entity about to be deleted is called first, with the model as it still is (its
  // `deleted` lifecycle function); what it sends runs before it goes, and the delete is
  // then judged on where that leaves the model.
  if (adjusted.type === "DeleteEntity" && !deletedCalled) {
    let now = model;
    const first: Change[] = [];
    for (const { entity, attached } of plan) {
      if (entity.id !== adjusted.entity) continue;
      for (const { behaviour, params } of attached) {
        const reaction =
          behaviour.deleted?.(
            now.entities.get(entity.id) ?? entity,
            now,
            params,
          ) ?? [];
        if ("refuse" in reaction)
          return { ok: false, violations: [...reaction.refuse] };
        for (const sent of reaction) {
          const result = execute(now, registry, sent, depth + 1);
          if (!result.ok) return result;
          now = result.model;
          first.push(...result.changes);
        }
      }
    }
    if (first.length > 0) {
      const rest = execute(now, registry, adjusted, depth, true, true);
      if (!rest.ok) return rest;
      return {
        ok: true,
        model: rest.model,
        changes: [...first, ...rest.changes],
      };
    }
  }

  // Validate against the schema first; behaviours judge it once its reactions are done.
  const resolved = resolve(model, adjusted);
  if (!resolved.ok) return resolved;

  // Apply.
  let next = applyChanges(model, resolved.changes);
  const changes: Change[] = [...resolved.changes];

  // Behaviours react with follow-on commands, run on the new state.
  for (const { entity, attached } of plan) {
    const current = next.entities.get(entity.id) ?? entity;
    for (const { behaviour, params } of attached) {
      const reaction =
        behaviour.react?.(adjusted, current, next, params, model) ?? [];
      if ("refuse" in reaction)
        return { ok: false, violations: [...reaction.refuse] };
      for (const followOn of reaction) {
        const result = execute(next, registry, followOn, depth + 1);
        if (!result.ok) return result;
        next = result.model;
        changes.push(...result.changes);
      }
    }
  }

  // A member hands the command up to its group where one of its behaviours says it
  // concerns the group (see "A part hands its events up to its row" in the spec), with
  // the behaviours it had before the command or has after it, so joining and leaving a
  // row both reach it; the group's behaviours answer, before it and after it alike.
  for (const { entity, attached } of plan) {
    const current = next.entities.get(entity.id) ?? entity;
    // Its behaviours change only with what gives them, such as its parent.
    const was = entity.components;
    const now = current.components;
    const same =
      now.parent === was.parent &&
      now.instanceOf === was.instanceOf &&
      now.behaviours === was.behaviours &&
      now.ext === was.ext &&
      now.rowType === was.rowType;
    const afterwards =
      same || !next.entities.has(entity.id)
        ? []
        : behavioursOf(next, registry, current);
    if (afterwards.some(isViolation))
      return { ok: false, violations: afterwards as Violation[] };
    const handsUp = [...attached, ...(afterwards as Attached[])].some(
      ({ behaviour, params }) =>
        behaviour.handsUp?.(adjusted, current, next, params, model) ?? false,
    );
    if (!handsUp) continue;
    const groups = new Set(
      [entity.components.parent, current.components.parent].filter(
        (g): g is EntityId => g !== undefined,
      ),
    );
    // A group gone by now, such as a row its last part left, has nothing to answer.
    for (const id of groups) {
      const group = next.entities.get(id);
      if (!group) continue;
      const answering = behavioursOf(next, registry, group);
      if (answering.some(isViolation))
        return { ok: false, violations: answering as Violation[] };
      for (const { behaviour, params } of answering as Attached[]) {
        const reaction =
          behaviour.member?.(adjusted, current, group, next, params, model) ??
          [];
        if ("refuse" in reaction)
          return { ok: false, violations: [...reaction.refuse] };
        for (const followOn of reaction) {
          const result = execute(next, registry, followOn, depth + 1);
          if (!result.ok) return result;
          next = result.model;
          changes.push(...result.changes);
        }
      }
    }
  }

  // Validate against behaviours: the command against the model before it, and where
  // things end up once the reactions are done.
  const after = next;
  const violations = dedupe(
    plan.flatMap(({ entity, attached }) =>
      attached.flatMap(
        ({ behaviour, params }) =>
          behaviour.validate?.(adjusted, entity, model, params, after) ?? [],
      ),
    ),
  );
  if (violations.length > 0) return { ok: false, violations };
  return { ok: true, model: next, changes };
}
