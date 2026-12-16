// The web view's session: the demo scene it starts from, and hints about where a part
// fits. How an action becomes commands lives in @space-model/authoring.

import {
  type ActionResult,
  type AttachResult,
  attach,
  type CheckFinding,
  canExchange,
  canExchangeSlotType,
  categoriesOf,
  checkFindings,
  distance,
  exchange,
  exchangeSlotType,
  followSlotType,
  follows,
  hostOf,
  isFreeRun,
  isRunPart,
  kindsMatingWith,
  linesNear,
  move,
  moveFree,
  moveHeld,
  moveMember,
  moveOnTop,
  movesAlone,
  type NewId,
  needsALine,
  openConnectors,
  placeArticle,
  placeFree,
  placeInRun,
  placeInRunNear,
  placement,
  placeOnTop,
  placeTemplate,
  primaryMateOf,
  runMoveTarget,
  runPartAlongAfter,
  runPartUp,
  runRootOf,
  type Session,
  slideReference,
  slideRun,
  slideRunPart,
  slotNear,
  slotOf,
  slotTypeMembers,
  slotTypeOf,
  standsFree,
  standsOnTops,
  startSession,
  supportedAttachments,
  surfaceAimedAt,
  templateGroupOf,
  templateOf,
  topAimedAt,
  topOf,
  turn as turnAction,
} from "@space-model/authoring";
import {
  alongLine,
  type Catalog,
  type Command,
  connectorDefinition,
  type Editor,
  type EntityId,
  type Gap,
  incomplete,
  isModelReference,
  isSlotGroup,
  type Model,
  type TypeRef,
  type Vec3,
} from "@space-model/core";
import { mergeCatalogs } from "@space-model/products";
import {
  addOpening,
  domainModules,
  wallAimedAt,
} from "@space-model/products/modules";
import {
  nextOpeningId,
  type PartView,
  parts,
  type Spot,
  WALL_HEIGHT,
} from "./scene.js";

export {
  type ActionResult,
  type AttachResult,
  attach,
  breakTemplate,
  deleteSlotType,
  heldBy,
  heldOn,
  holdsMembers,
  hostOf,
  isFreeRun,
  isRunPart,
  linesNear,
  movesAlone,
  needsALine,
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
  standsOnTops,
  topOf,
  turnFree,
  turnSlotType,
  undo,
} from "@space-model/authoring";

let catalog: Catalog | undefined;
let offered: readonly Catalog[] = [];

/**
 * Sets the demo's catalog: every catalog the products SDK offers (the shelf parts and the
 * furniture of the dining and living rooms, with their templates), in one model. The page
 * calls it once the catalogs have loaded, before any session starts.
 */
export function setDemoCatalogs(catalogs: readonly Catalog[]): void {
  catalog = mergeCatalogs(catalogs.map((c) => c.name).join(", "), catalogs);
  offered = catalogs;
  emptyFloor = undefined;
}

/** The demo's catalog, as set by `setDemoCatalogs`. */
export function demoCatalog(): Catalog {
  if (catalog === undefined)
    throw new Error("The catalogs have not been loaded yet");
  return catalog;
}

/** The catalogs on offer, each on its own, as set by `setDemoCatalogs`. */
export function demoCatalogs(): readonly Catalog[] {
  return offered;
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

/** `name@N`, N whole digits, as its name and version; any other id gives undefined. */
function versionOf(id: string): { name: string; version: number } | undefined {
  const match = /^(.+)@(\d+)$/.exec(id);
  return match
    ? { name: match[1] ?? "", version: Number(match[2]) }
    : undefined;
}

/**
 * The ids among `ids` that no newer installed version supersedes: `name@N` is left out
 * when `installed` (by default `ids` itself) has `name@M` with a larger M. The palette
 * lists only these, so a type or template republished as a new version, such as
 * `side-panel@2`, does not appear twice; the older version stays installed, and parts of
 * it keep working. Only what is installed hides an id, so a model whose newer catalog
 * could not be added keeps listing what it can place. An id not of the form `name@N`,
 * N whole digits, is kept.
 */
export function newestVersions(
  ids: Iterable<string>,
  installed?: Iterable<string>,
): Set<string> {
  const all = [...ids];
  const newest = new Map<string, number>();
  for (const id of installed ?? all) {
    const v = versionOf(id);
    if (v && v.version > (newest.get(v.name) ?? Number.NEGATIVE_INFINITY))
      newest.set(v.name, v.version);
  }
  return new Set(
    all.filter((id) => {
      const v = versionOf(id);
      return !v || v.version >= (newest.get(v.name) ?? v.version);
    }),
  );
}

/**
 * The palette's parts: every type among `types` (the catalogs on offer) that is attached
 * rather than placed on the floor (see `isAttachable`), less those a newer version in
 * `installed` (the model's types) supersedes (see `newestVersions`). All installed types
 * count, so `side-panel@1` goes once `side-panel@2` is installed, though only the first is
 * a part.
 */
export function partsIn<
  T extends { readonly id: string; readonly categories?: readonly string[] },
>(types: readonly T[], installed: Iterable<string>): T[] {
  const newest = newestVersions(
    types.map((t) => t.id),
    installed,
  );
  return types.filter((t) => newest.has(t.id) && isAttachable(t));
}

/** Something the palette places on the floor: a template's set, or a single article. */
export interface FurnitureItem {
  readonly id: string;
  readonly label: string;
  readonly kind: "set" | "article";
}

/**
 * What the model can place on the floor: its templates, then every article (a type with
 * categories), in catalog order, newest versions only (see `newestVersions`).
 */
export function furnitureIn(model: Model): FurnitureItem[] {
  const newestSets = newestVersions(model.templates.keys());
  const newestTypes = newestVersions(model.types.keys());
  const sets = [...model.templates.values()]
    .filter((t) => newestSets.has(t.id))
    .map(
      (t): FurnitureItem => ({ id: t.id, label: t.label ?? t.id, kind: "set" }),
    );
  const articles = [...model.types.values()]
    .filter((t) => newestTypes.has(t.id) && (t.categories ?? []).length > 0)
    .map(
      (t): FurnitureItem => ({
        id: t.id,
        label: t.label ?? t.id,
        kind: "article",
      }),
    );
  return [...sets, ...articles];
}

/**
 * A section of the palette: what one catalog on offer brings, headed by its label (its
 * name if it has none). See "Palette sections" in the spec.
 */
export interface PaletteSection<P extends { readonly id: string }> {
  /** The catalog's name, or `OTHER` for what no catalog on offer has. */
  readonly key: string;
  readonly label: string;
  readonly parts: readonly P[];
  readonly sets: readonly FurnitureItem[];
  readonly articles: readonly FurnitureItem[];
}

/** The key of the section for what no catalog on offer brings. */
export const OTHER = "other";

/**
 * The palette's parts and furniture grouped by the catalog on offer that has them, in the
 * order the catalogs are offered, then a last "Other" section for the rest; sections with
 * nothing in them are left out. An id is matched to a catalog by itself, else by its name
 * without the version, so `bookcase@1` in an older shared model goes with the catalog that
 * now offers `bookcase@2`.
 */
export function paletteSections<P extends { readonly id: string }>(
  catalogs: readonly Catalog[],
  parts: readonly P[],
  furniture: readonly FurnitureItem[],
): PaletteSection<P>[] {
  const byId = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const c of catalogs) {
    for (const id of [
      ...c.types.map((t) => t.id),
      ...(c.templates ?? []).map((t) => t.id),
    ]) {
      if (!byId.has(id)) byId.set(id, c.name);
      const name = versionOf(id)?.name ?? id;
      if (!byName.has(name)) byName.set(name, c.name);
    }
  }
  const keyOf = (id: string) =>
    byId.get(id) ?? byName.get(versionOf(id)?.name ?? id) ?? OTHER;
  const sections = [
    ...catalogs.map((c) => ({ key: c.name, label: c.label ?? c.name })),
    { key: OTHER, label: "Other" },
  ].filter((s, i, all) => all.findIndex((t) => t.key === s.key) === i);
  return sections
    .map(({ key, label }) => ({
      key,
      label,
      parts: parts.filter((p) => keyOf(p.id) === key),
      sets: furniture.filter((f) => f.kind === "set" && keyOf(f.id) === key),
      articles: furniture.filter(
        (f) => f.kind === "article" && keyOf(f.id) === key,
      ),
    }))
    .filter((s) => s.parts.length + s.sets.length + s.articles.length > 0);
}

/** The catalog whose door types the palette lists under Rooms. */
export const ARCHITECTURE = "architecture";

/**
 * The palette's sections without the architecture catalog's, and what goes into a wall
 * from the Rooms section instead: its door types, then the window (see "Doors and
 * windows" in the spec).
 */
export function splitOpenings<P extends { readonly id: string }>(
  sections: readonly PaletteSection<P>[],
): { sections: PaletteSection<P>[]; openings: FurnitureItem[] } {
  return {
    sections: sections.filter((s) => s.key !== ARCHITECTURE),
    openings: [
      ...(sections.find((s) => s.key === ARCHITECTURE)?.articles ?? []),
      { id: WINDOW_ITEM, label: "Window", kind: "article" },
    ],
  };
}

/**
 * The status line's first words when the page opens. In an empty scene no part has
 * anywhere to attach, so it says to place something on the floor first.
 */
export function openingHint(model: Model): string {
  return model.entities.size === 0
    ? "Place a Bookcase from Storage, or a set or piece of furniture, by clicking it and then the floor; then add shelves and pins from Parts."
    : "Pick a part on the left. The places it fits light up.";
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

/** Where the catalogs' advice is not followed (see "Checks" in the spec). */
export function adviceIn(model: Model): CheckFinding[] {
  return checkFindings(model);
}

/**
 * A finding for people: the parts by name, how far apart they are, and the advice, such
 * as "Sink 1 and Stove 1 are 0 cm apart. Keep at least 60 cm of worktop between a sink
 * and a stove."
 */
export function describeFinding(model: Model, finding: CheckFinding): string {
  const name = (id: string) => model.entities.get(id)?.components.label ?? id;
  const cm = Math.round(finding.distance * 100);
  const [a, b] = finding.entities;
  const where =
    b === undefined
      ? `${name(a ?? "")} is ${cm} cm from the end of its wall.`
      : `${name(a ?? "")} and ${name(b)} are ${cm} cm apart.`;
  return `${where} ${finding.advice}`;
}

/**
 * The scene the page starts with: empty, the catalogs installed and nothing placed
 * (decided with the owner 14 Dec 2026). A new shared model starts the same way.
 */
export const demoSeed: readonly Command[] = [];

/**
 * Bookcase 1, placed from the demo shelf's `bookcase@2` template at the origin, as the
 * page started with before it started empty: an assembly whose two side panels fill the
 * template's slots, 0.6 m apart, as in the CLI's shelving-unit example. Tests start from
 * it with `startDemoSession({ seed: bookcaseSeed })`.
 */
export const bookcaseSeed: readonly Command[] = [
  {
    type: "CreateEntity",
    id: UNIT,
    label: "Bookcase 1",
    template: "bookcase@2",
    transform: { position: [0, 0, 0] },
  },
  {
    type: "CreateEntity",
    id: "panel-left",
    instanceOf: "side-panel@2",
    parent: UNIT,
    transform: { position: [0, 0, 0] },
  },
  {
    type: "CreateEntity",
    id: "panel-right",
    instanceOf: "side-panel@2",
    parent: UNIT,
    transform: { position: [0.636, 0, 0.288], yaw: Math.PI },
  },
  { type: "AddToGroup", group: UNIT, member: "panel-left", slot: "left" },
  { type: "AddToGroup", group: UNIT, member: "panel-right", slot: "right" },
];

/**
 * The demo: its catalogs and the starting scene, `demoSeed` unless `seed` is given. Parts
 * attached to a member of the unit, if there is one, join it. For a shared model,
 * `editor` follows the server's log, and `newId` gives new parts their ids.
 */
export function startDemoSession(
  options: {
    actor?: string;
    editor?: Editor;
    newId?: NewId;
    seed?: readonly Command[];
  } = {},
): Session {
  return startSession(demoCatalog(), options.seed ?? demoSeed, {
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
    // A slot group is a level within its set, not an assembly of its own.
    if (e?.components.members !== undefined && !isSlotGroup(model, at))
      return at;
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
 * relative to that. An entity with no parent and no transform of its own, such as a set
 * placed from its reference article, moves from its place in the world. One undo step.
 */
export function nudge(
  session: Session,
  entity: EntityId,
  by: Vec3,
): ActionResult {
  const own = session.editor.model.entities.get(entity)?.components;
  const t =
    own?.transform ??
    (own?.parent === undefined
      ? placement(session.editor.model, entity)
      : undefined);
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
 *
 * A part that hangs on a wall, such as a wall cabinet, goes where `aim`, the pointer's
 * ray, meets a wall, with its middle on the pointer, when it meets one; otherwise on the
 * wall nearest `point`, at its own height. `point` is undefined where the pointer's ray
 * misses the floor, such as high on a wall seen from a low camera: then only a part that
 * hangs where `aim` meets a wall can go.
 */
/** The palette's window, which no catalog brings: a hole in a wall, with no model. */
export const WINDOW_ITEM = "window";

/** Whether a palette item goes into a wall: a door type, or the window. */
export function isOpeningItem(model: Model, id: string): boolean {
  return (
    id === WINDOW_ITEM ||
    (model.types.get(id)?.categories ?? []).includes("door")
  );
}

/**
 * A door of type `id`, or a window, in the wall the pointer's ray meets from inside its
 * room, its middle where the ray meets the wall (to 1 cm): a window joins its room's
 * window group (see "Doors and windows" in the spec).
 */
export function placeInWall(
  session: Session,
  id: string,
  aim: Ray | undefined,
): ActionResult {
  const model = session.editor.model;
  const what =
    id === WINDOW_ITEM ? "Window" : (model.types.get(id)?.label ?? id);
  const hit = aim && wallAimedAt(model, aim.origin, aim.direction, WALL_HEIGHT);
  const space =
    hit === undefined
      ? undefined
      : model.entities.get(hit.wall)?.components.parent;
  if (!hit || space === undefined) {
    return {
      ok: false,
      violations: [
        {
          code: "off-the-wall",
          message: `${what}: point at a wall from inside its room`,
        },
      ],
    };
  }
  const along = Math.round(hit.along / DRAG_FLOOR_STEP) * DRAG_FLOOR_STEP + 0;
  const window = id === WINDOW_ITEM;
  return addOpening(session, {
    wall: hit.wall,
    id: nextOpeningId(model, space, window ? "window" : "door"),
    along,
    kind: window ? { window: true } : { door: id },
  });
}

export function placeOnFloorAt(
  session: Session,
  id: string,
  point: Vec3 | undefined,
  yaw = 0,
  aim?: Ray,
): ActionResult {
  if (isOpeningItem(session.editor.model, id)) {
    return placeInWall(session, id, aim);
  }
  if (standsOnTops(session.editor.model, id))
    return placeOnATop(session, id, yaw, aim);
  const snap = (v: number) =>
    Math.round(v / DRAG_FLOOR_STEP) * DRAG_FLOOR_STEP + 0;
  const transform = {
    position: (point ? [snap(point[0]), 0, snap(point[2])] : [0, 0, 0]) as Vec3,
    yaw,
  };
  const label = session.editor.model.types.get(id)?.label ?? id;
  const offTheFloor = (): ActionResult => ({
    ok: false,
    violations: [
      {
        code: "off-the-floor",
        message: needsALine(session.editor.model, id)
          ? `${label}: point at a wall, or at the floor near one`
          : `${label}: point at the floor`,
      },
    ],
  });
  if (session.editor.model.types.get(id)?.run) {
    // With no wall to stand against it stands on the floor where it is put, joining a row
    // it is put by; with one, against the nearest wall, where the pointer is along it. A
    // part that hangs on a wall, such as a wall cabinet, needs one (decided with the
    // owner 14 Dec 2026), and goes at its own height.
    const onWall =
      aim && needsALine(session.editor.model, id)
        ? surfaceAimedAt(session.editor.model, id, aim.origin, aim.direction)
        : undefined;
    if (onWall) {
      const step = (v: number) =>
        Math.round(v / DRAG_FLOOR_STEP) * DRAG_FLOOR_STEP + 0;
      return atTheWall(
        placeInRun(
          session,
          id,
          onWall.line,
          step(onWall.along),
          step(onWall.up),
        ),
      );
    }
    if (!point) return offTheFloor();
    if (linesNear(session.editor.model, id, transform.position).length === 0) {
      if (needsALine(session.editor.model, id)) {
        return {
          ok: false,
          violations: [
            {
              code: "needs-a-line",
              message: `${label} hangs on a wall: draw a room first`,
            },
          ],
        };
      }
      return placeFree(session, id, transform.position, yaw);
    }
    return atTheWall(
      placeInRunNear(session, id, transform.position, WALL_REACH),
    );
  }
  if (!point) return offTheFloor();
  if (session.editor.model.templates.has(id))
    return placeTemplate(session, id, transform);
  // Put near an empty slot it fits, it snaps into it (see "Snapping into a slot").
  const target = slotNear(
    session.editor.model,
    session.editor.model.types.get(id)?.categories ?? [],
    transform.position,
  );
  return target
    ? placeArticle(session, id, target.transform, target)
    : placeArticle(session, id, transform);
}

/**
 * Places an accessory, a part that stands on tops, on the top of a table or a counter
 * where the pointer's ray meets it, at whole centimetres along and up the top, facing
 * `yaw` in the world (see "Accessories on tops" in the spec). Off every top it is refused:
 * accessories never stand on the floor.
 */
function placeOnATop(
  session: Session,
  id: string,
  yaw: number,
  aim: Ray | undefined,
): ActionResult {
  const model = session.editor.model;
  const place = aim && topAimedAt(model, id, aim.origin, aim.direction);
  if (!place) {
    return {
      ok: false,
      violations: [
        {
          code: "off-the-tops",
          message: `${model.types.get(id)?.label ?? id}: point at a table or a kitchen counter`,
        },
      ],
    };
  }
  const step = (v: number) =>
    Math.round(v / DRAG_FLOOR_STEP) * DRAG_FLOOR_STEP + 0;
  const snapped = { ...place, along: step(place.along), up: step(place.up) };
  // Snapping may take it just past an edge of the top: then where it was aimed.
  const placed = placeOnTop(session, id, snapped, yaw);
  return placed.ok || placed.violations[0]?.code !== "off-the-surface"
    ? placed
    : placeOnTop(session, id, place, yaw);
}

/**
 * How far from a wall (metres) the pointer may be for a part that lines up along walls,
 * such as a kitchen section, to be placed against it.
 */
export const WALL_REACH = 1.5;

/** A ray in the world, such as the one under the pointer: where from, and which way. */
export interface Ray {
  readonly origin: Vec3;
  readonly direction: Vec3;
}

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
      movesAlone(model, entity) ||
      isRunPart(model, entity) ||
      topOf(model, entity) !== undefined)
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
 * (`in-place` where its place does not change), or with `wholeRun` its whole row (see "Runs along a line" in the spec). A part held over
 * another, such as a hood over a stove, goes up or down over it, or comes off it once
 * taken more than 30 cm aside (`moveHeld`). Anything else is nudged.
 */
export function shift(
  session: Session,
  entity: EntityId,
  by: Vec3,
  wholeRun = false,
  snapToSlot = false,
): ActionResult {
  const model = session.editor.model;
  if (isModelReference(model, entity))
    return shiftReference(session, entity, by);
  if (topOf(model, entity)) {
    // On a top, such as a vase on a table: across it, or onto another top under where
    // it goes; never off the tops.
    return moveOnTop(session, entity, [by[0], 0, by[2]]);
  }
  if (hostOf(model, entity)) {
    // Held over another part, such as a hood over a stove: up and down over it, or off it
    // once taken more than 30 cm aside.
    return atTheWall(moveHeld(session, entity, by, WALL_REACH));
  }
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
    // On a wall, the height in whole drag steps too, from where it is.
    const upNow = runPartUp(model, entity);
    const up =
      target.up === undefined
        ? undefined
        : upNow === undefined
          ? target.up
          : upNow +
            Math.round((target.up - upNow) / DRAG_FLOOR_STEP) * DRAG_FLOOR_STEP;
    // A row on a wall has one top line: raised or lowered straight up or down, the whole
    // row goes, whichever part of it is selected.
    const raise = by[0] === 0 && by[2] === 0 && by[1] !== 0;
    return atTheWall(
      wholeRun || (raise && up !== undefined)
        ? slideRun(session, entity, to, target.line, up)
        : slideRunPart(session, entity, to, target.line, up),
    );
  }
  if (!movesAlone(model, entity)) return nudge(session, entity, by);
  const at = placement(model, entity);
  if (!at) return nudge(session, entity, by);
  // Dragged near a slot it fits, empty or its own, it snaps into it (see "Snapping into
  // a slot" in the spec).
  const target = snapToSlot
    ? slotNear(
        model,
        categoriesOf(model, entity),
        [at.position[0] + by[0], 0, at.position[2] + by[2]],
        entity,
      )
    : undefined;
  if (target) return moveMember(session, entity, target.transform, target);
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

/**
 * How to move a set just placed, for the status line: `created` is the group, then its
 * articles. A set whose articles move alone, such as a dining set, is moved by dragging
 * a part (its anchor moves it all); a bookcase, whose panels are held, only as a whole.
 */
export function howToMove(model: Model, created: readonly EntityId[]): string {
  return created.slice(1).some((id) => movesAlone(model, id))
    ? "Double-click it to select the whole group; drag a part to move it."
    : "Double-click it to select the whole group, and drag it to move it.";
}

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
  | { readonly along: "floor"; readonly step: number }
  /** On the plane of a wall facing `facing`, along it and up and down, by `step`. */
  | { readonly along: "wall"; readonly step: number; readonly facing: Vec3 };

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
  // A model placed by reference: dragged on the floor, along the line it stands on.
  if (isModelReference(model, entity))
    return primaryMateOf(model, entity)
      ? { along: "floor", step: DRAG_FLOOR_STEP }
      : undefined;
  // On a top: dragged across it, on the level of the point pressed.
  if (topOf(model, entity)) return { along: "floor", step: DRAG_FLOOR_STEP };
  if (isRunPart(model, entity)) {
    // Hung on a wall: dragged on the wall's plane, along it and up and down.
    const at =
      runPartUp(model, entity) === undefined && !hostOf(model, entity)
        ? undefined
        : placement(model, entity);
    if (at) {
      return {
        along: "wall",
        step: DRAG_FLOOR_STEP,
        facing: [Math.sin(at.yaw), 0, Math.cos(at.yaw)],
      };
    }
    return { along: "floor", step: DRAG_FLOOR_STEP };
  }
  if (movesOnFloor(model, entity)) {
    // Something placed by the floor alone, such as a chair or a set on a room's floor,
    // has no transform of its own but is dragged on the floor all the same.
    return e.components.transform === undefined && !standsFree(model, entity)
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
  const snap = (v: number) => Math.round(v / s) * s + 0;
  if (axis.along === "wall") return [snap(raw[0]), snap(raw[1]), snap(raw[2])];
  return [snap(raw[0]), 0, snap(raw[2])];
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
 * True if the articles `entities` may all be exchanged for an article of `type` (see
 * "Exchanging articles" in the spec), at least one of them being of another type: what
 * the palette enables for a selection. With `all`, the first of them stands for its
 * whole slot type, as when a set's chairs are selected together.
 */
export function canExchangeWith(
  model: Model,
  entities: readonly EntityId[],
  type: TypeRef,
  all: boolean,
): boolean {
  const first = entities[0];
  const info = all && first !== undefined ? slotInfo(model, first) : undefined;
  return info
    ? canExchangeSlotType(model, info.group, info.slotType, type)
    : canExchange(model, entities, type);
}

/**
 * Exchanges the articles `entities` for articles of `type`, as one step: with `all`,
 * every article of the first one's slot type whose flag is on; otherwise each of them,
 * turning a slot's flag off.
 */
export function exchangeWith(
  session: Session,
  entities: readonly EntityId[],
  type: TypeRef,
  all: boolean,
): ActionResult {
  const first = entities[0];
  const info =
    all && first !== undefined
      ? slotInfo(session.editor.model, first)
      : undefined;
  return info
    ? exchangeSlotType(session, info.group, info.slotType, type)
    : exchange(session, entities, type);
}

export { followSlotType };

/**
 * How far `by` takes a model placed by reference along the line its first mate with one
 * is on, in whole drag steps (negative backwards), or undefined for one on no line.
 */
export function referenceStep(
  model: Model,
  ref: EntityId,
  by: Vec3,
): number | undefined {
  const primary = primaryMateOf(model, ref);
  const def = primary && connectorDefinition(model, primary.other);
  const line = def && alongLine(def);
  const at = primary && placement(model, primary.other.entity);
  if (!primary || primary.along === undefined || !line || !at) return undefined;
  const d = turn(line.direction, at.yaw);
  const size = Math.hypot(d[0], d[1], d[2]);
  const moved = (by[0] * d[0] + by[1] * d[1] + by[2] * d[2]) / size;
  return Math.round(moved / DRAG_FLOOR_STEP) * DRAG_FLOOR_STEP + 0;
}

/**
 * Moves a model placed by reference along the line its first mate with one is on, by
 * the part of `by` along that line, in whole drag steps (see "Placing a model by
 * reference" in the spec). Refused for one on no line (`no-line`).
 */
export function shiftReference(
  session: Session,
  ref: EntityId,
  by: Vec3,
): ActionResult {
  const model = session.editor.model;
  const primary = primaryMateOf(model, ref);
  const step = referenceStep(model, ref, by);
  if (!primary || primary.along === undefined || step === undefined) {
    return {
      ok: false,
      violations: [
        {
          code: "no-line",
          message: `${ref} stands on no wall to move along`,
          entity: ref,
        },
      ],
    };
  }
  if (step === 0) {
    return {
      ok: false,
      violations: [
        { code: "in-place", message: `${ref} stays where it is`, entity: ref },
      ],
    };
  }
  return slideReference(session, ref, primary.along + step, primary.up);
}
