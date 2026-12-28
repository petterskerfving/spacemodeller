// Makes this package's models: a plain round black leg, 4 cm thick, in each height (see
// "Furniture domain: legs" in the spec). Run with `pnpm --filter @space-model/legs
// make-assets`; the files it writes are checked in.

import { writeFileSync } from "node:fs";
import { writeGlb } from "@space-model/dining/glb";
import { assetsFolder, legsCatalog } from "../src/index.js";

const SEGMENTS = 24;

/** A cylinder standing on its bottom centre: its sides shaded round, its ends flat. */
function cylinder(radius: number, height: number) {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const corner = (i: number) => {
    const a = (i / SEGMENTS) * 2 * Math.PI;
    return [Math.sin(a), Math.cos(a)] as const;
  };
  for (let i = 0; i <= SEGMENTS; i++) {
    const [x, z] = corner(i);
    for (const y of [0, height]) {
      positions.push(x * radius, y, z * radius);
      normals.push(x, 0, z);
    }
  }
  for (let i = 0; i < SEGMENTS; i++) {
    const a = i * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  for (const [y, up] of [
    [0, -1],
    [height, 1],
  ] as const) {
    const middle = positions.length / 3;
    positions.push(0, y, 0);
    normals.push(0, up, 0);
    for (let i = 0; i <= SEGMENTS; i++) {
      const [x, z] = corner(i);
      positions.push(x * radius, y, z * radius);
      normals.push(0, up, 0);
    }
    for (let i = 1; i <= SEGMENTS; i++)
      indices.push(
        middle,
        ...(up > 0
          ? [middle + i, middle + i + 1]
          : [middle + i + 1, middle + i]),
      );
  }
  return { positions, normals, indices };
}

for (const type of legsCatalog.types) {
  const [width, height] = type.envelope?.size ?? [0, 0];
  const radius = width / 2;
  const { positions, normals, indices } = cylinder(radius, height);
  const vertices = positions.length / 3;
  const bytes = new Uint8Array(
    [
      new Float32Array(positions),
      new Float32Array(normals),
      new Uint16Array(indices),
    ].flatMap((a) => [...new Uint8Array(a.buffer)]),
  );
  const size = vertices * 12;
  const json = {
    asset: { version: "2.0", generator: "space-modeller make-assets" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: type.id.split("@")[0] as string, mesh: 0 }],
    meshes: [
      {
        primitives: [
          { attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 },
        ],
      },
    ],
    materials: [
      {
        name: "black",
        pbrMetallicRoughness: {
          baseColorFactor: [0.02, 0.02, 0.02, 1],
          metallicFactor: 0,
          roughnessFactor: 0.6,
        },
      },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: vertices,
        type: "VEC3",
        min: [-radius, 0, -radius],
        max: [radius, height, radius],
      },
      { bufferView: 1, componentType: 5126, count: vertices, type: "VEC3" },
      {
        bufferView: 2,
        componentType: 5123,
        count: indices.length,
        type: "SCALAR",
      },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: size, target: 34962 },
      { buffer: 0, byteOffset: size, byteLength: size, target: 34962 },
      {
        buffer: 0,
        byteOffset: size * 2,
        byteLength: indices.length * 2,
        target: 34963,
      },
    ],
    buffers: [{ byteLength: bytes.byteLength }],
  };
  const file = new URL(`${type.id.split("@")[0]}.glb`, assetsFolder);
  writeFileSync(file, writeGlb({ json, bin: bytes }));
}
