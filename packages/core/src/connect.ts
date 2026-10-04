import type {
  Command,
  ConnectorRef,
  DispatchResult,
  Mate,
  Model,
  Violation,
} from "./api.js";
import { lookupConnector, refLabel } from "./connectors.js";
import { applyChanges } from "./model.js";
import { solve } from "./placement.js";

type Connect = Extract<Command, { type: "Connect" }>;

function mateOf(mine: ConnectorRef, other: ConnectorRef): Mate {
  return mine.at
    ? { connector: mine.connector, at: mine.at, other }
    : { connector: mine.connector, other };
}

function sameRef(a: ConnectorRef, b: ConnectorRef): boolean {
  return (
    a.entity === b.entity &&
    a.connector === b.connector &&
    a.at?.[0] === b.at?.[0] &&
    a.at?.[1] === b.at?.[1]
  );
}

/** Validates a Connect and resolves it to the mates recorded on both entities. */
export function resolveConnect(
  model: Model,
  { from, to }: Connect,
): DispatchResult {
  const violations: Violation[] = [];
  for (const r of [from, to]) {
    const found = lookupConnector(model, r);
    if (!found.ok) violations.push(found.violation);
  }
  if (from.entity === to.entity) {
    violations.push({
      code: "self-mate",
      message: `${from.entity} cannot be connected to itself`,
      entity: from.entity,
    });
  }
  if (violations.length > 0) return { ok: false, violations };

  const fromMates = model.entities.get(from.entity)?.components.mates ?? [];
  const toMates = model.entities.get(to.entity)?.components.mates ?? [];
  const mate = mateOf(from, to);
  if (
    fromMates.some(
      (m) =>
        m.connector === mate.connector &&
        sameRef(m.other, to) &&
        sameAt(m, mate),
    )
  ) {
    return {
      ok: false,
      violations: [
        {
          code: "already-connected",
          message: `${refLabel(from)} is already connected to ${refLabel(to)}`,
          entity: from.entity,
        },
      ],
    };
  }

  const changes = [
    { kind: "set", entity: from.entity, set: { mates: [...fromMates, mate] } },
    {
      kind: "set",
      entity: to.entity,
      set: { mates: [...toMates, mateOf(to, from)] },
    },
  ] as const;

  // A mate that closes a loop must agree with the placements already implied.
  const { inconsistencies } = solve(applyChanges(model, changes));
  if (inconsistencies.length > 0) {
    return {
      ok: false,
      violations: inconsistencies.map((i) => ({
        code: "mate-loop-inconsistent",
        message: i.message,
        entity: from.entity,
      })),
    };
  }
  return { ok: true, changes };
}

function sameAt(a: Mate, b: Mate): boolean {
  return a.at?.[0] === b.at?.[0] && a.at?.[1] === b.at?.[1];
}
