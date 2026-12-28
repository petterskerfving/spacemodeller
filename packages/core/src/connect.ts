import type {
  Change,
  Command,
  ConnectorRef,
  DispatchResult,
  Mate,
  Model,
  SlideMove,
  Violation,
} from "./api.js";
import {
  alongProblem,
  kindsFit,
  lookupConnector,
  refLabel,
  yawProblem,
} from "./connectors.js";
import { applyChanges } from "./model.js";
import { solve } from "./placement.js";

type Connect = Extract<Command, { type: "Connect" }>;
type Disconnect = Extract<Command, { type: "Disconnect" }>;
type Slide = Extract<Command, { type: "Slide" }>;

function mateOf(
  mine: ConnectorRef,
  other: ConnectorRef,
  along?: number,
  up?: number,
  yaw?: number,
): Mate {
  return {
    connector: mine.connector,
    ...(mine.at ? { at: mine.at } : {}),
    other,
    ...(along === undefined ? {} : { along }),
    ...(up === undefined ? {} : { up }),
    ...(yaw ? { yaw } : {}),
  };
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
  { from, to, along, up, yaw }: Connect,
): DispatchResult {
  const violations: Violation[] = [];
  const fromFound = lookupConnector(model, from);
  const toFound = lookupConnector(model, to);
  for (const found of [fromFound, toFound]) {
    if (!found.ok) violations.push(found.violation);
  }
  for (const [ref, found] of [
    [from, fromFound],
    [to, toFound],
  ] as const) {
    if (found.ok && found.def.snap) {
      violations.push({
        code: "snap-only",
        message: `${refLabel(ref)} is a guide and is never mated`,
        entity: ref.entity,
      });
    }
  }
  if (fromFound.ok && toFound.ok) {
    const problem = alongProblem(
      { ref: from, def: fromFound.def },
      { ref: to, def: toFound.def },
      along,
      up,
    );
    if (problem) violations.push(problem);
    const badYaw = yawProblem(
      { ref: from, def: fromFound.def },
      { ref: to, def: toFound.def },
      yaw,
    );
    if (badYaw) violations.push(badYaw);
  }
  if (from.entity === to.entity) {
    violations.push({
      code: "self-mate",
      message: `${from.entity} cannot be connected to itself`,
      entity: from.entity,
    });
  } else if (
    fromFound.ok &&
    toFound.ok &&
    !kindsFit(model, fromFound.def.kind, toFound.def.kind)
  ) {
    // Whatever the types carry: what does not fit is never in a model (see "What the
    // core refuses, and what it reports" in the spec).
    violations.push({
      code: "connector-incompatible",
      message: `${refLabel(from)} (${fromFound.def.kind}) cannot mate with ${refLabel(to)} (${toFound.def.kind})`,
      entity: from.entity,
    });
  }
  if (violations.length > 0) return { ok: false, violations };

  const fromMates = model.entities.get(from.entity)?.components.mates ?? [];
  const toMates = model.entities.get(to.entity)?.components.mates ?? [];
  const mate = mateOf(from, to, along, up, yaw);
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

  for (const [ref, found, mates] of [
    [from, fromFound, fromMates],
    [to, toFound, toMates],
  ] as const) {
    const holds = found.ok ? found.def.holds : undefined;
    if (
      holds !== undefined &&
      mates.filter((m) => m.connector === ref.connector).length >= holds
    ) {
      return {
        ok: false,
        violations: [
          {
            code: "connector-full",
            message: `${refLabel(ref)} holds ${holds} and has no room for another`,
            entity: ref.entity,
          },
        ],
      };
    }
  }

  const changes = [
    { kind: "set", entity: from.entity, set: { mates: [...fromMates, mate] } },
    {
      kind: "set",
      entity: to.entity,
      set: { mates: [...toMates, mateOf(to, from, along, up, yaw)] },
    },
  ] as const;
  return closesLoops(model, changes, from.entity);
}

/** The changes, unless a mate in them closes a loop that disagrees with placements. */
function closesLoops(
  model: Model,
  changes: readonly Change[],
  entity: string,
): DispatchResult {
  const { inconsistencies } = solve(applyChanges(model, changes));
  if (inconsistencies.length > 0) {
    return {
      ok: false,
      violations: inconsistencies.map((i) => ({
        code: "mate-loop-inconsistent",
        message: i.message,
        entity,
      })),
    };
  }
  return { ok: true, changes };
}

function sameAt(a: Mate, b: Mate): boolean {
  return a.at?.[0] === b.at?.[0] && a.at?.[1] === b.at?.[1];
}

/** Validates a Disconnect and resolves it to the mates removed from both entities. */
export function resolveDisconnect(
  model: Model,
  { from, to }: Disconnect,
): DispatchResult {
  const violations: Violation[] = [];
  for (const r of [from, to]) {
    const found = lookupConnector(model, r);
    if (!found.ok) violations.push(found.violation);
  }
  if (violations.length > 0) return { ok: false, violations };

  const isMate = (mine: ConnectorRef, other: ConnectorRef) => (m: Mate) =>
    m.connector === mine.connector &&
    sameAt(m, mateOf(mine, other)) &&
    sameRef(m.other, other);
  const fromMates = model.entities.get(from.entity)?.components.mates ?? [];
  const toMates = model.entities.get(to.entity)?.components.mates ?? [];
  if (!fromMates.some(isMate(from, to))) {
    return {
      ok: false,
      violations: [
        {
          code: "not-connected",
          message: `${refLabel(from)} is not connected to ${refLabel(to)}`,
          entity: from.entity,
        },
      ],
    };
  }
  return {
    ok: true,
    changes: [
      {
        kind: "set",
        entity: from.entity,
        set: { mates: fromMates.filter((m) => !isMate(from, to)(m)) },
      },
      {
        kind: "set",
        entity: to.entity,
        set: { mates: toMates.filter((m) => !isMate(to, from)(m)) },
      },
    ],
  };
}

/**
 * Validates a Slide and resolves it to the mate, on both entities, at its new place along
 * the line. The part on the point side moves; everything placed from it follows.
 */
export function resolveSlide(model: Model, slide: Slide): DispatchResult {
  if (!slide.with?.length) return resolveSlideMove(model, slide);
  // Each slide on the model the ones before it leave; checked for loops at the end.
  let working = model;
  const changes: Change[] = [];
  for (const move of [slide, ...slide.with]) {
    // Loops are checked once all have slid: a row of parts each mated with the line and
    // with its neighbours slides together, and no one slide alone keeps it consistent.
    const resolved = resolveSlideMove(working, move, false);
    if (!resolved.ok) return resolved;
    changes.push(...resolved.changes);
    working = applyChanges(working, resolved.changes);
  }
  return closesLoops(model, changes, slide.from.entity);
}

function resolveSlideMove(
  model: Model,
  { from, to, along, up, yaw }: SlideMove,
  checkLoops = true,
): DispatchResult {
  const fromFound = lookupConnector(model, from);
  const toFound = lookupConnector(model, to);
  const violations: Violation[] = [];
  for (const found of [fromFound, toFound]) {
    if (!found.ok) violations.push(found.violation);
  }
  if (!fromFound.ok || !toFound.ok) return { ok: false, violations };

  const isMate = (mine: ConnectorRef, other: ConnectorRef) => (m: Mate) =>
    m.connector === mine.connector &&
    sameAt(m, mateOf(mine, other)) &&
    sameRef(m.other, other);
  const fromMates = model.entities.get(from.entity)?.components.mates ?? [];
  const toMates = model.entities.get(to.entity)?.components.mates ?? [];
  if (!fromMates.some(isMate(from, to))) {
    return {
      ok: false,
      violations: [
        {
          code: "not-connected",
          message: `${refLabel(from)} is not connected to ${refLabel(to)}`,
          entity: from.entity,
        },
      ],
    };
  }
  // On a surface, a slide that leaves `up` or `yaw` out keeps the part's height or yaw on it.
  const current = fromMates.find(isMate(from, to));
  const height = up ?? current?.up;
  const problem =
    alongProblem(
      { ref: from, def: fromFound.def },
      { ref: to, def: toFound.def },
      along,
      height,
      true,
    ) ??
    yawProblem(
      { ref: from, def: fromFound.def },
      { ref: to, def: toFound.def },
      yaw,
    );
  if (problem) return { ok: false, violations: [problem] };
  const turned = (m: Mate): Mate => {
    if (yaw === undefined) return m;
    const { yaw: _was, ...rest } = m;
    return yaw ? { ...rest, yaw } : rest;
  };

  const moved = (
    mates: readonly Mate[],
    mine: ConnectorRef,
    other: ConnectorRef,
  ) =>
    mates.map((m) =>
      isMate(mine, other)(m)
        ? turned({
            ...m,
            along,
            ...(height === undefined ? {} : { up: height }),
          })
        : m,
    );
  const changes: Change[] = [
    {
      kind: "set",
      entity: from.entity,
      set: { mates: moved(fromMates, from, to) },
    },
    {
      kind: "set",
      entity: to.entity,
      set: { mates: moved(toMates, to, from) },
    },
  ];
  return checkLoops
    ? closesLoops(model, changes, from.entity)
    : { ok: true, changes };
}
