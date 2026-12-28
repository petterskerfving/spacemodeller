// The 3D projection: what to draw for a model. Reads the model, never changes it.

import {
  type Place,
  placedParts,
  placement,
  placesFor,
  type Ray,
  surfaceHit,
  worldOf,
} from "@space-model/authoring";
import {
  coveredHoles,
  crossedObstacles,
  type EntityId,
  type Model,
  type ModelReference,
  modelReferenceOf,
  type TypeRef,
  type Vec3,
} from "@space-model/core";
import {
  doorMatchesIn,
  doorMatchOf,
  type FloorOutline,
  isDoor,
  matchOfDoor,
  openingOf,
  openingSize,
  otherSide,
  planeOf,
  ROOM_REACH,
  reportSpace,
  reportStorey,
  roomOfDoor,
  spacesIn,
  spaceView,
  storeysIn,
  WALL,
  type WallHole,
  type WallSpan,
  wallEdgeOf,
  wallLine,
  windowGroupOf,
  windowsIn,
} from "@space-model/products/modules";
import { ShapeUtils, Vector2 } from "three";

/** A connector the picked part could attach to, where it is in the world. */
export type Spot = Place;

/** Where a new part of `type` could go; a hint for the pointer, the core decides. */
export function spots(model: Model, type: TypeRef): Spot[] {
  return placesFor(model, type);
}

export interface PartView {
  /** The entity picked: for a part of a model placed by reference, the reference. */
  readonly id: EntityId;
  /** Tells apart parts drawn for one entity, such as a reference's; else the id. */
  readonly key?: string;
  readonly type: TypeRef;
  readonly position: Vec3;
  readonly yaw: number;
  /** The type's envelope, drawn as a box: the spec's bounding-box representation. */
  readonly size: Vec3;
  /** The envelope's low corner relative to the part's origin. */
  readonly min: Vec3;
  /**
   * The first side of a door matched between rooms: its model's frame is stretched this
   * far back, across the wall to the other room's face (see "Connecting rooms through
   * doors" in the spec).
   */
  readonly stretch?: number;
  /** The second side of a matched door, drawn by the first: picked, never drawn. */
  readonly drawnByOtherSide?: boolean;
}

/** Placed parts with an envelope, in a stable order. */
export function parts(model: Model): PartView[] {
  const out: PartView[] = [];
  // A matched door is one door: its first side draws it across the depth.
  const stretched = new Map<EntityId, number>();
  const drawnElsewhere = new Set<EntityId>();
  for (const match of doorMatchesIn(model)) {
    const m = doorMatchOf(model, match);
    if (!m) continue;
    stretched.set(m.doors[0], m.depth);
    drawnElsewhere.add(m.doors[1]);
  }
  // A window is drawn by its wall, a hole with a pane of glass, and picked by that pane:
  // not as a part of its own too, though it has a type since it mates its wall.
  const panes = new Set(
    rooms(model).flatMap((r) =>
      r.walls.flatMap((w) =>
        w.holes.filter((h) => h.window).map((h) => h.opening),
      ),
    ),
  );
  for (const [id, entity] of model.entities) {
    if (panes.has(id)) continue;
    const type = entity.components.instanceOf;
    const envelope = type ? model.types.get(type)?.envelope : undefined;
    const at = type && envelope ? placement(model, id) : undefined;
    if (!type || !envelope || !at) continue;
    out.push({
      id,
      type,
      position: at.position,
      yaw: at.yaw,
      size: envelope.size,
      min: envelope.min ?? [0, 0, 0],
      ...(stretched.has(id) ? { stretch: stretched.get(id) as number } : {}),
      ...(drawnElsewhere.has(id) ? { drawnByOtherSide: true } : {}),
    });
  }
  return out;
}

/** The referenced model a reference shows, once it is loaded. */
export type Referenced = (reference: ModelReference) => Model | undefined;

/**
 * The parts of the models placed by reference in `model`, each where its reference puts
 * it, picked as the reference (see "Placing a model by reference" in the spec).
 */
export function referencedParts(
  model: Model,
  referenced: Referenced,
): PartView[] {
  const out: PartView[] = [];
  for (const id of model.entities.keys()) {
    const reference = modelReferenceOf(model, id);
    const at = reference && placement(model, id);
    const inner = reference && referenced(reference);
    if (!reference || !at || !inner) continue;
    if (reference.group !== undefined && !inner.entities.has(reference.group))
      continue;
    for (const part of placedParts(inner, reference.group)) {
      const type = inner.entities.get(part)?.components.instanceOf;
      const envelope = type ? inner.types.get(type)?.envelope : undefined;
      const there = type && envelope ? placement(inner, part) : undefined;
      if (!type || !envelope || !there) continue;
      const world = worldOf(at, there);
      out.push({
        id,
        key: `${id}/${part}`,
        type,
        position: world.position,
        yaw: world.yaw,
        size: envelope.size,
        min: envelope.min ?? [0, 0, 0],
      });
    }
  }
  return out;
}

/** The parts, each moved by `by` (metres, in the world): where a drag would take them. */
export function shifted(parts: readonly PartView[], by: Vec3): PartView[] {
  return parts.map((p) => ({
    ...p,
    position: [
      p.position[0] + by[0],
      p.position[1] + by[1],
      p.position[2] + by[2],
    ],
  }));
}

/** An axis-aligned box in the world. */
export interface Bounds {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** Rotates about the vertical axis; positive yaw turns +z towards +x, as in the core. */
function rotateY(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/**
 * The world box around the parts' boxes, each turned by its yaw, or undefined for none.
 * Only parts whose id is in `only` count, when it is given.
 */
export function boundsOf(
  parts: readonly PartView[],
  only?: ReadonlySet<EntityId>,
): Bounds | undefined {
  let min: Vec3 | undefined;
  let max: Vec3 | undefined;
  for (const p of parts) {
    if (only && !only.has(p.id)) continue;
    for (const cx of [0, 1])
      for (const cy of [0, 1])
        for (const cz of [0, 1]) {
          const local: Vec3 = [
            p.min[0] + cx * p.size[0],
            p.min[1] + cy * p.size[1],
            p.min[2] + cz * p.size[2],
          ];
          const r = rotateY(local, p.yaw);
          const w: Vec3 = [
            p.position[0] + r[0],
            p.position[1] + r[1],
            p.position[2] + r[2],
          ];
          const lo: Vec3 = min ?? w;
          const hi: Vec3 = max ?? w;
          min = [
            Math.min(lo[0], w[0]),
            Math.min(lo[1], w[1]),
            Math.min(lo[2], w[2]),
          ];
          max = [
            Math.max(hi[0], w[0]),
            Math.max(hi[1], w[1]),
            Math.max(hi[2], w[2]),
          ];
        }
  }
  return min && max ? { min, max } : undefined;
}

/** What an empty model frames: a patch of floor around the origin. */
export const EMPTY_BOUNDS: Bounds = { min: [-1, 0, -1], max: [1, 0.8, 1] };

/**
 * The raised front-quarter angle the camera frames from when the page opens: from the
 * target towards the camera, as the demo has always been seen.
 */
export const OPENING_DIRECTION: Vec3 = [0.98, 0.64, -1.59];

/** Never closer than this to what is framed (metres), so a small part is not filled in. */
const MIN_DISTANCE = 0.6;
/** How much room to leave around what is framed: 1 is a tight fit. */
const MARGIN = 1.2;

/**
 * Where to put the camera to see all of `bounds`: aimed at its middle, back along
 * `direction` (from the target towards the camera) far enough that the sphere around
 * the box fits the narrower of the view's two angles, with a margin. `fov` is
 * the vertical field of view in degrees; `aspect` is width over height.
 */
export function frameView(
  bounds: Bounds,
  direction: Vec3,
  fov: number,
  aspect: number,
): { target: Vec3; position: Vec3; distance: number } {
  const target: Vec3 = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];
  const radius =
    Math.hypot(
      bounds.max[0] - bounds.min[0],
      bounds.max[1] - bounds.min[1],
      bounds.max[2] - bounds.min[2],
    ) / 2;
  const vertical = (fov * Math.PI) / 180;
  const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * aspect);
  const half = Math.min(vertical, horizontal) / 2;
  const distance = Math.max(MIN_DISTANCE, (radius / Math.sin(half)) * MARGIN);
  const length = Math.hypot(...direction) || 1;
  const position: Vec3 = [
    target[0] + (direction[0] / length) * distance,
    target[1] + (direction[1] / length) * distance,
    target[2] + (direction[2] / length) * distance,
  ];
  return { target, position, distance };
}

// Rooms: what the architecture domain says to draw for each space, in the space's frame,
// and the triangles for it. Walls have no height in the model until a ceiling bounds
// them, so they are drawn WALL_HEIGHT high; unbounded planes are cut ROOM_REACH past
// what is known, and fade out towards the cut. See "Drawing rooms" in the spec.

/** How high walls are drawn (metres): a drawing height only, never stored. */
export const WALL_HEIGHT = 2.4;
/** How far rooms are drawn past what is known: past a corner, and with none. */
export { ROOM_REACH };

export interface RoomView {
  readonly space: EntityId;
  /** Where the space's frame is in the world. */
  readonly position: Vec3;
  readonly yaw: number;
  readonly walls: readonly WallSpan[];
  readonly floors: readonly FloorOutline[];
}

/** The placed spaces, each with what to draw for it. */
export function rooms(model: Model): RoomView[] {
  const out: RoomView[] = [];
  for (const space of spacesIn(model)) {
    const at = placement(model, space);
    if (!at) continue;
    const view = spaceView(model, space, ROOM_REACH);
    out.push({
      space,
      position: at.position,
      yaw: at.yaw,
      walls: view.walls,
      floors: view.floors,
    });
  }
  return out;
}

/** Triangles to draw: positions (x, y, z), colours (r, g, b, a), three indices each. */
export interface Mesh {
  readonly positions: number[];
  readonly colours: number[];
  readonly indices: number[];
}

const plus = (a: Vec3, b: Vec3): Vec3 => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
const minus = (a: Vec3, b: Vec3): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const times = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** From a wall's foot to its top: WALL_HEIGHT up, along the wall's own slope. */
export function wallRise(span: WallSpan): Vec3 {
  const steep = span.up[1];
  return times(span.up, steep > 0.2 ? WALL_HEIGHT / steep : WALL_HEIGHT);
}

/** Orders each triangle's corners so it faces along `normal`: drawn from that side only. */
function facing(mesh: Mesh, normal: Vec3): Mesh {
  const at = (i: number): Vec3 => [
    mesh.positions[3 * i] as number,
    mesh.positions[3 * i + 1] as number,
    mesh.positions[3 * i + 2] as number,
  ];
  const indices = [...mesh.indices];
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]] as [
      number,
      number,
      number,
    ];
    const n = cross3(minus(at(b), at(a)), minus(at(c), at(a)));
    if (dot3(n, normal) < 0) {
      indices[t + 1] = c;
      indices[t + 2] = b;
    }
  }
  return { ...mesh, indices };
}

/** How far in from a cut end a wall fades out over (metres). */
export const FADE = 1;

/**
 * A wall's face, seen from inside the space only: solid between corners, fading out to
 * nothing over the last FADE metres towards an end that is cut rather than ended by a
 * corner.
 */
export function wallMesh(span: WallSpan, rgb: Vec3): Mesh {
  if (span.holes.length > 0) return holedWallMesh(span, rgb);
  const rise = wallRise(span);
  const run = minus(span.to, span.from);
  const length = Math.hypot(...run);
  const at = (d: number): Vec3 => plus(span.from, times(run, d / length));
  // Where the fades begin, never past the middle of a short wall.
  const half = length / 2;
  const feet: [Vec3, number][] = [[span.from, span.openFrom ? 0 : 1]];
  if (span.openFrom) feet.push([at(Math.min(FADE, half)), 1]);
  if (
    span.openTo &&
    length - FADE > (span.openFrom ? Math.min(FADE, half) : 0)
  ) {
    feet.push([at(Math.max(length - FADE, half)), 1]);
  }
  feet.push([span.to, span.openTo ? 0 : 1]);
  const positions: number[] = [];
  const colours: number[] = [];
  for (const [foot, alpha] of feet) {
    for (const p of [foot, plus(foot, rise)]) {
      positions.push(...p);
      colours.push(...rgb, alpha);
    }
  }
  const indices: number[] = [];
  for (let i = 0; i + 1 < feet.length; i++) {
    const [b0, t0, b1, t1] = [2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 3];
    indices.push(b0, b1, t1, b0, t1, t0);
  }
  return facing({ positions, colours, indices }, span.normal);
}

/**
 * A wall with doors and windows cut out of it, as `wallMesh` draws it otherwise: in
 * vertical strips between every hole's sides and where the fades begin, each strip
 * solid where no hole crosses it, so a hole that meets the floor (a door) needs nothing
 * special.
 */
function holedWallMesh(span: WallSpan, rgb: Vec3): Mesh {
  const rise = wallRise(span);
  const height = Math.hypot(...rise);
  const run = minus(span.to, span.from);
  const length = Math.hypot(...run);
  const up = times(rise, 1 / height);
  const at = (u: number, v: number): Vec3 =>
    plus(plus(span.from, times(run, u / length)), times(up, v));
  const half = length / 2;
  const fadeFrom = Math.min(FADE, half);
  const fadeTo = Math.max(length - FADE, half);
  const alpha = (u: number) =>
    Math.min(
      span.openFrom ? Math.min(1, u / fadeFrom) : 1,
      span.openTo ? Math.min(1, (length - u) / (length - fadeTo)) : 1,
    );
  const cuts = new Set([0, length]);
  if (span.openFrom) cuts.add(fadeFrom);
  if (span.openTo) cuts.add(fadeTo);
  for (const h of span.holes) {
    for (const u of [h.from, h.to]) if (u > 0 && u < length) cuts.add(u);
  }
  const us = [...cuts].sort((a, b) => a - b);
  const positions: number[] = [];
  const colours: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i + 1 < us.length; i++) {
    const u0 = us[i] as number;
    const u1 = us[i + 1] as number;
    if (u1 - u0 < 1e-9) continue;
    const middle = (u0 + u1) / 2;
    // The heights the holes take out of this strip, then the solid pieces between.
    const gaps = span.holes
      .filter((h) => h.from < middle && middle < h.to)
      .map((h): [number, number] => [
        Math.max(0, h.bottom),
        Math.min(height, h.top),
      ])
      .filter(([lo, hi]) => hi > lo)
      .sort((a, b) => a[0] - b[0]);
    let v = 0;
    const pieces: [number, number][] = [];
    for (const [lo, hi] of gaps) {
      if (lo > v) pieces.push([v, lo]);
      v = Math.max(v, hi);
    }
    if (v < height) pieces.push([v, height]);
    for (const [v0, v1] of pieces) {
      const base = positions.length / 3;
      for (const [u, w] of [
        [u0, v0],
        [u0, v1],
        [u1, v0],
        [u1, v1],
      ] as const) {
        positions.push(...at(u, w));
        colours.push(...rgb, alpha(u));
      }
      indices.push(base, base + 2, base + 3, base, base + 3, base + 1);
    }
  }
  return facing({ positions, colours, indices }, span.normal);
}

/** A window's pane, to pick it by: a quad filling its hole, in the space's frame. */
export function paneQuad(span: WallSpan, hole: WallHole): Vec3[] {
  const rise = wallRise(span);
  const height = Math.hypot(...rise);
  const run = minus(span.to, span.from);
  const length = Math.hypot(...run);
  const up = times(rise, 1 / height);
  // A hair inside the room, so it is never hidden in the wall's own plane.
  const inward = times(span.normal, 0.002);
  const at = (u: number, v: number): Vec3 =>
    plus(plus(plus(span.from, times(run, u / length)), times(up, v)), inward);
  const top = Math.min(height, hole.top);
  return [
    at(hole.from, hole.bottom),
    at(hole.to, hole.bottom),
    at(hole.to, top),
    at(hole.from, top),
  ];
}

/** A floor's face, seen from above only. */
export function floorMesh(
  outline: FloorOutline,
  rgba: readonly number[],
): Mesh {
  const normal = outline.normal;
  // Triangulated in the plane's own axes, so a floor that is not level works too.
  const a = cross3(normal, Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]);
  const b = cross3(normal, a);
  const flat = outline.points.map((p) => new Vector2(dot3(p, a), dot3(p, b)));
  const triangles = ShapeUtils.triangulateShape(flat, []);
  return facing(
    {
      positions: outline.points.flatMap((p) => [...p]),
      colours: outline.points.flatMap(() => [...rgba]),
      indices: triangles.flat(),
    },
    normal,
  );
}

function turned(v: Vec3, yaw: number): Vec3 {
  return rotateY(v, yaw);
}

/** The world box around what the rooms draw, or undefined for none. */
export function roomBounds(rooms: readonly RoomView[]): Bounds | undefined {
  const points: Vec3[] = [];
  for (const room of rooms) {
    const world = (p: Vec3) => plus(room.position, turned(p, room.yaw));
    for (const w of room.walls) {
      const rise = wallRise(w);
      for (const p of [w.from, w.to])
        points.push(world(p), world(plus(p, rise)));
    }
    for (const f of room.floors)
      for (const p of f.points) points.push(world(p));
  }
  if (points.length === 0) return undefined;
  return {
    min: [0, 1, 2].map((i) =>
      Math.min(...points.map((p) => p[i] as number)),
    ) as unknown as Vec3,
    max: [0, 1, 2].map((i) =>
      Math.max(...points.map((p) => p[i] as number)),
    ) as unknown as Vec3,
  };
}

/** The box around both, or whichever there is. */
export function unionBounds(
  a: Bounds | undefined,
  b: Bounds | undefined,
): Bounds | undefined {
  if (!a || !b) return a ?? b;
  return {
    min: [
      Math.min(a.min[0], b.min[0]),
      Math.min(a.min[1], b.min[1]),
      Math.min(a.min[2], b.min[2]),
    ],
    max: [
      Math.max(a.max[0], b.max[0]),
      Math.max(a.max[1], b.max[1]),
      Math.max(a.max[2], b.max[2]),
    ],
  };
}

/** A plane's role (wall, floor or ceiling), or undefined when it is not a plane (any more). */
export function planeRole(
  model: Model,
  plane: EntityId,
): "wall" | "floor" | "ceiling" | undefined {
  return planeOf(model, plane)?.role;
}

/** A plane picked in the view, in words: a wall with its length, a floor with its room. */
export function planeSummary(
  model: Model,
  plane: EntityId,
): string | undefined {
  const value = planeOf(model, plane);
  const space = model.entities.get(plane)?.components.parent;
  if (!value || space === undefined) return undefined;
  const name = (id: EntityId) => model.entities.get(id)?.components.label ?? id;
  const report = reportSpace(model, space);
  if (value.role === "wall") {
    const wall = report.walls.find((w) => w.wall === plane);
    const length =
      wall?.length !== undefined
        ? `${Number(wall.length.toFixed(3))} m`
        : "open, running on without end";
    return `Wall ${name(plane)} of ${name(space)}: ${length}.`;
  }
  const role = value.role === "floor" ? "Floor" : "Ceiling";
  return `${role} ${name(plane)} of ${name(space)}, which is ${report.status}.`;
}

/** The way a wall faces, in the world: its plane's normal turned with its space. */
export function wallFacing(model: Model, wall: EntityId): Vec3 | undefined {
  const value = planeOf(model, wall);
  const space = model.entities.get(wall)?.components.parent;
  if (value?.role !== "wall" || space === undefined) return undefined;
  const at = placement(model, space);
  if (!at) return undefined;
  const [x, , z] = value.normal;
  const c = Math.cos(at.yaw);
  const s = Math.sin(at.yaw);
  return [c * x + s * z, 0, -s * x + c * z];
}

/** The first of `room-1`, `room-2`, … not taken, for a room drawn in the view. */
export function nextRoomId(model: Model): EntityId {
  for (let n = 1; ; n++) {
    if (!model.entities.has(`room-${n}`)) return `room-${n}`;
  }
}

/** The first of `<space>-w1`, `<space>-w2`, … not taken, for a wall drawn in the view. */
export function nextWallId(model: Model, space: EntityId): EntityId {
  for (let n = 1; ; n++) {
    if (!model.entities.has(`${space}-w${n}`)) return `${space}-w${n}`;
  }
}

/** Metres to two decimals, as "1.25 m". */
export const metres = (m: number): string => `${Number(m.toFixed(2))} m`;

/**
 * What the status line says while a wall moves: how far, which way, and the room's width
 * across it where a wall faces it.
 */
export function wallMoveSummary(
  model: Model,
  wall: EntityId,
  by: number,
): string {
  const name = model.entities.get(wall)?.components.label ?? wall;
  const cm = Math.round(Math.abs(by) * 100);
  const moved =
    cm === 0
      ? `Wall ${name} where it was`
      : `Wall ${name} moved ${by > 0 ? "in" : "out"} ${cm} cm`;
  const space = model.entities.get(wall)?.components.parent;
  const width =
    space === undefined
      ? undefined
      : reportSpace(model, space).widths.find((w) => w.walls.includes(wall));
  return width
    ? `${moved}; the room is ${metres(width.width)} across it.`
    : `${moved}.`;
}

/**
 * Where a drag takes an opening: `offset` is how far the pointer went from where it was
 * pressed, `from`, in the world. Along its wall for both, or along `onto`, another wall of
 * its room the pointer went over (see "Doors and windows" in the spec: a drag goes round
 * a corner): there it keeps the same place under the pointer as on its own wall. Up or
 * down for a window only, each to 1 cm. The values are where it would be, not how far it
 * moved; `wall` only where it is not its own.
 */
export function openingDragTo(
  model: Model,
  opening: EntityId,
  offset: Vec3,
  onto?: { readonly wall: EntityId; readonly from: Vec3 },
): { along: number; sill?: number; wall?: EntityId } | undefined {
  const value = openingOf(model, opening);
  const size = openingSize(model, opening);
  const line = value && wallLine(model, value.plane);
  const at = line && placement(model, line.space);
  if (!value || !size || !line || !at) return undefined;
  const step = (v: number) => Math.round(v * 100) / 100 + 0;
  const other =
    onto && onto.wall !== value.plane
      ? alongWall(model, onto.wall, [
          onto.from[0] + offset[0],
          onto.from[1] + offset[1],
          onto.from[2] + offset[2],
        ])
      : undefined;
  const grab =
    onto && other !== undefined
      ? (alongWall(model, value.plane, onto.from) ?? value.along) - value.along
      : 0;
  const along =
    other !== undefined
      ? step(other - grab)
      : value.along + step(dot3(offset, rotateY(line.direction, at.yaw)));
  const wall = other !== undefined && onto ? { wall: onto.wall } : {};
  if (isDoor(model, opening)) return { along, ...wall };
  const rise = dot3(offset, rotateY(line.up, at.yaw));
  // A window in its room's group leaves it when moved up or down, so a drag along the
  // wall that strays a little up or down keeps it in.
  const grouped = inGroup(model, opening);
  if (grouped && Math.abs(rise) < UNGROUP_RISE) return { along, ...wall };
  return { along, sill: Math.max(0, size.sill + step(rise)), ...wall };
}

/** Where `point`, in the world, is along `wall`, as its openings are measured. */
function alongWall(
  model: Model,
  wall: EntityId,
  point: Vec3,
): number | undefined {
  const line = wallLine(model, wall);
  const at = line && placement(model, line.space);
  if (!line || !at) return undefined;
  const start = worldOf(at, { position: line.point, yaw: 0 }).position;
  return dot3(
    [point[0] - start[0], point[1] - start[1], point[2] - start[2]],
    rotateY(line.direction, at.yaw),
  );
}

/**
 * The wall of `space` that `ray` meets first from inside the room, within the wall's ends
 * and above its floor, and where, in the world: the wall under the pointer.
 */
export function wallAimedAt(
  model: Model,
  space: EntityId,
  ray: Ray,
): { wall: EntityId; point: Vec3 } | undefined {
  let best: { wall: EntityId; point: Vec3; distance: number } | undefined;
  for (const [id, e] of model.entities) {
    if (e.components.parent !== space) continue;
    const edge = wallEdgeOf(model, id);
    const line = edge === undefined ? undefined : wallLine(model, id);
    if (edge === undefined || !line) continue;
    const hit = surfaceHit(
      model,
      { entity: edge, connector: WALL },
      ray.origin,
      ray.direction,
    );
    if (!hit?.fromFront || hit.up < 0) continue;
    const [lo, hi] = line.ends ?? [-Infinity, Infinity];
    if (hit.along < lo || hit.along > hi) continue;
    if (best && best.distance <= hit.distance) continue;
    const n = Math.hypot(...ray.direction);
    const d = ray.direction.map((v) => v / n) as unknown as Vec3;
    best = {
      wall: id,
      distance: hit.distance,
      point: [
        ray.origin[0] + d[0] * hit.distance,
        ray.origin[1] + d[1] * hit.distance,
        ray.origin[2] + d[2] * hit.distance,
      ],
    };
  }
  return best && { wall: best.wall, point: best.point };
}

/** Whether a window is in its room's window group. */
const inGroup = (model: Model, opening: EntityId): boolean =>
  windowGroupOf(model, model.entities.get(opening)?.components.parent ?? "") !==
  undefined;

/**
 * How far, in the world, an opening moves to be `to.along` along its wall and, for a
 * window, `to.sill` above the floor: the offset the transform intent is asked to move it
 * by (see "Doors and windows" in the spec).
 */
export function openingOffset(
  model: Model,
  opening: EntityId,
  to: {
    readonly along: number;
    readonly sill?: number | undefined;
    readonly wall?: EntityId | undefined;
  },
): Vec3 | undefined {
  const value = openingOf(model, opening);
  if (!value) return undefined;
  const from = onWall(model, value.plane, value.along, value.sill);
  const there = onWall(
    model,
    to.wall ?? value.plane,
    to.along,
    to.sill ?? value.sill,
  );
  if (!from || !there) return undefined;
  return [there[0] - from[0], there[1] - from[1], there[2] - from[2]];
}

/** The point `along` the junction of `wall` and `up` above it, in the world. */
function onWall(
  model: Model,
  wall: EntityId,
  along: number,
  up: number,
): Vec3 | undefined {
  const line = wallLine(model, wall);
  const at = line && placement(model, line.space);
  if (!line || !at) return undefined;
  const local = [0, 1, 2].map(
    (i) =>
      (line.point[i] as number) +
      (line.direction[i] as number) * along +
      (line.up[i] as number) * up,
  ) as unknown as Vec3;
  return worldOf(at, { position: local, yaw: 0 }).position;
}

/**
 * How far a drag must go up or down to take a window out of its room's group, or to move
 * a window group up or down.
 */
export const UNGROUP_RISE = 0.05;

/**
 * Where a drag takes a window group, pressed on its `window`: `offset` is how far the
 * pointer went on that window's wall, in the world. Every window of the group slides `by`
 * along its own wall, as far as the pointer went along the pressed one's, and the group
 * goes up or down to `sill`, not below the floor; each to 1 cm. As for a window of the
 * group dragged alone, a drag that strays less than `UNGROUP_RISE` up or down keeps the
 * group's height, so a slide does not move it a little up or down too.
 */
export function windowGroupDragTo(
  model: Model,
  group: EntityId,
  window: EntityId,
  offset: Vec3,
): { by: number; sill?: number } | undefined {
  const value = windowGroupOf(model, group);
  const plane = openingOf(model, window)?.plane;
  const line = plane === undefined ? undefined : wallLine(model, plane);
  const at = line && placement(model, line.space);
  if (!value || !line || !at) return undefined;
  if (model.entities.get(window)?.components.parent !== group) return undefined;
  const step = (v: number) => Math.round(v * 100) / 100 + 0;
  const by = step(dot3(offset, rotateY(line.direction, at.yaw)));
  const rise = dot3(offset, rotateY(line.up, at.yaw));
  if (Math.abs(rise) < UNGROUP_RISE) return { by };
  return { by, sill: Math.max(0, step(value.sill + rise)) };
}

/** A window group in words, for the status line when it is selected. */
export function windowGroupSummary(
  model: Model,
  group: EntityId,
): string | undefined {
  const value = windowGroupOf(model, group);
  if (!value) return undefined;
  const n = windowsIn(model, group).length;
  const room = model.entities.get(group)?.components.parent;
  const name = (id: EntityId) => model.entities.get(id)?.components.label ?? id;
  return `${n === 1 ? "the window" : `all ${n} windows`} of ${room === undefined ? "the room" : name(room)}, ${metres(value.width)} wide and ${metres(value.height)} high, ${metres(value.sill)} above the floor.`;
}

/** An opening in words, for the status line when it is selected. */
export function openingSummary(
  model: Model,
  opening: EntityId,
): string | undefined {
  const value = openingOf(model, opening);
  const size = openingSize(model, opening);
  if (!value || !size) return undefined;
  const name = (id: EntityId) => model.entities.get(id)?.components.label ?? id;
  const door = isDoor(model, opening);
  const type = model.entities.get(opening)?.components.instanceOf;
  const label = door
    ? (model.types.get(type ?? "")?.label ?? "Door")
    : "Window";
  const grouped = !door && inGroup(model, opening);
  const partner = door ? otherSide(model, opening) : undefined;
  const match = partner === undefined ? undefined : matchOfDoor(model, opening);
  const depth =
    match === undefined ? undefined : doorMatchOf(model, match)?.depth;
  const shared =
    partner === undefined || depth === undefined
      ? ""
      : ` It is one door with ${name(partner)} in ${name(roomOfDoor(model, partner) ?? "")}, through a wall ${metres(depth)} thick.`;
  return `${label} ${name(opening)} in wall ${name(value.plane)}, ${metres(size.width)} wide and ${metres(size.height)} high${door ? "" : `, ${metres(size.sill)} above the floor${grouped ? ", with the other windows of its room" : ", on its own"}`}.${shared}`;
}

/** A storey's warning for people, with the parts to select for it, if any. */
export interface StoreyWarning {
  readonly key: string;
  readonly text: string;
  readonly entities: readonly EntityId[];
}

/**
 * What the storeys of a model warn of, in words: matched doors whose sides drifted
 * apart, rooms whose walls cut into each other, floors off their storey's height (see
 * "Connecting rooms through doors" in the spec), parts through a wall and parts on a wall
 * in front of a window. Advice,
 * never a refusal.
 */
export function storeyWarnings(model: Model): StoreyWarning[] {
  const name = (id: EntityId) => model.entities.get(id)?.components.label ?? id;
  const cm = (m: number) => `${Math.round(m * 100)} cm`;
  const out: StoreyWarning[] = [];
  for (const storey of storeysIn(model)) {
    const report = reportStorey(model, storey);
    for (const d of report.drifts) {
      const doors = doorMatchOf(model, d.match)?.doors ?? [];
      out.push({
        key: `drift/${d.match}`,
        text: `The two sides of door ${doors.map(name).join(" and ")} are ${d.apart < 0.005 ? "turned" : `${cm(d.apart)} out`}; move a wall so they face each other again.`,
        entities: doors,
      });
    }
    for (const o of report.overlaps) {
      out.push({
        key: `overlap/${o.rooms.join("/")}`,
        text: `The walls of ${name(o.rooms[0])} and ${name(o.rooms[1])} cut into each other; a measurement is wrong somewhere.`,
        entities: [],
      });
    }
    for (const l of report.offLevel) {
      out.push({
        key: `level/${l.room}`,
        text: `The floor of ${name(l.room)} is ${cm(Math.abs(l.height))} ${l.height > 0 ? "above" : "below"} the rest of its storey.`,
        entities: [],
      });
    }
  }
  // Parts through a wall, saved before walls kept furniture out (see "Walls keep
  // furniture out" in the spec).
  for (const c of crossedObstacles(model)) {
    out.push({
      key: `through/${c.entity}`,
      text: `${name(c.entity)} goes through wall ${name(c.obstacle)}; move it clear of the wall.`,
      entities: [c.entity],
    });
  }
  // Parts on a wall in front of its doors and windows: advice for what stands on the
  // floor, and for what hangs, only in a model saved before it was refused (see "Wall
  // furniture leaves windows clear" in the spec).
  for (const c of coveredHoles(model)) {
    const hole = name(c.hole ?? c.obstacle);
    out.push({
      key: `covers/${c.entity}/${c.hole ?? c.obstacle}`,
      text: c.refused
        ? `${name(c.entity)} hangs in front of ${hole}; move it clear.`
        : `${name(c.entity)} stands in front of ${hole}. Keep doors and windows clear of the furniture along their wall.`,
      entities: [c.entity, ...(c.hole !== undefined ? [c.hole] : [])],
    });
  }
  return out;
}
