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
import { typeRowOf, waysOf } from "./behaviours/row.js";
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
import { rowTypeIn } from "./rows.js";
import {
  formSlotGroups,
  holderIn,
  isSlotGroup,
  moveHolder,
  parentFor,
  slotGroupForSlot,
  slotGroupsOf,
  slotTypeIn,
  templateArticle,
} from "./slot-groups.js";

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

/**
 * The changes to a set's slots when `member` leaves it, wherever in it it was held: the
 * slot it filled empties. Empty if it filled no slot.
 */
function withoutMember(
  group: Readonly<Components>,
  member: EntityId,
): Components {
  const slots = group.slots;
  if (!slots || !Object.values(slots).includes(member)) return {};
  return {
    slots: Object.fromEntries(
      Object.entries(slots).filter(([, filler]) => filler !== member),
    ),
  };
}

/**
 * The article of the slot type `slot` belongs to, in `set`: its slot group's article, or,
 * for a lone slot type, the template's (the fill of the type's first slot that has one).
 */
function slotTypeArticle(
  model: Model,
  set: EntityId,
  slot: string,
): TypeRef | undefined {
  const c = model.entities.get(set)?.components;
  const template = c?.template ? model.templates.get(c.template) : undefined;
  if (!template) return undefined;
  const group = slotGroupForSlot(model, set, slot);
  if (group !== undefined) return model.entities.get(group)?.components.article;
  const slotType = slotTypeIn(template, slot);
  return slotType === undefined
    ? undefined
    : templateArticle(template, slotType);
}

/** A refusal for a command naming a slot group where only its set may be named. */
function slotGroupRefusal(id: EntityId, what: string) {
  return refused("slot-group", `${id} is a slot group: ${what}`, id);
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
  for (const slotType of Object.keys(template.slotTypes ?? {})) {
    if (!template.slots.some((s) => (s.slotType ?? s.id) === slotType))
      problems.push(`slot type ${slotType} is not one of its slot types`);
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
      if (command.rowType !== undefined) {
        if (
          command.instanceOf !== undefined ||
          command.template !== undefined
        ) {
          violations.push(
            violation(
              "row-on-part",
              `${command.id} cannot be a row and ${command.instanceOf !== undefined ? `a part (${command.instanceOf})` : `placed from a template (${command.template})`} at once`,
              command.id,
            ),
          );
        } else if (!rowTypeIn(model, command.rowType)) {
          violations.push(
            violation(
              "unknown-row-type",
              `Row type ${command.rowType} is not installed`,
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
      if (command.rowType !== undefined) set.rowType = command.rowType;
      if (command.selectsFirst === true) set.selectsFirst = true;
      if (command.parent !== undefined && isSlotGroup(model, command.parent))
        violations.push(
          violation(
            "slot-group",
            `${command.parent} is a slot group: an article joins it through its set's slot`,
            command.id,
          ),
        );
      // A set gets its slot groups with it, one for each slot type of two or more slots.
      const template =
        command.template === undefined || command.instanceOf !== undefined
          ? undefined
          : model.templates.get(command.template);
      const formed = template
        ? formSlotGroups(command.id, template)
        : { changes: [], members: [] };
      for (const c of formed.changes) {
        if (model.entities.has(c.entity))
          violations.push(
            violation(
              "entity-exists",
              `Entity ${c.entity} already exists`,
              command.id,
            ),
          );
      }
      if (formed.members.length > 0) set.members = formed.members;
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
      return { ok: true, changes: [change, ...formed.changes] };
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
      if (isSlotGroup(model, group))
        return slotGroupRefusal(group, "add to its set, with a slot");
      if (isSlotGroup(model, member))
        return slotGroupRefusal(member, "it is always in its set");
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
      if (holderIn(model, group, member) !== undefined) {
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
      // In a slot of a slot type with a slot group, an article of the group's article (or
      // any, if it has none) follows it, in the slot group; any other stays in the set.
      const slotGroup =
        command.slot === undefined
          ? undefined
          : slotGroupForSlot(model, group, command.slot);
      const m = model.entities.get(member)?.components;
      const own =
        command.slot === undefined
          ? undefined
          : slotTypeArticle(model, group, command.slot);
      // A nested set is of its template, as an article is of its type.
      const follows =
        slotGroup !== undefined &&
        (own === undefined || (m?.instanceOf ?? m?.template) === own);
      const changes: Change[] = [];
      const set: Components = {};
      if (follows) {
        const inGroup = model.entities.get(slotGroup)?.components.members ?? [];
        changes.push({
          kind: "set",
          entity: slotGroup,
          set: { members: [...inGroup, member] },
        });
        // Its parent follows where it is held.
        if (m?.parent === group)
          changes.push({
            kind: "set",
            entity: member,
            set: { parent: slotGroup },
          });
      } else {
        set.members = [...members, member];
      }
      if (command.slot !== undefined && groupEntity) {
        set.slots = {
          ...groupEntity.components.slots,
          [command.slot]: member,
        };
      }
      return {
        ok: true,
        changes: [{ kind: "set", entity: group, set }, ...changes],
      };
    }

    case "RemoveFromGroup": {
      const { group, member } = command;
      if (isSlotGroup(model, group))
        return slotGroupRefusal(group, "remove from its set");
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
      const holder =
        violations.length === 0 ? holderIn(model, group, member) : undefined;
      if (violations.length === 0 && holder === undefined) {
        violations.push(
          violation("not-a-member", `${member} is not in ${group}`, member),
        );
      }
      if (violations.length > 0 || holder === undefined)
        return { ok: false, violations };
      const set: Components = withoutMember(
        groupEntity?.components ?? {},
        member,
      );
      const changes: Change[] = [];
      if (holder === group) {
        set.members = members.filter((m) => m !== member);
      } else {
        // Out of its slot group, it is the set's child again, as when it was separated.
        const inGroup = model.entities.get(holder)?.components.members ?? [];
        changes.push({
          kind: "set",
          entity: holder,
          set: { members: inGroup.filter((m) => m !== member) },
        });
        if (model.entities.get(member)?.components.parent === holder)
          changes.push({ kind: "set", entity: member, set: { parent: group } });
      }
      return {
        ok: true,
        changes: [{ kind: "set", entity: group, set }, ...changes],
      };
    }

    case "InstallCatalog": {
      const { catalog } = command;
      const violations: Violation[] = [];
      const changes: Change[] = [];
      for (const [name, definition] of Object.entries(catalog.connectorKinds)) {
        const existing = model.connectorKinds.get(name);
        if (!existing) {
          changes.push({ kind: "connector-kind-added", name, definition });
        } else if (
          !sameKind(existing.matesWith, definition.matesWith) ||
          existing.releases !== definition.releases
        ) {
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
          if (
            def.holds !== undefined &&
            (!Number.isInteger(def.holds) ||
              def.holds < 1 ||
              def.grid ||
              def.snap)
          ) {
            violations.push(
              violation(
                "invalid-connector",
                `${type.id}: connector ${def.name} holds ${def.holds}, but it must be a whole number from 1 and not on a lattice or a guide`,
              ),
            );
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
        for (const { type: rowType } of [
          ...(type.row ? [type.row] : []),
          ...(type.otherRows ?? []),
        ]) {
          if (
            rowTypeIn(model, rowType) ||
            (catalog.rowTypes ?? []).some((r) => r.id === rowType)
          )
            continue;
          violations.push(
            violation(
              "unknown-row-type",
              `${type.id}: row type ${rowType} is neither in the catalog nor installed`,
            ),
          );
        }
        const runProblem = runConnectorsProblem(type);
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
      const seenRowTypes = new Set<string>();
      for (const rowType of catalog.rowTypes ?? []) {
        if (rowTypeIn(model, rowType.id) || seenRowTypes.has(rowType.id)) {
          violations.push(
            violation(
              "row-type-exists",
              `Row type ${rowType.id} is already defined`,
            ),
          );
        }
        seenRowTypes.add(rowType.id);
        changes.push({ kind: "row-type-added", rowType });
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
      // Its slot group records it; a lone slot type records nothing.
      const slotGroup = slots[0] && slotGroupForSlot(model, group, slots[0].id);
      return {
        ok: true,
        changes:
          slotGroup === undefined
            ? []
            : [{ kind: "set", entity: slotGroup, set: { article } }],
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
      // The article in the slot moves into its slot group, or out of it into the set.
      const member = entity.components.slots?.[slot];
      const slotGroup = slotGroupForSlot(model, group, slot);
      return {
        ok: true,
        changes:
          member === undefined || slotGroup === undefined
            ? []
            : moveHolder(model, group, member, follows ? slotGroup : group),
      };
    }

    case "Connect":
      return resolveConnect(model, command);

    case "Disconnect":
      return resolveDisconnect(model, command);

    case "Slide":
      return resolveSlide(model, command);

    case "MoveEntity":
      if (isSlotGroup(model, command.entity))
        return slotGroupRefusal(command.entity, "it stands where its set does");
      return resolveMoveEntity(model, command);

    case "ClearTransform":
      if (isSlotGroup(model, command.entity))
        return slotGroupRefusal(command.entity, "it stands where its set does");
      return resolveClearTransform(model, command);

    case "SetContainer":
      return resolveSetContainer(model, command);

    case "SetSelectsFirst": {
      const { entity } = command;
      if (!model.entities.has(entity))
        return {
          ok: false,
          violations: [
            violation(
              "unknown-entity",
              `Entity ${entity} does not exist`,
              entity,
            ),
          ],
        };
      return {
        ok: true,
        changes: [
          command.selectsFirst === true
            ? { kind: "set", entity, set: { selectsFirst: true } }
            : { kind: "unset", entity, components: ["selectsFirst"] },
        ],
      };
    }

    case "SetArrangement": {
      const { group, arrangement } = command;
      if (!model.entities.has(group))
        return refused(
          "unknown-entity",
          `Entity ${group} does not exist`,
          group,
        );
      if (!isSlotGroup(model, group))
        return refused(
          "not-a-slot-group",
          `${group} is not a slot group, so it takes no arrangement`,
          group,
        );
      return {
        ok: true,
        changes: [
          arrangement === undefined
            ? { kind: "unset", entity: group, components: ["arrangement"] }
            : { kind: "set", entity: group, set: { arrangement } },
        ],
      };
    }

    case "SetParent": {
      if (isSlotGroup(model, command.entity))
        return slotGroupRefusal(command.entity, "it is always in its set");
      // An article of a set, given the set or one of its slot groups, gets whichever
      // holds it; nothing else may be put in a slot group.
      if (command.parent === undefined) return resolveSetParent(model, command);
      const parent = parentFor(model, command.entity, command.parent);
      if (
        isSlotGroup(model, parent) &&
        !model.entities
          .get(parent)
          ?.components.members?.includes(command.entity)
      )
        return slotGroupRefusal(
          parent,
          "an article joins it through its set's slot",
        );
      return resolveSetParent(model, { ...command, parent });
    }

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
      if (isSlotGroup(model, id))
        return slotGroupRefusal(id, "it goes when its set is deleted");
      // A set's slot groups go first, with it.
      let at = model;
      const changes: Change[] = [];
      for (const group of slotGroupsOf(model, id)) {
        const gone = deleteEntity(at, group);
        changes.push(...gone);
        at = applyChanges(at, gone);
      }
      changes.push(...deleteEntity(at, id));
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
  if (type.run && (type.behaviours ?? []).some((b) => b.type === "row")) {
    return "it has both a run and a row behaviour: give one";
  }
  if (type.row && (type.behaviours ?? []).some((b) => b.type === "row")) {
    return "it has both a row and a row behaviour: give one";
  }
  if (type.row && type.run) {
    return "it has both a run and a row: give one";
  }
  const run = typeRowOf(type);
  if (type.otherRows?.length && !run) {
    return "it has other rows but no row of its own: give that first";
  }
  if (!run) return undefined;
  const names = [run.back, run.left, run.right];
  if (new Set(names).size !== 3) {
    return "its run names the same connector twice";
  }
  // The connectors of its other rows may be a domain module's, so only their names are
  // judged here: no two ways to line up may share one, or a mate would not say which.
  const all = waysOf(type).flatMap((w) => [
    w.back,
    w.left,
    w.right,
    ...(w.bottom === undefined ? [] : [w.bottom]),
  ]);
  if (new Set(all).size !== all.length) {
    return "two of its rows name the same connector";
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

/**
 * The changes deleting `id`: other entities stop referring to it (their mates with it,
 * group membership and the slot it filled, containment and transform parenting), and
 * what it placed stays placed where its changes allow.
 */
function deleteEntity(model: Model, id: EntityId): Change[] {
  const changes: Change[] = releaseLinks(model, id);
  for (const [otherId, other] of model.entities) {
    if (otherId === id) continue;
    const set: Components = {};
    const mates = other.components.mates;
    if (mates?.some((m) => m.other.entity === id)) {
      set.mates = mates.filter((m) => m.other.entity !== id);
    }
    const members = other.components.members;
    if (members?.includes(id)) set.members = members.filter((m) => m !== id);
    // The slot it filled empties, whether it was held in the set or a slot group of it.
    Object.assign(set, withoutMember(other.components, id));
    if (Object.keys(set).length > 0) {
      changes.push({ kind: "set", entity: otherId, set });
    }
  }
  changes.push(...keepPlaced(model, id, changes));
  changes.push({ kind: "removed", entity: id });
  return changes;
}
