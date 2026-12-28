// The behaviours that keep legs right, and the connectors a unit has at its feet (see
// "Furniture domain: legs" in the spec). A unit is any part whose type carries `ON_LEGS`;
// nothing here knows what it is, only that it hangs by its row's back and stands by its
// feet. The legs under a unit hang on it by their tops and are its row's children: four
// under each, those in the seam between two units being the left one's only.

import type { Landing } from "@space-model/authoring";
import { frameOnLine, placement } from "@space-model/authoring";
import {
  type Behaviour,
  type BehaviourSpec,
  type CatalogType,
  type Command,
  type ConnectorRef,
  type DerivedConnector,
  type DomainModule,
  type EntityId,
  type Model,
  partRow,
  partsOfRow,
  rowOfPart,
  type TypeRef,
  type Vec3,
  worldTransform,
} from "@space-model/core";

/** The behaviours' names, as catalogs attach them. */
export const ON_LEGS = "legs/on-legs";
export const LEG = "legs/leg";

/** What a unit's type says of how it stands on legs, naming all by name only. */
interface OnLegs {
  /** The leg it stands on until another is chosen. */
  readonly leg: TypeRef;
  /** The kinds of its feet's connectors: at the wall, at its sides and on the floor. */
  readonly back: string;
  readonly side: string;
  readonly bottom: string;
  /** How far in front of its back its feet meet a neighbour's side (metres). */
  readonly forward: number;
}

/** The connectors at a unit's feet, as its type's `otherRows` names them. */
const FOOT = {
  back: "foot-back",
  left: "foot-left",
  right: "foot-right",
  bottom: "foot-bottom",
} as const;

/** Where legs go under a unit. */
const LEFT_MOUNTS = ["leg-left-back", "leg-left-front"] as const;
const RIGHT_MOUNTS = ["leg-right-back", "leg-right-front"] as const;
const MOUNTS: readonly string[] = [...LEFT_MOUNTS, ...RIGHT_MOUNTS];

/** How far in from a unit's edges a leg of its own stands, to the leg's middle (metres). */
const INSET = 0.03;

/**
 * With its underside asked for lower than this over the floor (metres) a unit stands, and
 * from there up it hangs: 30 cm over where it stands on 15 cm legs (the owner, 28 Dec 2026).
 */
const HANGS_FROM = 0.45;

/** A leg's own connector, by which it is held. */
const TOP = "top";

function parseOnLegs(spec: BehaviourSpec): OnLegs | string {
  const { leg: type, back, side, bottom, forward } = spec;
  for (const [name, value] of Object.entries({ leg: type, back, side, bottom }))
    if (typeof value !== "string") return `${name} must be a name`;
  if (typeof forward !== "number" || !Number.isFinite(forward))
    return "forward must be a number of metres";
  return { leg: type, back, side, bottom, forward } as OnLegs;
}

function typeOf(model: Model, id: EntityId): CatalogType | undefined {
  const ref = model.entities.get(id)?.components.instanceOf;
  return ref === undefined ? undefined : model.types.get(ref);
}

/** How `id` stands on legs, if its type says it can. */
function onLegsOf(model: Model, id: EntityId): OnLegs | undefined {
  const spec = typeOf(model, id)?.behaviours?.find((b) => b.type === ON_LEGS);
  const parsed = spec && parseOnLegs(spec);
  return typeof parsed === "object" ? parsed : undefined;
}

const matesOf = (model: Model, id: EntityId) =>
  model.entities.get(id)?.components.mates ?? [];

/** The legs under `unit`, by where they are, the last put there last. */
function legsUnder(
  model: Model,
  unit: EntityId,
): { readonly id: EntityId; readonly mount: string }[] {
  return matesOf(model, unit)
    .filter((m) => MOUNTS.includes(m.connector))
    .map((m) => ({ id: m.other.entity, mount: m.connector }));
}

/** Whether `unit` hangs, by the back its type's own row names. */
function hangs(model: Model, unit: EntityId): boolean {
  const back = typeOf(model, unit)?.row?.back;
  return matesOf(model, unit).some((m) => m.connector === back);
}

/** Whether `id` is a unit lined up by its feet: standing, or joined to one that does. */
function onFeet(model: Model, id: EntityId): boolean {
  return (
    onLegsOf(model, id) !== undefined &&
    partRow(model, id)?.back === FOOT.back &&
    !hangs(model, id)
  );
}

/** Whether the part beside `unit` at `side` is another unit on its feet. */
function sharesSeam(
  model: Model,
  unit: EntityId,
  side: typeof FOOT.left | typeof FOOT.right,
): boolean {
  const beside = matesOf(model, unit).find((m) => m.connector === side)?.other;
  return (
    beside !== undefined &&
    beside.connector === (side === FOOT.left ? FOOT.right : FOOT.left) &&
    onFeet(model, beside.entity)
  );
}

/**
 * Where legs go under `unit` as it stands: at its corners, but for those in the seam with
 * a unit on its left, which has them. None while it hangs.
 */
function wanted(model: Model, unit: EntityId): readonly string[] {
  if (hangs(model, unit)) return [];
  return sharesSeam(model, unit, FOOT.left)
    ? RIGHT_MOUNTS
    : [...LEFT_MOUNTS, ...RIGHT_MOUNTS];
}

/** The type of leg `unit` stands on: that of the last put under it. */
function legTypeUnder(model: Model, unit: EntityId): TypeRef | undefined {
  const last = legsUnder(model, unit).at(-1);
  return last && model.entities.get(last.id)?.components.instanceOf;
}

/** How high legs of `type` are: how far their top is over their foot (metres). */
function heightOf(model: Model, type: TypeRef): number | undefined {
  return model.types.get(type)?.connectors?.find((c) => c.name === TOP)?.frame
    .position[1];
}

/** The other units on their feet in `unit`'s row. */
function unitsBeside(model: Model, unit: EntityId): EntityId[] {
  const row = rowOfPart(model, unit);
  return row === undefined
    ? []
    : partsOfRow(model, row).filter((p) => p !== unit && onFeet(model, p));
}

/** The legs of `row`, a row entity: those under its units. */
export function legsOf(model: Model, row: EntityId): EntityId[] {
  return partsOfRow(model, row).flatMap((p) =>
    legsUnder(model, p).map((l) => l.id),
  );
}

/** The connectors at `unit`'s feet, as high as the legs under it, and where legs go. */
function feetOf(model: Model, unit: EntityId): readonly DerivedConnector[] {
  const spec = onLegsOf(model, unit);
  const type = typeOf(model, unit);
  const back = type?.connectors?.find((c) => c.name === type.row?.back);
  if (!spec || !type?.envelope || !back) return [];
  const height = heightOf(model, legTypeUnder(model, unit) ?? spec.leg);
  // Without the legs' catalog in the model it can only hang.
  if (height === undefined) return [];
  const min = type.envelope.min ?? [0, 0, 0];
  const [width, , depth] = type.envelope.size;
  const [left, under, behind] = min;
  const right = left + width;
  const front = behind + depth;
  const middle = back.frame.position[0];
  const wall = back.frame.position[2];
  const floor = under - height;
  const point = (
    name: string,
    kind: string,
    position: Vec3,
    more: Partial<DerivedConnector> = {},
  ): DerivedConnector => ({ name, kind, frame: { position }, ...more });
  const feet = [
    // Standing at the wall it needs no hold on it.
    point(FOOT.back, spec.back, [middle, floor, wall], { instead: back.name }),
    point(FOOT.left, spec.side, [left, floor, wall + spec.forward]),
    point(FOOT.right, spec.side, [right, floor, wall + spec.forward]),
    point(FOOT.bottom, spec.bottom, [middle, floor, (behind + front) / 2]),
  ];
  if (hangs(model, unit)) return feet;
  // The legs in a seam are centred under it, the others just inside the corners.
  const atRight = sharesSeam(model, unit, FOOT.right) ? right : right - INSET;
  const mounts = (
    [
      [LEFT_MOUNTS, left + INSET],
      [RIGHT_MOUNTS, atRight],
    ] as const
  ).flatMap(([[atBack, atFront], x]) => [
    point(atBack, "leg-mount", [x, under, behind + INSET]),
    point(atFront, "leg-mount", [x, under, front - INSET]),
  ]);
  return [...feet, ...mounts];
}

const legAt = (entity: EntityId): ConnectorRef => ({ entity, connector: TOP });

/** Ids and labels for new legs, none taken in `model` nor given out before. */
function namer(model: Model) {
  const ids = new Set<EntityId>();
  const labels = new Set(
    [...model.entities.values()].map((e) => e.components.label),
  );
  return (unit: EntityId, mount: string, type: TypeRef) => {
    let id = `${unit}.${mount}`;
    for (let n = 2; model.entities.has(id) || ids.has(id); n++)
      id = `${unit}.${mount}${n}`;
    ids.add(id);
    const name = model.types.get(type)?.label ?? type;
    let label = `${name} 1`;
    for (let n = 2; labels.has(label); n++) label = `${name} ${n}`;
    labels.add(label);
    return { id, label };
  };
}

type Namer = ReturnType<typeof namer>;

/** The commands that put a new leg of `type` under `unit` at `mount`, a child of its row. */
function putLeg(
  model: Model,
  unit: EntityId,
  mount: string,
  type: TypeRef,
  name: Namer,
): Command[] {
  const { id, label } = name(unit, mount, type);
  const parent = rowOfPart(model, unit);
  return [
    {
      type: "CreateEntity",
      id,
      label,
      instanceOf: type,
      ...(parent === undefined
        ? {}
        : { parent, transform: { position: [0, 0, 0] } }),
    },
    // Placed by the unit alone, as its row is.
    ...(parent === undefined
      ? []
      : [{ type: "ClearTransform" as const, entity: id }]),
    {
      type: "Connect",
      from: legAt(id),
      to: { entity: unit, connector: mount },
    },
  ];
}

/**
 * The commands that give `unit` legs of `type` wherever it wants them and none elsewhere:
 * new ones first, so it never stands without. Its own of that type stay.
 */
function settle(
  model: Model,
  unit: EntityId,
  type: TypeRef,
  name: Namer,
): Command[] {
  const mounts = wanted(model, unit);
  const keep = new Map<string, EntityId>();
  for (const { id, mount } of legsUnder(model, unit))
    if (
      mounts.includes(mount) &&
      model.entities.get(id)?.components.instanceOf === type
    )
      keep.set(mount, id);
  const kept = new Set(keep.values());
  return [
    ...mounts
      .filter((m) => !keep.has(m))
      .flatMap((m) => putLeg(model, unit, m, type, name)),
    ...legsUnder(model, unit)
      .filter((l) => !kept.has(l.id))
      .map(({ id }): Command => ({ type: "DeleteEntity", entity: id })),
  ];
}

/** Whether `command` puts a leg under `unit`: the leg, if so. */
function legPutBy(command: Command, unit: EntityId): EntityId | undefined {
  if (command.type !== "Connect") return undefined;
  const [mine, other] =
    command.to.entity === unit
      ? [command.to, command.from]
      : [command.from, command.to];
  return mine.entity === unit && MOUNTS.includes(mine.connector)
    ? other.entity
    : undefined;
}

/**
 * A leg put under `unit` in place of another: every leg of its row becomes one of its
 * type, so the row's units stay level. Only the first of its type starts that: the ones
 * it then has put there follow it, and one put where a leg was missing changes nothing.
 */
function swapped(model: Model, unit: EntityId, put: EntityId): Command[] {
  const type = model.entities.get(put)?.components.instanceOf;
  if (type === undefined) return [];
  const units = [unit, ...unitsBeside(model, unit)];
  const legs = units.flatMap((u) => legsUnder(model, u).map((l) => l.id));
  const ofType = legs.filter(
    (l) => model.entities.get(l)?.components.instanceOf === type,
  );
  if (ofType.length === legs.length) {
    // One of the type it has already: the new one stays, the one it replaces goes.
    const under = legsUnder(model, unit);
    const mount = under.find((l) => l.id === put)?.mount;
    return under
      .filter((l) => l.mount === mount && l.id !== put)
      .map(({ id }): Command => ({ type: "DeleteEntity", entity: id }));
  }
  if (ofType.length !== 1) return [];
  const name = namer(model);
  return units.flatMap((u) => settle(model, u, type, name));
}

/** The legs under `unit` made its row's, or no row's, as it goes into one or leaves it. */
function follow(model: Model, unit: EntityId): Command[] {
  const row = rowOfPart(model, unit);
  return legsUnder(model, unit)
    .filter(({ id }) => rowOfPart(model, id) !== row)
    .flatMap(({ id }): Command[] => [
      {
        type: "SetParent",
        entity: id,
        ...(row === undefined ? {} : { parent: row }),
      },
      // Leaving its parent it is given its place in the world, if it has one.
      ...(placement(model, id) === undefined
        ? []
        : [{ type: "ClearTransform" as const, entity: id }]),
    ]);
}

/**
 * Whether `unit` is on its way into or out of a seam: a side it is mated with, or that it
 * was just cut from (`cut`), holds another part too, as while a row opens for one coming
 * in. The one making way is about to slide, and its side is mated again once it has.
 */
function makingWay(
  model: Model,
  unit: EntityId,
  cut: ConnectorRef | undefined,
): boolean {
  const sides: readonly string[] = [FOOT.left, FOOT.right];
  const beside = matesOf(model, unit)
    .filter((m) => sides.includes(m.connector))
    .map((m) => m.other);
  return [...beside, ...(cut ? [cut] : [])].some((side) =>
    matesOf(model, side.entity).some(
      (m) => m.connector === side.connector && m.other.entity !== unit,
    ),
  );
}

/** Why `leg` cannot go where `unit` has no use for one, as in a seam that has its legs. */
function noLegThere(model: Model, unit: EntityId, leg: EntityId) {
  const name = (id: EntityId) => model.entities.get(id)?.components.label ?? id;
  return {
    code: "leg-not-needed",
    message: `${name(unit)} needs no leg there`,
    entity: leg,
  };
}

/** What `command` cuts `unit` from, if it does. */
function cutFrom(command: Command, unit: EntityId): ConnectorRef | undefined {
  if (command.type !== "Disconnect") return undefined;
  return command.from.entity === unit ? command.to : command.from;
}

/**
 * A unit that can stand on legs (see "Furniture domain: legs" in the spec): once it lines
 * up by its feet in a row it gets legs, as high as the others in the row or else its
 * type's own; beside another unit they share those in their seam; hung up again it has
 * none. A leg put in place of another changes the whole row's. While it is taken from one
 * row to another it keeps its legs, and so their height.
 */
export const onLegs: Behaviour<OnLegs> = {
  type: ON_LEGS,

  parse(spec) {
    const params = parseOnLegs(spec);
    return typeof params === "string"
      ? { ok: false, error: params }
      : { ok: true, params };
  },

  react(command, entity, model, spec) {
    const unit = entity.id;
    // Deleted: its legs go with it.
    if (!model.entities.has(unit))
      return (entity.components.mates ?? [])
        .filter((m) => MOUNTS.includes(m.connector))
        .map((m): Command => ({ type: "DeleteEntity", entity: m.other.entity }))
        .filter(
          (c) => c.type === "DeleteEntity" && model.entities.has(c.entity),
        );
    const put = legPutBy(command, unit);
    if (put !== undefined) {
      const mount = legsUnder(model, unit).find((l) => l.id === put)?.mount;
      if (mount !== undefined && !wanted(model, unit).includes(mount))
        return { refuse: [noLegThere(model, unit, put)] };
      return [...follow(model, unit), ...swapped(model, unit, put)];
    }
    const own =
      command.type === "SetParent" || command.type === "ClearTransform"
        ? command.entity === unit
        : command.type === "Connect" || command.type === "Disconnect";
    if (!own) return [];
    const followed = command.type === "SetParent" ? follow(model, unit) : [];
    if (followed.length > 0) return followed;
    // While it has a place of its own, as on its way into a row, it is not settled yet.
    if (model.entities.get(unit)?.components.transform) return [];
    if (makingWay(model, unit, cutFrom(command, unit))) return [];
    const has = legTypeUnder(model, unit);
    const row = rowOfPart(model, unit);
    if (has === undefined && (row === undefined || !onFeet(model, unit)))
      return [];
    const beside = unitsBeside(model, unit)
      .map((u) => legTypeUnder(model, u))
      .find((t) => t !== undefined);
    const type = beside ?? has ?? spec.leg;
    if (!model.types.has(type)) return [];
    // Only in another row: which legs it needs follows from its sides, and is settled as
    // those are mated or cut, so one making way in a row that opens grows none there.
    if (
      has === type &&
      (command.type === "SetParent" || command.type === "ClearTransform")
    )
      return [];
    return settle(model, unit, type, namer(model));
  },

  landing: {
    // Low, it stands on its feet; higher, it hangs.
    allows(model, unit, by, landing) {
      const stands =
        landing.connector === FOOT.back || landing.connector === FOOT.bottom;
      if (!stands && landing.connector !== typeOf(model, unit)?.row?.back)
        return true;
      return stands === lowAt(model, unit, by, landing);
    },
  },
};

/** Whether `unit`, moved by `by`, is asked for low enough over `landing`'s foot to stand. */
function lowAt(
  model: Model,
  unit: EntityId,
  by: Vec3,
  landing: Landing,
): boolean {
  const under = typeOf(model, unit)?.envelope?.min?.[1] ?? 0;
  const floor = landing.target
    ? (frameOnLine(model, landing.target, 0)?.position[1] ?? 0)
    : 0;
  const asked = worldTransform(model, unit).position[1] + by[1] + under;
  return asked - floor < HANGS_FROM - 1e-9;
}

/** The unit `leg` stands under and where, if it does. */
function unitOver(model: Model, leg: EntityId): ConnectorRef | undefined {
  return matesOf(model, leg).find((m) => m.connector === TOP)?.other;
}

/**
 * A leg (see "Furniture domain: legs" in the spec): never taken from a unit that stands on
 * it, only exchanged for another, which its unit then has the whole row follow.
 */
export const leg: Behaviour<Record<string, never>> = {
  type: LEG,

  parse: () => ({ ok: true, params: {} }),

  deleted(entity, model) {
    const over = unitOver(model, entity.id);
    if (
      !over ||
      !wanted(model, over.entity).includes(over.connector) ||
      legsUnder(model, over.entity).some(
        (l) => l.mount === over.connector && l.id !== entity.id,
      )
    )
      return [];
    const name = (id: EntityId) =>
      model.entities.get(id)?.components.label ?? id;
    return {
      refuse: [
        {
          code: "leg-needed",
          message: `${name(over.entity)} stands on ${name(entity.id)}: exchange it for another leg instead`,
          entity: entity.id,
        },
      ],
    };
  },

  // Let go of by its unit, as by a raw command, it goes: the unit puts another there.
  react(command, entity, model) {
    return command.type === "Disconnect" &&
      model.entities.has(entity.id) &&
      unitOver(model, entity.id) === undefined
      ? [{ type: "DeleteEntity", entity: entity.id }]
      : [];
  },

  exchange(editor, make, entity, type) {
    const over = unitOver(editor.model, entity);
    if (!over) return undefined;
    const parent = rowOfPart(editor.model, over.entity);
    const part = make.part(
      type,
      parent === undefined
        ? {}
        : { parent, transform: { position: [0, 0, 0] } },
    );
    const commands: Command[] = [
      part,
      ...(parent === undefined
        ? []
        : [{ type: "ClearTransform" as const, entity: part.id }]),
      { type: "Connect", from: legAt(part.id), to: over },
    ];
    for (const command of commands) {
      const result = editor.dispatch(command);
      if (!result.ok) return result;
    }
    return { ok: true, commands, id: part.id };
  },
};

/** The legs' code, for each editor a client or the server creates. */
export const legsModule: DomainModule = {
  name: "legs",
  components: {},
  behaviours: [onLegs, leg] as readonly Behaviour[],
  connectors: feetOf,
  // A leg and the one put in its place, until that is gone.
  together(model, a, b) {
    const [at, other] = [unitOver(model, a), unitOver(model, b)];
    return (
      at !== undefined &&
      other !== undefined &&
      at.entity === other.entity &&
      at.connector === other.connector &&
      MOUNTS.includes(at.connector)
    );
  },
};
