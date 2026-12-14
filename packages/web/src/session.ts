// The web view's session: the demo scene it starts from, and hints about where a part
// fits. How an action becomes commands lives in @space-model/authoring.

import {
  type ActionResult,
  type AttachResult,
  attach,
  categoriesOf,
  distance,
  dragTarget,
  fits,
  followSlotType,
  follows,
  isFreeRun,
  isRunPart,
  kindsMatingWith,
  linesNear,
  move,
  moveFree,
  moveMember,
  type NewId,
  openConnectors,
  placeArticle,
  placeFree,
  placeInRunNear,
  placement,
  placeTemplate,
  replaceArticle,
  replaceSlotType,
  runMoveTarget,
  runPartAlongAfter,
  runRootOf,
  type Session,
  slideRun,
  slideRunPart,
  slotOf,
  slotTypeMembers,
  slotTypeOf,
  startSession,
  supportedAttachments,
  templateGroupOf,
  templateOf,
  turn as turnAction,
} from "@space-model/authoring";
import {
  type Catalog,
  type Command,
  type Editor,
  type EntityId,
  type Gap,
  incomplete,
  type Model,
  type TypeRef,
  type Vec3,
} from "@space-model/core";
import { mergeCatalogs } from "@space-model/products";
import { domainModules } from "@space-model/products/modules";
import { type PartView, parts, type Spot } from "./scene.js";

export {
  type ActionResult,
  type AttachResult,
  attach,
  breakTemplate,
  deleteSlotType,
  isFreeRun,
  isRunPart,
  linesNear,
  pushSlotType,
  type RemoveResult,
  RUN_SNAP,
  redo,
  remove,
  removeFreeRunPart,
  removeRun,
  removeRunPart,
  runOf,
  runRootOf,
  type Session,
  type Step,
  seamOffset,
  turnFree,
  turnSlotType,
  undo,
} from "@space-model/authoring";

let catalog: Catalog | undefined;

/**
 * Sets the demo's catalog: every catalog the products SDK offers (the shelf parts and the
 * furniture of the dining and living rooms, with their templates), in one model. The page
 * calls it once the catalogs have loaded, before any session starts.
 */
export function setDemoCatalogs(catalogs: readonly Catalog[]): void {
  catalog = mergeCatalogs(catalogs.map((c) => c.name).join(", "), catalogs);
  emptyFloor = undefined;
}

/** The demo's catalog, as set by `setDemoCatalogs`. */
export function demoCatalog(): Catalog {
  if (catalog === undefined)
    throw new Error("The catalogs have not been loaded yet");
  return catalog;
}

/**
 * Whether a type is placed by attaching it to a connector, as a palette part: any type
 * that is not an article (articles have categories and stand on the floor).
 */
export function isAttachable(type: {
  readonly categories?: readonly string[];
}) {
  return (type.categories ?? []).length === 0;
}

/** Something the palette places on the floor: a template's set, or a single article. */
export interface FurnitureItem {
  readonly id: string;
  readonly label: string;
  readonly kind: "set" | "article";
}

/**
 * What the model can place on the floor: its templates, then every article (a type with
 * categories), in catalog order.
 */
export function furnitureIn(model: Model): FurnitureItem[] {
  const sets = [...model.templates.values()].map(
    (t): FurnitureItem => ({ id: t.id, label: t.label ?? t.id, kind: "set" }),
  );
  const articles = [...model.types.values()]
    .filter((t) => (t.categories ?? []).length > 0)
    .map(
      (t): FurnitureItem => ({
        id: t.id,
        label: t.label ?? t.id,
        kind: "article",
      }),
    );
  return [...sets, ...articles];
}

/** The group new parts join, as in the CLI's example unit. */
export const UNIT = "unit";

/**
 * What the model still lacks, for the view's "Incomplete" list: every part in it, not
 * only the demo's unit, since a shared model need not have one (one the CLI made starts
 * with catalogs alone).
 */
export function gapsIn(model: Model): Gap[] {
  return incomplete(model);
}

/**
 * The unit, an assembly anchored at the origin, and its two side panels standing 0.6 m
 * apart, as in the CLI's shelving-unit example. Parts attached later join the unit.
 */
export const demoSeed: readonly Command[] = [
  {
    type: "CreateEntity",
    id: UNIT,
    label: "Bookcase",
    transform: { position: [0, 0, 0] },
  },
  {
    type: "CreateEntity",
    id: "panel-left",
    instanceOf: "side-panel@1",
    parent: UNIT,
    transform: { position: [0, 0, 0] },
  },
  {
    type: "CreateEntity",
    id: "panel-right",
    instanceOf: "side-panel@1",
    parent: UNIT,
    transform: { position: [0.636, 0, 0.288], yaw: Math.PI },
  },
  { type: "AddToGroup", group: UNIT, member: "panel-left" },
  { type: "AddToGroup", group: UNIT, member: "panel-right" },
];

/**
 * The demo shelf: its catalog and the two panels; new parts join the unit. For a shared
 * model, `editor` follows the server's log, and `newId` gives new parts their ids.
 */
export function startDemoSession(
  options: { actor?: string; editor?: Editor; newId?: NewId } = {},
): Session {
  return startSession(demoCatalog(), demoSeed, {
    actor: options.actor ?? "web",
    group: UNIT,
    modules: domainModules,
    ...(options.editor === undefined ? {} : { editor: options.editor }),
    ...(options.newId === undefined ? {} : { newId: options.newId }),
  });
}

/** Spots further than this (metres) from a waiting connector are not tried by `snugSpots`. */
const NEAR = 0.05;
/** With this many spots or fewer of one sort, `snugSpots` tries them all. */
const FEW = 24;

/**
 * True when the step also mated with a connector already there and waiting, besides
 * `target`: one not on a lattice, such as a shelf seat or a pin's ledge. Lattice points
 * (holes) never wait for anything, and the new part's own supporting parts do not count.
 */
function completes(
  result: AttachResult,
  target: Spot["ref"],
): result is Extract<AttachResult, { ok: true }> {
  if (!result.ok) return false;
  const created = new Set(result.step.created);
  const model = result.session.editor.model;
  return result.step.created.some((id) =>
    (model.entities.get(id)?.components.mates ?? []).some(
      ({ other }) =>
        !created.has(other.entity) &&
        other.at === undefined &&
        !(
          other.entity === target.entity && other.connector === target.connector
        ),
    ),
  );
}

/**
 * The spots where a new part of `type` would also complete something already there,
 * such as the hole under a waiting shelf seat, or a pin under a shelf that already rests
 * on three. Each candidate is tried through the pipeline with `attach`, so the core
 * decides. Trying every spot would be slow with many of them, so plain connectors and
 * lattice points are counted apart, and beyond `FEW` of a sort only spots near a waiting
 * connector are tried: an open connector the new part or its supporting parts could
 * mate with that is not itself a spot. Proximity is a shortcut, never a verdict; a
 * shelf among many loose pins then gets no marks.
 */
export function snugSpots(
  session: Session,
  type: TypeRef,
  spots: readonly Spot[],
): Set<string> {
  const model = session.editor.model;
  const kinds = kindsMatingWith(model, type);
  for (const { support } of supportedAttachments(model, type)) {
    for (const k of kindsMatingWith(model, support.type)) kinds.add(k);
  }
  const isSpot = new Set(spots.map((s) => s.key));
  let waiting: Spot[] | undefined;
  const near = (group: readonly Spot[]): readonly Spot[] => {
    if (group.length <= FEW) return group;
    waiting ??= openConnectors(model, (k) => kinds.has(k)).filter(
      (o) => !isSpot.has(o.key),
    );
    const found = waiting;
    return group.filter((s) =>
      found.some(
        (o) =>
          o.ref.entity !== s.ref.entity &&
          distance(o.position, s.position) < NEAR,
      ),
    );
  };
  const candidates = [
    ...near(spots.filter((s) => s.ref.at === undefined)),
    ...near(spots.filter((s) => s.ref.at !== undefined)),
  ];
  const out = new Set<string>();
  for (const spot of candidates) {
    if (completes(attach(session, type, spot.ref), spot.ref)) out.add(spot.key);
  }
  return out;
}

/** The entity and everything under it in the parent tree. */
export function subtree(model: Model, root: EntityId): Set<EntityId> {
  const out = new Set([root]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [id, e] of model.entities) {
      const parent = e.components.parent;
      if (parent !== undefined && out.has(parent) && !out.has(id)) {
        out.add(id);
        grew = true;
      }
    }
  }
  return out;
}

/**
 * The assembly `entity` belongs to: its nearest ancestor in the parent tree that is a
 * group (see the spec, "Assemblies"). A shelf's is the unit; so is a pin's, through its
 * shelf. Undefined for an entity at the top.
 */
export function assemblyOf(
  model: Model,
  entity: EntityId,
): EntityId | undefined {
  let at = model.entities.get(entity)?.components.parent;
  while (at !== undefined) {
    const e = model.entities.get(at);
    if (e?.components.members !== undefined) return at;
    at = e?.components.parent;
  }
  return undefined;
}

/**
 * How far one press of an arrow key moves a part up or down: the row pitch of the hole
 * lattice its supporting parts sit in, so a shelf goes one hole row at a time. Only the
 * parts under it count, not its own connectors: a pin sits in a hole itself, but moving
 * it alone would pull it from under its shelf. Undefined for a part with no supporting
 * parts on a lattice, such as a side panel or a pin.
 */
export function rowPitch(model: Model, entity: EntityId): number | undefined {
  return rowRange(model, entity)?.pitch;
}

/**
 * The hole rows a part can move through: the lattice's row pitch, and how many rows it
 * can go down (`down`, zero or less) and up (`up`, zero or more) before one of its
 * supporting parts would run off the end of the lattice it sits in. Undefined as for
 * `rowPitch`. Like the view's drawing of connectors, this reads the lattice itself, and
 * takes rows to run up the world, as they do on the demo's upright panels.
 */
export function rowRange(
  model: Model,
  entity: EntityId,
): { pitch: number; down: number; up: number } | undefined {
  const moving = subtree(model, entity);
  let found: { pitch: number; down: number; up: number } | undefined;
  for (const id of moving) {
    if (id === entity) continue;
    for (const { other } of model.entities.get(id)?.components.mates ?? []) {
      if (other.at === undefined || moving.has(other.entity)) continue;
      const type = model.entities.get(other.entity)?.components.instanceOf;
      const grid = type
        ? model.types
            .get(type)
            ?.connectors?.find((c) => c.name === other.connector)?.grid
        : undefined;
      if (!grid) continue;
      const row = other.at[1];
      found = {
        pitch: found?.pitch ?? grid.pitch,
        down: Math.max(found?.down ?? -Infinity, -row),
        up: Math.min(found?.up ?? Infinity, grid.rows - 1 - row),
      };
    }
  }
  return found;
}

/** Turns `v` by `yaw` about the vertical axis, as the core turns a part's frame. */
function turn(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/**
 * Moves `entity` by `by` (metres, in the world) with the authoring move: what moves is
 * taken off what stays, and its pins are plugged in where they land, or nothing changes.
 * The offset is turned into the frame of the entity's parent, since its transform is
 * relative to that. One undo step.
 */
export function nudge(
  session: Session,
  entity: EntityId,
  by: Vec3,
): ActionResult {
  const t = session.editor.model.entities.get(entity)?.components.transform;
  if (!t) {
    return {
      ok: false,
      violations: [
        {
          code: "no-transform",
          message: `${entity} has no position of its own to move from`,
          entity,
        },
      ],
    };
  }
  const model = session.editor.model;
  const parent = model.entities.get(entity)?.components.parent;
  const parentYaw =
    parent === undefined ? 0 : (placement(model, parent)?.yaw ?? 0);
  const local = turn(by, -parentYaw);
  const position: Vec3 = [
    t.position[0] + local[0],
    t.position[1] + local[1],
    t.position[2] + local[2],
  ];
  return move(
    session,
    entity,
    t.yaw === undefined ? { position } : { position, yaw: t.yaw },
  );
}

/**
 * Places the template or article `id` with its origin at `point` on the floor, snapped
 * to whole floor steps and facing +z, or turned by `yaw` (radians, anticlockwise seen
 * from above). An article dropped near a set with a place for it
 * joins that set. One undo step.
 */
export function placeOnFloorAt(
  session: Session,
  id: string,
  point: Vec3,
  yaw = 0,
): ActionResult {
  const snap = (v: number) =>
    Math.round(v / DRAG_FLOOR_STEP) * DRAG_FLOOR_STEP + 0;
  const transform = {
    position: [snap(point[0]), 0, snap(point[2])] as Vec3,
    yaw,
  };
  if (session.editor.model.types.get(id)?.run) {
    // With no wall to stand against it stands on the floor where it is put, joining a row
    // it is put by; with one, against the nearest wall, where the pointer is along it.
    if (linesNear(session.editor.model, id, transform.position).length === 0) {
      return placeFree(session, id, transform.position, yaw);
    }
    return atTheWall(
      placeInRunNear(session, id, transform.position, WALL_REACH),
    );
  }
  return session.editor.model.templates.has(id)
    ? placeTemplate(session, id, transform)
    : placeArticle(session, id, transform);
}

/**
 * How far from a wall (metres) the pointer may be for a part that lines up along walls,
 * such as a kitchen section, to be placed against it.
 */
export const WALL_REACH = 1.5;

let emptyFloor: Session | undefined;

/**
 * The parts of the template or article `id` placed at `point` on an empty floor: where
 * it would be drawn, for a ghost where the core refuses it in the model.
 */
export function onEmptyFloor(id: string, point: Vec3, yaw = 0): PartView[] {
  emptyFloor ??= startSession(demoCatalog(), [], { actor: "web" });
  const result = placeOnFloorAt(emptyFloor, id, point, yaw);
  return result.ok ? parts(result.session.editor.model) : [];
}

/**
 * What moving `entity` moves: the anchor of a template group, such as a dining table,
 * moves its whole group (see "Templates" in the spec); anything else itself.
 */
export function moveTarget(model: Model, entity: EntityId): EntityId {
  return dragTarget(model, entity);
}

/** True for an article: a part whose type has categories, such as a chair or a sofa. */
export function isArticle(model: Model, entity: EntityId): boolean {
  return categoriesOf(model, entity).length > 0;
}

/** True for a part that moves along the floor on its own, such as a chair. */
export function movesOnFloor(model: Model, entity: EntityId): boolean {
  const e = model.entities.get(entity);
  return (
    e !== undefined &&
    (e.components.members !== undefined ||
      isArticle(model, entity) ||
      isRunPart(model, entity))
  );
}

/**
 * A refusal for running past the end of a line, told as the wall it is in this view: the
 * authoring layer names no walls.
 */
function atTheWall(result: ActionResult): ActionResult {
  if (result.ok || result.violations[0]?.code !== "past-line-end")
    return result;
  return {
    ok: false,
    violations: result.violations.map((v) =>
      v.code === "past-line-end"
        ? {
            ...v,
            message: "there is no room for it before the end of the wall",
          }
        : v,
    ),
  };
}

/**
 * Moves `entity` by `by` (metres, in the world), as one step. An article goes through
 * the template move, which keeps it in its group, takes it out, or puts it in another,
 * by where it lands; it keeps its facing. A part that lines up along a wall, such as a
 * kitchen section, slides along its wall by the part of `by` along it, or turns onto
 * another wall once moved nearer to it: alone, to another place in its row or out of it
 * (`in-place` where its place does not change), or with `wholeRun` its whole row (see "Runs along a line" in the spec). Anything else is nudged.
 */
export function shift(
  session: Session,
  entity: EntityId,
  by: Vec3,
  wholeRun = false,
): ActionResult {
  const model = session.editor.model;
  if (isFreeRun(model, entity)) {
    // On the floor: anywhere, joining a row it is moved by, or onto a wall within reach.
    const at = placement(model, entity);
    const type = model.entities.get(entity)?.components.instanceOf;
    const middle: Vec3 | undefined = at && [
      at.position[0] + by[0],
      0,
      at.position[2] + by[2],
    ];
    const wall =
      middle && type
        ? linesNear(model, type, middle).find((l) => l.distance <= WALL_REACH)
        : undefined;
    return atTheWall(
      moveFree(
        session,
        entity,
        [by[0], 0, by[2]],
        wholeRun,
        wall && { line: wall.line, along: wall.along },
      ),
    );
  }
  if (isRunPart(model, entity)) {
    // Along its wall, or onto the wall it is moved nearer to, as round a corner.
    const target = runMoveTarget(model, entity, by, WALL_REACH);
    const root = runRootOf(model, entity);
    const now = runPartAlongAfter(model, entity, [0, 0, 0]);
    if (!target || !root || now === undefined) {
      return {
        ok: false,
        violations: [
          {
            code: "not-in-a-run",
            message: `${entity} does not stand against a wall`,
            entity,
          },
        ],
      };
    }
    // Whole drag steps: from where it is on its own wall, from the line's start on another.
    const same =
      target.line.entity === root.line.entity &&
      target.line.connector === root.line.connector;
    const from = same ? now : 0;
    const to =
      from +
      Math.round((target.along - from) / DRAG_FLOOR_STEP) * DRAG_FLOOR_STEP;
    return atTheWall(
      wholeRun
        ? slideRun(session, entity, to, target.line)
        : slideRunPart(session, entity, to, target.line),
    );
  }
  if (!isArticle(model, entity)) return nudge(session, entity, by);
  const at = placement(model, entity);
  if (!at) return nudge(session, entity, by);
  return moveMember(session, entity, {
    position: [
      at.position[0] + by[0],
      at.position[1] + by[1],
      at.position[2] + by[2],
    ],
    yaw: at.yaw,
  });
}

/** One turn of the selection (radians): 15°, or with Option/Alt 90°. See "Turning furniture". */
export const TURN_STEP = Math.PI / 12;
export const TURN_STEP_LARGE = Math.PI / 2;

/**
 * Turns the selection by `by` (radians, anticlockwise seen from above), as one step: the
 * authoring layer's `turn`, which turns a set about its origin and an article where it
 * stands. See "Turning furniture" in the spec.
 */
export const rotate = turnAction;

/** How far a dragged assembly moves along the floor in one step (metres). */
export const DRAG_FLOOR_STEP = 0.01;

/** Whether `entity` is a group placed from a template, such as a dining set. */
export function isTemplateGroup(model: Model, entity: EntityId): boolean {
  return templateOf(model, entity) !== undefined;
}

/** The way `entity` faces in the world (its +z), flat on the floor, or undefined if unplaced. */
export function facingOf(model: Model, entity: EntityId): Vec3 | undefined {
  const at = placement(model, entity);
  if (!at) return undefined;
  return [Math.sin(at.yaw), 0, Math.cos(at.yaw)];
}

/**
 * How far a drag of a whole slot type pushes its articles in (negative: pulls them
 * back): the pointer's offset `raw` along the facing of the article pressed, in whole
 * drag steps (see "Moving a whole slot type" in the spec).
 */
export function snapAlong(raw: Vec3, facing: Vec3): number {
  const along = raw[0] * facing[0] + raw[2] * facing[2];
  // `+ 0` turns -0 into 0.
  return Math.round(along / DRAG_FLOOR_STEP) * DRAG_FLOOR_STEP + 0;
}

/**
 * How an entity can be dragged: along hole rows by `pitch`, from `down` rows below where
 * it is to `up` rows above, or along the floor by `step`.
 */
export type DragAxis =
  | {
      readonly along: "rows";
      readonly pitch: number;
      readonly down: number;
      readonly up: number;
    }
  | { readonly along: "floor"; readonly step: number };

/**
 * How `entity` can be dragged: a part with supporting parts on a lattice (a shelf) up and
 * down one hole row at a time, an assembly or an article along the floor in `DRAG_FLOOR_STEP`
 * steps, and
 * anything else not at all (a side panel, a pin on its own). The same parts as the arrow
 * keys move.
 */
export function dragAxis(model: Model, entity: EntityId): DragAxis | undefined {
  const e = model.entities.get(entity);
  if (e === undefined) return undefined;
  if (isRunPart(model, entity)) {
    return { along: "floor", step: DRAG_FLOOR_STEP };
  }
  if (movesOnFloor(model, entity)) {
    return e.components.transform === undefined
      ? undefined
      : { along: "floor", step: DRAG_FLOOR_STEP };
  }
  const range = rowRange(model, entity);
  return range === undefined ? undefined : { along: "rows", ...range };
}

/**
 * Where a drag lands: the pointer's offset in the world, `raw`, snapped to whole hole
 * rows (vertical only) or to whole floor steps (horizontal only). Rows stop at the ends
 * of the lattice, so a shelf dragged past the top or bottom of its panels stays at the
 * last row it can reach instead of hanging in the air (decided with the owner, 11 Dec
 * 2026). The snapped offset is what is tried with `nudge`, so pointer moves within one
 * step try nothing new.
 */
export function snapDrag(axis: DragAxis, raw: Vec3): Vec3 {
  // `+ 0` turns -0 into 0, so an offset that rounds to nothing compares equal to none.
  if (axis.along === "rows") {
    const rows = Math.min(
      axis.up,
      Math.max(axis.down, Math.round(raw[1] / axis.pitch)),
    );
    return [0, rows * axis.pitch + 0, 0];
  }
  const s = axis.step;
  return [Math.round(raw[0] / s) * s + 0, 0, Math.round(raw[2] / s) * s + 0];
}

/** Where an article stands in a template group: its group, slot, slot type and flag. */
export interface SlotInfo {
  readonly group: EntityId;
  readonly slot: string;
  readonly slotType: string;
  /** Whether the slot takes its slot type's replacements. */
  readonly follows: boolean;
  /** The articles of the slot type whose flag is on, this one among them if it follows. */
  readonly members: readonly EntityId[];
}

/** The slot `entity` fills in a template group, if it fills one. */
export function slotInfo(model: Model, entity: EntityId): SlotInfo | undefined {
  const group = templateGroupOf(model, entity);
  const slot = group ? slotOf(model, group, entity) : undefined;
  const template = group ? templateOf(model, group) : undefined;
  if (!group || !slot || !template) return undefined;
  const slotType = slotTypeOf(template, slot);
  return {
    group,
    slot,
    slotType,
    follows: follows(model, group, slot),
    members: slotTypeMembers(model, group, slotType),
  };
}

/**
 * True if an article of `type` may replace `entity`: any article, for one in no slot;
 * else one with a category of every slot it would fill (its own, or with `all`, every
 * slot of its slot type).
 */
export function canReplace(
  model: Model,
  entity: EntityId,
  type: TypeRef,
  all: boolean,
): boolean {
  const info = slotInfo(model, entity);
  const categories = model.types.get(type)?.categories ?? [];
  if (!info) return categories.length > 0;
  const template = templateOf(model, info.group);
  return (template?.slots ?? [])
    .filter((s) =>
      all ? (s.slotType ?? s.id) === info.slotType : s.id === info.slot,
    )
    .every((s) => fits(categories, s));
}

/**
 * Replaces `entity` with an article of `type`, as one step: with `all`, every article
 * of its slot type whose flag is on; otherwise it alone, turning its flag off.
 */
export function replaceWith(
  session: Session,
  entity: EntityId,
  type: TypeRef,
  all: boolean,
): ActionResult {
  const info = all ? slotInfo(session.editor.model, entity) : undefined;
  return info
    ? replaceSlotType(session, info.group, info.slotType, type)
    : replaceArticle(session, entity, type);
}

export { followSlotType };
