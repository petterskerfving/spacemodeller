import {
  copyOn,
  hangsOrStands,
  neededBy,
  offeredConnectors,
  type PlaceOption,
  placement,
  replaceWithReference,
  samePlace,
  updateReference,
} from "@space-model/authoring";
import {
  billOfMaterials,
  type Gap,
  incomplete,
  isModelReference,
  isSlotGroup,
  type Model,
  type ModelReference,
  modelReferenceOf,
  rowOf,
  type TypeRef,
  type Vec3,
} from "@space-model/core";
import {
  addSelects,
  clickSelects,
  deleteNotOffered,
  ghostsOf,
  keepIntent,
  lastValid,
  levelUp,
  MAX_GHOSTS,
  type Steps,
  shownOf,
  shownPreview,
  stepFlush,
} from "@space-model/interaction";
import { createProducts } from "@space-model/products";
import {
  addSpace,
  addWall,
  connectDoors,
  cornerOf,
  domainModules,
  doorMatchOf,
  facingOf as drawnFacing,
  drawStep,
  type FloorPoint,
  isDoor,
  joinPlanes,
  matchOfDoor,
  moveOpening,
  openingOf,
  opensAWall,
  planeOf,
  roomOfDoor,
  separateDoors,
  windowGroupOf,
  windowsIn,
} from "@space-model/products/modules";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type Camera, Vector3 } from "three";
import { dragOpening, type OpeningDrag, startOpeningDrag } from "./drags.js";
import { type Hold, type Move, press, release, whileHeld } from "./held-key.js";
import { Inspector } from "./Inspector.js";
import { ulid } from "./ids.js";
import { ModelsSection, pageFor } from "./ModelsSection.js";
import { type Opened, openWith } from "./opening.js";
import {
  createModels,
  fetchLog,
  follow,
  type Intent,
  listen,
  MissingModel,
  type PendingItem,
  type Remote,
  type Store,
} from "./remote.js";
import {
  metres,
  nextRoomId,
  nextWallId,
  openingSummary,
  parts,
  planeRole,
  planeSummary,
  referencedParts,
  rooms,
  type Spot,
  shifted,
  spots,
  storeyWarnings,
  wallFacing,
  wallMoveSummary,
  windowGroupSummary,
} from "./scene.js";
import { togglesSceneOnly } from "./scene-only.js";
import {
  browserStorage,
  MODELS,
  ROOMS,
  readClosed,
  toggled,
  writeClosed,
} from "./sections.js";
import {
  type ActionResult,
  type AttachResult,
  adviceIn,
  assemblyOf,
  attach,
  breakTemplate,
  canExchangeWith,
  DRAG_FLOOR_STEP,
  type DragAxis,
  deleteSlotType,
  describeFinding,
  dragAxis,
  exchangeWith,
  type FurnitureItem,
  facingOf,
  followSlotType,
  gapsIn,
  heldBy,
  heldOn,
  heldStatus,
  hostOf,
  howToMove,
  inWords,
  isArticle,
  isFreeRun,
  isRunPart,
  isTemplateGroup,
  isWindowItem,
  moveOpeningTo,
  movesOnFloor,
  needsALine,
  onEmptyFloor,
  onlyExchanged,
  openingHint,
  type PartItem,
  paletteSections,
  placeAsked,
  placeOnFloorAt,
  pushSlotType,
  pushWall,
  type Ray,
  remove,
  rotate,
  rowPartsInOrder,
  rowPitch,
  rowToChoose,
  runOf,
  runRootOf,
  type Session,
  shift,
  slotInfo,
  snapAlong,
  snapDrag,
  snugSpots,
  splitOpenings,
  standsOnTops,
  startDemoSession,
  subtree,
  TURN_STEP,
  TURN_STEP_LARGE,
  topOf,
  turnSlotType,
} from "./session.js";
import { useInteraction, useSelectionSetter } from "./use-interaction.js";
import { type FrameRequest, Viewport } from "./Viewport.js";

/** How to exchange the selected articles, told when one is selected. */
const EXCHANGE_HINT =
  "Pick an article under Furniture to exchange it; Shift- or ⌘-click adds another.";

const COLOURS = ["#d8b48a", "#8e9aa6", "#a8744a", "#7fa37f", "#b07fb0"];

interface Status {
  tone: "info" | "ok" | "error";
  text: string;
}

/** ", bringing 4 supporting parts", or nothing. */
function bringing(count: number): string {
  if (count === 0) return "";
  return `, bringing ${count} supporting part${count === 1 ? "" : "s"}`;
}

/** How far one press of an arrow key moves an assembly along the floor; Shift for less. */
const FLOOR_STEP = 0.1;
const FINE_STEP = 0.01;

/**
 * The floor axis closest to where the view faces for an arrow key: right/left along the
 * screen's right, up/down away from and towards the viewer. Snapped to x or z, so an
 * assembly moves square to the room whatever the camera angle.
 */
function floorDirection(camera: Camera | undefined, key: string): Vec3 {
  const forward = new Vector3(0, 0, -1);
  if (camera) camera.getWorldDirection(forward);
  forward.y = 0;
  if (forward.lengthSq() === 0) forward.set(0, 0, -1);
  forward.normalize();
  const right = new Vector3().crossVectors(forward, new Vector3(0, 1, 0));
  const v =
    key === "ArrowUp"
      ? forward
      : key === "ArrowDown"
        ? forward.clone().negate()
        : key === "ArrowRight"
          ? right
          : right.clone().negate();
  return Math.abs(v.x) >= Math.abs(v.z)
    ? [Math.sign(v.x), 0, 0]
    : [0, 0, Math.sign(v.z)];
}

/** "3 hole rows up" or "24 cm": how far a move goes, for the status line. */
function distanceMoved(axis: DragAxis | undefined, total: Vec3): string {
  if (axis?.along === "rows") {
    const rows = Math.round(Math.abs(total[1]) / axis.pitch);
    return `${rows} hole row${rows === 1 ? "" : "s"} ${total[1] > 0 ? "up" : "down"}`;
  }
  return `${Math.round(Math.hypot(total[0], total[1], total[2]) * 100)} cm`;
}

/**
 * What a step's label says beyond moving `label`, such as "out of Dining set 1" for a
 * chair that left its group, or nothing.
 */
function whereTo(stepLabel: string, label: string): string {
  const prefix = `Move ${label} `;
  return stepLabel.startsWith(prefix)
    ? ` ${stepLabel.slice(prefix.length)}`
    : "";
}

/**
 * How a held part comes off its host: one that needs a host while there is one (see
 * `neededBy`) only goes over another, any other comes off once dragged 30 cm aside.
 */
function offHost(model: Model, entity: string): string {
  return neededBy(model, entity).length > 0
    ? "drag it towards another to move it over that one"
    : "drag it more than 30 cm aside to take it off";
}

/** How far `entity` went between `before` and `after`, in the world. */
function movedBy(before: Model, after: Model, entity: string): Vec3 {
  const was = placement(before, entity);
  const now = placement(after, entity);
  if (!was || !now) return [0, 0, 0];
  return [
    now.position[0] - was.position[0],
    now.position[1] - was.position[1],
    now.position[2] - was.position[2],
  ];
}

/** How far `entity` goes between `before` and `after`, and whether onto another wall. */
function movedTo(before: Model, after: Model, entity: string): string {
  const was = placement(before, entity);
  const now = placement(after, entity);
  if (!was || !now) return "";
  const cm = Math.round(
    Math.hypot(
      now.position[0] - was.position[0],
      now.position[2] - was.position[2],
    ) * 100,
  );
  const turn =
    (((now.yaw - was.yaw) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const turned = turn > 1e-6 && turn < 2 * Math.PI - 1e-6;
  return `${cm} cm${turned ? ", onto another wall" : ""}`;
}

/** The status after a move: what moved, how far, and what came along. */
/** The status for a held key's move worked out, by `total`, from the model `before`. */
type HeldStatus = (
  result: Extract<ActionResult, { ok: true }>,
  total: Vec3,
  before: Model,
) => Status;

/** A sill moved by `by`, in whole centimetres and never below the floor. */
const sillAfter = (sill: number, by: number) =>
  Math.max(0, Math.round((sill + by) * 100) / 100);

/** The refusal for moving something no longer in the model. */
const gone = (id: string): ActionResult => ({
  ok: false,
  violations: [{ code: "unknown-entity", message: `${id} is no longer there` }],
});

function movedStatus(
  entity: string,
  axis: DragAxis | undefined,
  total: Vec3,
  result: Extract<ActionResult, { ok: true }>,
  before?: Model,
): Status {
  const model = result.session.editor.model;
  const label = model.entities.get(entity)?.components.label ?? entity;
  const host = hostOf(model, entity)?.host;
  if (host !== undefined) {
    // Held over another part, such as a hood over a stove.
    const over = model.entities.get(host)?.components.label ?? host;
    return { tone: "ok", text: heldStatus(result.step.label, over, total) };
  }
  if (before && isModelReference(model, entity)) {
    // Moved to the nearest place where what it needs is met: how far it went, and
    // whether it turned onto another wall.
    return {
      tone: "ok",
      text: `Moved ${label} ${movedTo(before, model, entity)}.`,
    };
  }
  if (isRunPart(model, entity)) {
    // Along its wall, or round a corner onto another: say where it ended up, in a row
    // or on its own. It turned if its row let go of a line like the one it stands on now.
    const row = runOf(model, entity).length;
    const line = runRootOf(model, entity)?.line;
    const turned =
      line !== undefined &&
      result.step.commands.some(
        (c) =>
          c.type === "Disconnect" &&
          c.to.connector === line.connector &&
          c.to.entity !== line.entity,
      );
    return {
      tone: "ok",
      text: `${result.step.label} ${line === undefined ? "on the floor" : turned ? "onto another wall" : total[0] === 0 && total[2] === 0 && total[1] !== 0 ? (total[1] > 0 ? "up the wall" : "down the wall") : "along the wall"}${row > 1 ? `; it is in a row of ${row}` : "; it stands on its own"}.`,
    };
  }
  // The parts that went with it: groups under it, such as a set's slot group, are not
  // parts of their own.
  const followed = [...subtree(model, entity)].filter(
    (id) =>
      id !== entity &&
      model.entities.get(id)?.components.instanceOf !== undefined,
  ).length;
  const commands = result.step.commands.length;
  return {
    tone: "ok",
    text: `Moved ${label} ${distanceMoved(axis, before ? movedBy(before, model, entity) : total)}${whereTo(result.step.label, label)}${followed > 0 ? `, with the ${followed} part${followed === 1 ? "" : "s"} under it` : ""} (${commands} command${commands === 1 ? "" : "s"}).`,
  };
}

const isZero = (v: Vec3) => v[0] === 0 && v[1] === 0 && v[2] === 0;

/** An entity's label in `model`, or its id. */
const nameIn = (model: Model, id: string | undefined): string =>
  id === undefined ? "" : (model.entities.get(id)?.components.label ?? id);

/**
 * A drag under way: the session it began from, the snapped offset the pointer is at, and
 * what the core made of moving there (undefined while the offset is none). The drop
 * commits its last valid result (see "A drag stays at its last valid place" in the
 * spec), so it is one step, as a held arrow key is.
 */
interface Drag extends Steps<Drag> {
  readonly entity: string;
  readonly axis: DragAxis;
  readonly base: Session;
  readonly offset: Vec3;
  readonly result: ActionResult | undefined;
  /** Given when the drag moves a whole slot type, each article along its own facing. */
  readonly slot?: SlotDrag;
}

/**
 * A drag of a whole slot type (see "Moving a whole slot type" in the spec): the group
 * and slot type, the articles and the way each faces, the facing of the one pressed,
 * which the pointer is measured along, and how far along it the articles go.
 */
interface SlotDrag {
  readonly group: string;
  readonly slotType: string;
  readonly facings: ReadonlyMap<string, Vec3>;
  readonly pressed: Vec3;
  readonly along: number;
}

const scaled = (v: Vec3, by: number): Vec3 => [v[0] * by, v[1] * by, v[2] * by];

/**
 * A room being drawn in the view, click by click: its space once the first click has made
 * it, where that is in the world, the corners clicked in the space's frame, and the walls
 * added so far, in order.
 */
interface RoomDrawing {
  readonly space?: string;
  readonly origin: Vec3;
  readonly points: readonly FloorPoint[];
  readonly walls: readonly string[];
}

/** How near the first corner a click closes the room drawn (metres). */

/** A moved opening or window group in words. */
function movedSummary(model: Model, id: string): string {
  return windowGroupSummary(model, id) ?? openingSummary(model, id) ?? id;
}

/**
 * A wall being dragged along the way it faces: the session it began from, its facing in
 * the world, how far it is (snapped), and what the core made of moving it there.
 */
interface WallDrag extends Steps<WallDrag> {
  readonly wall: string;
  readonly facing: Vec3;
  readonly base: Session;
  readonly along: number;
  readonly result: ActionResult | undefined;
}

// Each drag's try at a pointer offset `raw` from the press, from where the drag began and
// with nothing kept: the drag itself while `raw` snaps to where it is already. A move
// takes it with `stepFlush`, so a refused step stays flush against its blocker (see "A
// drag stays at its last valid place" in the spec).

/** A part, an assembly or a row, dragged by the authoring move. */
function dragAt(d: Drag, raw: Vec3): Drag {
  const offset = snapDrag(d.axis, raw);
  if (offset.every((v, i) => v === d.offset[i])) return d;
  const tried = isZero(offset)
    ? undefined
    : shift(d.base, d.entity, offset, false, true);
  // Still in its own place in its row: where the drag began, not a blocker.
  const result =
    tried && !tried.ok && tried.violations[0]?.code === "in-place"
      ? undefined
      : tried;
  const { kept: _, ...rest } = d;
  return { ...rest, raw, offset, result };
}

/** A whole slot type, pushed in or pulled back along the facing of the one pressed. */
function slotDragAt(d: Drag, raw: Vec3): Drag {
  if (!d.slot) return d;
  const along = snapAlong(raw, d.slot.pressed);
  if (along === d.slot.along) return d;
  const result =
    along === 0
      ? undefined
      : pushSlotType(d.base, d.slot.group, d.slot.slotType, along);
  const { kept: _, ...rest } = d;
  return {
    ...rest,
    raw,
    offset: scaled(d.slot.pressed, along),
    result,
    slot: { ...d.slot, along },
  };
}

/** A wall, along the way it faces. */
function wallDragAt(d: WallDrag, raw: Vec3): WallDrag {
  const along = snapAlong(raw, d.facing);
  if (along === d.along) return d;
  const { kept: _, ...rest } = d;
  return {
    ...rest,
    raw,
    along,
    result: along === 0 ? undefined : pushWall(d.base, d.wall, along),
  };
}

/** "pushed in 10 cm" or "pulled back 10 cm". */
function pushedBy(along: number): string {
  const cm = Math.round(Math.abs(along) * 100);
  return along > 0 ? `in ${cm} cm` : `back ${cm} cm`;
}

function describeGap(gap: Gap): string {
  return gap.kind === "unplaced"
    ? `${gap.entity} is not placed`
    : `${gap.entity}: ${gap.connector} not connected`;
}

/** Model names the server accepts: lower-case letters, digits and dashes. */
const MODEL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** This tab's name in the logs of shared models, kept for the tab's life. */
function tabActor(): string {
  let actor = sessionStorage.getItem("sm-actor");
  if (actor === null) {
    actor = `web-${ulid().slice(-4).toLowerCase()}`;
    sessionStorage.setItem("sm-actor", actor);
  }
  return actor;
}

/**
 * The shared model named in the address (`?model=kitchen`), as this tab. Undefined for
 * the local demo.
 */
function remoteFromLocation(): Remote | undefined {
  const model = new URLSearchParams(window.location.search).get("model");
  if (model === null || !MODEL_NAME.test(model)) return undefined;
  return {
    model,
    actor: tabActor(),
    application: "web",
    modules: domainModules,
  };
}

/** The models on the server that served the page. */
const models = createModels();

/**
 * The local demo, or a shared model from the server, opened by following its log. A
 * model that does not exist is not made; the page says so.
 */
export function App() {
  const remote = useMemo(remoteFromLocation, []);
  const [opened, setOpened] = useState<Opened | Error | undefined>();
  useEffect(() => {
    let current = true;
    openPage(remote).then(
      (o) => {
        if (current) setOpened(o);
      },
      (error: Error) => {
        if (current) setOpened(error);
      },
    );
    return () => {
      current = false;
    };
  }, [remote]);
  if (opened instanceof MissingModel) {
    return (
      <div className="loading error">
        There is no model called <strong>{opened.model}</strong> on the server;
        it may have been deleted.{" "}
        <a href={pageFor(undefined)}>Open the local demo</a>, where the Models
        section lists the models there are and saves new ones.
      </div>
    );
  }
  if (opened instanceof Error) {
    return (
      <div className="loading error">
        {remote
          ? `Could not open the shared model ${remote.model}: ${opened.message}. Is the server running (pnpm server)?`
          : `Could not load the catalogs: ${opened.message}.`}
      </div>
    );
  }
  if (opened === undefined) {
    return (
      <div className="loading">
        {remote ? `Opening ${remote.model}…` : "Loading the catalogs…"}
      </div>
    );
  }
  return (
    <Builder
      store={opened.store}
      remote={remote}
      {...(opened.notice === undefined ? {} : { notice: opened.notice })}
    />
  );
}

/**
 * The products SDK, reading the published catalogs beside the page. The page knows only
 * this address, not whether a server, a CDN or the dev server answers it.
 */
const products = createProducts({
  url: new URL("products/", window.location.href).href,
});

/** Loads the catalogs on offer, then opens the local demo or the shared model. */
async function openPage(remote: Remote | undefined): Promise<Opened> {
  return openWith(await products.catalogs(), remote, ulid, listen);
}

/** A status line for something the core or the server refused. */
function refusal(
  prefix: string,
  violations: readonly { message: string }[],
): Status {
  return { tone: "error", text: `${prefix}: ${violations[0]?.message ?? ""}` };
}

/**
 * The status line for a drag the core refuses where the pointer is: why, and that it
 * stays at its last valid place (see "A drag stays at its last valid place" in the spec).
 */
function blockedDrag(violations: readonly { message: string }[]): Status {
  return {
    tone: "error",
    text: `Can't go further: ${(violations[0]?.message ?? "").replace(/\.$/, "")}. Drop to leave it where it is shown; Esc cancels.`,
  };
}

/** What a palette item the model has no version of says instead of where it goes. */
const NOT_IN_MODEL = "not in this model";

/** Added to a status when others wrote first and the action was worked out again. */
/** How far (pixels) a press on a palette item moves before it is a drag, not a click. */
const PRESS_SLOP = 4;

const REDONE =
  " Others had changed the model first; it was worked out again from there.";

function Builder({
  store,
  remote,
  notice,
}: {
  /**
   * What the model is changed through, the local demo's or a shared model's: the view
   * never asks which (see "One store, local or shared" in the spec).
   */
  store: Store;
  /** Shown first with the usual hint, such as catalogs added on opening. */
  notice?: Opened["notice"];
  /**
   * The shared model, or undefined for the local demo: only for what is about the
   * server itself, such as the header naming the model and you, and authors in history.
   */
  remote: Remote | undefined;
}) {
  const [initial] = useState(() => store.view());
  // The session and the selection are the interaction layer's (see "Interaction
  // layer" in the spec); this view reads them and sends it actions.
  const [interaction, istate] = useInteraction(initial);
  const session = istate.session;
  const [selected, setSelected] = useState<TypeRef | undefined>();
  const [hovered, setHovered] = useState<Spot | undefined>();
  const [status, setStatus] = useState<Status>({
    tone: notice?.tone ?? "info",
    text: notice
      ? `${notice.text} ${openingHint(initial.editor.model)}`
      : openingHint(initial.editor.model),
  });
  const [highlight, setHighlight] = useState<string | undefined>();
  // A template picked in the palette to place on the floor, and where the pointer is on
  // the floor. Only while no palette part is picked.
  const [placing, setPlacing] = useState<string | undefined>();
  const [floorAt, setFloorAt] = useState<Vec3 | undefined>();
  // The pointer's ray while placing, for a wall cabinet to go where it meets a wall.
  const [aim, setAim] = useState<Ray | undefined>();
  const hoverFloor = useCallback(
    (point: Vec3 | undefined, _free?: boolean, ray?: Ray) => {
      setFloorAt(point);
      setAim(ray);
    },
    [],
  );
  // Framing the camera: once when the page opens, then on F or "Fit view" (see
  // "Framing the camera" in the spec).
  const [frame, setFrame] = useState<FrameRequest>({ seq: 0, keep: false });
  // How far the template being placed is turned (radians); each placing starts at 0.
  const [placingYaw, setPlacingYaw] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new pick starts unturned.
  useEffect(() => setPlacingYaw(0), [placing]);
  // A part or assembly chosen in the scene, to move or delete. Only while no palette part
  // is picked.
  const chosen = istate.selection.chosen;
  const setChosen = useSelectionSetter(interaction, "chosen");
  // The wall or floor picked in the view: a wall can be moved or deleted.
  const chosenPlane = istate.selection.plane;
  const setChosenPlane = useSelectionSetter(interaction, "plane");
  // A room being drawn, and where the pointer is on the floor meanwhile.
  const [drawing, setDrawing] = useState<RoomDrawing | undefined>();
  const [sketchAt, setSketchAt] = useState<Vec3 | undefined>();
  // Whether Option or Shift is held while drawing a room: walls then go at any angle
  // rather than square. The pointer's events tell it; while drawing, the keys do too, so
  // the preview follows a key pressed without moving the pointer.
  const [freeAngle, setFreeAngle] = useState(false);
  // Scene only hides everything but the 3D view, for recording; never saved.
  const [sceneOnly, setSceneOnly] = useState(false);
  // The right pane shows the model inspector instead of the steps panel (page state only).
  const [inspecting, setInspecting] = useState(false);
  const isDrawing = drawing !== undefined;
  useEffect(() => {
    if (!isDrawing) return;
    const track = (e: KeyboardEvent) => setFreeAngle(e.altKey || e.shiftKey);
    const reset = () => setFreeAngle(false);
    window.addEventListener("keydown", track);
    window.addEventListener("keyup", track);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("keydown", track);
      window.removeEventListener("keyup", track);
      window.removeEventListener("blur", reset);
      setFreeAngle(false);
    };
  }, [isDrawing]);
  const sketchOn = useCallback((point: Vec3 | undefined, free?: boolean) => {
    setSketchAt(point);
    if (free !== undefined) setFreeAngle(free);
  }, []);
  // What the pointer, moved to, would do while drawing (see "Square corners when drawing
  // rooms" in the spec): the wall's end in the world, and whether it closes the room.
  const sketchStep = useMemo(() => {
    if (!drawing?.space || !sketchAt) return undefined;
    const [ox, oy, oz] = drawing.origin;
    const step = drawStep(
      drawing.points,
      [sketchAt[0] - ox, sketchAt[2] - oz],
      freeAngle,
    );
    const end: Vec3 = [ox + step.end[0], oy, oz + step.end[1]];
    return { ...step, world: end };
  }, [drawing, sketchAt, freeAngle]);
  // Connecting rooms: the door picked first, waiting for a door in another room (see
  // "Connecting rooms through doors" in the spec).
  const [connecting, setConnecting] = useState<string | undefined>();
  const openingDragRef = useRef<OpeningDrag | undefined>(undefined);
  const [openingDrag, setOpeningDragState] = useState<
    OpeningDrag | undefined
  >();
  const setOpeningDrag = useCallback((next: OpeningDrag | undefined) => {
    openingDragRef.current = next;
    setOpeningDragState(next);
  }, []);
  const wallDragRef = useRef<WallDrag | undefined>(undefined);
  const [wallDrag, setWallDragState] = useState<WallDrag | undefined>();
  const setWallDrag = useCallback((next: WallDrag | undefined) => {
    wallDragRef.current = next;
    setWallDragState(next);
  }, []);
  // The article whose whole slot type is selected (a second click on it), if any: the
  // slot type level counts only while that article is still the chosen one.
  const slotLevelFor = istate.selection.slotLevelFor;
  const setSlotLevelFor = useSelectionSetter(interaction, "slotLevelFor");
  const slotLevel = chosen !== undefined && slotLevelFor === chosen;
  // Articles added to the selection with Shift- or ⌘-click, beside the chosen one: an
  // article picked under Furniture then exchanges them all (see "Exchanging articles" in
  // the spec). Moving and deleting several together is not built yet.
  const alsoChosen = istate.selection.also;
  const setAlsoChosen = useCallback(
    (entities: readonly string[]) =>
      interaction.dispatch({ type: "also", entities }),
    [interaction],
  );
  const camera = useRef<Camera | undefined>(undefined);

  const model = session.editor.model;
  // A row chosen as one (a second click on a part that lines up along a wall, such as a
  // kitchen section): the row entity itself, and its parts left to right (see "The
  // second click chooses the row entity" in the spec).
  const rowParts = useMemo(
    () =>
      chosen === undefined || !model.entities.has(chosen)
        ? []
        : rowPartsInOrder(model, chosen),
    [model, chosen],
  );
  const runLevel = rowParts.length > 0;
  // The newest session, also between a move and the render it causes, so a held arrow
  // key, whose presses can come faster than renders, moves from where the last one left.
  const latest = useRef(session);
  latest.current = session;
  /** Makes `next` the session, at once for the next key press and for the next render. */
  const commit = useCallback(
    (next: typeof session) => {
      latest.current = next;
      interaction.dispatch({ type: "session", session: next });
    },
    [interaction],
  );
  // A held arrow key (see "Interaction layer" in the spec): what it moves, how far so
  // far, and that move worked out on the store's view. It is shown but not submitted
  // until the key is released, so the whole hold is one step.
  const hold = useRef<
    | {
        hold: Hold;
        /** What a refusal says. */
        refused: string;
        /** The status for the move worked out, by `total`, from `before`. */
        status: HeldStatus;
      }
    | undefined
  >(undefined);
  // The selection before the clicks of a double-click, which re-select the clicked part.
  const beforeClicks = useRef<string | undefined>(undefined);
  // The drag under way, kept in a ref for the pointer events and in state for drawing.
  const dragRef = useRef<Drag | undefined>(undefined);
  const [drag, setDragState] = useState<Drag | undefined>();
  const setDrag = useCallback((next: Drag | undefined) => {
    dragRef.current = next;
    setDragState(next);
  }, []);
  const types = session.catalog.types;
  // The palette's data is the interaction layer's, from the catalogs on offer only (see
  // "The palette reads only from the products SDK" in the spec): its parts, and what it
  // places on the floor.
  // Each item is shown as what this model places for it: the version it has installed,
  // or marked missing when it has none (see "The palette reads only from the products
  // SDK" in the spec).
  const palette = istate.palette;
  const resolved = useMemo(
    () => paletteSections(palette, model),
    [palette, model],
  );
  const attachable = useMemo(
    () => resolved.flatMap((s) => s.parts).filter((p) => !p.missing),
    [resolved],
  );
  const furniture = useMemo(
    () => resolved.flatMap((s) => [...s.sets, ...s.articles]),
    [resolved],
  );
  // What the palette calls each item it offers, as the model places it.
  const itemLabels = useMemo(
    () =>
      new Map(
        resolved.flatMap((s) =>
          [...s.parts, ...s.sets, ...s.articles].map(
            (i) => [i.id, i.label ?? i.id] as const,
          ),
        ),
      ),
    [resolved],
  );
  const itemLabel = (id: string) => itemLabels.get(id) ?? id;
  // The palette's sections, one for each catalog on offer (see "Palette sections").
  // The architecture catalog's doors go under Rooms, with the window, not in a section
  // of their own (see "Doors and windows" in the spec).
  const { sections, openings: openingItems } = useMemo(
    () => splitOpenings(resolved),
    [resolved],
  );
  // The sections closed, kept in the browser between visits.
  const [closed, setClosed] = useState(() => readClosed(browserStorage()));
  const toggleSection = useCallback((key: string, open: boolean) => {
    setClosed((before) => {
      if (before.has(key) !== open) return before;
      const next = toggled(before, key, open);
      writeClosed(browserStorage(), next);
      return next;
    });
  }, []);
  // The articles an article picked under Furniture exchanges: the chosen one and those
  // added to it, or its whole row. One its template holds, such as a bookcase's side
  // panel, is not exchanged on its own: picking an article then places it.
  const others = useMemo(
    () =>
      chosen === undefined
        ? []
        : alsoChosen.filter((id) => id !== chosen && model.entities.has(id)),
    [alsoChosen, chosen, model],
  );
  const multi = others.length > 0;
  const exchanging = useMemo(
    () =>
      chosen !== undefined &&
      !placing &&
      !selected &&
      model.entities.has(chosen) &&
      isArticle(model, rowParts[0] ?? chosen) &&
      heldBy(model, rowParts[0] ?? chosen) === undefined
        ? runLevel
          ? rowParts
          : [chosen, ...others]
        : undefined,
    [chosen, placing, selected, model, runLevel, rowParts, others],
  );
  const replacing = exchanging?.[0];
  const replacingSlot = replacing ? slotInfo(model, replacing) : undefined;
  const colourOf = useCallback(
    (type: TypeRef) =>
      COLOURS[types.findIndex((t) => t.id === type) % COLOURS.length] ??
      "#cccccc",
    [types],
  );
  const labelOf = useCallback(
    (type: TypeRef) => model.types.get(type)?.label ?? type,
    [model],
  );
  /** How people know an entity: its label (such as "Shelf 2"), or its id. */
  const nameOf = useCallback(
    (id: string, s: Session = latest.current) =>
      s.editor.model.entities.get(id)?.components.label ?? id,
    [],
  );

  // The store tells what changed: actions are shown at once and, on a shared model, wait
  // for the server (see "Pending actions are shown at once" in the spec). What waits is
  // listed in the steps panel.
  const [pending, setPending] = useState<readonly PendingItem[]>([]);
  // The store stopped for good, such as when the shared model was deleted on the server.
  const [deleted, setDeleted] = useState(false);
  /** What to show: the store's view, with a held key's move on top while it is held. */
  const show = useCallback(() => {
    const view = store.view();
    // While a key is held, its move is drawn on top, worked out again if others' actions
    // came in under it.
    const drawn = whileHeld(view, hold.current?.hold);
    if (hold.current && drawn.hold) hold.current.hold = drawn.hold;
    if (drawn.session !== latest.current) commit(drawn.session);
    setPending(store.pending());
    setChosen((c) =>
      c !== undefined && !view.editor.model.entities.has(c) ? undefined : c,
    );
  }, [store, commit, setChosen]);
  useEffect(
    () =>
      store.subscribe({
        changed: show,
        dropped: (label, violations) =>
          setStatus(refusal(`Took back ${label}`, violations)),
        lost: () =>
          setStatus({
            tone: "error",
            text: "Lost track of the shared model; reload the page.",
          }),
        closed: (why) => {
          setDeleted(true);
          setStatus({
            tone: "error",
            text: `${why}; nothing more is sent. Open the local demo or another model.`,
          });
        },
      }),
    [store, show],
  );
  /**
   * Submits the held key's move, if a key is held, as one step: on release, or before
   * anything else is done. The move shown is kept if nothing changed under it.
   */
  const finishHold = useCallback(() => {
    const held = hold.current;
    if (!held) return;
    hold.current = undefined;
    const before = store.view().editor.model;
    const result = release(store, held.hold);
    if (!result.ok) {
      show();
      setStatus(refusal(held.refused, result.violations));
      return;
    }
    setStatus(held.status(result, held.hold.total, before));
  }, [store, show]);
  // Releasing the arrow key submits the held move; so does the window losing focus, as
  // the key's release is then never seen.
  useEffect(() => {
    const up = (e: KeyboardEvent) => {
      if (e.key.startsWith("Arrow")) finishHold();
    };
    window.addEventListener("keyup", up);
    window.addEventListener("blur", finishHold);
    return () => {
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", finishHold);
    };
  }, [finishHold]);
  /**
   * One press of an arrow key that moves something by `by` with `move`: added to the
   * hold under way if it is `key` repeating, else the first press of a new hold, which
   * submits any other first. Drawn at once; submitted when the key is released.
   */
  const holdKey = useCallback(
    (
      key: string,
      repeat: boolean,
      move: Move,
      by: Vec3,
      refused: string,
      status: HeldStatus,
    ) => {
      const held =
        repeat && hold.current?.hold.key === key
          ? hold.current.hold
          : undefined;
      if (!held) finishHold();
      const view = store.view();
      const pressed = press(view, held, key, move, by);
      if (!pressed.ok) {
        setStatus(refusal(refused, pressed.violations));
        return;
      }
      hold.current = { hold: pressed.hold, refused, status };
      show();
      setHighlight(undefined);
      const { total, preview } = pressed.hold;
      setStatus(status(preview.result, total, view.editor.model));
    },
    [store, show, finishHold],
  );
  /**
   * Carries out a user action through the store, local or shared alike: the intent is
   * worked out on what the store shows now, even where a preview worked it out before,
   * and shown at once. On a shared model, if the server later refuses it, it is taken
   * back and the status says why. `report` says what happened; a refusal is reported
   * with `refused`.
   */
  const act = useCallback(
    async (
      intent: Intent,
      refused: string,
      report: (
        result: Extract<ReturnType<Intent>, { ok: true }>,
        redone: boolean,
      ) => void,
    ) => {
      finishHold();
      const result = store.submit(intent);
      if (!result.ok) setStatus(refusal(refused, result.violations));
      else report(result, false);
    },
    [store, finishHold],
  );

  // What each drag shows and drops: where it is, or, while that is refused, the last
  // place that was not (see "A drag stays at its last valid place" in the spec).
  const dragShown = drag && lastValid(drag);
  const wallDragShown = wallDrag && lastValid(wallDrag);
  const openingDragShown = openingDrag && lastValid(openingDrag);
  // While dragging, the moving parts drawn faded where they are.
  const faded = useMemo(
    () =>
      dragShown && !isZero(dragShown.offset)
        ? dragShown.slot
          ? new Set(dragShown.slot.facings.keys())
          : subtree(dragShown.base.editor.model, dragShown.entity)
        : new Set<string>(),
    [dragShown],
  );
  // Placing a template: what the core makes of putting it where the pointer is.
  const placement: ActionResult | undefined = useMemo(
    () =>
      placing && (floorAt || aim)
        ? placeOnFloorAt(session, placing, floorAt, placingYaw, aim)
        : undefined,
    [session, placing, floorAt, placingYaw, aim],
  );
  // Something dragged from the palette onto the scene (see "Dragging from the palette"
  // in the spec): the gesture and its preview are the interaction layer's, and are
  // drawn as a template picked to place is, so it lands where clicking would put it.
  const paletteDrag = istate.drag;
  // Where it last fitted while the newest place is refused (see "A drag stays at its
  // last valid place" in the spec).
  const dragPreview = paletteDrag && shownPreview(paletteDrag);
  const placingShown = paletteDrag ? paletteDrag.item : placing;
  const placementShown = paletteDrag
    ? dragPreview && inWords(dragPreview.result)
    : placement;
  const floorShown = paletteDrag ? dragPreview?.ask.at : floorAt;
  const yawShown = paletteDrag ? (paletteDrag.ask.yaw ?? 0) : placingYaw;
  // Click to add (see "Click to add" in the spec): the item clicked in the palette is
  // shown at once where it most likely goes, drawn as added, and the next few places as
  // ghosts to move it to; it is kept on whatever is done next (see "A domain chooses the
  // first place"). The state is the interaction layer's. Hovering a ghost shows the model
  // as it would be, so a row opening at a seam is seen opened.
  const adding = istate.adding;
  const [offerHovered, setOfferHovered] = useState<number | undefined>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new offer starts unhovered.
  useEffect(() => setOfferHovered(undefined), [adding]);
  const offered = useMemo(
    () =>
      adding
        ? ghostsOf(adding).map(({ option: o, index }) => {
            const created = new Set(o.preview.steps.at(-1)?.created ?? []);
            created.add(o.entity);
            return {
              key: `${o.entity}@${o.pose.position.join(",")}`,
              index,
              label: o.label,
              parts: parts(o.preview.editor.model).filter((p) =>
                created.has(p.id),
              ),
              model: o.preview.editor.model,
              created,
            };
          })
        : [],
    [adding],
  );
  const offerShown =
    offerHovered === undefined ? undefined : offered[offerHovered];
  // The model with the item where it is shown as added, drawn as it would be.
  const addedShown = adding && shownOf(adding)?.preview.editor.model;
  // While a section in a row is dragged, the model as the core would leave it, so the
  // row closes up behind it, or makes room for it, live; the dragged parts are drawn only
  // as ghosts where they would go, not where they were.
  const runDrag =
    dragShown?.result?.ok === true &&
    !isZero(dragShown.offset) &&
    (isRunPart(dragShown.base.editor.model, dragShown.entity) ||
      isModelReference(dragShown.base.editor.model, dragShown.entity))
      ? dragShown.result.session.editor.model
      : undefined;
  // Placing a section that lines up in rows: the model as the core would leave it, so a
  // row opens for it live, the section itself drawn only as a ghost where it lands.
  // A door or window being placed shows the same way: its hole cut, the door a ghost.
  const runPlacement =
    placementShown?.ok === true &&
    placingShown !== undefined &&
    (rowOf(model, placingShown) !== undefined ||
      opensAWall(model, placingShown))
      ? placementShown
      : undefined;
  // While a wall is dragged, the model as it would be, so rooms and what is mated to the
  // wall move live.
  const shownModel =
    wallDragShown?.result?.ok === true
      ? wallDragShown.result.session.editor.model
      : openingDragShown?.result?.ok === true
        ? openingDragShown.result.session.editor.model
        : (runDrag ??
          runPlacement?.session.editor.model ??
          offerShown?.model ??
          addedShown ??
          model);
  // Models placed by reference: each version is read from the server once. The newest
  // version of each referenced model is noted when read, and read again on Update.
  const [loaded, setLoaded] = useState<ReadonlyMap<string, Model>>(new Map());
  const [newest, setNewest] = useState<ReadonlyMap<string, number>>(new Map());
  const asked = useRef(new Set<string>());
  const readReferenced = useCallback(async (name: string) => {
    const entries = await fetchLog({
      model: name,
      actor: tabActor(),
      application: "web",
      modules: domainModules,
    });
    if (entries === undefined) throw new MissingModel(name);
    setNewest((was) => new Map(was).set(name, entries.at(-1)?.action ?? 0));
    return entries;
  }, []);
  useEffect(() => {
    for (const id of shownModel.entities.keys()) {
      const r = modelReferenceOf(shownModel, id);
      if (!r) continue;
      const key = `${r.model}@${r.version}`;
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      readReferenced(r.model).then(
        (entries) => {
          const inner = follow(
            "web",
            entries.filter((e) => e.action <= r.version),
            domainModules,
          ).model;
          setLoaded((was) => new Map(was).set(key, inner));
        },
        (error: Error) =>
          setStatus({
            tone: "error",
            text: `Can't show ${r.model}, placed by reference: ${error.message}`,
          }),
      );
    }
  }, [shownModel, readReferenced]);
  const referenced = useCallback(
    (r: ModelReference) => loaded.get(`${r.model}@${r.version}`),
    [loaded],
  );
  const drawn = useMemo(() => {
    const all = [
      ...parts(shownModel),
      ...referencedParts(shownModel, referenced),
    ];
    const ghosted = runDrag
      ? faded
      : new Set<string>(
          runPlacement?.step.created ?? offerShown?.created ?? [],
        );
    return all.filter((p) => !ghosted.has(p.id));
  }, [shownModel, runDrag, runPlacement, faded, referenced, offerShown]);
  const roomsDrawn = useMemo(() => rooms(shownModel), [shownModel]);
  // The chosen part or assembly with everything that moves with it, drawn outlined.
  const outlined = useMemo(
    () =>
      chosen && model.entities.has(chosen)
        ? slotLevel
          ? new Set(slotInfo(model, chosen)?.members ?? [chosen])
          : new Set(
              [chosen, ...others].flatMap((id) => [...subtree(model, id)]),
            )
        : new Set<string>(),
    [model, chosen, slotLevel, others],
  );
  // F and the fit button frame the selection while there is one in the scene.
  const fitsSelection = outlined.size > 0 && !selected && !placing;
  /** Frames the camera on the selection, or on everything, keeping its angle. */
  const outlinedRef = useRef(outlined);
  outlinedRef.current = outlined;
  const frameOn = useCallback((what: "selection" | "all") => {
    const only = what === "selection" ? outlinedRef.current : undefined;
    setFrame((f) => ({
      seq: f.seq + 1,
      keep: true,
      ...(only && only.size > 0 ? { only } : {}),
    }));
  }, []);
  const spotsByType = useMemo(
    () => new Map(attachable.map((t) => [t.id, spots(model, t.id)] as const)),
    [model, attachable],
  );
  const shown = selected ? (spotsByType.get(selected) ?? []) : [];
  // Spots where the part would also complete something, found by asking the core.
  const snug = useMemo(
    () => (selected ? snugSpots(session, selected, shown) : new Set<string>()),
    [session, selected, shown],
  );
  // Everything in the model, the bookcase and the furniture.
  const bom = useMemo(() => billOfMaterials(model), [model]);
  // The actions in the log, one line each, and what undo and redo would act on.
  const actions = useMemo(() => {
    const out: {
      action: number;
      label: string;
      actor: string;
      sending: boolean;
    }[] = [];
    // Entries past what the store has kept, up to its view, are the user's pending
    // actions; a held key's move past them is not sent yet.
    const confirmed = store.followed().editor.log.length;
    const viewed = store.view().editor.log.length;
    for (const e of session.editor.log) {
      if (out.at(-1)?.action !== e.action)
        out.push({
          action: e.action,
          label: e.label,
          actor: e.actor,
          sending: e.seq > confirmed && e.seq <= viewed,
        });
    }
    return out;
  }, [session, store]);
  const history = session.editor.history;
  const gaps = useMemo(() => gapsIn(model), [model]);
  const advice = useMemo(() => adviceIn(model), [model]);
  const warnings = useMemo(() => storeyWarnings(model), [model]);

  // Hovering a spot asks the core what attaching there would do. Nothing is committed.
  const preview: AttachResult | undefined = useMemo(
    () =>
      selected && hovered ? attach(session, selected, hovered.ref) : undefined,
    [session, selected, hovered],
  );
  const ghosts = useMemo(() => {
    if (dragShown) {
      // Where the drag would take them: what the core accepted last.
      const drag = dragShown;
      if (isZero(drag.offset)) return [];
      const slot = drag.slot;
      if (slot) {
        return [...slot.facings].flatMap(([id, facing]) =>
          shifted(
            drawn.filter((p) => p.id === id),
            scaled(facing, slot.along),
          ),
        );
      }
      if (drag.result?.ok) {
        // Where the move puts them, whatever moves them: on the holes, on a wall, in the
        // gap a row opens; never simply where the pointer is.
        const after = drag.result.session.editor.model;
        return [...parts(after), ...referencedParts(after, referenced)].filter(
          (p) => faded.has(p.id),
        );
      }
      return shifted(
        drawn.filter((p) => faded.has(p.id)),
        drag.offset,
      );
    }
    if (placementShown) {
      // The group where it would go, red if the core refuses it there.
      if (placementShown.ok) {
        const created = new Set(placementShown.step.created);
        return parts(placementShown.session.editor.model).filter((p) =>
          created.has(p.id),
        );
      }
      return placingShown && floorShown
        ? onEmptyFloor(placingShown, floorShown, yawShown)
        : [];
    }
    if (!preview?.ok) return [];
    // The part and the supporting parts it brings.
    const created = new Set(preview.step.created);
    return parts(preview.session.editor.model).filter((p) => created.has(p.id));
  }, [
    preview,
    dragShown,
    drawn,
    faded,
    placementShown,
    placingShown,
    floorShown,
    yawShown,
    referenced,
  ]);

  // While a spot is hovered, the status says what the core would make of it.
  const hoverStatus: Status | undefined =
    selected && preview
      ? preview.ok
        ? {
            tone: "info",
            text: `${labelOf(selected)} snaps here with ${preview.mates} connection${preview.mates === 1 ? "" : "s"}${bringing(preview.step.created.length - 1)}.`,
          }
        : {
            tone: "error",
            text: `Won't fit: ${preview.violations[0]?.message ?? ""}`,
          }
      : undefined;
  const dragStatus: Status | undefined =
    drag?.result === undefined
      ? undefined
      : drag.result.ok && drag.slot
        ? {
            tone: "info",
            text: `Drop to ${drag.slot.along > 0 ? "push" : "pull"} all ${drag.slot.facings.size} ${pushedBy(drag.slot.along)}. Esc cancels.`,
          }
        : drag.result.ok
          ? {
              tone: "info",
              text: `Drop to move ${nameOf(drag.entity)} ${isModelReference(drag.base.editor.model, drag.entity) ? movedTo(drag.base.editor.model, drag.result.session.editor.model, drag.entity) : distanceMoved(drag.axis, movedBy(drag.base.editor.model, drag.result.session.editor.model, drag.entity))}${whereTo(drag.result.step.label, nameOf(drag.entity))}. Esc cancels.`,
            }
          : blockedDrag(drag.result.violations);
  const paletteDragStatus: Status | undefined = paletteDrag
    ? placementShown === undefined || paletteDrag.ray === undefined
      ? {
          tone: "info",
          text: `${itemLabel(paletteDrag.item)}: drag it onto the scene and let go where it goes; let go over the palette, or press Esc, to put it back.`,
        }
      : paletteDrag.preview?.result.ok === false && placementShown.ok
        ? {
            tone: "error",
            text: `Won't fit there: ${(paletteDrag.preview.result.violations[0]?.message ?? "").replace(/\.$/, "")}. Let go to place the ${itemLabel(paletteDrag.item).toLowerCase()} where it is shown; Esc cancels.`,
          }
        : placementShown.ok
          ? {
              tone: "info",
              text: `Let go to place the ${itemLabel(paletteDrag.item).toLowerCase()} here. Esc cancels.`,
            }
          : refusal("Won't fit here", placementShown.violations)
    : undefined;
  const placeStatus: Status | undefined =
    placing && placement
      ? placement.ok
        ? {
            tone: "info",
            text: `Click to place the ${(furniture.find((t) => t.id === placing)?.label ?? placing).toLowerCase()} here.`,
          }
        : refusal("Won't fit here", placement.violations)
      : undefined;
  const wallStatus: Status | undefined = wallDrag
    ? wallDrag.result?.ok === false
      ? blockedDrag(wallDrag.result.violations)
      : {
          tone: "info",
          text: wallMoveSummary(shownModel, wallDrag.wall, wallDrag.along),
        }
    : undefined;
  // While drawing, how long the wall to the pointer would be.
  const drawStatus: Status | undefined = (() => {
    const last = drawing?.points[drawing.points.length - 1];
    if (!last || !sketchStep) return undefined;
    const x = sketchStep.end[0] - last[0];
    const z = sketchStep.end[1] - last[1];
    const closes = sketchStep.closes;
    return {
      tone: "info",
      text: closes
        ? "Click to close the room here, on its first corner."
        : `This wall would be ${metres(Math.hypot(x, z))} long. Click to add it; hold Option or Shift for any angle; Enter or Esc stops with the room open.`,
    };
  })();
  const openingStatus: Status | undefined = openingDrag?.result
    ? openingDrag.result.ok
      ? {
          tone: "info",
          text:
            openingDrag.to?.along === undefined
              ? `Drop to put the windows ${metres(openingDrag.to?.sill ?? 0)} above the floor. Esc cancels.`
              : `Drop to put ${nameOf(openingDrag.opening)} ${metres(openingDrag.to.along)} along ${openingDrag.to.wall === undefined ? "its wall" : `wall ${nameOf(openingDrag.to.wall)}`}${openingDrag.to.sill === undefined ? "" : `, ${metres(openingDrag.to.sill)} above the floor${windowGroupOf(model, model.entities.get(openingDrag.opening)?.components.parent ?? "") ? ", out of its room's group" : ""}`}. Esc cancels.`,
        }
      : blockedDrag(openingDrag.result.violations)
    : undefined;
  const shownStatus =
    openingStatus ??
    wallStatus ??
    dragStatus ??
    drawStatus ??
    paletteDragStatus ??
    placeStatus ??
    hoverStatus ??
    status;

  /** Says where `id`, just placed, went and how to move it on. */
  const reportPlaced = useCallback(
    (
      id: string,
      result: Extract<ActionResult, { ok: true }>,
      redone: boolean,
    ) => {
      const isSet = furniture.find((f) => f.id === id)?.kind === "set";
      setHighlight(undefined);
      const made = result.session.editor.model;
      if (openingOf(made, result.step.entity)) {
        setStatus({
          tone: "ok",
          text: `Added: ${openingSummary(made, result.step.entity) ?? result.step.label} Click it to select it and drag it along the wall${isDoor(made, result.step.entity) ? "" : ", or up and down with the other windows of its room"}.${redone ? REDONE : ""}`,
        });
        return;
      }
      setStatus({
        tone: "ok",
        text: topOf(result.session.editor.model, result.step.entity)
          ? `${result.step.label}, which it moves and turns with. Drag it, or use the arrow keys, to move it across the top or onto another; Option/Alt + ←/→ turns it on the top.${redone ? REDONE : ""}`
          : hostOf(result.session.editor.model, result.step.entity)
            ? `${result.step.label}, over ${nameIn(result.session.editor.model, hostOf(result.session.editor.model, result.step.entity)?.host)}, which it follows wherever it goes. Drag it, or use ↑/↓, to raise or lower it; ${offHost(result.session.editor.model, result.step.entity)}.${redone ? REDONE : ""}`
            : isFreeRun(result.session.editor.model, result.step.entity)
              ? `${result.step.label}, on the floor${runOf(result.session.editor.model, result.step.entity).length > 1 ? `, in a row of ${runOf(result.session.editor.model, result.step.entity).length}` : ""}. Drag it to move it; click it twice to select its whole row, which turns with Option/Alt + ←/→.${redone ? REDONE : ""}`
              : isRunPart(result.session.editor.model, result.step.entity)
                ? `${result.step.label}, against the wall${runOf(result.session.editor.model, result.step.entity).length > 1 ? `, in a row of ${runOf(result.session.editor.model, result.step.entity).length}` : ""}${heldOn(
                    result.session.editor.model,
                    result.step.entity,
                  )
                    .map(
                      (h) =>
                        `, with ${nameIn(result.session.editor.model, h)} over it`,
                    )
                    .join(
                      "",
                    )}. ${dragAxis(result.session.editor.model, result.step.entity)?.along === "wall" ? "Drag it on the wall to move it along and up or down; ↑/↓ raise or lower its row" : "Drag it along the wall to move it"}; click it twice to select its whole row.${redone ? REDONE : ""}`
                : isSet
                  ? `${result.step.label}, with ${result.step.created.length - 1} parts (${result.step.commands.length} commands). ${howToMove(result.session.editor.model, result.step.created)}${redone ? REDONE : ""}`
                  : `${result.step.label}. Drag it to move it; dropped near a set with a place for it, it joins that set.${redone ? REDONE : ""}`,
      });
    },
    [furniture],
  );

  // Click to add under way: the item kept where it is shown, as one step, as whatever is
  // done next does (the owner, 23 Dec 2026). Nothing happens with none under way.
  const keepOffered = useCallback(() => {
    const state = interaction.state.adding;
    if (!state) return;
    const intent = keepIntent(state);
    interaction.dispatch({ type: "stop-offering" });
    if (!intent) {
      setStatus({
        tone: "info",
        text: "Nothing added: nowhere left to add it.",
      });
      return;
    }
    void act(intent, "Won't fit there", (result, redone) =>
      reportPlaced(state.item, result, redone),
    );
  }, [interaction, act, reportPlaced]);

  // A palette item clicked: the places it could go, the selection's first. The first is
  // shown at once as added, the next few drawn as ghosts to move it to; with one, it is
  // kept at once; none says so. One shown before is kept first.
  const offer = useCallback(
    (item: string, label: string) => {
      keepOffered();
      setPlacing(undefined);
      setFloorAt(undefined);
      setSelected(undefined);
      setHovered(undefined);
      interaction.dispatch({ type: "offer", item });
      const options = interaction.state.adding?.options ?? [];
      if (options.length === 0) {
        interaction.dispatch({ type: "stop-offering" });
        setStatus({ tone: "error", text: `${label}: nowhere to add it here.` });
        return;
      }
      if (options.length === 1) {
        keepOffered();
        return;
      }
      shownPlace.current = options[0];
      const others = options.length - 1;
      const shown = Math.min(others, MAX_GHOSTS);
      setStatus({
        tone: "info",
        text: `${options[0]?.label ?? label}. ${others} other place${others === 1 ? "" : "s"} it could go${others > shown ? `, the best ${shown} shown` : ""}: click a ghost to move it there. Esc or anything else keeps it; Undo takes it away.`,
      });
    },
    [interaction, keepOffered],
  );
  // A ghost clicked: the item shown there instead, still not kept.
  const pickOffered = useCallback(
    (ghost: number) => {
      const index = offered[ghost]?.index;
      if (index === undefined) return;
      shownPlace.current = interaction.state.adding?.options[index];
      interaction.dispatch({ type: "show-offered", index });
      const option = interaction.state.adding?.options[index];
      if (option)
        setStatus({
          tone: "info",
          text: `${option.label}. Click another ghost to move it; Esc or anything else keeps it; Undo takes it away.`,
        });
    },
    [interaction, offered],
  );
  // Worked out again when others change the model (see "The web view" under "Click to
  // add" in the spec): where the item shown moves, or has nowhere left to go, the status
  // says so rather than leaving it to be seen.
  const shownPlace = useRef<PlaceOption | undefined>(undefined);
  useEffect(() => {
    if (!adding) {
      shownPlace.current = undefined;
      return;
    }
    const now = shownOf(adding);
    const before = shownPlace.current;
    shownPlace.current = now;
    if (!now) {
      interaction.dispatch({ type: "stop-offering" });
      setStatus({
        tone: "info",
        text: "Others changed the model: nowhere is left to add it, so nothing was added.",
      });
    } else if (before && !samePlace(before, now))
      setStatus({
        tone: "info",
        text: `Others changed the model, so it is shown elsewhere: ${now.label}. Click a ghost to move it; Esc or anything else keeps it; Undo takes it away.`,
      });
  }, [adding, interaction]);
  // A press outside the scene while one is shown, such as on a panel's button or a link
  // to another model, keeps it first, as any other action does; Undo takes it away
  // instead. The scene sees to its own clicks.
  useEffect(() => {
    if (!adding) return;
    const onPress = (e: PointerEvent) => {
      const at = e.target;
      if (at instanceof Element && at.closest("canvas, [data-undo]")) return;
      keepOffered();
    };
    document.addEventListener("pointerdown", onPress, true);
    return () => document.removeEventListener("pointerdown", onPress, true);
  }, [adding, keepOffered]);
  // Undo while one is shown: taken away, as nothing was kept.
  const dropOffered = useCallback(() => {
    if (!interaction.state.adding) return false;
    interaction.dispatch({ type: "stop-offering" });
    setStatus({ tone: "info", text: "Nothing added." });
    return true;
  }, [interaction]);

  const placeSet = useCallback(
    (point: Vec3 | undefined, _free?: boolean, ray?: Ray) => {
      if (!placing) return;
      const set = placing;
      void act(
        (s) => placeOnFloorAt(s, set, point, placingYaw, ray),
        "Won't fit here",
        (result, redone) => {
          setPlacing(undefined);
          setFloorAt(undefined);
          reportPlaced(set, result, redone);
        },
      );
    },
    [placing, placingYaw, act, reportPlaced],
  );

  // A drag from the palette dropped onto the scene: committed as one step, worked out
  // again on the newest session as clicking does, where it last fitted; dropped where it
  // has fitted nowhere yet, it changes nothing and says why.
  useEffect(() => {
    const sub = interaction.drops$.subscribe((d) => {
      const said = inWords(d.result);
      if (!said.ok) {
        setStatus(refusal("Won't fit here", said.violations));
        return;
      }
      void act(
        (s) => placeAsked(s, d.item, d.ask),
        "Won't fit here",
        (result, redone) => reportPlaced(d.item, result, redone),
      );
    });
    return () => sub.unsubscribe();
  }, [interaction, act, reportPlaced]);
  // The pointer or finger that drags from the palette: only its events aim and end it.
  const dragPointer = useRef<number | undefined>(undefined);
  // The scene aims the drag and lets it go; the layer decides what that does.
  const aiming = useMemo(
    () => ({
      pointer: () => dragPointer.current,
      onAim: (ray: Ray | undefined) =>
        interaction.dispatch(ray ? { type: "aim", ray } : { type: "aim" }),
      onDrop: () => {
        if (interaction.state.drag?.ray === undefined)
          setStatus({ tone: "info", text: "Put back; nothing placed." });
        interaction.dispatch({ type: "drop" });
      },
      onCancel: () => {
        interaction.dispatch({ type: "cancel" });
        setStatus({ tone: "info", text: "Drag cancelled; nothing placed." });
      },
    }),
    [interaction],
  );
  /**
   * A press on a palette item that may become a drag onto the scene: with a mouse or a
   * pen once it moves past `PRESS_SLOP`, so a click still picks it; on touch only once it
   * moves sideways, out of the palette, so moving along the palette scrolls it (decided
   * with the owner 18 Dec 2026). Every item the palette offers is dragged the same way.
   */
  const pressItem =
    (id: string) => (e: React.PointerEvent<HTMLButtonElement>) => {
      // A disabled item, such as one not in this model, is not dragged, as it is not picked.
      if (
        e.button !== 0 ||
        exchanging !== undefined ||
        e.currentTarget.disabled
      )
        return;
      const [x0, y0] = [e.clientX, e.clientY];
      const pointer = e.pointerId;
      const touch = e.pointerType === "touch";
      const stop = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      const onMove = (m: PointerEvent) => {
        if (m.pointerId !== pointer) return;
        const [dx, dy] = [m.clientX - x0, m.clientY - y0];
        if (Math.hypot(dx, dy) <= PRESS_SLOP) return;
        stop();
        // Along the palette, a touch scrolls it.
        if (touch && Math.abs(dx) <= Math.abs(dy)) return;
        setPlacing(undefined);
        setSelected(undefined);
        setHovered(undefined);
        setFloorAt(undefined);
        dragPointer.current = pointer;
        keepOffered();
        interaction.dispatch({
          type: "drag",
          item: id,
          ask: { yaw: 0, step: DRAG_FLOOR_STEP, snap: true },
        });
        const mine = interaction.state.drag;
        // The scene lets the drag go once it is drawn; let go sooner, before it could, the
        // drag is cancelled rather than left for the next press to drop.
        const swallow = (c: MouseEvent) => c.stopPropagation();
        const end = (u: PointerEvent) => {
          if (u.pointerId !== pointer) return;
          window.removeEventListener("pointerup", end);
          window.removeEventListener("pointercancel", end);
          // Let go over the item it began on, the click that follows picks nothing.
          if (u.type === "pointerup")
            window.addEventListener("click", swallow, true);
          setTimeout(() => {
            window.removeEventListener("click", swallow, true);
            if (interaction.state.drag === mine && mine !== undefined)
              aiming.onCancel();
          }, 0);
        };
        window.addEventListener("pointerup", end);
        window.addEventListener("pointercancel", end);
      };
      const onUp = (u: PointerEvent) => {
        if (u.pointerId === pointer) stop();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    };

  const pick = useCallback(
    (spot: Spot) => {
      if (!selected) return;
      const type = selected;
      void act(
        (s) => attach(s, type, spot.ref),
        "Rejected by the core",
        (result, redone) => {
          setHovered(undefined);
          setHighlight(result.step.entity);
          const mates = "mates" in result ? result.mates : 0;
          setStatus({
            tone: "ok",
            text: `Attached ${nameOf(result.step.entity, result.session)} with ${mates} connection${mates === 1 ? "" : "s"}${bringing(result.step.created.length - 1)} (${result.step.commands.length} commands).${redone ? REDONE : ""}`,
          });
        },
      );
    },
    [selected, act, nameOf],
  );

  /**
   * Undo or redo through the store: the last action on the model, whoever did it, or the
   * last one taken back. Shown at once where the store can, else once the server confirms
   * it, and not retried if others wrote first.
   */
  const travelHistory = useCallback(
    async (which: "undo" | "redo") => {
      finishHold();
      const before = store.view();
      const label = before.editor.history[which];
      if (label === undefined) return;
      store.travel(which);
      const next = store.view();
      if (next === before) {
        // Queued behind what is pending, and shown once the server confirms it.
        setStatus({
          tone: "info",
          text: `${which === "undo" ? "Undoing" : "Redoing"}: ${label}…`,
        });
        return;
      }
      setHovered(undefined);
      setHighlight(undefined);
      setStatus({
        tone: "info",
        text: `${which === "undo" ? "Undid" : "Redid"}: ${label}.`,
      });
    },
    [store, finishHold],
  );
  const undoLast = useCallback(() => {
    if (dropOffered()) return;
    void travelHistory("undo");
  }, [travelHistory, dropOffered]);
  // Redo while one is shown keeps it first, as any other action does.
  const redoLast = useCallback(() => {
    keepOffered();
    void travelHistory("redo");
  }, [travelHistory, keepOffered]);

  const choose = useCallback(
    (entity: string | undefined) => {
      setChosen(entity);
      setAlsoChosen([]);
      setSlotLevelFor(undefined);
      finishHold();
      if (entity === undefined) return;
      const e = model.entities.get(entity);
      const type = e?.components.instanceOf;
      const windows = windowGroupSummary(model, entity);
      if (windows !== undefined) {
        const n = windowsIn(model, entity).length;
        setStatus({
          tone: "info",
          text: `Selected ${windows} Drag them, or use the arrow keys, to move them all: ←/→ slide each along its wall, ↑/↓ up or down, ${FLOOR_STEP * 100} cm a press, Shift ${FINE_STEP * 100} cm. Click one again to select just it. Backspace deletes ${n === 1 ? "it" : `all ${n}`}; Esc lets go.`,
        });
        return;
      }
      const reference = modelReferenceOf(model, entity);
      if (reference !== undefined) {
        setStatus({
          tone: "info",
          text: `Selected ${e?.components.label ?? entity}, version ${reference.version} of ${reference.model} placed by reference. ${dragAxis(model, entity) ? `Drag it along its wall, or use ←/→: ${FLOOR_STEP * 100} cm a press, Shift ${FINE_STEP * 100} cm. ` : ""}Backspace deletes it; Esc lets go.`,
        });
        return;
      }
      const opening = openingSummary(model, entity);
      if (opening !== undefined) {
        const grouped = windowGroupOf(model, e?.components.parent ?? "");
        setStatus({
          tone: "info",
          text: `Selected ${opening} ${type ? "Drag it along the wall, or use ←/→" : grouped ? "Drag it along the wall, or use ←/→; moved up or down (drag or ↑/↓) it leaves its room's group" : "Drag it along the wall and up or down, or use the arrow keys"}: ${FLOOR_STEP * 100} cm a press, Shift ${FINE_STEP * 100} cm. Backspace deletes it; Esc lets go.`,
        });
        return;
      }
      const host = hostOf(model, entity)?.host;
      if (host !== undefined) {
        setStatus({
          tone: "info",
          text: `${nameIn(model, entity)} hangs over ${nameIn(model, host)} and follows it. Drag it, or use ↑/↓, to raise or lower it; ${offHost(model, entity)}.`,
        });
        return;
      }
      if (isRunPart(model, entity)) {
        const row = runOf(model, entity);
        const name = e?.components.label ?? entity;
        const how =
          row.length === 1
            ? isFreeRun(model, entity)
              ? "Drag it anywhere on the floor, or turn it with Option/Alt + ←/→; dropped near the end of a row, it joins that row."
              : "Drag it along its wall, or use the arrow keys; dropped near the end of a row, it joins that row."
            : `Drag it along its row of ${row.length} to change its place in it, or further away to take it out; the row closes up behind it. Click again to select the whole row.`;
        setStatus({
          tone: "info",
          text: `Selected ${name}. ${how} Delete removes it. ${EXCHANGE_HINT} Esc lets go.`,
        });
        return;
      }
      if (e?.components.members !== undefined) {
        setStatus({
          tone: "info",
          text: `Selected ${e.components.label ?? entity} and all its parts. Drag it along the floor, or use the arrow keys: ${FLOOR_STEP * 100} cm a press, Shift ${FINE_STEP * 100} cm; Option/Alt + ←/→ turns it 90°, with Shift 15°.${deleteNotOffered(model, [entity]) ? "" : " Backspace deletes it with all its parts."} Click one of its parts to go a level down; ${levelUp(model, entity) === undefined ? "Esc lets go." : "Esc goes up a level."}`,
        });
        return;
      }
      if (onlyExchanged(model, e?.components.instanceOf ?? "")) {
        setStatus({
          tone: "info",
          text: `Selected ${e?.components.label ?? entity}. It stays where it is needed. ${EXCHANGE_HINT} Esc lets go.`,
        });
        return;
      }
      if (movesOnFloor(model, entity)) {
        setStatus({
          tone: "info",
          text: `Selected ${e?.components.label ?? entity}. Drag it along the floor, or use the arrow keys; dropped too far from its group it stands on its own, and near a group with a place for it, it joins that group. Option/Alt + ←/→ turns it 90°, with Shift 15°. ${EXCHANGE_HINT} ${levelUp(model, entity) === undefined ? "Esc lets go." : "Esc goes up to its group."}`,
        });
        return;
      }
      const pitch = rowPitch(model, entity);
      const moves =
        pitch === undefined
          ? ""
          : ` Drag it, or press ↑/↓, to move it along the hole rows (${Math.round(pitch * 1000)} mm each).`;
      setStatus({
        tone: "info",
        text: `Selected ${e?.components.label ?? entity}${type ? ` (${labelOf(type)})` : ""}.${moves} ${heldBy(model, entity) === undefined ? "Backspace deletes it" : "It moves and is deleted only with its unit"}; ${levelUp(model, entity) === undefined ? "Esc lets go." : "Esc goes up to its unit."}`,
      });
    },
    [model, labelOf, setChosen, setAlsoChosen, setSlotLevelFor, finishHold],
  );

  // Double-click: the assembly the part belongs to, or the next one up if that is already
  // chosen, so nested assemblies (frames in a wardrobe) can be reached.
  // The clicks of a double-click have already selected the part, so it steps up from the
  // selection before them.
  const chooseAssembly = useCallback(
    (entity: string) => {
      const before = beforeClicks.current;
      const from =
        before !== undefined &&
        model.entities.has(before) &&
        subtree(model, before).has(entity)
          ? before
          : entity;
      const assembly =
        assemblyOf(model, from) ?? (from !== entity ? from : undefined);
      if (assembly !== undefined) choose(assembly);
    },
    [model, choose],
  );

  // Selects a level a click or Esc reached: a slot group as all the articles it holds,
  // the one clicked among them leading; anything else itself.
  const selectLevel = useCallback(
    (level: string | undefined, clicked?: string) => {
      const members =
        level !== undefined && isSlotGroup(model, level)
          ? (model.entities.get(level)?.components.members ?? [])
          : undefined;
      if (!members) {
        choose(level);
        return;
      }
      const lead =
        clicked !== undefined && members.includes(clicked)
          ? clicked
          : members[0];
      if (lead === undefined) {
        choose(undefined);
        return;
      }
      choose(lead);
      setSlotLevelFor(lead);
      const info = slotInfo(model, lead);
      setStatus({
        tone: "info",
        text: `Selected all ${members.length} articles of the slot type ${info?.slotType ?? ""} in ${nameOf(info?.group ?? level ?? "")}. Drag them or press ↑/↓ to push them in or pull them back, ${FLOOR_STEP * 100} cm a press, Shift ${FINE_STEP * 100} cm; Option/Alt + ←/→ turns each 90°, with Shift 15°; Delete removes them all. Pick an article under Furniture to exchange them all; click one to select just it; Esc goes up to the set.`,
      });
    },
    [model, choose, nameOf, setSlotLevelFor],
  );

  // A first click remembers what was selected, for a double-click that may follow.
  // Clicking an article in a template group again steps up a level: to all the articles
  // of its slot type, then to the whole group (see "Replacing articles" in the spec).
  // Moves the selection into a model of its own on the server and places that model
  // here by reference (see "Placing a model by reference" in the spec).
  const makeModelOfSelection = useCallback(
    async (name: string) => {
      if (!remote || chosen === undefined) return;
      const selection = runLevel ? rowParts : [chosen, ...others];
      if (!MODEL_NAME.test(name)) {
        setStatus({
          tone: "error",
          text: `${name} is not a model name: use lower-case letters, digits and dashes.`,
        });
        return;
      }
      const scene = startDemoSession({ seed: [], actor: remote.actor });
      const group = ulid();
      const copied = copyOn(scene.editor.fork(), model, selection, group, name);
      if (!copied.ok) {
        setStatus(
          refusal("Can't make a model of the selection", copied.violations),
        );
        return;
      }
      const made = scene.editor.fork();
      const done = made.dispatchAction({
        label: `Made from ${remote.model}`,
        commands: copied.commands,
      });
      if (!done.ok) {
        setStatus(
          refusal("Can't make a model of the selection", done.violations),
        );
        return;
      }
      setStatus({ tone: "info", text: `Saving ${name}…` });
      const saved = await models.save(name, made.log, {
        actor: remote.actor,
        application: "web",
      });
      if (!saved.ok) {
        setStatus({
          tone: "error",
          text:
            saved.reason === "stopped"
              ? `Saving ${name} stopped: ${saved.violations[0]?.message ?? "no reason given"}`
              : saved.reason === "taken"
                ? `${saved.message}; choose another name.`
                : `${saved.message}.`,
        });
        return;
      }
      // The whole model is placed, so what is added to it later shows here too.
      const reference: ModelReference = {
        model: name,
        version: saved.actions,
        connectors: offeredConnectors(made.model),
      };
      void act(
        (s) => replaceWithReference(s, selection, name, reference),
        `Made ${name}, but can't place it here`,
        (result, redone) => {
          choose(result.step.entity);
          setStatus({
            tone: "ok",
            text: `Made ${name} of ${selection.length} part${selection.length === 1 ? "" : "s"} and placed it here by reference. ${openGaps(result.session.editor.model, result.step.entity)}${redone ? REDONE : ""}`,
          });
        },
      );
    },
    [remote, chosen, runLevel, model, others, act, choose, rowParts],
  );

  // A selected reference: what the newest version of its model is, read again.
  useEffect(() => {
    const r =
      chosen === undefined ? undefined : modelReferenceOf(model, chosen);
    if (r) readReferenced(r.model).catch(() => {});
  }, [chosen, model, readReferenced]);

  const clickPart = useCallback(
    (entity: string | undefined, clicks = 1, adding = false) => {
      if (clicks > 1) return;
      beforeClicks.current = chosen;
      // What is selected now, as a level: a slot group stands for its selected articles.
      const current =
        chosen === undefined || !model.entities.has(chosen)
          ? undefined
          : slotLevel
            ? (model.entities.get(chosen)?.components.parent ?? chosen)
            : chosen;
      // Shift- or ⌘-click adds what a plain click would select there, at the depth of
      // the selection, or takes it out; only articles are selected together so far.
      // With a row selected, Shift- or ⌘-click adds another row, or takes it out: then
      // the parts of the rows are selected together.
      if (adding && entity !== undefined && runLevel && chosen !== undefined) {
        const now = [...rowParts, ...others];
        const add = isRunPart(model, entity) ? runOf(model, entity) : [entity];
        const next = add.every((id) => now.includes(id))
          ? now.filter((id) => !add.includes(id))
          : [...now, ...add.filter((id) => !now.includes(id))];
        const [first, ...rest] = next;
        if (first === undefined) {
          choose(undefined);
          return;
        }
        setChosen(first);
        setAlsoChosen(rest);
        finishHold();
        setStatus({
          tone: "info",
          text: `Selected ${next.length} parts. Shift- or ⌘-click adds or takes out one; Esc lets go.`,
        });
        return;
      }
      if (adding && entity !== undefined && current !== undefined) {
        const add = addSelects(model, current, entity);
        if (slotLevel || !isArticle(model, current) || !isArticle(model, add)) {
          setStatus({
            tone: "info",
            text: "Only articles are selected together so far: drill down to an article first, then Shift- or ⌘-click another.",
          });
          return;
        }
        const now = [current, ...others];
        const next = now.includes(add)
          ? now.filter((id) => id !== add)
          : [...now, add];
        const [first, ...rest] = next;
        if (first === undefined) {
          choose(undefined);
          setStatus({ tone: "info", text: "Nothing selected." });
          return;
        }
        if (rest.length === 0) {
          choose(first);
          return;
        }
        setChosen(first);
        setAlsoChosen(rest);
        finishHold();
        setStatus({
          tone: "info",
          text: `Selected ${next.length} articles. Pick an article under Furniture to exchange them all; only those every one of them can become are offered. Shift- or ⌘-click adds or takes out one; Esc lets go.`,
        });
        return;
      }
      // A part in a row: a second click chooses its row, the row entity itself, a third
      // the part clicked again (see "The second click chooses the row entity").
      if (
        entity !== undefined &&
        chosen !== undefined &&
        model.entities.has(chosen)
      ) {
        const row = entity === chosen ? rowToChoose(model, chosen) : undefined;
        if (row !== undefined) {
          choose(row);
          finishHold();
          setStatus({
            tone: "info",
            text: `Selected the row of ${rowPartsInOrder(model, row).length} with ${nameOf(chosen)}. Drag it, or use the arrow keys, ${FLOOR_STEP * 100} cm a press, Shift ${FINE_STEP * 100} cm; dropped near the end of another row, the two join. Delete removes the whole row; click again to select just this part; Esc lets go.`,
          });
          return;
        }
        if (runLevel && rowParts.includes(entity)) {
          choose(entity);
          return;
        }
      }
      // The outermost group first, then a level down each click (see "Select a group
      // first, then drill down" in the spec).
      selectLevel(
        entity === undefined ? undefined : clickSelects(model, current, entity),
        entity,
      );
    },
    [
      chosen,
      choose,
      selectLevel,
      model,
      slotLevel,
      runLevel,
      rowParts,
      nameOf,
      others,
      setChosen,
      setAlsoChosen,
      finishHold,
    ],
  );

  // The status line told for the picked plane, so it can be told again when the model
  // changes the plane, unless something else has been said since.
  const planeTold = useRef<string | undefined>(undefined);
  const planeText = useCallback(
    (plane: string) =>
      `${planeSummary(model, plane) ?? plane} ${
        planeOf(model, plane)?.role === "wall"
          ? `Drag it or press ↑/↓ to move it in or out, ${FLOOR_STEP * 100} cm a press, Shift ${FINE_STEP * 100} cm; Delete removes it. `
          : ""
      }Esc lets go.`,
    [model],
  );
  const pickPlane = useCallback(
    (plane: string) => {
      choose(undefined);
      setChosenPlane(plane);
      const text = planeText(plane);
      planeTold.current = text;
      setStatus({ tone: "info", text });
    },
    [choose, planeText, setChosenPlane],
  );
  // The picked plane lets go when a part is chosen, a part or set is picked to place, or
  // the plane is gone from the model; while it stays, its status line follows the model.
  // The plane picked last: the interaction layer lets go of a plane the model no longer
  // has, and the status line still says so.
  const lastPlane = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (chosenPlane === undefined) {
      const was = lastPlane.current;
      lastPlane.current = undefined;
      if (was !== undefined && planeRole(model, was) === undefined) {
        const told = planeTold.current;
        planeTold.current = undefined;
        const text = `${was} is no longer in the model.`;
        setStatus((s) => (s.text === told ? { tone: "info", text } : s));
      }
      return;
    }
    lastPlane.current = chosenPlane;
    const gone = planeRole(model, chosenPlane) === undefined;
    if (
      gone ||
      chosen !== undefined ||
      selected !== undefined ||
      placing !== undefined
    ) {
      setChosenPlane(undefined);
      const told = planeTold.current;
      planeTold.current = undefined;
      if (gone) {
        const text = `${chosenPlane} is no longer in the model.`;
        setStatus((s) => (s.text === told ? { tone: "info", text } : s));
      }
      return;
    }
    const text = planeText(chosenPlane);
    const before = planeTold.current;
    if (text === before) return;
    planeTold.current = text;
    setStatus((s) => (s.text === before ? { tone: "info", text } : s));
  }, [
    chosenPlane,
    chosen,
    selected,
    placing,
    model,
    planeText,
    setChosenPlane,
  ]);
  const selectPart = useCallback(
    (entity: string | undefined, clicks?: number, adding?: boolean) => {
      if (connecting !== undefined) {
        const first = connecting;
        if (entity === undefined) {
          setConnecting(undefined);
          setStatus({
            tone: "info",
            text: "Stopped connecting; nothing changed.",
          });
          return;
        }
        if (
          !isDoor(model, entity) ||
          roomOfDoor(model, entity) === roomOfDoor(model, first)
        ) {
          setStatus({
            tone: "info",
            text: `Pick a door in another room to connect with ${nameIn(model, first)}, or Esc to stop.`,
          });
          return;
        }
        setConnecting(undefined);
        void act(
          (s) => connectDoors(s, { doors: [first, entity] }),
          "Not connected",
          (result, redone) => {
            setChosen(first);
            // The room that moved: the second door's, unless that one shared a door
            // already, when the first door's room moved to it instead.
            const after = result.session.editor.model;
            const match = matchOfDoor(after, entity);
            const movedDoor =
              (match === undefined
                ? undefined
                : doorMatchOf(after, match)?.doors[1]) ?? entity;
            const moving = roomOfDoor(after, movedDoor) ?? movedDoor;
            setStatus({
              tone: "ok",
              text: `Connected ${nameIn(model, first)} and ${nameIn(model, entity)} as one door: ${nameIn(model, moving)} moved to face it, and both rooms are in ${nameIn(after, after.entities.get(moving)?.components.parent ?? "")}. Connected rooms stay in place; move their walls to fix what is not right.${redone ? REDONE : ""}`,
            });
          },
        );
        return;
      }
      setChosenPlane(undefined);
      clickPart(entity, clicks, adding);
    },
    [clickPart, connecting, model, act, setChosenPlane, setChosen],
  );
  // An entity picked in the inspector: selected in the scene where the scene can select
  // it, a wall or floor as a picked plane; one drawn nowhere stays marked in the inspector.
  const pickInspected = useCallback(
    (id: string) => {
      if (planeRole(model, id) !== undefined) {
        pickPlane(id);
        return;
      }
      const drawn =
        parts(model).some((p) => p.id === id) ||
        openingOf(model, id) !== undefined ||
        windowGroupOf(model, id) !== undefined ||
        isTemplateGroup(model, id);
      if (drawn) {
        setChosenPlane(undefined);
        choose(id);
        return;
      }
      setStatus({
        tone: "info",
        text: `${nameIn(model, id)} is not drawn in the scene, so nothing there is selected.`,
      });
    },
    [model, pickPlane, choose, setChosenPlane],
  );
  // Placing, drawing or picking a part to attach stops connecting.
  useEffect(() => {
    if (placing || drawing || selected) setConnecting(undefined);
  }, [placing, drawing, selected]);
  const startConnecting = useCallback(() => {
    if (chosen === undefined) return;
    // Whatever was being placed, attached or drawn is put down first, or connecting
    // would stop as soon as it began.
    setPlacing(undefined);
    setFloorAt(undefined);
    setSelected(undefined);
    setDrawing(undefined);
    setSketchAt(undefined);
    setConnecting(chosen);
    setStatus({
      tone: "info",
      text: `Now click a door in another room: that room moves so its door faces ${nameIn(model, chosen)}, and the two become one door. If that room is connected already, this one moves to it instead. Esc stops.`,
    });
  }, [chosen, model]);
  const separateChosen = useCallback(() => {
    if (chosen === undefined) return;
    const door = chosen;
    void act(
      (s) => separateDoors(s, door),
      "Not taken apart",
      (_result, redone) =>
        setStatus({
          tone: "ok",
          text: `Took ${nameIn(model, door)} apart from its other side: each room keeps its own door, where it stands, and the rooms can move again.${redone ? REDONE : ""}`,
        }),
    );
  }, [chosen, model, act]);

  // Drawing a room: the first click on the floor makes its space there, each further
  // click ends a wall, and a click on the first corner closes it.
  const startDrawing = useCallback(() => {
    setPlacing(undefined);
    setFloorAt(undefined);
    setSelected(undefined);
    setHovered(undefined);
    choose(undefined);
    setChosenPlane(undefined);
    setDrawing({ origin: [0, 0, 0], points: [], walls: [] });
    setStatus({
      tone: "info",
      text: "Click on the floor where the room's first corner is. Walls face to the left of the way you draw, so draw counter-clockwise, seen from above, to face them inwards.",
    });
  }, [choose, setChosenPlane]);
  const stopDrawing = useCallback(() => {
    const d = drawing;
    setDrawing(undefined);
    setSketchAt(undefined);
    if (!d?.space) {
      setStatus({ tone: "info", text: "Stopped drawing; nothing added." });
      return;
    }
    setStatus({
      tone: "info",
      text:
        d.walls.length === 0
          ? `Room ${d.space} has a floor and no walls yet; ⌘Z / Ctrl+Z removes it.`
          : `Room ${d.space} left open with ${d.walls.length} wall${d.walls.length === 1 ? "" : "s"}; it runs on without end where nothing closes it.`,
    });
  }, [drawing]);
  const drawAt = useCallback(
    (point: Vec3, free?: boolean) => {
      const d = drawing;
      if (!d) return;
      const m = latest.current.editor.model;
      if (d.space === undefined) {
        const id = nextRoomId(m);
        void act(
          (s) => addSpace(s, { id, at: point }),
          "Room not started",
          () => {
            setDrawing({
              space: id,
              origin: point,
              points: [[0, 0]],
              walls: [],
            });
            setStatus({
              tone: "info",
              text: `Room ${id} started. Click where its first wall ends.`,
            });
          },
        );
        return;
      }
      const space = d.space;
      const step = drawStep(
        d.points,
        [point[0] - d.origin[0], point[2] - d.origin[2]],
        free ?? freeAngle,
      );
      const p = step.end;
      const first = d.points[0] as FloorPoint;
      const last = d.points[d.points.length - 1] as FloorPoint;
      const prev = d.points[d.points.length - 2];
      const closing = step.closes;
      const to = p;
      const lastWall = d.walls[d.walls.length - 1];
      const firstWall = d.walls[0];
      if (step.joinsLast && lastWall !== undefined && firstWall !== undefined) {
        // The last wall already runs at the first corner: join it to the first wall there.
        const corner = cornerOf(last, first, d.points[1] as FloorPoint);
        if (!corner) {
          setStatus({
            tone: "error",
            text: "That runs straight on from the wall it meets; click where the room turns.",
          });
          return;
        }
        void act(
          (s) =>
            joinPlanes(s, { space, planes: [lastWall, firstWall], corner }),
          "Room not closed",
          () => {
            setDrawing(undefined);
            setSketchAt(undefined);
            setStatus({
              tone: "ok",
              text: `Room ${space} closed with ${d.walls.length} walls.`,
            });
          },
        );
        return;
      }
      const facing = drawnFacing(last, to);
      if (!facing) {
        setStatus({
          tone: "error",
          text: "Too short: click at least 1 cm from the last corner.",
        });
        return;
      }
      const corner = prev ? cornerOf(prev, last, to) : undefined;
      const closingCorner = closing
        ? cornerOf(last, first, d.points[1] as FloorPoint)
        : undefined;
      if ((prev && !corner) || (closing && !closingCorner)) {
        setStatus({
          tone: "error",
          text: "That runs straight on from the wall it meets; click where the room turns.",
        });
        return;
      }
      const id = nextWallId(m, space);
      const meets = lastWall;
      void act(
        (s) =>
          addWall(s, {
            space,
            id,
            through: last,
            facing,
            ...(meets !== undefined && corner ? { meets, corner } : {}),
            ...(closing && firstWall !== undefined && closingCorner
              ? { closes: firstWall, closingCorner }
              : {}),
          }),
        "Wall not added",
        () => {
          if (closing) {
            setDrawing(undefined);
            setSketchAt(undefined);
            setStatus({
              tone: "ok",
              text: `Room ${space} closed with ${d.walls.length + 1} walls.`,
            });
            return;
          }
          setDrawing({
            ...d,
            points: [...d.points, p],
            walls: [...d.walls, id],
          });
          setStatus({
            tone: "ok",
            text: `Wall ${id} added. Click where the next ends, or on the first corner to close the room; Enter or Esc stops with it open.`,
          });
        },
      );
    },
    [drawing, act, freeAngle],
  );
  // Picking a part or a set to place stops drawing.
  useEffect(() => {
    if (placing || selected) {
      setDrawing(undefined);
      setSketchAt(undefined);
    }
  }, [placing, selected]);
  const sketch = useMemo(() => {
    if (!drawing) return undefined;
    const [ox, oy, oz] = drawing.origin;
    const corners = drawing.points.map((p): Vec3 => [ox + p[0], oy, oz + p[1]]);
    // Before the first corner, the pointer; then where the click would end the wall.
    const to = sketchStep?.world ?? (drawing.space ? undefined : sketchAt);
    const all = to ? [...corners, to] : corners;
    return all.length > 0 ? all : undefined;
  }, [drawing, sketchAt, sketchStep]);

  // A picked wall moves along the way it faces: dragged, or with ↑/↓.
  const chosenWall =
    chosenPlane !== undefined && planeOf(model, chosenPlane)?.role === "wall"
      ? chosenPlane
      : undefined;
  const moveChosenWall = useCallback(
    (key: string, fine: boolean, repeat: boolean) => {
      if (!chosenWall) return;
      const wall = chosenWall;
      const by = (key === "ArrowUp" ? 1 : -1) * (fine ? FINE_STEP : FLOOR_STEP);
      holdKey(
        `wall:${wall}:${key}:${fine}`,
        repeat,
        (s, total) => pushWall(s, wall, total[0]),
        [by, 0, 0],
        "Not moved",
        (result, total) => ({
          tone: "ok",
          text: wallMoveSummary(result.session.editor.model, wall, total[0]),
        }),
      );
    },
    [chosenWall, holdKey],
  );
  const deleteChosenPlane = useCallback(() => {
    if (!chosenPlane) return;
    if (!chosenWall) {
      setStatus({
        tone: "info",
        text: "Only walls are deleted here; a floor goes with its room.",
      });
      return;
    }
    const wall = chosenWall;
    void act(
      (s) => remove(s, wall),
      "Not deleted",
      () => {
        setChosenPlane(undefined);
        setStatus({
          tone: "ok",
          text: `Wall ${wall} deleted, with its corners.`,
        });
      },
    );
  }, [chosenPlane, chosenWall, act, setChosenPlane]);
  const wallDragStart = useCallback(
    (part: string) => {
      const base = latest.current;
      const facing = wallFacing(base.editor.model, part);
      if (!facing) return;
      setWallDrag({ wall: part, facing, base, along: 0, result: undefined });
    },
    [setWallDrag],
  );
  const wallDragMove = useCallback(
    (raw: Vec3) => {
      const d = wallDragRef.current;
      if (!d) return;
      const next = wallDragAt(d, raw);
      if (next !== d) setWallDrag(stepFlush(d, next, wallDragAt));
    },
    [setWallDrag],
  );
  const wallDragDrop = useCallback(() => {
    const d = wallDragRef.current && lastValid(wallDragRef.current);
    setWallDrag(undefined);
    if (!d?.result) return;
    if (!d.result.ok) {
      setStatus(refusal("Not moved", d.result.violations));
      return;
    }
    const { wall, along } = d;
    void act(
      (s) => pushWall(s, wall, along),
      "Not moved",
      (result) =>
        setStatus({
          tone: "ok",
          text: wallMoveSummary(result.session.editor.model, wall, along),
        }),
    );
  }, [setWallDrag, act]);

  // A chosen door or window moves on its wall: dragged, or with the arrow keys.
  const chosenOpening =
    chosen !== undefined && !selected && !placing && openingOf(model, chosen)
      ? chosen
      : undefined;
  // A chosen window group moves up and down, all its windows with it.
  const chosenWindowGroup =
    chosen !== undefined &&
    !selected &&
    !placing &&
    windowGroupOf(model, chosen)
      ? chosen
      : undefined;
  const chosenOpeningFacing = useMemo(() => {
    const plane =
      chosenOpening === undefined
        ? undefined
        : openingOf(model, chosenOpening)?.plane;
    return plane === undefined ? undefined : wallFacing(model, plane);
  }, [model, chosenOpening]);
  const openingDragStart = useCallback(
    (part: string, from: Vec3) => {
      setOpeningDrag(
        startOpeningDrag(latest.current, chosenWindowGroup ?? part, part, from),
      );
    },
    [setOpeningDrag, chosenWindowGroup],
  );
  const openingDragMove = useCallback(
    (raw: Vec3, ray: Ray) => {
      const d = openingDragRef.current;
      if (!d) return;
      const next = dragOpening(d, raw, ray);
      if (next !== d) setOpeningDrag(next);
    },
    [setOpeningDrag],
  );
  const openingDragDrop = useCallback(() => {
    const d = openingDragRef.current && lastValid(openingDragRef.current);
    setOpeningDrag(undefined);
    if (!d?.result || !d.to) return;
    if (!d.result.ok) {
      setStatus(refusal("Not moved", d.result.violations));
      return;
    }
    const { opening, to } = d;
    void act(
      (s) => moveOpeningTo(s, opening, to),
      "Not moved",
      (result) => {
        // A window that left its group stays selected on its own.
        setStatus({
          tone: "ok",
          text: `Moved: ${movedSummary(result.session.editor.model, opening)}`,
        });
      },
    );
  }, [setOpeningDrag, act]);
  const nudgeOpening = useCallback(
    (key: string, fine: boolean, repeat: boolean) => {
      const step = fine ? FINE_STEP : FLOOR_STEP;
      const sideways = key === "ArrowLeft" || key === "ArrowRight";
      const moved =
        (id: string): HeldStatus =>
        (result) => ({
          tone: "ok",
          text: `Moved: ${movedSummary(result.session.editor.model, id)}`,
        });
      if (chosenWindowGroup) {
        const group = chosenWindowGroup;
        const sign = key === "ArrowUp" || key === "ArrowRight" ? 1 : -1;
        // ←/→ slide every window along its own wall, ↑/↓ the group up or down, from
        // where the store has it.
        holdKey(
          `group:${group}:${key}:${fine}`,
          repeat,
          (s, total) => {
            if (sideways)
              return moveOpening(s, { opening: group, by: total[0] });
            const value = windowGroupOf(s.editor.model, group);
            return value
              ? moveOpening(s, {
                  opening: group,
                  sill: sillAfter(value.sill, total[1]),
                })
              : gone(group);
          },
          sideways ? [sign * step, 0, 0] : [0, sign * step, 0],
          "Not moved",
          moved(group),
        );
        return;
      }
      if (!chosenOpening) return;
      const opening = chosenOpening;
      // As anything on a wall's junction or surface: ←/→, and ↑/↓ for a door, along the
      // floor the way the view faces, landing on the nearest wall, so round a corner as
      // a kitchen section goes; ↑/↓ raise and lower a window.
      const raise = !sideways && !isDoor(model, opening);
      const d = floorDirection(camera.current, key);
      const by: Vec3 = raise
        ? [0, key === "ArrowUp" ? step : -step, 0]
        : [d[0] * step, 0, d[2] * step];
      holdKey(
        `opening:${opening}:${key}:${fine}`,
        repeat,
        (s, total) => {
          if (!raise) return shift(s, opening, total);
          const value = openingOf(s.editor.model, opening);
          return value
            ? moveOpeningTo(s, opening, {
                along: value.along,
                sill: sillAfter(value.sill, total[1]),
              })
            : gone(opening);
        },
        by,
        "Not moved",
        moved(opening),
      );
    },
    [chosenOpening, chosenWindowGroup, model, holdKey],
  );

  // Arrow keys move the chosen part one hole row up or down, or the chosen assembly along
  // the floor, through the authoring move: pins follow, or nothing changes.
  const moveChosen = useCallback(
    (key: string, fine: boolean, repeat: boolean) => {
      if (!chosen) return;
      const current = latest.current;
      const model = current.editor.model;
      // What is selected moves: a set's table alone, once drilled down to it.
      const target = chosen;
      let by: Vec3;
      // The arrow keys move what dragging moves, the same way (see "Principles for
      // structuring the code": one action per intent, whatever the gesture).
      const axis0 = dragAxis(model, target);
      if (
        axis0?.along === "wall" &&
        (key === "ArrowUp" || key === "ArrowDown")
      ) {
        // On a wall, ↑/↓ raise and lower the row; ←/→ move along the wall.
        const step = fine ? FINE_STEP : FLOOR_STEP;
        by = [0, key === "ArrowUp" ? step : -step, 0];
      } else if (axis0?.along === "floor" || movesOnFloor(model, target)) {
        const step = fine ? FINE_STEP : FLOOR_STEP;
        const d = floorDirection(camera.current, key);
        by = [d[0] * step, 0, d[2] * step];
      } else {
        const pitch = rowPitch(model, chosen);
        if (pitch === undefined) {
          setStatus({
            tone: "info",
            text: `${nameOf(chosen)} is not moved with the arrow keys. Double-click it to select its unit, and move that.`,
          });
          return;
        }
        if (key !== "ArrowUp" && key !== "ArrowDown") {
          setStatus({
            tone: "info",
            text: `${nameOf(chosen)} moves up and down along the holes. Double-click it to select its unit, and move that.`,
          });
          return;
        }
        by = [0, key === "ArrowUp" ? pitch : -pitch, 0];
      }
      const axis = dragAxis(model, target);
      const entity = target;
      // A held key adds to one move from where the hold began, shown at once and
      // submitted as one step when the key is released; a new press starts a new step.
      holdKey(
        `move:${entity}:${key}:${fine}`,
        repeat,
        (s, total) => shift(s, entity, total),
        by,
        "Won't move",
        (result, total, before) =>
          movedStatus(entity, axis, total, result, before),
      );
    },
    [chosen, holdKey, nameOf],
  );

  // Option/Alt + ←/→ turns the chosen set or article (see "Turning furniture"), one step
  // a press, anticlockwise for ←; with Shift a fine 15°, otherwise 90°.
  const turnChosen = useCallback(
    (by: number) => {
      if (!chosen) return;
      // One turn for whatever is selected (see "The transform intent" in the spec): a
      // whole row turns about its middle, and a place that sets the facing, such as a
      // wall, refuses it; that is the model's to say.
      void act(
        (s) => rotate(s, chosen, by),
        "Won't turn",
        (result, redone) => {
          setHighlight(undefined);
          setStatus({
            tone: "ok",
            text: `${result.step.label} ${Math.round((Math.abs(by) * 180) / Math.PI)}° ${by > 0 ? "anticlockwise" : "clockwise"}.${redone ? REDONE : ""}`,
          });
        },
      );
    },
    [chosen, act],
  );

  // Dragging the chosen part or assembly: each new snapped offset is tried through the
  // authoring move from where the drag began; the drop commits the last one.
  // What a drag on the chosen part moves: itself, or the group it anchors.
  const chosenTarget = useMemo(
    () =>
      chosen &&
      !selected &&
      !placing &&
      !slotLevel &&
      !multi &&
      model.entities.has(chosen)
        ? chosen
        : undefined,
    [model, chosen, selected, placing, slotLevel, multi],
  );
  const chosenAxis = useMemo(
    () => (chosenTarget ? dragAxis(model, chosenTarget) : undefined),
    [model, chosenTarget],
  );
  const dragStart = useCallback(() => {
    if (!chosenTarget || !chosenAxis) return;
    finishHold();
    setDrag({
      entity: chosenTarget,
      axis: chosenAxis,
      base: latest.current,
      offset: [0, 0, 0],
      result: undefined,
    });
  }, [chosenTarget, chosenAxis, setDrag, finishHold]);
  const dragMove = useCallback(
    (raw: Vec3) => {
      const d = dragRef.current;
      if (!d) return;
      const next = dragAt(d, raw);
      if (next !== d) setDrag(stepFlush(d, next, dragAt));
    },
    [setDrag],
  );
  const dragDrop = useCallback(() => {
    const d = dragRef.current && lastValid(dragRef.current);
    if (!d) return;
    setDrag(undefined);
    if (!d.result) return;
    if (!d.result.ok) {
      setStatus({
        tone: "error",
        text: `Not moved: ${d.result.violations[0]?.message ?? ""}`,
      });
      return;
    }
    // Worked out again on what the store shows now, not taken from the preview.
    void act(
      (s) => shift(s, d.entity, d.offset, false, true),
      "Not moved",
      (result, redone) => {
        setHighlight(undefined);
        const status = movedStatus(
          d.entity,
          d.axis,
          d.offset,
          result,
          d.base.editor.model,
        );
        setStatus(redone ? { ...status, text: status.text + REDONE } : status);
      },
    );
  }, [setDrag, act]);
  // Dragging a whole slot type: the pointer's offset along the facing of the article
  // pressed pushes every article in or pulls it back by that much along its own facing.
  const slotChosen = useMemo(
    () =>
      slotLevel && chosen !== undefined && !selected && !placing
        ? slotInfo(model, chosen)
        : undefined,
    [slotLevel, chosen, selected, placing, model],
  );

  // The arrow keys, Option/Alt + ←/→ and Delete on a whole slot type: each press one step
  // for all its articles (see "Moving a whole slot type" in the spec).
  const slotAction = useCallback(
    (what: "push" | "turn" | "delete", by = 0, key = "", repeat = false) => {
      if (!slotChosen) return;
      const { group, slotType } = slotChosen;
      if (what === "push") {
        // Pushed with a held arrow key: one step, on release.
        holdKey(
          `slot:${group}:${slotType}:${key}:${by}`,
          repeat,
          (s, total) => pushSlotType(s, group, slotType, total[0]),
          [by, 0, 0],
          "Won't move",
          (result, total) => ({
            tone: "ok",
            text: `${result.step.label}, ${pushedBy(total[0])}.`,
          }),
        );
        return;
      }
      void act(
        (s) =>
          what === "turn"
            ? turnSlotType(s, group, slotType, by)
            : deleteSlotType(s, group, slotType),
        what === "turn" ? "Won't turn" : "Won't delete",
        (result, redone) => {
          setHighlight(undefined);
          const how =
            what === "turn"
              ? ` ${Math.round((Math.abs(by) * 180) / Math.PI)}° ${by > 0 ? "anticlockwise" : "clockwise"}`
              : "; their slots stand empty";
          if (what === "delete") {
            setChosen(undefined);
          }
          setStatus({
            tone: "ok",
            text: `${result.step.label}${how}.${redone ? REDONE : ""}`,
          });
        },
      );
    },
    [slotChosen, act, setChosen, holdKey],
  );
  const slotDragStart = useCallback(
    (part: string) => {
      if (!slotChosen) return;
      const base = latest.current;
      const m = base.editor.model;
      const facings = new Map<string, Vec3>();
      for (const id of slotChosen.members) {
        const facing = facingOf(m, id);
        if (facing) facings.set(id, facing);
      }
      const pressed =
        facings.get(part) ?? facings.get(slotChosen.members[0] ?? "");
      if (!pressed) return;
      finishHold();
      setDrag({
        entity: slotChosen.group,
        axis: { along: "floor", step: 0.01 },
        base,
        offset: [0, 0, 0],
        result: undefined,
        slot: {
          group: slotChosen.group,
          slotType: slotChosen.slotType,
          facings,
          pressed,
          along: 0,
        },
      });
    },
    [slotChosen, setDrag, finishHold],
  );
  const slotDragMove = useCallback(
    (raw: Vec3) => {
      const d = dragRef.current;
      if (!d?.slot) return;
      const next = slotDragAt(d, raw);
      if (next !== d) setDrag(stepFlush(d, next, slotDragAt));
    },
    [setDrag],
  );
  const slotDragDrop = useCallback(() => {
    const d = dragRef.current && lastValid(dragRef.current);
    if (!d?.slot) return;
    setDrag(undefined);
    if (!d.result) return;
    if (!d.result.ok) {
      setStatus({
        tone: "error",
        text: `Not moved: ${d.result.violations[0]?.message ?? ""}`,
      });
      return;
    }
    const { group, slotType, along } = d.slot;
    void act(
      (s) => pushSlotType(s, group, slotType, along),
      "Not moved",
      (result, redone) => {
        setHighlight(undefined);
        setStatus({
          tone: "ok",
          text: `${result.step.label}, ${pushedBy(along)}.${redone ? REDONE : ""}`,
        });
      },
    );
  }, [setDrag, act]);

  const dragProps = useMemo(
    () =>
      chosenWindowGroup
        ? {
            // On the wall of the window pressed: along it, every window of the group
            // slides along its own wall; up or down, the group goes with it.
            along: "wall" as const,
            facing: (part: string) => {
              const plane = openingOf(model, part)?.plane;
              return plane === undefined ? undefined : wallFacing(model, plane);
            },
            onStart: openingDragStart,
            onMove: openingDragMove,
            onDrop: openingDragDrop,
          }
        : chosenOpening && chosenOpeningFacing
          ? {
              along: "wall" as const,
              facing: chosenOpeningFacing,
              onStart: openingDragStart,
              onMove: openingDragMove,
              onDrop: openingDragDrop,
            }
          : chosenWall && !drawing
            ? {
                along: "floor" as const,
                onStart: wallDragStart,
                onMove: wallDragMove,
                onDrop: wallDragDrop,
              }
            : slotChosen
              ? {
                  along: "floor" as const,
                  onStart: slotDragStart,
                  onMove: slotDragMove,
                  onDrop: slotDragDrop,
                }
              : chosenAxis
                ? {
                    along:
                      chosenAxis.along === "rows"
                        ? ("vertical" as const)
                        : chosenAxis.along === "wall"
                          ? ("wall" as const)
                          : ("floor" as const),
                    ...(chosenAxis.along === "wall"
                      ? { facing: chosenAxis.facing }
                      : {}),
                    onStart: dragStart,
                    onMove: dragMove,
                    onDrop: dragDrop,
                  }
                : undefined,
    [
      model,
      chosenOpening,
      chosenOpeningFacing,
      chosenWindowGroup,
      openingDragStart,
      openingDragMove,
      openingDragDrop,
      chosenWall,
      drawing,
      wallDragStart,
      wallDragMove,
      wallDragDrop,
      slotChosen,
      slotDragStart,
      slotDragMove,
      slotDragDrop,
      chosenAxis,
      dragStart,
      dragMove,
      dragDrop,
    ],
  );

  const deleteChosen = useCallback(() => {
    if (!chosen) return;
    // One delete for whatever is selected (see "Three intents" in the spec): what else
    // goes, a row closing up, a wall closing over a door, is the model's to say.
    const selection = [chosen, ...others];
    // A group placed from no template is not offered here, whichever of the selection it is.
    if (deleteNotOffered(model, selection)) {
      setStatus({
        tone: "info",
        text: "Deleting a whole unit is not offered here; select a part to delete it.",
      });
      return;
    }
    void act(
      (s) => remove(s, selection),
      "Not deleted",
      (result, redone) => {
        setChosen(undefined);
        setHighlight(undefined);
        setStatus({
          tone: "ok",
          text: `${result.step.label}.${redone ? REDONE : ""}`,
        });
      },
    );
  }, [chosen, model, act, others, setChosen]);

  // H hides the panels and brings them back, but not mid-drag: the view would resize under it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!togglesSceneOnly(e)) return;
      if (
        dragRef.current ||
        wallDragRef.current ||
        openingDragRef.current ||
        interaction.state.drag
      )
        return;
      e.preventDefault();
      setSceneOnly((on) => !on);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [interaction]);

  // The pointer cursor follows the app's idea of the hovered spot, so it resets on undo.
  useEffect(() => {
    document.body.style.cursor = hovered ? "pointer" : "";
  }, [hovered]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // While dragging from the palette, only Esc counts: it cancels the drag.
      if (interaction.state.drag) {
        e.preventDefault();
        if (e.key === "Escape") aiming.onCancel();
        return;
      }
      // Click to add under way: Esc or Enter keeps it where it is shown; Undo takes it
      // away (below); any other key keeps it and then does what it does.
      if (adding && (e.key === "Escape" || e.key === "Enter")) {
        e.preventDefault();
        keepOffered();
        return;
      }
      if (
        adding &&
        !(
          (e.metaKey || e.ctrlKey) &&
          !e.shiftKey &&
          e.key.toLowerCase() === "z"
        ) &&
        !["Shift", "Meta", "Control", "Alt"].includes(e.key)
      )
        keepOffered();
      if (connecting !== undefined && e.key === "Escape") {
        e.preventDefault();
        setConnecting(undefined);
        setStatus({
          tone: "info",
          text: "Stopped connecting; nothing changed.",
        });
        return;
      }
      // While dragging, only Esc counts: it cancels the drag.
      if (openingDragRef.current) {
        e.preventDefault();
        if (e.key === "Escape") {
          setOpeningDrag(undefined);
          setStatus({ tone: "info", text: "Drag cancelled; nothing moved." });
        }
        return;
      }
      if ((dragRef.current || wallDragRef.current) && e.key !== "Escape") {
        e.preventDefault();
        return;
      }
      if (e.key === "Escape" && wallDragRef.current) {
        setWallDrag(undefined);
        setStatus({ tone: "info", text: "Drag cancelled; the wall stays." });
        return;
      }
      if (drawing && (e.key === "Enter" || e.key === "Escape")) {
        e.preventDefault();
        stopDrawing();
        return;
      }
      if (chosenWall && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        moveChosenWall(e.key, e.shiftKey, e.repeat);
        return;
      }
      if (chosenPlane && (e.key === "Backspace" || e.key === "Delete")) {
        e.preventDefault();
        deleteChosenPlane();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redoLast();
        else undoLast();
      } else if (
        multi &&
        (e.key.startsWith("Arrow") ||
          e.key === "Backspace" ||
          e.key === "Delete")
      ) {
        e.preventDefault();
        setStatus({
          tone: "info",
          text: "Several articles are selected: pick an article under Furniture to exchange them all. To move or delete one, click it without Shift or ⌘.",
        });
      } else if (
        slotLevel &&
        (e.key.startsWith("Arrow") ||
          e.key === "Backspace" ||
          e.key === "Delete")
      ) {
        // A whole slot type is selected: every article moves, turns or goes at once.
        e.preventDefault();
        if (e.key === "Backspace" || e.key === "Delete") slotAction("delete");
        else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight"))
          slotAction(
            "turn",
            (e.key === "ArrowLeft" ? 1 : -1) *
              (e.shiftKey ? TURN_STEP : TURN_STEP_LARGE),
          );
        else if (e.key === "ArrowUp" || e.key === "ArrowDown")
          slotAction(
            "push",
            (e.key === "ArrowUp" ? 1 : -1) *
              (e.shiftKey ? FINE_STEP : FLOOR_STEP),
            e.key,
            e.repeat,
          );
        else
          setStatus({
            tone: "info",
            text: "All the articles of a slot type move along their own facing: ↑ pushes them in, ↓ pulls them back. Option/Alt + ←/→ turns each where it stands.",
          });
      } else if (
        e.key.startsWith("Arrow") &&
        (chosenOpening || chosenWindowGroup)
      ) {
        e.preventDefault();
        nudgeOpening(e.key, e.shiftKey, e.repeat);
      } else if (
        e.altKey &&
        (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
        (placing || (chosen && !selected))
      ) {
        e.preventDefault();
        const by =
          (e.key === "ArrowLeft" ? 1 : -1) *
          (e.shiftKey ? TURN_STEP : TURN_STEP_LARGE);
        if (placing) setPlacingYaw((y) => y + by);
        else turnChosen(by);
      } else if (e.key.startsWith("Arrow") && chosen && !selected && !placing) {
        e.preventDefault();
        moveChosen(e.key, e.shiftKey, e.repeat);
      } else if (
        (e.key === "f" || e.key === "F") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        frameOn(fitsSelection ? "selection" : "all");
      } else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        deleteChosen();
      } else if (e.key === "Escape" && dragRef.current) {
        setDrag(undefined);
        setStatus({ tone: "info", text: "Drag cancelled; nothing moved." });
      } else if (
        e.key === "Escape" &&
        chosen !== undefined &&
        model.entities.has(chosen) &&
        !runLevel &&
        others.length === 0 &&
        !placing &&
        levelUp(
          model,
          slotLevel
            ? (model.entities.get(chosen)?.components.parent ?? chosen)
            : chosen,
        ) !== undefined
      ) {
        // Up one level, as far as the outermost group; from there Esc lets go.
        selectLevel(
          levelUp(
            model,
            slotLevel
              ? (model.entities.get(chosen)?.components.parent ?? chosen)
              : chosen,
          ),
        );
      } else if (e.key === "Escape") {
        setPlacing(undefined);
        setFloorAt(undefined);
        setSelected(undefined);
        setHovered(undefined);
        setChosen(undefined);
        setChosenPlane(undefined);
        const role =
          chosenPlane !== undefined && !chosen && !selected && !placing
            ? planeRole(model, chosenPlane)
            : undefined;
        setStatus({
          tone: "info",
          text: role ? `Let go of the ${role}.` : "Part put down.",
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    interaction,
    aiming,
    undoLast,
    redoLast,
    deleteChosen,
    chosenOpening,
    chosenWindowGroup,
    nudgeOpening,
    setOpeningDrag,
    moveChosen,
    turnChosen,
    slotAction,
    frameOn,
    fitsSelection,
    chosen,
    selected,
    placing,
    setDrag,
    slotLevel,
    multi,
    drawing,
    stopDrawing,
    chosenWall,
    chosenPlane,
    moveChosenWall,
    deleteChosenPlane,
    setWallDrag,
    model,
    connecting,
    runLevel,
    others,
    selectLevel,
    setChosenPlane,
    setChosen,
    adding,
    keepOffered,
  ]);

  // The palette's buttons, one function per kind, so each domain's section lists its own.
  const partButton = (t: PartItem) => {
    const count = spotsByType.get(t.id)?.length ?? 0;
    return (
      <li key={t.id}>
        <button
          type="button"
          className={t.id === selected ? "part selected" : "part"}
          disabled={exchanging !== undefined || t.missing === true}
          onPointerDown={pressItem(t.id)}
          onClick={() => {
            const picking = t.id !== selected;
            setSelected(picking ? t.id : undefined);
            setPlacing(undefined);
            setFloorAt(undefined);
            setHovered(undefined);
            setChosen(undefined);
            setStatus({
              tone: "info",
              text: !picking
                ? "Part put down."
                : count === 0
                  ? `${t.label ?? t.id}: no open connector it fits right now.`
                  : `${t.label ?? t.id}: ${count} place${count === 1 ? "" : "s"} it fits light up. Hover to preview, click to attach.`,
            });
          }}
        >
          <span className="swatch" style={{ background: colourOf(t.id) }} />
          <span className="name">{t.label ?? t.id}</span>
          <span className="muted small">
            {t.missing
              ? NOT_IN_MODEL
              : count === 0
                ? "nowhere to attach"
                : `${count} place${count === 1 ? "" : "s"}`}
          </span>
        </button>
      </li>
    );
  };
  const setButton = (set: FurnitureItem) => (
    <li key={set.id}>
      <button
        type="button"
        className={set.id === placing ? "part selected" : "part"}
        disabled={exchanging !== undefined || set.missing === true}
        onPointerDown={pressItem(set.id)}
        onClick={() => offer(set.id, set.label)}
      >
        <span className="swatch" style={{ background: colourOf("table@2") }} />
        <span className="name">{set.label}</span>
        <span className="muted small">
          {set.missing ? NOT_IN_MODEL : "on the floor"}
        </span>
      </button>
    </li>
  );
  const articleButton = (item: FurnitureItem) => {
    // With articles selected, only what every one of them can become is enabled.
    const current =
      exchanging?.every(
        (id) => model.entities.get(id)?.components.instanceOf === item.id,
      ) ?? false;
    const fits =
      exchanging !== undefined &&
      canExchangeWith(model, exchanging, item.id, slotLevel);
    return (
      <li key={item.id}>
        <button
          type="button"
          className={item.id === placing ? "part selected" : "part"}
          disabled={
            item.missing === true || (exchanging !== undefined && !fits)
          }
          onPointerDown={pressItem(item.id)}
          onClick={() => {
            if (exchanging !== undefined) {
              const entities = exchanging;
              const all = slotLevel;
              const row = runLevel;
              void act(
                (s) => exchangeWith(s, entities, item.id, all),
                "Can't exchange it",
                (result, redone) => {
                  // The selection stays on what now stands in its place.
                  const made = [...result.step.created];
                  const kept = entities.filter((id) =>
                    result.session.editor.model.entities.has(id),
                  );
                  const [first, ...rest] = all ? made : [...made, ...kept];
                  choose(first);
                  if (all && first !== undefined) setSlotLevelFor(first);
                  else if (row && first !== undefined) {
                    const newRow = rowToChoose(
                      result.session.editor.model,
                      first,
                    );
                    if (newRow !== undefined) choose(newRow);
                  } else if (rest.length > 0) setAlsoChosen(rest);
                  setStatus({
                    tone: "ok",
                    text: `${result.step.label}.${redone ? REDONE : ""}`,
                  });
                },
              );
              return;
            }
            offer(item.id, item.label);
          }}
        >
          <span className="swatch" style={{ background: colourOf(item.id) }} />
          <span className="name">{item.label}</span>
          <span className="muted small">
            {item.missing
              ? NOT_IN_MODEL
              : exchanging === undefined
                ? onlyExchanged(model, item.id)
                  ? "select one to exchange it"
                  : standsOnTops(model, item.id)
                    ? "on a top"
                    : needsALine(model, item.id)
                      ? "on a wall"
                      : hangsOrStands(model, item.id)
                        ? "on a wall or the floor"
                        : "on the floor"
                : current
                  ? exchanging.length === 1 && !slotLevel
                    ? "this one"
                    : "these"
                  : fits
                    ? slotLevel || exchanging.length > 1
                      ? "exchange them all"
                      : "exchange it"
                    : "not for this"}
          </span>
        </button>
      </li>
    );
  };
  const followButton = replacing &&
    !multi &&
    replacingSlot &&
    !replacingSlot.follows && (
      <button
        type="button"
        className="part"
        onClick={() => {
          const entity = replacing;
          void act(
            (s) => followSlotType(s, entity),
            "Can't follow the set",
            (result, redone) => {
              choose(result.step.entity);
              setStatus({
                tone: "ok",
                text: `${result.step.label}.${redone ? REDONE : ""}`,
              });
            },
          );
        }}
      >
        <span className="swatch" style={{ background: "transparent" }} />
        <span className="name">Follow the set again</span>
        <span className="muted small">
          take the {replacingSlot.slotType} of {nameOf(replacingSlot.group)}
        </span>
      </button>
    );
  // "Follow the set again" goes with the furniture of the chosen article's own section.
  const replacingType =
    replacing === undefined
      ? undefined
      : model.entities.get(replacing)?.components.instanceOf;
  const followIn = (
    sections.find((s) => s.articles.some((a) => a.id === replacingType)) ??
    sections.find((s) => s.articles.length > 0)
  )?.key;

  return (
    <div className={sceneOnly ? "app scene-only" : "app"}>
      <aside className="palette">
        <h1>Space Modeller</h1>
        <p className="muted">Catalogue: {session.catalog.name}</p>
        {remote && deleted ? (
          <p className="shared deleted small">
            <strong>{remote.model}</strong> was deleted on the server.{" "}
            <a href={pageFor(undefined)}>Open the local demo</a>.
          </p>
        ) : remote ? (
          <p className="shared small">
            Shared model <strong>{remote.model}</strong>; you are {remote.actor}
            .{pending.length > 0 ? ` Sending ${pending.length}…` : ""}{" "}
            <a href={pageFor(undefined)}>Local demo</a>
          </p>
        ) : (
          <p className="muted small">
            Local demo, in this tab only. Save it below to share it through the
            server.
          </p>
        )}
        <PaletteSection
          id={MODELS}
          label="Models"
          open={!closed.has(MODELS)}
          onToggle={toggleSection}
        >
          <ModelsSection
            models={models}
            current={remote?.model}
            log={remote ? undefined : () => latest.current.editor.log}
            author={{ actor: remote?.actor ?? tabActor(), application: "web" }}
            onStatus={(tone, text) => setStatus({ tone, text })}
            stale={deleted ? 1 : 0}
          />
        </PaletteSection>
        <PaletteSection
          id={ROOMS}
          label="Rooms"
          open={!closed.has(ROOMS)}
          onToggle={toggleSection}
        >
          <ul>
            <li>
              <button
                type="button"
                className={drawing ? "part selected" : "part"}
                onClick={() => (drawing ? stopDrawing() : startDrawing())}
              >
                <span className="swatch" style={{ background: "#dbd6cc" }} />
                <span className="name">Draw room</span>
                <span className="muted small">
                  {drawing ? "click corners; Enter stops" : "corner by corner"}
                </span>
              </button>
            </li>
            {openingItems.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={item.id === placing ? "part selected" : "part"}
                  disabled={item.missing === true}
                  onPointerDown={pressItem(item.id)}
                  onClick={() => {
                    if (drawing) stopDrawing();
                    const picking = item.id !== placing;
                    setPlacing(picking ? item.id : undefined);
                    setFloorAt(undefined);
                    setSelected(undefined);
                    setHovered(undefined);
                    setChosen(undefined);
                    setStatus({
                      tone: "info",
                      text: picking
                        ? rooms(model).length === 0
                          ? `${item.label} goes in a wall: draw a room first. Esc puts it down.`
                          : `${item.label}: point at a wall from inside its room; its middle goes where you point${isWindowItem(model, item.id) ? ", at the height the other windows of its room have" : ", on the floor"}. Click to place it; Esc puts it down.`
                        : "Put down.",
                    });
                  }}
                >
                  <span
                    className="swatch"
                    style={{
                      background: isWindowItem(model, item.id)
                        ? "#bcd7e6"
                        : colourOf(item.id),
                    }}
                  />
                  <span className="name">{item.label}</span>
                  <span className="muted small">
                    {item.missing ? NOT_IN_MODEL : "in a wall"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </PaletteSection>
        {sections.map((section) => {
          // Sub-headings only where a section brings more than one kind of thing.
          const kinds =
            Number(section.parts.length > 0) +
            Number(section.sets.length > 0) +
            Number(section.articles.length > 0);
          return (
            <PaletteSection
              key={section.key}
              id={section.key}
              label={section.label}
              open={!closed.has(section.key)}
              onToggle={toggleSection}
            >
              {section.parts.length > 0 && (
                <>
                  {kinds > 1 && <h3>Parts</h3>}
                  <ul>{section.parts.map(partButton)}</ul>
                </>
              )}
              {section.sets.length > 0 && (
                <>
                  {kinds > 1 && <h3>Sets</h3>}
                  <ul>{section.sets.map(setButton)}</ul>
                </>
              )}
              {section.articles.length > 0 && (
                <>
                  {kinds > 1 && <h3>Furniture</h3>}
                  {section.key === followIn && followButton}
                  <ul>{section.articles.map(articleButton)}</ul>
                </>
              )}
            </PaletteSection>
          );
        })}
        <p className="muted small">
          Orange spots also complete something already there. With no part
          picked, click a part in the scene: the first click selects the set or
          unit it is in, and each further click goes a level down to the part;
          Esc goes back up. Drag what is selected, or press a part and drag to
          move its whole set or unit; on a shelf, ↑/↓ moves it a hole row, and
          Backspace deletes it. Option/Alt + ←/→ turns a set or a piece of
          furniture 90°, with Shift 15°. Drag elsewhere to orbit, scroll to
          zoom, F frames the selection or everything. Esc lets go, ⌘Z / Ctrl+Z
          undoes. H hides the panels to show only the scene, and brings them
          back.
        </p>
      </aside>

      <main className="stage">
        <Viewport
          parts={drawn}
          rooms={roomsDrawn}
          spots={shown}
          hovered={hovered?.key}
          snug={snug}
          ghosts={ghosts}
          colourOf={colourOf}
          highlight={highlight}
          onHover={setHovered}
          onPick={pick}
          selected={outlined}
          onSelect={
            selected || placing || drawing || paletteDrag || adding
              ? undefined
              : selectPart
          }
          chosenPlane={chosenPlane}
          onPickPlane={
            selected || placing || drawing || paletteDrag || adding
              ? undefined
              : pickPlane
          }
          onSelectAssembly={
            selected || placing || drawing || paletteDrag || adding
              ? undefined
              : chooseAssembly
          }
          sketch={sketch}
          camera={camera}
          frame={frame}
          drag={dragProps}
          onPressUnselected={
            selected ||
            placing ||
            drawing ||
            paletteDrag ||
            adding ||
            connecting !== undefined
              ? undefined
              : (part: string) => selectPart(part, 1, false)
          }
          faded={faded}
          // A drag's ghosts are where it last fitted, never red; the status says why
          // it goes no further.
          ghostsRejected={!drag && placementShown?.ok === false}
          aiming={paletteDrag ? aiming : undefined}
          offered={offered}
          offerHovered={offerHovered}
          onHoverOffered={setOfferHovered}
          onPickOffered={pickOffered}
          // Click to add: a click on anything but a ghost keeps the item where it is shown.
          onMissed={adding ? keepOffered : undefined}
          floor={
            placing
              ? { onHover: hoverFloor, onPick: placeSet }
              : drawing
                ? {
                    onHover: sketchOn,
                    // A room is drawn on the floor: a click off it draws nothing.
                    onPick: (point: Vec3 | undefined, free?: boolean) => {
                      if (point) drawAt(point, free);
                    },
                  }
                : undefined
          }
        />
        <button
          type="button"
          className="fit"
          onClick={() => frameOn(fitsSelection ? "selection" : "all")}
          title={
            fitsSelection
              ? "Frame the selection (F)"
              : "Frame everything in the model (F)"
          }
        >
          {fitsSelection ? "Fit selection" : "Fit view"}
        </button>
        {connecting !== undefined ? (
          <button
            type="button"
            className="connect"
            onClick={() => {
              setConnecting(undefined);
              setStatus({
                tone: "info",
                text: "Stopped connecting; nothing changed.",
              });
            }}
            title="Stop connecting (Esc)"
          >
            Stop connecting
          </button>
        ) : chosenOpening !== undefined && isDoor(model, chosenOpening) ? (
          matchOfDoor(model, chosenOpening) === undefined ? (
            <button
              type="button"
              className="connect"
              onClick={startConnecting}
              title="Then click a door in another room: that room moves to face this door, or this one moves if that one is connected already"
            >
              Connect to another room
            </button>
          ) : (
            <button
              type="button"
              className="connect"
              onClick={separateChosen}
              title="Each room keeps its own door, and the rooms can move again"
            >
              Take the door apart
            </button>
          )
        ) : null}
        <button
          type="button"
          className="scene-toggle"
          onClick={() => setSceneOnly((on) => !on)}
          title={
            sceneOnly
              ? "Show the menus again (H)"
              : "Hide the panels and show only the scene (H)"
          }
        >
          {sceneOnly ? "Show menus" : "Scene only"}
        </button>
        <div className={`status ${shownStatus.tone}`}>{shownStatus.text}</div>
      </main>

      <aside className="panel">
        <div className="panel-mode">
          <button
            type="button"
            className={inspecting ? undefined : "on"}
            onClick={() => setInspecting(false)}
            aria-pressed={!inspecting}
          >
            Steps
          </button>
          <button
            type="button"
            className={inspecting ? "on" : undefined}
            onClick={() => setInspecting(true)}
            aria-pressed={inspecting}
            title="The whole model as the parent tree, each entity's components and behaviours, its mates and groups"
          >
            Inspector
          </button>
        </div>
        {inspecting ? (
          <Inspector
            model={model}
            selected={chosenPlane ?? chosen}
            onPick={pickInspected}
          />
        ) : (
          <>
            {chosen !== undefined &&
              !selected &&
              !placing &&
              isModelReference(model, chosen) && (
                <ReferenceSection
                  reference={modelReferenceOf(model, chosen) as ModelReference}
                  name={nameOf(chosen)}
                  newest={
                    newest.get(
                      (modelReferenceOf(model, chosen) as ModelReference).model,
                    ) ?? 0
                  }
                  onUpdate={async () => {
                    const ref = chosen;
                    const r = modelReferenceOf(model, ref) as ModelReference;
                    try {
                      const entries = await readReferenced(r.model);
                      const inner = follow("web", entries, domainModules).model;
                      if (
                        r.group !== undefined &&
                        !inner.entities.has(r.group)
                      ) {
                        setStatus({
                          tone: "error",
                          text: `${r.model} no longer has the group placed here.`,
                        });
                        return;
                      }
                      const connectors = offeredConnectors(inner, r.group);
                      void act(
                        (s) =>
                          updateReference(
                            s,
                            ref,
                            entries.at(-1)?.action ?? r.version,
                            connectors,
                          ),
                        `Can't update ${nameOf(ref)}`,
                        (result, redone) =>
                          setStatus({
                            tone: "ok",
                            text: `${result.step.label}. ${openGaps(result.session.editor.model, ref)}${redone ? REDONE : ""}`,
                          }),
                      );
                    } catch (error) {
                      setStatus({
                        tone: "error",
                        text: `Can't read ${r.model}: ${(error as Error).message}`,
                      });
                    }
                  }}
                />
              )}
            {chosen !== undefined &&
              remote &&
              !selected &&
              !placing &&
              !slotLevel &&
              !isModelReference(model, chosen) &&
              (isArticle(model, chosen) || isTemplateGroup(model, chosen)) && (
                <MakeModelSection
                  onMake={(name) => void makeModelOfSelection(name)}
                />
              )}
            {chosen !== undefined &&
              !selected &&
              !placing &&
              !slotLevel &&
              isTemplateGroup(model, chosen) && (
                <section>
                  <h2>Selected</h2>
                  <p className="small">{nameOf(chosen)}</p>
                  <button
                    type="button"
                    onClick={() => {
                      const group = chosen;
                      void act(
                        (s) => breakTemplate(s, group),
                        "Can't break up the set",
                        (result, redone) => {
                          setChosen(undefined);
                          setStatus({
                            tone: "ok",
                            text: `${result.step.label}: its articles stand free where they were. Undo puts the set back.${redone ? REDONE : ""}`,
                          });
                        },
                      );
                    }}
                    title="Leave its articles standing free where they are; undo puts the set back"
                  >
                    Break up set
                  </button>
                </section>
              )}
            <section>
              <h2>Bill of materials</h2>
              <table>
                <tbody>
                  {bom.map((line) => (
                    <tr key={line.type}>
                      <td>
                        <span
                          className="swatch"
                          style={{ background: colourOf(line.type) }}
                        />
                        {labelOf(line.type)}
                      </td>
                      <td className="num">{line.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section>
              <h2>Incomplete</h2>
              {gaps.length === 0 ? (
                <p className="done">Nothing missing</p>
              ) : (
                <ul className="gaps">
                  {gaps.map((g) => (
                    <li key={`${g.entity}/${g.connector ?? ""}`}>
                      {/* Selects the part, so one that is not placed (and not drawn) can be deleted. */}
                      <button
                        type="button"
                        className={g.entity === chosen ? "gap chosen" : "gap"}
                        onClick={() => {
                          setSelected(undefined);
                          choose(g.entity);
                        }}
                      >
                        {describeGap(g)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h2>Checks</h2>
              {advice.length === 0 && warnings.length === 0 ? (
                <p className="done">Nothing to advise</p>
              ) : (
                <ul className="gaps">
                  {advice.map((f) => {
                    const [first, second] = f.entities;
                    const on =
                      chosen !== undefined && f.entities.includes(chosen);
                    return (
                      <li key={`${f.check}/${f.entities.join("/")}`}>
                        {/* Selects the first part; again, the other one. */}
                        <button
                          type="button"
                          className={on ? "gap chosen" : "gap"}
                          onClick={() => {
                            setSelected(undefined);
                            choose(
                              chosen === first && second !== undefined
                                ? second
                                : first,
                            );
                          }}
                        >
                          {describeFinding(model, f)}
                        </button>
                      </li>
                    );
                  })}
                  {warnings.map((w) => {
                    const [first, second] = w.entities;
                    return (
                      <li key={w.key}>
                        {first === undefined ? (
                          <span className="gap">{w.text}</span>
                        ) : (
                          // Selects one side of the door; again, the other.
                          <button
                            type="button"
                            className={
                              chosen !== undefined &&
                              w.entities.includes(chosen)
                                ? "gap chosen"
                                : "gap"
                            }
                            onClick={() => {
                              setSelected(undefined);
                              choose(
                                chosen === first && second !== undefined
                                  ? second
                                  : first,
                              );
                            }}
                          >
                            {w.text}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section>
              <h2>Steps</h2>
              <div className="history">
                <button
                  type="button"
                  onClick={undoLast}
                  // With an item shown, Undo takes it away, though nothing is kept yet.
                  disabled={!adding && history.undo === undefined}
                  data-undo
                  title={history.undo ? `Undo ${history.undo}` : undefined}
                >
                  Undo
                </button>
                <button
                  type="button"
                  onClick={redoLast}
                  disabled={history.redo === undefined}
                  title={history.redo ? `Redo ${history.redo}` : undefined}
                >
                  Redo
                </button>
              </div>
              <ol className="steps">
                {actions.map((a) => (
                  <li
                    key={a.action}
                    className={a.sending ? "sending" : undefined}
                  >
                    {a.label}
                    {remote && (
                      <span className="muted small">
                        {" "}
                        ·{" "}
                        {a.sending
                          ? "sending"
                          : a.actor === remote.actor
                            ? "you"
                            : a.actor}
                      </span>
                    )}
                  </li>
                ))}
                {pending
                  .filter((p) => p.kind !== "action")
                  .map((p, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: queued undo and redo have no id.
                    <li key={`queued-${i}`} className="sending">
                      {p.label}
                      <span className="muted small"> · sending</span>
                    </li>
                  ))}
              </ol>
              <p className="muted small">
                {session.editor.log.length} commands in {actions.length} actions
                in the log, all through the core's pipeline.
              </p>
            </section>
          </>
        )}
      </aside>
    </div>
  );
}

/** A section of the palette that opens and closes, reporting each change to `onToggle`. */
function PaletteSection({
  id,
  label,
  open,
  onToggle,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly open: boolean;
  readonly onToggle: (id: string, open: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <details
      className="section"
      open={open}
      onToggle={(e) => onToggle(id, e.currentTarget.open)}
    >
      <summary>
        <h2>{label}</h2>
      </summary>
      {children}
    </details>
  );
}

/** Whether a reference meets the model it is placed in, for the status line. */
function openGaps(model: Model, ref: string): string {
  const open = incomplete(model).filter((g) => g.entity === ref);
  return open.length === 0
    ? "It meets the room everywhere it needs to."
    : `${open.length} of its connection points meet nothing here, so it does not fit the room there (see Incomplete).`;
}

/** A selected model placed by reference: which version, and updating it. */
function ReferenceSection({
  reference,
  name,
  newest,
  onUpdate,
}: {
  reference: ModelReference;
  name: string;
  newest: number;
  onUpdate: () => void;
}) {
  return (
    <section>
      <h2>Selected</h2>
      <p className="small">
        {name}: version {reference.version} of{" "}
        <a href={pageFor(reference.model)}>{reference.model}</a>, placed by
        reference. Edit it there, then update it here.
      </p>
      {newest > reference.version ? (
        <button
          type="button"
          onClick={onUpdate}
          title="Place the newest version of the model here, fitted to the room again"
        >
          Update to version {newest}
        </button>
      ) : (
        <p className="small">It is the latest version.</p>
      )}
    </section>
  );
}

/** Moving the selection into a model of its own, named here. */
function MakeModelSection({ onMake }: { onMake: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <section>
      <h2>Make a model of it</h2>
      <p className="small">
        Moves what is selected into a model of its own on the server, and places
        that model here by reference.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onMake(name.trim());
        }}
      >
        <input
          aria-label="Name of the new model"
          placeholder="kitchen-1"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" disabled={!name.trim()}>
          Make a model
        </button>
      </form>
    </section>
  );
}
