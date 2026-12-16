import type {
  CatalogTemplate,
  CatalogType,
  Change,
  Command,
  Components,
  DispatchResult,
  EntityId,
  Json,
  Model,
  TypeRef,
  Violation,
} from "./api.js";
import { resolveConnect, resolveDisconnect, resolveSlide } from "./connect.js";
import {
  lineProblem,
  normalizeYaw,
  rotateY,
  surfaceProblem,
} from "./connectors.js";
import {
  connectorClashes,
  domainPlacement,
  parseComponent,
} from "./domains.js";
import {
  createLinkViolations,
  releaseLinks,
  resolveClearTransform,
  resolveMoveEntity,
  resolveSetContainer,
  resolveSetParent,
} from "./hierarchies.js";
import { applyChanges } from "./model.js";
import { solve } from "./placement.js";

function violation(
  code: string,
  message: string,
  entity?: EntityId,
): Violation {
  return entity === undefined ? { code, message } : { code, message, entity };
}

function sameKind(a: readonly string[], b: readonly string[]): boolean {
  return JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
}

function refused(code: string, message: string, entity: EntityId) {
  return { ok: false as const, violations: [violation(code, message, entity)] };
}

/** The slots of a group without `member`, or undefined if it filled none of them. */
/**
 * The changes to a group's slots when `member` leaves it: the slot it filled empties, and
 * its follows flag, which belongs to the article in it, turns back on. Empty if it filled
 * no slot.
 */
function withoutMember(
  group: Readonly<Components>,
  member: EntityId,
): Components {
  const slots = group.slots;
  if (!slots || !Object.values(slots).includes(member)) return {};
  const left = Object.entries(slots).filter(([, filler]) => filler === member);
  const set: Components = {
    slots: Object.fromEntries(
      Object.entries(slots).filter(([, filler]) => filler !== member),
    ),
  };
  const detached = group.detached;
  if (detached?.some((s) => left.some(([slot]) => slot === s))) {
    set.detached = detached.filter((s) => !left.some(([slot]) => slot === s));
  }
  return set;
}

/**
 * The article of the slot type `slot` belongs to, in a group with these components: the
 * one it was replaced with, or the fill of the type's first slot that has one.
 */
function slotTypeArticle(
  model: Model,
  group: Readonly<Components>,
  slot: string,
): TypeRef | undefined {
  const template = group.template
    ? model.templates.get(group.template)
    : undefined;
  if (!template) return undefined;
  const slotType = template.slots.find((s) => s.id === slot)?.slotType ?? slot;
  return (
    group.slotArticles?.[slotType] ??
    template.slots.find(
      (s) => (s.slotType ?? s.id) === slotType && s.fill !== undefined,
    )?.fill
  );
}

/** Why `member` cannot fill `slot` of the group with these components, if it cannot. */
function slotViolations(
  model: Model,
  group: Readonly<Components>,
  slot: string,
  member: EntityId,
): Violation[] {
  const template = group.template
    ? model.templates.get(group.template)
    : undefined;
  const def = template?.slots.find((s) => s.id === slot);
  if (!def) {
    return [
      violation(
        "unknown-slot",
        `The group has no slot ${slot}${group.template ? ` in ${group.template}` : " (it has no template)"}`,
        member,
      ),
    ];
  }
  const filler = group.slots?.[slot];
  if (filler !== undefined) {
    return [
      violation("slot-filled", `Slot ${slot} is filled by ${filler}`, member),
    ];
  }
  // An article by its type's categories, a nested set by its template's.
  const m = model.entities.get(member)?.components;
  const categories =
    (m?.instanceOf
      ? model.types.get(m.instanceOf)?.categories
      : m?.template
        ? model.templates.get(m.template)?.categories
        : undefined) ?? [];
  if (!categories.some((c) => def.categories.includes(c))) {
    return [
      violation(
        "slot-category",
        `${member} is not ${def.categories.join(" or ")}, as slot ${slot} requires`,
        member,
      ),
    ];
  }
  return [];
}

/** What is wrong with a template being installed beside `types`. */
function templateProblems(
  model: Model,
  types: readonly CatalogType[],
  templates: readonly CatalogTemplate[],
  template: CatalogTemplate,
): Violation[] {
  const templateOf = (id: TypeRef) =>
    templates.find((t) => t.id === id) ?? model.templates.get(id);
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const slot of template.slots) {
    if (ids.has(slot.id)) problems.push(`slot ${slot.id} is defined twice`);
    ids.add(slot.id);
  }
  for (const slot of template.slots) {
    if ((slot.transform === undefined) === (slot.on === undefined)) {
      problems.push(`slot ${slot.id} needs exactly one of transform and on`);
    } else if (slot.on !== undefined) {
      const host = template.slots.find((s) => s.id === slot.on?.slot);
      if (!host || host === slot) {
        problems.push(
          `slot ${slot.id} stands on ${slot.on.slot}, which is not another slot`,
        );
      } else if (host.on !== undefined) {
        problems.push(
          `slot ${slot.id} stands on ${host.id}, which stands on another slot itself`,
        );
      }
    }
    if (slot.fill === undefined) continue;
    // A template filling the slot, nested: on the floor, fitting by its categories, and
    // never holding the template it is in, at any depth.
    const nested = templateOf(slot.fill);
    if (nested) {
      if (slot.on !== undefined)
        problems.push(
          `slot ${slot.id} stands on another slot, so it cannot hold the template ${slot.fill}`,
        );
      if (!(nested.categories ?? []).some((c) => slot.categories.includes(c)))
        problems.push(
          `slot ${slot.id} is filled by ${slot.fill}, which is not ${slot.categories.join(" or ")}`,
        );
      if (holds(nested, template.id, templateOf, new Set()))
        problems.push(
          `slot ${slot.id} is filled by ${slot.fill}, which holds ${template.id} itself`,
        );
      continue;
    }
    const type =
      types.find((t) => t.id === slot.fill) ?? model.types.get(slot.fill);
    // A fill may come from a catalog not installed yet, such as a plant on a dining
    // table: placing the template leaves its slot empty until it is (decided with the
    // owner 14 Dec 2026, see "Mating slots" in the spec).
    if (!type) continue;
    if (!(type.categories ?? []).some((c) => slot.categories.includes(c))) {
      problems.push(
        `slot ${slot.id} is filled by ${slot.fill}, which is not ${slot.categories.join(" or ")}`,
      );
    }
  }
  if (template.anchor !== undefined && !ids.has(template.anchor)) {
    problems.push(`anchor ${template.anchor} is not a slot`);
  }
  return problems.map((p) =>
    violation("invalid-template", `${template.id}: ${p}`),
  );
}

/** Whether `template` is `id`, or holds it nested at any depth. */
function holds(
  template: CatalogTemplate,
  id: TypeRef,
  templateOf: (id: TypeRef) => CatalogTemplate | undefined,
  seen: Set<TypeRef>,
): boolean {
  if (template.id === id) return true;
  if (seen.has(template.id)) return false;
  seen.add(template.id);
  return template.slots.some((s) => {
    const inner = s.fill === undefined ? undefined : templateOf(s.fill);
    return inner !== undefined && holds(inner, id, templateOf, seen);
  });
}

function withoutName(clashes: { violation: Violation }[]): Violation[] {
  return clashes.map((c) => c.violation);
}

/** Validates a command against a model and resolves it to concrete changes. Pure. */
export function resolve(model: Model, command: Command): DispatchResult {
  switch (command.type) {
    case "CreateEntity": {
      const violations: Violation[] = [];
      if (model.entities.has(command.id)) {
        violations.push(
          violation(
            "entity-exists",
            `Entity ${command.id} already exists`,
            command.id,
          ),
        );
      }
      if (
        command.instanceOf !== undefined &&
        !model.types.has(command.instanceOf)
      ) {
        violations.push(
          violation(
            "unknown-type",
            `Type ${command.instanceOf} is not installed`,
            command.id,
          ),
        );
      }
      if (command.template !== undefined) {
        if (command.instanceOf !== undefined) {
          violations.push(
            violation(
              "template-on-part",
              `${command.id} is a part (${command.instanceOf}); only a group can have a template`,
              command.id,
            ),
          );
        } else if (!model.templates.has(command.template)) {
          violations.push(
            violation(
              "unknown-template",
              `Template ${command.template} is not installed`,
              command.id,
            ),
          );
        }
      }
      const ext: Record<string, Json> = {};
      for (const [component, value] of Object.entries(command.ext ?? {})) {
        const parsed = parseComponent(model, command.id, component, value);
        if (parsed.ok) ext[component] = parsed.value;
        else violations.push(parsed.violation);
      }

      const set: Components = {};
      if (command.ext !== undefined && Object.keys(command.ext).length > 0)
        set.ext = ext;
      if (command.label !== undefined) set.label = command.label;
      if (command.instanceOf !== undefined) set.instanceOf = command.instanceOf;
      if (command.transform !== undefined) set.transform = command.transform;
      if (command.container !== undefined) set.container = command.container;
      if (command.parent !== undefined) set.parent = command.parent;
      if (command.template !== undefined) set.template = command.template;
      const change: Change = { kind: "set", entity: command.id, set };
      const domainPlaced =
        violations.length === 0 &&
        command.parent !== undefined &&
        command.transform === undefined &&
        domainPlacement(applyChanges(model, [change]), command.id) !==
          undefined;
      violations.push(...createLinkViolations(model, command, domainPlaced));
      if (violations.length === 0) {
        violations.push(
          ...withoutName(
            connectorClashes(applyChanges(model, [change]), command.id),
          ),
        );
      }
      if (violations.length > 0) return { ok: false, violations };
      return { ok: true, changes: [change] };
    }

    case "SetDomainComponent": {
      const { entity: id, component, value } = command;
      const entity = model.entities.get(id);
      if (!entity) {
        return refused("unknown-entity", `Entity ${id} does not exist`, id);
      }
      const current = entity.components.ext ?? {};
      if (value === undefined) {
        if (!Object.hasOwn(current, component)) {
          return refused(
            "component-not-set",
            `${id} has no component ${component}`,
            id,
          );
        }
        const rest = Object.fromEntries(
          Object.entries(current).filter(([name]) => name !== component),
        );
        return {
          ok: true,
          changes: [
            Object.keys(rest).length === 0
              ? { kind: "unset", entity: id, components: ["ext"] }
              : { kind: "set", entity: id, set: { ext: rest } },
          ],
        };
      }
      const parsed = parseComponent(model, id, component, value);
      if (!parsed.ok) return { ok: false, violations: [parsed.violation] };
      const change: Change = {
        kind: "set",
        entity: id,
        set: { ext: { ...current, [component]: parsed.value } },
      };
      const clashes = connectorClashes(applyChanges(model, [change]), id);
      if (clashes.length > 0)
        return { ok: false, violations: withoutName(clashes) };
      return { ok: true, changes: [change] };
    }

    case "AddToGroup": {
      const { group, member } = command;
      const violations: Violation[] = [];
      const groupEntity = model.entities.get(group);
      if (!groupEntity) {
        violations.push(
          violation("unknown-entity", `Group ${group} does not exist`, group),
        );
      } else if (groupEntity.components.instanceOf !== undefined) {
        violations.push(
          violation(
            "not-a-group",
            `${group} is a part (${groupEntity.components.instanceOf}), not a group`,
            group,
          ),
        );
      }
      if (!model.entities.has(member)) {
        violations.push(
          violation(
            "unknown-entity",
            `Member ${member} does not exist`,
            member,
          ),
        );
      }
      if (group === member) {
        violations.push(
          violation(
            "member-is-group",
            `${group} cannot be a member of itself`,
            member,
          ),
        );
      }
      const members = groupEntity?.components.members ?? [];
      if (members.includes(member)) {
        violations.push(
          violation(
            "already-member",
            `${member} is already in ${group}`,
            member,
          ),
        );
      }
      if (
        command.slot !== undefined &&
        groupEntity &&
        model.entities.has(member)
      ) {
        violations.push(
          ...slotViolations(
            model,
            groupEntity.components,
            command.slot,
            member,
          ),
        );
      }
      if (violations.length > 0) return { ok: false, violations };
      const set: Components = { members: [...members, member] };
      if (command.slot !== undefined && groupEntity) {
        set.slots = {
          ...groupEntity.components.slots,
          [command.slot]: member,
        };
        // The slot follows its slot type while it holds the type's article (or the type
        // has none); an article of another type joins with its flag off.
        const own = slotTypeArticle(
          model,
          groupEntity.components,
          command.slot,
        );
        // A nested set is of its template, as an article is of its type.
        const m = model.entities.get(member)?.components;
        const type = m?.instanceOf ?? m?.template;
        const off = own !== undefined && type !== own;
        const detached = (groupEntity.components.detached ?? []).filter(
          (s) => s !== command.slot,
        );
        if (off) detached.push(command.slot);
        if (
          off ||
          (groupEntity.components.detached ?? []).includes(command.slot)
        ) {
          set.detached = detached;
        }
      }
      return { ok: true, changes: [{ kind: "set", entity: group, set }] };
    }

    case "RemoveFromGroup": {
      const { group, member } = command;
      const violations: Violation[] = [];
      const groupEntity = model.entities.get(group);
      if (!groupEntity) {
        violations.push(
          violation("unknown-entity", `Group ${group} does not exist`, group),
        );
      } else if (groupEntity.components.instanceOf !== undefined) {
        violations.push(
          violation(
            "not-a-group",
            `${group} is a part (${groupEntity.components.instanceOf}), not a group`,
            group,
          ),
        );
      }
      if (!model.entities.has(member)) {
        violations.push(
          violation(
            "unknown-entity",
            `Member ${member} does not exist`,
            member,
          ),
        );
      }
      const members = groupEntity?.components.members ?? [];
      if (violations.length === 0 && !members.includes(member)) {
        violations.push(
          violation("not-a-member", `${member} is not in ${group}`, member),
        );
      }
      if (violations.length > 0) return { ok: false, violations };
      const set: Components = { members: members.filter((m) => m !== member) };
      Object.assign(set, withoutMember(groupEntity?.components ?? {}, member));
      return { ok: true, changes: [{ kind: "set", entity: group, set }] };
    }

    case "InstallCatalog": {
      const { catalog } = command;
      const violations: Violation[] = [];
      const changes: Change[] = [];
      for (const [name, definition] of Object.entries(catalog.connectorKinds)) {
        const existing = model.connectorKinds.get(name);
        if (!existing) {
          changes.push({ kind: "connector-kind-added", name, definition });
        } else if (!sameKind(existing.matesWith, definition.matesWith)) {
          violations.push(
            violation(
              "connector-kind-conflict",
              `Connector kind ${name} is already defined differently`,
            ),
          );
        }
      }
      const seen = new Set<string>();
      for (const type of catalog.types) {
        for (const def of type.connectors ?? []) {
          if (
            !(def.kind in catalog.connectorKinds) &&
            !model.connectorKinds.has(def.kind)
          ) {
            violations.push(
              violation(
                "unknown-connector-kind",
                `${type.id}: connector ${def.name} has unknown kind ${def.kind}`,
              ),
            );
          }
          const badLine = def.line && lineProblem(def.line);
          if (badLine) {
            violations.push(
              violation(
                "invalid-connector",
                `${type.id}: connector ${def.name} is a line, but ${badLine}`,
              ),
            );
          }
          const badSurface = def.surface && surfaceProblem(def.surface);
          if (badSurface) {
            violations.push(
              violation(
                "invalid-connector",
                `${type.id}: connector ${def.name} is a surface, but ${badSurface}`,
              ),
            );
          }
          if (def.surface && (def.line || def.grid || def.required)) {
            violations.push(
              violation(
                "invalid-connector",
                `${type.id}: connector ${def.name} is a surface and cannot be a line, a lattice or required`,
              ),
            );
          }
          if (def.line && (def.grid || def.required)) {
            violations.push(
              violation(
                "invalid-connector",
                `${type.id}: connector ${def.name} is a line and cannot be a lattice or required`,
              ),
            );
          }
          if (def.snap && (def.required || def.instead !== undefined)) {
            violations.push(
              violation(
                "invalid-connector",
                `${type.id}: connector ${def.name} is a guide (snap) and cannot be required or stand in for another`,
              ),
            );
          }
          if (def.instead !== undefined) {
            const named = type.connectors?.find((c) => c.name === def.instead);
            const problem =
              def.instead === def.name
                ? "it names itself"
                : !named
                  ? `the type has no connector ${def.instead}`
                  : def.line || def.surface || def.grid
                    ? "it is a line, a surface or a lattice"
                    : undefined;
            if (problem) {
              violations.push(
                violation(
                  "invalid-connector",
                  `${type.id}: connector ${def.name} stands in for ${def.instead}, but ${problem}`,
                ),
              );
            }
          }
          if (def.required && def.grid) {
            violations.push(
              violation(
                "invalid-connector",
                `${type.id}: connector ${def.name} is a lattice and cannot be required`,
              ),
            );
          }
        }
        const runProblem = type.run && runConnectorsProblem(type);
        if (runProblem) {
          violations.push(
            violation("invalid-run", `${type.id}: ${runProblem}`),
          );
        }
        if (model.types.has(type.id) || seen.has(type.id)) {
          violations.push(
            violation("type-exists", `Type ${type.id} is already defined`),
          );
        }
        seen.add(type.id);
        changes.push({ kind: "type-added", type });
      }
      const seenTemplates = new Set<string>();
      for (const template of catalog.templates ?? []) {
        if (
          model.templates.has(template.id) ||
          seenTemplates.has(template.id)
        ) {
          violations.push(
            violation(
              "template-exists",
              `Template ${template.id} is already defined`,
            ),
          );
        }
        seenTemplates.add(template.id);
        violations.push(
          ...templateProblems(
            model,
            catalog.types,
            catalog.templates ?? [],
            template,
          ),
        );
        changes.push({ kind: "template-added", template });
      }
      const seenChecks = new Set<string>();
      for (const check of catalog.checks ?? []) {
        if (model.checks?.has(check.id) || seenChecks.has(check.id)) {
          violations.push(
            violation("check-exists", `Check ${check.id} is already defined`),
          );
        }
        seenChecks.add(check.id);
        changes.push({ kind: "check-added", check });
      }
      const seenGroups = new Set<string>();
      const ownTypes = new Set(catalog.types.map((t) => t.id));
      for (const group of catalog.exchangeGroups ?? []) {
        if (model.exchangeGroups?.has(group.id) || seenGroups.has(group.id)) {
          violations.push(
            violation(
              "exchange-group-exists",
              `Exchange group ${group.id} is already defined`,
            ),
          );
        }
        seenGroups.add(group.id);
        const unknown = group.types.filter(
          (t) => !model.types.has(t) && !ownTypes.has(t),
        );
        if (unknown.length > 0) {
          violations.push(
            violation(
              "invalid-exchange-group",
              `Exchange group ${group.id} names types not installed: ${unknown.join(", ")}`,
            ),
          );
        }
        changes.push({ kind: "exchange-group-added", group });
      }
      if (violations.length > 0) return { ok: false, violations };
      return { ok: true, changes };
    }

    case "SetSlotTypeArticle": {
      const { group, slotType, article } = command;
      const entity = model.entities.get(group);
      const template = entity?.components.template
        ? model.templates.get(entity.components.template)
        : undefined;
      if (!entity || !template) {
        return refused(
          "not-a-template-group",
          `${group} is not a group placed from a template`,
          group,
        );
      }
      const slots = template.slots.filter(
        (s) => (s.slotType ?? s.id) === slotType,
      );
      if (slots.length === 0) {
        return refused(
          "unknown-slot-type",
          `${template.id} has no slot type ${slotType}`,
          group,
        );
      }
      const type = model.types.get(article);
      if (!type) {
        return refused(
          "unknown-type",
          `Type ${article} is not installed`,
          group,
        );
      }
      const categories = type.categories ?? [];
      const misfit = slots.find(
        (s) => !categories.some((c) => s.categories.includes(c)),
      );
      if (misfit) {
        return refused(
          "slot-category",
          `${article} is not ${misfit.categories.join(" or ")}, as slot ${misfit.id} requires`,
          group,
        );
      }
      return {
        ok: true,
        changes: [
          {
            kind: "set",
            entity: group,
            set: {
              slotArticles: {
                ...entity.components.slotArticles,
                [slotType]: article,
              },
            },
          },
        ],
      };
    }

    case "SetSlotFollows": {
      const { group, slot, follows } = command;
      const entity = model.entities.get(group);
      const template = entity?.components.template
        ? model.templates.get(entity.components.template)
        : undefined;
      if (!entity || !template) {
        return refused(
          "not-a-template-group",
          `${group} is not a group placed from a template`,
          group,
        );
      }
      if (!template.slots.some((s) => s.id === slot)) {
        return refused(
          "unknown-slot",
          `${template.id} has no slot ${slot}`,
          group,
        );
      }
      const detached = (entity.components.detached ?? []).filter(
        (s) => s !== slot,
      );
      if (!follows) detached.push(slot);
      return {
        ok: true,
        changes: [{ kind: "set", entity: group, set: { detached } }],
      };
    }

    case "Connect":
      return resolveConnect(model, command);

    case "Disconnect":
      return resolveDisconnect(model, command);

    case "Slide":
      return resolveSlide(model, command);

    case "MoveEntity":
      return resolveMoveEntity(model, command);

    case "ClearTransform":
      return resolveClearTransform(model, command);

    case "SetContainer":
      return resolveSetContainer(model, command);

    case "SetParent":
      return resolveSetParent(model, command);

    case "DeleteEntity": {
      const id = command.entity;
      if (!model.entities.has(id)) {
        return {
          ok: false,
          violations: [
            violation("unknown-entity", `Entity ${id} does not exist`, id),
          ],
        };
      }
      // Other entities stop referring to it: their mates with it, group membership,
      // containment and transform parenting.
      const changes: Change[] = releaseLinks(model, id);
      for (const [otherId, other] of model.entities) {
        if (otherId === id) continue;
        const set: Components = {};
        const mates = other.components.mates;
        if (mates?.some((m) => m.other.entity === id)) {
          set.mates = mates.filter((m) => m.other.entity !== id);
        }
        const members = other.components.members;
        if (members?.includes(id)) {
          set.members = members.filter((m) => m !== id);
          Object.assign(set, withoutMember(other.components, id));
        }
        if (Object.keys(set).length > 0) {
          changes.push({ kind: "set", entity: otherId, set });
        }
      }
      changes.push(...keepPlaced(model, id, changes));
      changes.push({ kind: "removed", entity: id });
      return { ok: true, changes };
    }

    case "AttachBehaviour": {
      const entity = model.entities.get(command.entity);
      if (!entity) {
        return {
          ok: false,
          violations: [
            violation(
              "unknown-entity",
              `Entity ${command.entity} does not exist`,
              command.entity,
            ),
          ],
        };
      }
      const others = (entity.components.behaviours ?? []).filter(
        (b) => b.type !== command.behaviour.type,
      );
      return {
        ok: true,
        changes: [
          {
            kind: "set",
            entity: command.entity,
            set: { behaviours: [...others, command.behaviour] },
          },
        ],
      };
    }

    case "DetachBehaviour": {
      const entity = model.entities.get(command.entity);
      if (!entity) {
        return {
          ok: false,
          violations: [
            violation(
              "unknown-entity",
              `Entity ${command.entity} does not exist`,
              command.entity,
            ),
          ],
        };
      }
      const current = entity.components.behaviours ?? [];
      if (!current.some((b) => b.type === command.behaviour)) {
        return {
          ok: false,
          violations: [
            violation(
              "behaviour-not-attached",
              `${command.entity} has no ${command.behaviour} behaviour attached`,
              command.entity,
            ),
          ],
        };
      }
      return {
        ok: true,
        changes: [
          {
            kind: "set",
            entity: command.entity,
            set: {
              behaviours: current.filter((b) => b.type !== command.behaviour),
            },
          },
        ],
      };
    }
  }
}

/**
 * What is wrong with a type's run connectors, if anything: each must name a point
 * connector of the type (not a line or a lattice), and the three must differ.
 */
function runConnectorsProblem(type: CatalogType): string | undefined {
  const run = type.run;
  if (!run) return undefined;
  const names = [run.back, run.left, run.right];
  if (new Set(names).size !== 3) {
    return "its run names the same connector twice";
  }
  for (const name of names) {
    const def = type.connectors?.find((c) => c.name === name);
    if (!def) return `its run names connector ${name}, which it does not have`;
    if (def.line || def.surface || def.grid) {
      return `its run connector ${name} must be a single point, not a line, a surface or a lattice`;
    }
  }
  return undefined;
}

/**
 * The transforms that keep standing where they are the parts that only their mates with
 * the deleted `id` placed, such as a chair on a floor or a section on a wall (see "The
 * tree is composition; mates give the place" in the spec): each is given its place in the
 * world as a transform of its own. Of the parts that hang together by their other mates,
 * only one is, preferring one mated with `id` itself, so a lamp on such a chair stays
 * placed by its mate with the chair and a run stays hung on its first part. Parts that do
 * not hang together, such as the chairs on a deleted floor, are all given theirs at once,
 * so a deletion solves the model a few times, not once per part. `changes` are the
 * deletion's other changes. Pure.
 */
function keepPlaced(
  model: Model,
  id: EntityId,
  changes: readonly Change[],
): Change[] {
  // Nothing mates with it and it is in no group: deleting it unplaces nothing that its
  // other changes (its children's transforms) do not already keep.
  const mated = (e: {
    components: { mates?: readonly { other: { entity: EntityId } }[] };
  }) => e.components.mates?.some((m) => m.other.entity === id) ?? false;
  const entities = [...model.entities.values()];
  if (
    !entities.some(
      (e) => e.id !== id && (mated(e) || e.components.members?.includes(id)),
    )
  )
    return [];
  const before = solve(model).placements;
  const out: Change[] = [];
  const kept = new Set<EntityId>();
  const removed: Change = { kind: "removed", entity: id };
  for (;;) {
    const after = solve(
      applyChanges(model, [...changes, ...out, removed]),
    ).placements;
    const lost = new Set(
      [...before.keys()].filter((e) => {
        if (e === id || after.has(e) || kept.has(e)) return false;
        const c = model.entities.get(e)?.components;
        // With no transform of its own, placed by its mates; a child too, such as the
        // plant in a set's mating slot, while its parent stays placed.
        return (
          c !== undefined &&
          c.transform === undefined &&
          (c.parent === undefined || (c.parent !== id && after.has(c.parent)))
        );
      }),
    );
    if (lost.size === 0) return out;
    // One part of each set of lost parts that hang together by mates other than with
    // `id`, through anything left unplaced (a set's child whose set is not placed yet,
    // say): the first mated with `id`, else the first by id.
    const order = [...lost].sort();
    const chosen: EntityId[] = [];
    const seen = new Set<EntityId>();
    const firsts = [
      ...order.filter((e) => {
        const x = model.entities.get(e);
        return x !== undefined && mated(x);
      }),
      ...order,
    ];
    for (const start of firsts) {
      if (seen.has(start) || !lost.has(start)) continue;
      chosen.push(start);
      const queue = [start];
      seen.add(start);
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        for (const m of model.entities.get(next)?.components.mates ?? []) {
          const other = m.other.entity;
          if (other === id || seen.has(other) || after.has(other)) continue;
          seen.add(other);
          queue.push(other);
        }
      }
    }
    for (const e of chosen) {
      const at = before.get(e);
      if (!at) continue;
      kept.add(e);
      // Relative to its parent, where that is now.
      const parent = model.entities.get(e)?.components.parent;
      const base = parent === undefined ? undefined : after.get(parent);
      const transform = base
        ? {
            position: rotateY(
              [
                at.position[0] - base.position[0],
                at.position[1] - base.position[1],
                at.position[2] - base.position[2],
              ],
              -base.yaw,
            ),
            yaw: normalizeYaw(at.yaw - base.yaw),
          }
        : { position: at.position, yaw: at.yaw };
      out.push({ kind: "set", entity: e, set: { transform } });
    }
    if (chosen.every((e) => !before.get(e))) return out;
  }
}
