import { Edges, Grid, Line, OrbitControls, useGLTF } from "@react-three/drei";
import { Canvas, type ThreeEvent, useThree } from "@react-three/fiber";
import type { EntityId, TypeRef, Vec3 } from "@space-model/core";
import {
  type MutableRefObject,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  type Camera,
  DoubleSide,
  FrontSide,
  Matrix4,
  type Mesh as Mesh3,
  type Object3D,
  Plane,
  Raycaster,
  Mesh as ThreeMesh,
  Vector2,
  Vector3,
} from "three";
import { assetUrl } from "./assets.js";
import {
  type Bounds,
  boundsOf,
  EMPTY_BOUNDS,
  floorMesh,
  frameView,
  type Mesh,
  OPENING_DIRECTION,
  type PartView,
  paneQuad,
  type RoomView,
  roomBounds,
  type Spot,
  unionBounds,
  wallMesh,
} from "./scene.js";
import type { Ray } from "./session.js";

/**
 * A request to frame the camera (see "Framing the camera" in the spec): each new `seq`
 * frames the parts in `only`, or all of them, from the opening angle or, with `keep`,
 * from the angle the camera has now.
 */
/** True for a click that adds to the selection: with Shift, ⌘, or Ctrl off the Mac. */
function adds(e: MouseEvent): boolean {
  return (
    e.shiftKey || e.metaKey || (e.ctrlKey && !/Mac/.test(navigator.platform))
  );
}

export interface FrameRequest {
  readonly seq: number;
  readonly only?: ReadonlySet<EntityId>;
  readonly keep: boolean;
}

interface Props {
  /** When to frame the camera, and on what. */
  frame: FrameRequest;
  parts: readonly PartView[];
  /**
   * The line of corners of a room being drawn, in the world, ending where the pointer
   * is: drawn on the floor with a dot at each corner.
   */
  sketch: readonly Vec3[] | undefined;
  /** The rooms: their walls and floors, drawn from inside only. */
  rooms: readonly RoomView[];
  /** The wall or floor picked, drawn tinted. */
  chosenPlane: EntityId | undefined;
  /**
   * When given, clicking a wall or a floor picks its plane. Without it, rooms take no
   * pointer events, so what is behind or on them is picked instead, as when placing.
   */
  onPickPlane: ((plane: EntityId) => void) | undefined;
  spots: readonly Spot[];
  /** The key of the spot under the pointer, as the app knows it. */
  hovered: string | undefined;
  /** Keys of spots where the part would make more than one connection. */
  snug: ReadonlySet<string>;
  colourOf: (type: TypeRef) => string;
  /** Parts drawn see-through, such as where a part would go. */
  ghosts: readonly PartView[];
  highlight: string | undefined;
  onHover: (spot: Spot | undefined) => void;
  onPick: (spot: Spot) => void;
  /** The selected parts, drawn outlined: one part, or an assembly with all under it. */
  selected: ReadonlySet<string>;
  /**
   * When given, clicking a part selects it, and clicking empty space clears it. `clicks`
   * counts the clicks in a row, so the second click of a double-click can be told apart;
   * `adding` is true for a click with Shift or ⌘ (Ctrl elsewhere), which adds to the
   * selection or takes out of it.
   */
  onSelect:
    | ((entity: string | undefined, clicks?: number, adding?: boolean) => void)
    | undefined;
  /** When given, double-clicking a part selects the assembly it belongs to. */
  onSelectAssembly: ((entity: string) => void) | undefined;
  /** Set to the scene's camera, so arrow keys can move things the way the view faces. */
  camera: MutableRefObject<Camera | undefined>;
  /**
   * When given, pressing on a selected part and moving the pointer drags the selection
   * instead of orbiting: up and down on a vertical plane facing the viewer, along the
   * floor, or on the plane of a wall facing `facing` (along it and up and down). The
   * offsets reported are where the pointer is on that plane, in the world,
   * from where it was pressed, before any snapping, each with the pointer's ray, for what
   * goes where the ray meets something else, such as a door onto the wall round a corner.
   */
  drag:
    | {
        along: "vertical" | "floor" | "wall";
        /**
         * For `wall`, the way the wall faces, square to its plane: given, or found from
         * the part pressed (for a window group, the wall of the window pressed).
         */
        facing?: Vec3 | ((part: string) => Vec3 | undefined);
        /** The drag began, with `part` the part pressed at `from`, in the world. */
        onStart: (part: string, from: Vec3) => void;
        onMove: (offset: Vec3, ray: Ray) => void;
        onDrop: () => void;
      }
    | undefined;
  /**
   * When given, pressing a part that is not selected and moving the pointer selects what
   * a click on it would (its outermost group first) and drags that, as one gesture (see
   * "Select a group first, then drill down" in the spec).
   */
  onPressUnselected?: ((part: string) => void) | undefined;
  /** Parts drawn faded, such as those being dragged away from where they are. */
  faded: ReadonlySet<string>;
  /** Ghosts in red: where a part would go but the core says it cannot. */
  ghostsRejected: boolean;
  /**
   * Click to add: the places offered for an item, each drawn as ghosts of its parts
   * there (see "Click to add" in the spec); clicking one picks it.
   */
  offered?: readonly { key: string; parts: readonly PartView[] }[];
  /** The offered place under the pointer, drawn lit. */
  offerHovered?: number | undefined;
  onHoverOffered?: (index: number | undefined) => void;
  onPickOffered?: (index: number) => void;
  /**
   * A click that hits nothing that takes the pointer. While click to add is under way
   * the scene's parts and planes take none, so a ghost behind a wall can still be
   * clicked, and a click anywhere else lands here.
   */
  onMissed?: (() => void) | undefined;
  /**
   * When given, the floor takes the pointer, for placing something on it: where the
   * pointer is on the floor (y = 0), and a click there, each with whether Option or Shift
   * is held.
   */
  /**
   * While something is dragged from the palette (see "Dragging from the palette" in the
   * spec): the pointer's or finger's ray while it is over the scene, or none while it is
   * not, wherever the drag began; where it is let go; and a cancel, such as a touch the
   * browser took over.
   */
  aiming?:
    | {
        /** The pointer or finger that drags: only its events count. */
        pointer: () => number | undefined;
        onAim: (ray: Ray | undefined) => void;
        onDrop: () => void;
        onCancel: () => void;
      }
    | undefined;
  floor:
    | {
        /** `ray` is the pointer's, for what goes where it meets a wall. */
        onHover: (point: Vec3 | undefined, free?: boolean, ray?: Ray) => void;
        /**
         * Where the pointer is on the floor, undefined where its ray misses the floor
         * (pointed high on a wall from a low camera, say), the ray given either way.
         */
        onPick: (point: Vec3 | undefined, free?: boolean, ray?: Ray) => void;
      }
    | undefined;
}

/**
 * Aims a drag from the palette: turns the pointer, wherever the press began, into a ray
 * from the camera while it is over the scene, and none while something else, such as the
 * palette, is under it. The view knows nothing of the palette; the drag is the
 * interaction layer's.
 */
function PaletteAim({ aiming }: { aiming: Props["aiming"] }) {
  const camera = useThree((state) => state.camera);
  const canvas = useThree((state) => state.gl.domElement);
  const latest = useRef(aiming);
  latest.current = aiming;
  const on = aiming !== undefined;
  useEffect(() => {
    if (!on) return;
    const caster = new Raycaster();
    const ndc = new Vector2();
    const rayAt = (x: number, y: number): Ray | undefined => {
      if (document.elementFromPoint(x, y) !== canvas) return undefined;
      const rect = canvas.getBoundingClientRect();
      ndc.set(
        ((x - rect.left) / rect.width) * 2 - 1,
        -((y - rect.top) / rect.height) * 2 + 1,
      );
      caster.setFromCamera(ndc, camera);
      const { origin: o, direction: d } = caster.ray;
      return { origin: [o.x, o.y, o.z], direction: [d.x, d.y, d.z] };
    };
    // Another finger, or another pointer, neither aims nor ends the drag.
    const dragging = (e: PointerEvent) =>
      e.pointerId === latest.current?.pointer();
    const onMove = (e: PointerEvent) => {
      if (dragging(e)) latest.current?.onAim(rayAt(e.clientX, e.clientY));
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging(e)) return;
      latest.current?.onAim(rayAt(e.clientX, e.clientY));
      latest.current?.onDrop();
    };
    const onCancel = (e: PointerEvent) => {
      if (dragging(e)) latest.current?.onCancel();
    };
    document.body.style.cursor = "grabbing";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [on, camera, canvas]);
  return null;
}

/** Begins a drag of the part pressed from a world point and the pointer's screen position. */
type StartDrag = (
  from: Vector3,
  screen: [number, number],
  part: string,
  /**
   * For a part not yet selected: selects what the drag will move, once the pointer has
   * moved far enough to be a drag; the drag begins with the props that selection brings.
   */
  pick?: (part: string) => void,
) => void;

/**
 * Drags the selection: takes the pointer from the orbit controls while a drag lasts,
 * finds where the pointer is on the drag plane, and reports offsets from the press. A
 * press that moves less than `CLICK_SLOP` pixels stays a click.
 */
function DragController({
  drag,
  start,
}: {
  drag: Props["drag"];
  start: MutableRefObject<StartDrag | undefined>;
}) {
  const camera = useThree((state) => state.camera);
  const canvas = useThree((state) => state.gl.domElement);
  const controls = useThree((state) => state.controls) as {
    enabled: boolean;
  } | null;
  // The latest callbacks, so a drag that began under older props reports to the new ones.
  const latest = useRef(drag);
  latest.current = drag;
  // A drag waiting for the props of a selection its press made (see `pick`).
  const waiting = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (drag?.along === undefined) return;
    const go = waiting.current;
    waiting.current = undefined;
    go?.();
  }, [drag]);
  useEffect(() => {
    start.current = (from, [x0, y0], part, pick) => {
      // The plane the drag runs on, found from the drag props when it begins: at once
      // for a selected part, after the pick has selected it for one that was not.
      let plane: Plane | undefined;
      const begin = (): boolean => {
        const along = latest.current?.along;
        if (along === undefined) return false;
        plane = new Plane();
        const given = latest.current?.facing;
        const facing = typeof given === "function" ? given(part) : given;
        if (along === "floor") {
          plane.setFromNormalAndCoplanarPoint(new Vector3(0, 1, 0), from);
        } else if (along === "wall" && facing) {
          plane.setFromNormalAndCoplanarPoint(
            new Vector3(facing[0], facing[1], facing[2]).normalize(),
            from,
          );
        } else {
          // Vertical and square to the floor direction the camera faces.
          const normal = camera.getWorldDirection(new Vector3());
          normal.y = 0;
          if (normal.lengthSq() < 1e-6) normal.set(0, 0, 1);
          plane.setFromNormalAndCoplanarPoint(normal.normalize(), from);
        }
        return true;
      };
      if (!pick && !begin()) return;
      if (controls) controls.enabled = false;
      const ray = new Raycaster();
      const ndc = new Vector2();
      const hit = new Vector3();
      let moving = false;
      let picked = false;
      let last: [number, number] = [x0, y0];
      // Where the pointer at `x`, `y` is on the drag plane, from the press, and its ray.
      const offsetAt = (x: number, y: number): [Vec3, Ray] | undefined => {
        const rect = canvas.getBoundingClientRect();
        ndc.set(
          ((x - rect.left) / rect.width) * 2 - 1,
          -((y - rect.top) / rect.height) * 2 + 1,
        );
        ray.setFromCamera(ndc, camera);
        if (!plane || ray.ray.intersectPlane(plane, hit) === null)
          return undefined;
        const { origin: o, direction: d } = ray.ray;
        return [
          [hit.x - from.x, hit.y - from.y, hit.z - from.z],
          { origin: [o.x, o.y, o.z], direction: [d.x, d.y, d.z] },
        ];
      };
      // Begins the drag once its props are there, from where the pointer is now.
      const tryBegin = (): boolean => {
        if (moving) return true;
        if (!plane && !begin()) return false;
        moving = true;
        waiting.current = undefined;
        document.body.style.cursor = "grabbing";
        latest.current?.onStart(part, [from.x, from.y, from.z]);
        const offset = offsetAt(last[0], last[1]);
        if (offset) latest.current?.onMove(...offset);
        return true;
      };
      const onMove = (e: PointerEvent) => {
        last = [e.clientX, e.clientY];
        if (!moving) {
          if (Math.hypot(e.clientX - x0, e.clientY - y0) <= CLICK_SLOP) return;
          if (pick && !picked) {
            // Select it first; the drag begins once the selection's props are there.
            picked = true;
            waiting.current = () => {
              tryBegin();
            };
            pick(part);
            return;
          }
          tryBegin();
          return;
        }
        const offset = offsetAt(e.clientX, e.clientY);
        if (offset) latest.current?.onMove(...offset);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (controls) controls.enabled = true;
        const drop = () => {
          document.body.style.cursor = "";
          latest.current?.onDrop();
        };
        if (moving) drop();
        else if (picked)
          // Let go before the selection's props came: the drag is begun and dropped
          // where the pointer was let go, once they do.
          waiting.current = () => {
            if (tryBegin()) drop();
          };
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    };
    return () => {
      start.current = undefined;
    };
  }, [camera, canvas, controls, start]);
  return null;
}

/**
 * Frames the camera on the parts for each new frame request: re-aims the orbit and
 * moves the camera back along the opening angle or the one it has. Says how far back
 * it went, so the floor's fade can follow.
 */
function CameraFramer({
  frame,
  parts,
  rooms,
  onFramed,
}: {
  frame: FrameRequest;
  parts: readonly PartView[];
  /** What the rooms draw, framed with the parts when there is no selection. */
  rooms: Bounds | undefined;
  onFramed: (distance: number) => void;
}) {
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls) as unknown as {
    target: Vector3;
    update: () => void;
  } | null;
  const size = useThree((state) => state.size);
  // Only a new request frames: parts changing, or the window resizing, never moves it.
  const latest = useRef({ parts, rooms, frame, size, onFramed });
  latest.current = { parts, rooms, frame, size, onFramed };
  const seq = frame.seq;
  // biome-ignore lint/correctness/useExhaustiveDependencies: framing follows `seq` alone.
  useEffect(() => {
    if (!controls) return;
    const { parts, rooms, frame, size, onFramed } = latest.current;
    const everything = unionBounds(boundsOf(parts), rooms);
    const bounds =
      (frame.only && boundsOf(parts, frame.only)) ?? everything ?? EMPTY_BOUNDS;
    const direction: Vec3 = frame.keep
      ? [
          camera.position.x - controls.target.x,
          camera.position.y - controls.target.y,
          camera.position.z - controls.target.z,
        ]
      : OPENING_DIRECTION;
    const fov = "fov" in camera ? (camera.fov as number) : 40;
    const view = frameView(
      bounds,
      direction,
      fov,
      size.width / Math.max(1, size.height),
    );
    controls.target.set(...view.target);
    camera.position.set(...view.position);
    camera.lookAt(...view.target);
    controls.update();
    onFramed(view.distance);
  }, [seq, controls, camera]);
  return null;
}

/** Hands the scene's camera to the app. */
function CameraRef({ to }: { to: MutableRefObject<Camera | undefined> }) {
  const camera = useThree((state) => state.camera);
  useEffect(() => {
    to.current = camera;
  }, [camera, to]);
  return null;
}

/** Pixels the pointer may move between press and release for a click to count. */
const CLICK_SLOP = 4;

/** Parts smaller than this (metres) get a marker, so they show at room scale. */
const TINY = 0.02;

/** Lets the pointer see a part, so `hiddenBehind` can tell what is in front of a spot. */
function noop() {}

/**
 * True when a part that offers spots of its own is between the pointer and this spot,
 * and is not the part the spot belongs to. A panel seen from outside does not hide its
 * own holes, but the near panel hides the far panel's holes behind it.
 */
function hiddenBehind(e: ThreeEvent<PointerEvent | MouseEvent>, spot: Spot) {
  return e.intersections.some((i) => {
    const surface = i.object.userData.surface as string | undefined;
    return (
      surface !== undefined &&
      surface !== spot.ref.entity &&
      i.distance < e.distance
    );
  });
}

/**
 * A part's asset, drawn in place of its box. Each part gets its own copy of the loaded
 * scene. The pointer goes to the part's box, which stays as an invisible target.
 */
function Asset({ url, stretch }: { url: string; stretch?: number }) {
  const { scene } = useGLTF(url, false);
  const copy = useMemo(() => {
    const c = scene.clone(true);
    c.traverse((o) => {
      o.raycast = () => {};
    });
    if (stretch) stretchDoor(c, stretch);
    return c;
  }, [scene, stretch]);
  return <primitive object={copy} />;
}

/**
 * A door's model drawn across a wall `depth` thick: the frame's back face, which stands
 * behind the wall's plane, moves back by `depth` and its lining stretches between the
 * faces; the leaf keeps its thickness and moves to the middle (see "Connecting rooms
 * through doors" in the spec). The frame has its vertices at only two depths, so this
 * keeps its shape. Works on the copy's own geometry, never the loaded one.
 */
function stretchDoor(root: Object3D, depth: number) {
  root.updateMatrixWorld(true);
  const toRoot = new Matrix4().copy(root.matrixWorld).invert();
  root.traverse((o) => {
    if (!(o instanceof ThreeMesh)) return;
    let leaf = false;
    for (let p: Object3D | null = o; p && p !== root; p = p.parent) {
      if (p.name === "door") leaf = true;
    }
    const geometry = (o.geometry as BufferGeometry).clone();
    const position = geometry.getAttribute("position");
    const local = new Matrix4().multiplyMatrices(toRoot, o.matrixWorld);
    const back = new Matrix4().copy(local).invert();
    const v = new Vector3();
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(local);
      if (leaf) v.z -= depth / 2;
      else if (v.z < -1e-4) v.z -= depth;
      v.applyMatrix4(back);
      position.setXYZ(i, v.x, v.y, v.z);
    }
    position.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    o.geometry = geometry;
  });
}

const SELECTED = "#2f6fdf";
const REJECTED = "#d64545";

function Part({
  part,
  colour,
  ghost = false,
  rejected = false,
  faded = false,
  lit = false,
  selected = false,
  blocking = false,
  onSelect,
  onSelectAssembly,
  onPress,
}: {
  part: PartView;
  colour: string;
  ghost?: boolean;
  /** A ghost where the part cannot go, drawn red. */
  rejected?: boolean;
  /** Drawn see-through, as a part being dragged away. */
  faded?: boolean;
  lit?: boolean;
  selected?: boolean;
  /** A part that offers spots itself hides other parts' spots behind it from the pointer. */
  blocking?: boolean;
  onSelect?:
    | ((entity: string, clicks?: number, adding?: boolean) => void)
    | undefined;
  onSelectAssembly?: ((entity: string) => void) | undefined;
  /** Pressing the part may begin a drag; given only for a part that is selected. */
  onPress?: StartDrag | undefined;
}) {
  const [x, y, z] = part.size;
  const [mx, my, mz] = part.min;
  const centre: [number, number, number] = [mx + x / 2, my + y / 2, mz + z / 2];
  // Pointer handling, shared by the box and, for tiny parts, the marker.
  const pointer = onSelect
    ? {
        userData: blocking ? { surface: part.id } : {},
        onClick: (e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          if (e.delta <= CLICK_SLOP)
            onSelect(part.id, e.nativeEvent.detail, adds(e.nativeEvent));
        },
        onDoubleClick: (e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          if (e.delta <= CLICK_SLOP) onSelectAssembly?.(part.id);
        },
        ...(onPress
          ? {
              onPointerDown: (e: ThreeEvent<PointerEvent>) => {
                // A click with Shift or ⌘ adds to the selection rather than dragging it.
                if (e.button !== 0 || adds(e.nativeEvent)) return;
                e.stopPropagation();
                onPress(e.point.clone(), [e.clientX, e.clientY], part.id);
              },
              onPointerOver: () => {
                if (document.body.style.cursor === "")
                  document.body.style.cursor = "grab";
              },
              onPointerOut: () => {
                if (document.body.style.cursor === "grab")
                  document.body.style.cursor = "";
              },
            }
          : {}),
      }
    : blocking
      ? { userData: { surface: part.id }, onPointerMove: noop }
      : { raycast: () => null };
  // A part dragged away is only a reminder of where it was: faded, without the glow of
  // the selection, which the ghosts where it would go carry instead.
  const shine = (selected && !faded) || (ghost && !rejected);
  const warm = lit && !faded;
  const glow = shine ? SELECTED : warm ? "#f5a623" : "#000000";
  const seeThrough = ghost || faded;
  const opacity = faded ? 0.25 : ghost ? 0.55 : 1;
  const edge = rejected
    ? REJECTED
    : faded
      ? "#9a9a9a"
      : ghost || selected
        ? SELECTED
        : warm
          ? "#f5a623"
          : "#3a3a3a";
  // A part with an asset is drawn by it, once loaded, unless it is a ghost or faded:
  // those stay boxes, as reminders and previews. Its box is then only the pointer's
  // target, outlined when it is selected or lit.
  const asset = seeThrough ? undefined : assetUrl(part.type);
  const box = (
    <>
      <boxGeometry args={[x, y, z]} />
      {/* Keyed so a part that turns see-through gets a new material: three.js does not
          pick up a change of `transparent` on a material already compiled. */}
      <meshStandardMaterial
        key={seeThrough ? "see-through" : "solid"}
        color={rejected ? REJECTED : colour}
        transparent={seeThrough}
        opacity={opacity}
        depthWrite={!seeThrough}
        emissive={glow}
        emissiveIntensity={shine ? 0.45 : warm ? 0.35 : 0}
      />
      <Edges color={edge} />
    </>
  );
  return (
    <group position={[...part.position]} rotation={[0, part.yaw, 0]}>
      {asset === undefined ? (
        <mesh position={centre} {...pointer}>
          {box}
        </mesh>
      ) : (
        <>
          <mesh position={centre} {...pointer}>
            <boxGeometry args={[x, y, z]} />
            <meshBasicMaterial
              key="target"
              transparent
              opacity={0}
              depthWrite={false}
              colorWrite={false}
            />
            {(selected || warm) && <Edges color={edge} />}
          </mesh>
          {/* The envelope box until the asset has loaded (see "Resolution and fallback"). */}
          <Suspense
            fallback={
              <mesh position={centre} raycast={() => null}>
                {box}
              </mesh>
            }
          >
            {part.drawnByOtherSide ? null : (
              <Asset
                url={asset}
                {...(part.stretch ? { stretch: part.stretch } : {})}
              />
            )}
          </Suspense>
        </>
      )}
      {Math.max(x, y, z) < TINY && (
        // Presentation only: a marker so millimetre parts such as pins can be seen and picked.
        <mesh
          position={centre}
          {...(onSelect ? pointer : { raycast: () => null })}
        >
          <sphereGeometry args={[0.007, 16, 12]} />
          <meshStandardMaterial
            key={seeThrough ? "see-through" : "solid"}
            color={
              rejected
                ? REJECTED
                : shine
                  ? SELECTED
                  : warm
                    ? "#f5a623"
                    : "#4a5560"
            }
            transparent={seeThrough}
            opacity={opacity}
          />
        </mesh>
      )}
    </group>
  );
}

function SpotMarker({
  spot,
  snug,
  hovered,
  onHover,
  onPick,
}: {
  spot: Spot;
  snug: boolean;
  hovered: boolean;
  onHover: Props["onHover"];
  onPick: Props["onPick"];
}) {
  return (
    <group position={[...spot.position]}>
      {/* The pointer target: invisible and just under half the 32 mm hole pitch. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a three.js object, not a DOM element; pointer events come from raycasting */}
      <mesh
        onPointerMove={(e) => {
          if (hiddenBehind(e, spot)) {
            if (hovered) onHover(undefined);
            return;
          }
          e.stopPropagation(); // spots further back do not get it
          if (!hovered) onHover(spot);
        }}
        onPointerOut={() => {
          if (hovered) onHover(undefined);
        }}
        onClick={(e) => {
          if (hiddenBehind(e, spot)) return;
          e.stopPropagation();
          // A drag that orbits the camera is not a click, even if it ends where it began.
          if (e.delta > CLICK_SLOP) return;
          onPick(spot);
        }}
      >
        <sphereGeometry args={[0.014, 8, 6]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {/* Drawn on top of the parts, so places behind a shelf or panel can be seen. */}
      <mesh
        scale={(hovered ? 1.8 : 1) * (snug ? 1.6 : 1)}
        raycast={() => null}
        renderOrder={10}
      >
        <sphereGeometry args={[0.005, 12, 8]} />
        <meshBasicMaterial
          color={hovered ? "#2f6fdf" : snug ? "#f08c00" : "#19a974"}
          depthTest={false}
          transparent
          opacity={hovered || snug ? 1 : 0.8}
        />
      </mesh>
    </group>
  );
}

const WALL_RGB: Vec3 = [0.86, 0.84, 0.8];
/** Multiplies a picked wall's or floor's colour. */
const CHOSEN_TINT = "#9fc3ff";
const FLOOR_RGBA = [0.91, 0.89, 0.85, 1];

function geometryOf(mesh: Mesh): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(mesh.positions), 3),
  );
  geometry.setAttribute(
    "color",
    new BufferAttribute(new Float32Array(mesh.colours), 4),
  );
  geometry.setIndex(mesh.indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A room: its floors and walls in the space's frame, drawn from inside only, so walls
 * between the camera and the room vanish. They take no pointer events: what is in the
 * room is picked through them.
 */
function Room({
  room,
  chosen,
  onPick,
  onPress,
  selected,
  onSelect,
}: {
  room: RoomView;
  chosen: EntityId | undefined;
  onPick: ((plane: EntityId) => void) | undefined;
  /** When given, pressing on the chosen wall, or a selected window, may begin dragging it. */
  onPress: StartDrag | undefined;
  /** The selected entities: a window among them is drawn tinted. */
  selected: ReadonlySet<string>;
  /** When given, clicking a window's pane selects the window. */
  onSelect: Props["onSelect"];
}) {
  const walls = useMemo(
    () => room.walls.map((w) => geometryOf(wallMesh(w, WALL_RGB))),
    [room],
  );
  const floors = useMemo(
    () =>
      room.floors.map((f) => ({
        id: f.floor,
        open: f.open,
        geometry: geometryOf(floorMesh(f, FLOOR_RGBA)),
      })),
    [room],
  );
  useEffect(
    () => () => {
      for (const g of walls) g.dispose();
      for (const f of floors) f.geometry.dispose();
    },
    [walls, floors],
  );
  // Front faces only take the pointer, as they are the only ones drawn.
  const pointer = (plane: EntityId) =>
    onPick
      ? {
          onClick: (e: ThreeEvent<MouseEvent>) => {
            e.stopPropagation();
            // A drag that orbits the camera is not a click.
            if (e.delta > CLICK_SLOP) return;
            onPick(plane);
          },
          ...(onPress && plane === chosen
            ? {
                onPointerDown: (e: ThreeEvent<PointerEvent>) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  onPress(e.point.clone(), [e.clientX, e.clientY], plane);
                },
                onPointerOver: () => {
                  if (document.body.style.cursor === "")
                    document.body.style.cursor = "grab";
                },
                onPointerOut: () => {
                  if (document.body.style.cursor === "grab")
                    document.body.style.cursor = "";
                },
              }
            : {}),
        }
      : { raycast: () => null };
  const tint = (plane: EntityId) =>
    plane === chosen ? CHOSEN_TINT : "#ffffff";
  return (
    <group position={[...room.position]} rotation={[0, room.yaw, 0]}>
      {floors.map((f, i) => (
        <mesh
          // biome-ignore lint/suspicious/noArrayIndexKey: a floor's outlines keep their order.
          key={`${f.id}-${i}`}
          geometry={f.geometry}
          renderOrder={-1}
          {...pointer(f.id)}
        >
          <meshStandardMaterial
            vertexColors
            color={tint(f.id)}
            side={FrontSide}
            // In the see-through pass even when solid, so it is drawn after the grid,
            // over it: the grid writes no depth, so the two never fight.
            transparent
            opacity={f.open ? 0.6 : 1}
            depthWrite={!f.open}
            polygonOffset
            polygonOffsetFactor={1}
            polygonOffsetUnits={1}
          />
        </mesh>
      ))}
      {walls.map((g, i) => {
        const span = room.walls[i];
        if (!span) return null;
        return (
          <mesh
            key={`${span.wall}~${span.floor}`}
            geometry={g}
            {...pointer(span.wall)}
          >
            {/* Drawn in the transparent pass; faded ends must not hide what is behind. */}
            <meshStandardMaterial
              vertexColors
              color={tint(span.wall)}
              side={FrontSide}
              transparent
              depthWrite={false}
            />
          </mesh>
        );
      })}
      {room.walls.flatMap((span) =>
        span.holes
          .filter((h) => h.window)
          .map((h) => (
            <Pane
              key={h.opening}
              corners={paneQuad(span, h)}
              opening={h.opening}
              selected={selected.has(h.opening)}
              onSelect={onSelect}
              onPress={onPress && selected.has(h.opening) ? onPress : undefined}
            />
          )),
      )}
    </group>
  );
}

const PANE_COLOUR = "#bcd7e6";

/**
 * A window's pane: faint glass filling its hole, seen from inside the room only, by which
 * the window is picked (see "Doors and windows" in the spec).
 */
function Pane({
  corners,
  opening,
  selected,
  onSelect,
  onPress,
}: {
  corners: readonly Vec3[];
  opening: EntityId;
  selected: boolean;
  onSelect: Props["onSelect"];
  onPress: StartDrag | undefined;
}) {
  const geometry = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute(
      "position",
      new BufferAttribute(new Float32Array(corners.flat()), 3),
    );
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    return g;
  }, [corners]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh
      geometry={geometry}
      {...(onSelect
        ? {
            onClick: (e: ThreeEvent<MouseEvent>) => {
              e.stopPropagation();
              if (e.delta > CLICK_SLOP) return;
              onSelect(opening, e.detail, adds(e.nativeEvent));
            },
            ...(onPress
              ? {
                  onPointerDown: (e: ThreeEvent<PointerEvent>) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    onPress(e.point.clone(), [e.clientX, e.clientY], opening);
                  },
                }
              : {}),
            onPointerOver: () => {
              if (document.body.style.cursor === "")
                document.body.style.cursor = onPress ? "grab" : "pointer";
            },
            onPointerOut: () => {
              if (
                document.body.style.cursor === "grab" ||
                document.body.style.cursor === "pointer"
              )
                document.body.style.cursor = "";
            },
          }
        : { raycast: () => null })}
    >
      <meshStandardMaterial
        color={selected ? CHOSEN_TINT : PANE_COLOUR}
        side={DoubleSide}
        transparent
        opacity={selected ? 0.55 : 0.3}
        depthWrite={false}
      />
    </mesh>
  );
}

/** A room being drawn: its corners as dots and the line through them, on the floor. */
function Sketch({ points }: { points: readonly Vec3[] }) {
  const lifted = points.map((p): Vec3 => [p[0], p[1] + 0.002, p[2]]);
  return (
    <group raycast={() => null}>
      {lifted.length > 1 && (
        <Line points={lifted} color={SKETCH_COLOUR} lineWidth={3} />
      )}
      {lifted.map((p, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: corners keep their order.
        <mesh key={i} position={p} raycast={() => null}>
          <sphereGeometry args={[i === 0 ? 0.06 : 0.04, 16, 8]} />
          <meshBasicMaterial color={SKETCH_COLOUR} />
        </mesh>
      ))}
    </group>
  );
}

const SKETCH_COLOUR = "#2f6fdf";

/** Half the side of the square of floor that takes the pointer while placing (metres). */
const FLOOR_REACH = 20;

/** An invisible floor at y = 0 that reports where the pointer is on it, and clicks. */
function Floor({
  onHover,
  onPick,
}: {
  onHover: (point: Vec3 | undefined, free?: boolean, ray?: Ray) => void;
  onPick: (point: Vec3 | undefined, free?: boolean, ray?: Ray) => void;
}) {
  // Option or Shift, as the pointer event tells it.
  const free = (e: ThreeEvent<PointerEvent | MouseEvent>) =>
    e.nativeEvent.altKey || e.nativeEvent.shiftKey;
  const ray = (e: ThreeEvent<PointerEvent | MouseEvent>): Ray => ({
    origin: [e.ray.origin.x, e.ray.origin.y, e.ray.origin.z],
    direction: [e.ray.direction.x, e.ray.direction.y, e.ray.direction.z],
  });
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a three.js object, not a DOM element; pointer events come from raycasting
    <mesh
      rotation={[-Math.PI / 2, 0, 0]}
      onPointerMove={(e) => {
        e.stopPropagation();
        onHover([e.point.x, 0, e.point.z], free(e), ray(e));
      }}
      onPointerOut={() => onHover(undefined)}
      onClick={(e) => {
        e.stopPropagation();
        // A drag that orbits the camera is not a click.
        if (e.delta > CLICK_SLOP) return;
        onPick([e.point.x, 0, e.point.z], free(e), ray(e));
      }}
    >
      <planeGeometry args={[FLOOR_REACH * 2, FLOOR_REACH * 2]} />
      <meshBasicMaterial
        transparent
        opacity={0}
        depthWrite={false}
        colorWrite={false}
      />
    </mesh>
  );
}

/** The radius of the sphere round the scene that takes the pointer where the floor does not. */
const BEYOND = 1000;

/**
 * An invisible sphere round the whole scene, behind everything, that takes the pointer
 * where the floor does not, such as high on a wall seen from a low camera: it reports no
 * point on the floor, only the pointer's ray, so a part that hangs on a wall can still be
 * placed where the ray meets one. The floor stops the pointer where it is hit, so this
 * hears only what misses it.
 */
function Beyond({
  onHover,
  onPick,
}: {
  onHover: (point: Vec3 | undefined, free?: boolean, ray?: Ray) => void;
  onPick: (point: Vec3 | undefined, free?: boolean, ray?: Ray) => void;
}) {
  const free = (e: ThreeEvent<PointerEvent | MouseEvent>) =>
    e.nativeEvent.altKey || e.nativeEvent.shiftKey;
  const ray = (e: ThreeEvent<PointerEvent | MouseEvent>): Ray => ({
    origin: [e.ray.origin.x, e.ray.origin.y, e.ray.origin.z],
    direction: [e.ray.direction.x, e.ray.direction.y, e.ray.direction.z],
  });
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a three.js object, not a DOM element; pointer events come from raycasting
    <mesh
      onPointerMove={(e) => {
        e.stopPropagation();
        onHover(undefined, free(e), ray(e));
      }}
      onPointerOut={() => onHover(undefined)}
      onClick={(e) => {
        e.stopPropagation();
        if (e.delta > CLICK_SLOP) return;
        onPick(undefined, free(e), ray(e));
      }}
    >
      <sphereGeometry args={[BEYOND, 16, 8]} />
      <meshBasicMaterial
        side={BackSide}
        transparent
        opacity={0}
        depthWrite={false}
        colorWrite={false}
      />
    </mesh>
  );
}

/**
 * Makes the ground grid write no depth: it lies a hair under the rooms' floors, too close
 * for the depth buffer to tell apart from afar, so the floors, drawn after it, cover it
 * rather than flicker with it.
 */
function writesNoDepth(grid: Mesh3 | null) {
  const material = grid?.material;
  if (material && !Array.isArray(material)) material.depthWrite = false;
}

/** The 3D view: parts as boxes from their envelopes or their assets, and spots to click. */
export function Viewport(props: Props) {
  const surfaces = new Set(props.spots.map((s) => s.ref.entity));
  // Where the last press was, so a drag that orbits is not taken for a click on nothing.
  const pressed = useRef<[number, number]>([0, 0]);
  const startDrag = useRef<StartDrag | undefined>(undefined);
  const press: StartDrag = (from, screen, part) =>
    startDrag.current?.(from, screen, part);
  const pick = props.onPressUnselected;
  const pressUnselected: StartDrag | undefined = pick
    ? (from, screen, part) => startDrag.current?.(from, screen, part, pick)
    : undefined;
  // The floor grid fades out at this distance, further when the camera frames from afar.
  const [fade, setFade] = useState(4);
  return (
    <Canvas
      camera={{ position: [1.3, 1.0, -1.45], fov: 40, near: 0.01, far: 200 }}
      onPointerDown={(e) => {
        pressed.current = [e.clientX, e.clientY];
      }}
      onPointerMissed={(e) => {
        // A click on empty space clears the selection; a drag that orbits does not, nor
        // a click that would add to it, which may just have missed a part.
        const [x, y] = pressed.current;
        const moved = Math.hypot(e.clientX - x, e.clientY - y);
        if (e.type !== "click" || moved > CLICK_SLOP) return;
        props.onMissed?.();
        if (!adds(e)) props.onSelect?.(undefined);
      }}
    >
      <CameraRef to={props.camera} />
      <CameraFramer
        frame={props.frame}
        parts={props.parts}
        rooms={roomBounds(props.rooms)}
        onFramed={(d) => setFade(Math.max(4, d * 3))}
      />
      <DragController drag={props.drag} start={startDrag} />
      <PaletteAim aiming={props.aiming} />
      <color attach="background" args={["#f4f4f2"]} />
      <ambientLight intensity={0.7} />
      <directionalLight position={[2, 3, 2]} intensity={1.6} />
      <directionalLight position={[-2, 1, -1]} intensity={0.4} />
      {/* First of the see-through things, so the walls, which write no depth, are
          drawn over it rather than under it. */}
      <Grid
        ref={writesNoDepth}
        renderOrder={-2}
        position={[0, -0.0005, 0]}
        args={[4, 4]}
        cellSize={0.032}
        sectionSize={0.32}
        cellColor="#dddddd"
        sectionColor="#bbbbbb"
        fadeDistance={fade}
        infiniteGrid
      />
      {props.rooms.map((r) => (
        <Room
          key={r.space}
          room={r}
          chosen={props.chosenPlane}
          onPick={props.onPickPlane}
          onPress={props.drag ? press : undefined}
          selected={props.selected}
          onSelect={props.onSelect}
        />
      ))}
      {props.parts.map((p) => (
        <Part
          key={p.key ?? p.id}
          part={p}
          colour={props.colourOf(p.type)}
          lit={p.id === props.highlight}
          selected={props.selected.has(p.id)}
          faded={props.faded.has(p.id)}
          blocking={surfaces.has(p.id)}
          onSelect={props.onSelect}
          onSelectAssembly={props.onSelectAssembly}
          onPress={
            props.selected.has(p.id)
              ? props.drag
                ? press
                : undefined
              : pressUnselected
          }
        />
      ))}
      {props.ghosts.map((p) => (
        <Part
          key={`ghost-${p.key ?? p.id}`}
          part={p}
          colour={props.colourOf(p.type)}
          ghost
          rejected={props.ghostsRejected}
        />
      ))}
      {(props.offered ?? []).map((o, i) => (
        <group
          key={`offered-${o.key}`}
          onPointerOver={(e) => {
            e.stopPropagation();
            props.onHoverOffered?.(i);
            document.body.style.cursor = "pointer";
          }}
          onPointerOut={() => {
            props.onHoverOffered?.(undefined);
            document.body.style.cursor = "";
          }}
        >
          {o.parts.map((p) => (
            <Part
              key={`offered-${o.key}-${p.key ?? p.id}`}
              part={p}
              colour={props.colourOf(p.type)}
              ghost
              lit={props.offerHovered === i}
              onSelect={() => props.onPickOffered?.(i)}
            />
          ))}
        </group>
      ))}
      {props.floor && <Floor {...props.floor} />}
      {props.floor && <Beyond {...props.floor} />}
      {props.sketch && <Sketch points={props.sketch} />}
      {props.spots.map((s) => (
        <SpotMarker
          key={s.key}
          spot={s}
          snug={props.snug.has(s.key)}
          hovered={props.hovered === s.key}
          onHover={props.onHover}
          onPick={props.onPick}
        />
      ))}
      <OrbitControls makeDefault />
    </Canvas>
  );
}
