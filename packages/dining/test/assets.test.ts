import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { bounds, normalise, readGlb, writeGlb } from "../src/glb.js";
import { assetFor, assetManifest, diningCatalog } from "../src/index.js";

/** How far an asset may reach past its type's envelope, or fall short of it (metres). */
const TOLERANCE = 0.005;

const assetPath = (file: string) =>
  resolve(import.meta.dirname, "../assets", file);

describe("the asset manifest", () => {
  it("names a file for every type, for the proxy and real-time purposes", () => {
    for (const type of diningCatalog.types) {
      expect(assetFor(type.id, "proxy"), type.id).toBeDefined();
      expect(assetFor(type.id, "real-time"), type.id).toBeDefined();
    }
    expect(assetFor("table@1", "high-resolution")).toBeUndefined();
    expect(assetFor("sofa@1", "proxy")).toBeUndefined();
  });

  it("names only files that are in the package, with their licence", () => {
    expect(existsSync(assetPath("License.txt"))).toBe(true);
    for (const entry of assetManifest) {
      expect(existsSync(assetPath(entry.file)), entry.file).toBe(true);
      expect(entry.licence).toBe("CC0-1.0");
    }
  });
});

describe.each(assetManifest)("$file", (entry) => {
  const glb = readGlb(readFileSync(assetPath(entry.file)));
  const envelope = diningCatalog.types.find(
    (t) => t.id === entry.type,
  )?.envelope;

  it("fits its type's envelope, with the origin at the bottom centre", () => {
    expect(envelope).toBeDefined();
    if (!envelope) return;
    const { min, max } = bounds(glb.json);
    const low = envelope.min ?? [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const lo = low[k] ?? 0;
      const hi = lo + (envelope.size[k] ?? 0);
      expect(Math.abs((min[k] ?? 0) - lo), `min[${k}]`).toBeLessThan(TOLERANCE);
      expect(Math.abs((max[k] ?? 0) - hi), `max[${k}]`).toBeLessThan(TOLERANCE);
    }
    // The convention itself: standing on the floor, centred on x and z.
    expect(min[1]).toBeCloseTo(0, 6);
    expect((min[0] ?? 0) + (max[0] ?? 0)).toBeCloseTo(0, 6);
    expect((min[2] ?? 0) + (max[2] ?? 0)).toBeCloseTo(0, 6);
  });

  it("uses lit materials only", () => {
    expect(glb.json.extensionsUsed ?? []).not.toContain("KHR_materials_unlit");
    for (const material of glb.json.materials ?? [])
      expect(material.extensions?.KHR_materials_unlit).toBeUndefined();
  });
});

describe("normalise", () => {
  // A kit-style model: a 0.2 cube with its origin at a corner, x from 0 and z up to 0.
  const kitModel = () =>
    readGlb(
      writeGlb({
        json: {
          asset: { version: "2.0" },
          extensionsUsed: ["KHR_materials_unlit"],
          scene: 0,
          scenes: [{ nodes: [0] }],
          nodes: [{ mesh: 0, scale: [1, 1, 1] }],
          meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
          accessors: [{ min: [0, 0, -0.2], max: [0.2, 0.4, 0] }],
          materials: [
            { name: "wood", extensions: { KHR_materials_unlit: {} } },
          ],
        },
        bin: new Uint8Array([1, 2, 3, 4, 5]),
      }),
    );

  it("scales uniformly and moves the origin to the bottom centre", () => {
    const { min, max } = bounds(normalise(kitModel(), 2).json);
    expect(min).toEqual([-0.2, 0, -0.2]);
    expect(max).toEqual([0.2, 0.8, 0.2]);
  });

  it("makes unlit materials lit, and keeps the binary chunk", () => {
    const glb = kitModel();
    const result = normalise(glb, 2);
    expect(result.json.extensionsUsed).toBeUndefined();
    expect(result.json.materials?.[0]?.extensions).toBeUndefined();
    expect(result.bin).toEqual(glb.bin);
    expect(glb.json.extensionsUsed).toEqual(["KHR_materials_unlit"]); // not changed
  });

  it("writes a file that reads back the same, padded to four bytes", () => {
    const glb = normalise(kitModel(), 2);
    const bytes = writeGlb(glb);
    expect(bytes.byteLength % 4).toBe(0);
    const again = readGlb(bytes);
    expect(again.json).toEqual(glb.json);
    expect(again.bin).toEqual(glb.bin);
  });

  it("turns a rotated node's box, as the kit's plants are turned a quarter turn", () => {
    const glb = kitModel();
    // A quarter turn clockwise seen from above, and half the size, as the plants have.
    const r = Math.SQRT1_2;
    glb.json.nodes = [
      { mesh: 0, rotation: [0, -r, 0, r], scale: [0.5, 0.5, 0.5] },
    ];
    const { min, max } = bounds(glb.json);
    // x from 0 to 0.1 becomes z from 0 to 0.1, and z from -0.1 to 0 becomes x from 0 to 0.1.
    const expected = [0, 0, 0, 0.1, 0.2, 0.1];
    [...min, ...max].forEach((v, k) => {
      expect(v, `${k}`).toBeCloseTo(expected[k] ?? 0, 9);
    });
    const normalised = bounds(normalise(glb, 2).json);
    const centred = [-0.1, 0, -0.1, 0.1, 0.4, 0.1];
    [...normalised.min, ...normalised.max].forEach((v, k) => {
      expect(v, `${k}`).toBeCloseTo(centred[k] ?? 0, 9);
    });
  });

  it("refuses what is not a GLB, and a rotated node with children", () => {
    expect(() =>
      readGlb(new TextEncoder().encode("not a model at all")),
    ).toThrow("Not a glTF binary file");
    const glb = kitModel();
    glb.json.nodes = [
      { rotation: [0, 0.7, 0, 0.7], children: [1] },
      { mesh: 0 },
    ];
    expect(() => bounds(glb.json)).toThrow("rotated and has children");
  });
});
