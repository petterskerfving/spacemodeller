// Normalises a downloaded model for the dining package and writes it to the assets folder.
//
//   pnpm --filter @space-model/dining normalise-asset <input.glb> <output name> [scale]
//
// The scale defaults to 2.25, the one used for the whole Kenney Furniture Kit (see
// "Furniture domain: dining" in the spec). The input is read, never run or changed.

import { readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { bounds, normalise, readGlb, writeGlb } from "../src/glb.js";

const KIT_SCALE = 2.25;

const [input, name, scaleText] = process.argv.slice(2);
if (!input || !name) {
  console.error(
    "Usage: normalise-asset <input.glb> <output name> [scale, default 2.25]",
  );
  process.exit(2);
}
const scale = scaleText === undefined ? KIT_SCALE : Number(scaleText);
if (!Number.isFinite(scale) || scale <= 0) {
  console.error(`Not a scale: ${scaleText}`);
  process.exit(2);
}

const output = resolve(
  import.meta.dirname,
  "../assets",
  `${basename(name, ".glb")}.glb`,
);
const glb = normalise(readGlb(readFileSync(input)), scale);
writeFileSync(output, writeGlb(glb));
const { min, max } = bounds(glb.json);
const fmt = (v: readonly number[]) => v.map((n) => n.toFixed(4)).join(", ");
console.log(`Wrote ${output}`);
console.log(`  min [${fmt(min)}]  max [${fmt(max)}]`);
console.log(`  size [${fmt(max.map((m, k) => m - (min[k] ?? 0)))}]`);
