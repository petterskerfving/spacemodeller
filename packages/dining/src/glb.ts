// Reading and writing the glTF binary container (.glb), enough to normalise and check the
// furniture assets. Only the JSON chunk is interpreted; the binary chunk is carried over.

import type { Vec3 } from "@space-model/core";

const MAGIC = 0x46546c67; // "glTF"
const JSON_CHUNK = 0x4e4f534a; // "JSON"
const BIN_CHUNK = 0x004e4942; // "BIN\0"

/** The parts of a glTF document this package reads or changes. */
export interface Gltf {
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: {
    name?: string;
    mesh?: number;
    children?: number[];
    translation?: number[];
    rotation?: number[];
    scale?: number[];
    matrix?: number[];
  }[];
  meshes?: { primitives: { attributes: Record<string, number> }[] }[];
  accessors?: { min?: number[]; max?: number[] }[];
  materials?: { name?: string; extensions?: Record<string, unknown> }[];
  [key: string]: unknown;
}

export interface Glb {
  readonly json: Gltf;
  /** The binary chunk, if any, unchanged. */
  readonly bin?: Uint8Array;
}

/** Reads a .glb file, or throws if it is not one. */
export function readGlb(bytes: Uint8Array): Glb {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== MAGIC)
    throw new Error("Not a glTF binary file");
  if (view.getUint32(4, true) !== 2)
    throw new Error("Only glTF 2.0 is supported");
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== JSON_CHUNK)
    throw new Error("The first chunk is not JSON");
  const json = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)),
  ) as Gltf;
  const next = 20 + jsonLength;
  if (
    next + 8 <= bytes.byteLength &&
    view.getUint32(next + 4, true) === BIN_CHUNK
  ) {
    const binLength = view.getUint32(next, true);
    return { json, bin: bytes.subarray(next + 8, next + 8 + binLength) };
  }
  return { json };
}

/** Writes a .glb file, padding the JSON with spaces and the binary with zeros. */
export function writeGlb({ json, bin }: Glb): Uint8Array {
  const pad = (n: number) => (4 - (n % 4)) % 4;
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = text.byteLength + pad(text.byteLength);
  const binLength = bin ? bin.byteLength + pad(bin.byteLength) : 0;
  const total = 12 + 8 + jsonLength + (bin ? 8 + binLength : 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, JSON_CHUNK, true);
  out.set(text, 20);
  out.fill(0x20, 20 + text.byteLength, 20 + jsonLength);
  if (bin) {
    const at = 20 + jsonLength;
    view.setUint32(at, binLength, true);
    view.setUint32(at + 4, BIN_CHUNK, true);
    out.set(bin, at + 8);
  }
  return out;
}

/** `v` turned by the unit quaternion `q` ([x, y, z, w], as glTF writes it). */
function rotate(q: readonly number[], v: readonly number[]): number[] {
  const [x = 0, y = 0, z = 0, w = 1] = q;
  const [a = 0, b = 0, c = 0] = v;
  // t = 2 (q.xyz × v); v' = v + w t + q.xyz × t
  const tx = 2 * (y * c - z * b);
  const ty = 2 * (z * a - x * c);
  const tz = 2 * (x * b - y * a);
  return [
    a + w * tx + (y * tz - z * ty),
    b + w * ty + (z * tx - x * tz),
    c + w * tz + (x * ty - y * tx),
  ];
}

/**
 * The axis-aligned bounds of the default scene, from the accessors' min and max with each
 * node's translation, rotation and scale applied. A rotation is taken only on a node
 * without children (the kit's plants are turned a quarter turn), where the bounds are
 * those of its box's eight corners turned: exact for quarter turns about an axis. Throws
 * on a rotated node with children, and on matrices, which the kit's models do not use.
 */
export function bounds(json: Gltf): { min: Vec3; max: Vec3 } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const visit = (index: number, offset: Vec3, factor: Vec3) => {
    const node = json.nodes?.[index];
    if (!node) throw new Error(`Missing node ${index}`);
    if (node.matrix) throw new Error(`Node ${index} has a matrix`);
    const r = node.rotation ?? [0, 0, 0, 1];
    const rotated = r[0] !== 0 || r[1] !== 0 || r[2] !== 0;
    if (rotated && (node.children?.length ?? 0) > 0)
      throw new Error(`Node ${index} is rotated and has children`);
    const s = node.scale ?? [1, 1, 1];
    const t = node.translation ?? [0, 0, 0];
    const f: Vec3 = [0, 1, 2].map(
      (k) => (factor[k] ?? 1) * (s[k] ?? 1),
    ) as unknown as Vec3;
    const o: Vec3 = [0, 1, 2].map(
      (k) => (offset[k] ?? 0) + (factor[k] ?? 1) * (t[k] ?? 0),
    ) as unknown as Vec3;
    if (node.mesh !== undefined) {
      const mesh = json.meshes?.[node.mesh];
      if (!mesh) throw new Error(`Missing mesh ${node.mesh}`);
      for (const primitive of mesh.primitives) {
        const position = primitive.attributes.POSITION;
        const accessor =
          position === undefined ? undefined : json.accessors?.[position];
        if (!accessor?.min || !accessor.max)
          throw new Error("A primitive has no POSITION bounds");
        const lo = accessor.min;
        const hi = accessor.max;
        for (let corner = 0; corner < 8; corner++) {
          // The corner in the node's own space, scaled, turned and moved (T R S), then
          // placed by the parents' offset and scale.
          const p = [0, 1, 2].map(
            (k) =>
              (s[k] ?? 1) * ((corner >> k) & 1 ? (hi[k] ?? 0) : (lo[k] ?? 0)),
          );
          const q = rotated ? rotate(r, p) : p;
          for (let k = 0; k < 3; k++) {
            const v =
              (offset[k] ?? 0) + (factor[k] ?? 1) * ((t[k] ?? 0) + (q[k] ?? 0));
            min[k] = Math.min(min[k] ?? Infinity, v);
            max[k] = Math.max(max[k] ?? -Infinity, v);
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child, o, f);
  };
  for (const root of json.scenes?.[json.scene ?? 0]?.nodes ?? [])
    visit(root, [0, 0, 0], [1, 1, 1]);
  if (!Number.isFinite(min[0])) throw new Error("The scene has no meshes");
  return { min: min as unknown as Vec3, max: max as unknown as Vec3 };
}

/**
 * Normalises a model to the platform's convention (see "Units and precision" in the
 * spec): scales it uniformly by `scale`, puts its origin at the bottom centre of its
 * bounds, and makes unlit materials lit. Each root node gets the same scale and offset.
 * The model's front must already face +z; this does not turn it.
 */
export function normalise(glb: Glb, scale: number): Glb {
  const json = structuredClone(glb.json);
  const before = bounds(json);
  const offset = [0, 1, 2].map((k) => {
    const lo = (before.min[k] ?? 0) * scale;
    const hi = (before.max[k] ?? 0) * scale;
    return k === 1 ? -lo : -(lo + hi) / 2;
  });
  for (const root of json.scenes?.[json.scene ?? 0]?.nodes ?? []) {
    const node = json.nodes?.[root];
    if (!node) continue;
    const s = node.scale ?? [1, 1, 1];
    const t = node.translation ?? [0, 0, 0];
    node.scale = s.map((v) => v * scale);
    node.translation = t.map((v, k) => v * scale + (offset[k] ?? 0));
  }
  const UNLIT = "KHR_materials_unlit";
  for (const material of json.materials ?? []) {
    if (material.extensions) {
      delete material.extensions[UNLIT];
      if (Object.keys(material.extensions).length === 0)
        delete material.extensions;
    }
  }
  for (const key of ["extensionsUsed", "extensionsRequired"] as const) {
    const list = json[key]?.filter((e) => e !== UNLIT);
    if (list && list.length > 0) json[key] = list;
    else delete json[key];
  }
  return glb.bin ? { json, bin: glb.bin } : { json };
}
