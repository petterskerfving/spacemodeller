import type {
  Change,
  Command,
  Components,
  DispatchResult,
  EntityId,
  Model,
  Violation,
} from "./api.js";
import { resolveConnect, resolveDisconnect } from "./connect.js";
import {
  createLinkViolations,
  releaseLinks,
  resolveMoveEntity,
  resolveSetContainer,
  resolveSetParent,
} from "./hierarchies.js";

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
      violations.push(...createLinkViolations(model, command));
      if (violations.length > 0) return { ok: false, violations };

      const set: Components = {};
      if (command.label !== undefined) set.label = command.label;
      if (command.instanceOf !== undefined) set.instanceOf = command.instanceOf;
      if (command.transform !== undefined) set.transform = command.transform;
      if (command.container !== undefined) set.container = command.container;
      if (command.parent !== undefined) set.parent = command.parent;
      return { ok: true, changes: [{ kind: "set", entity: command.id, set }] };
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
      if (violations.length > 0) return { ok: false, violations };
      return {
        ok: true,
        changes: [
          {
            kind: "set",
            entity: group,
            set: { members: [...members, member] },
          },
        ],
      };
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
      return {
        ok: true,
        changes: [
          {
            kind: "set",
            entity: group,
            set: { members: members.filter((m) => m !== member) },
          },
        ],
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
          if (def.required && def.grid) {
            violations.push(
              violation(
                "invalid-connector",
                `${type.id}: connector ${def.name} is a lattice and cannot be required`,
              ),
            );
          }
        }
        if (model.types.has(type.id) || seen.has(type.id)) {
          violations.push(
            violation("type-exists", `Type ${type.id} is already defined`),
          );
        }
        seen.add(type.id);
        changes.push({ kind: "type-added", type });
      }
      if (violations.length > 0) return { ok: false, violations };
      return { ok: true, changes };
    }

    case "Connect":
      return resolveConnect(model, command);

    case "Disconnect":
      return resolveDisconnect(model, command);

    case "MoveEntity":
      return resolveMoveEntity(model, command);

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
        }
        if (Object.keys(set).length > 0) {
          changes.push({ kind: "set", entity: otherId, set });
        }
      }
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
