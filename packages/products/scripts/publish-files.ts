// Writes the published catalog files to a folder: `pnpm publish-files <folder>`. The web
// view serves them from its own origin for the local demo, as a CDN would.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { publish } from "../src/publish.js";

const folder = process.argv[2];
if (!folder) {
  console.error("usage: publish-files <folder>");
  process.exit(2);
}
rmSync(folder, { recursive: true, force: true });
for (const [path, contents] of publish()) {
  const target = join(folder, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, contents);
}
console.log(`Published the catalogs to ${folder}`);
