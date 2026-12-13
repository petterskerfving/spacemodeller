// Starts the server: `pnpm --filter @space-model/server dev`. Models are stored in
// SM_DATA (default: the data folder of this package), served on PORT (default 8787).
// The built web view is served at the root from SM_SITE (default: packages/web/dist),
// if it has been built; `pnpm start` builds it and starts the server. The catalogs on
// offer are published under /products/ for the products SDK.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { publish } from "@space-model/products/publish";
import { createApp } from "./app.js";
import { createHub } from "./hub.js";
import { fileStore } from "./store.js";

const port = Number(process.env.PORT ?? 8787);
const dir = process.env.SM_DATA ?? join(import.meta.dirname, "..", "data");

const site =
  process.env.SM_SITE ?? join(import.meta.dirname, "..", "..", "web", "dist");
const built = existsSync(join(site, "index.html"));

const app = createApp(createHub(fileStore(dir)), {
  ...(built ? { site } : {}),
  products: publish(),
});
serve({ fetch: app.fetch, port }, (info) => {
  console.log(
    `Space model server on http://localhost:${info.port}, data in ${dir}`,
  );
  console.log(
    built
      ? `Web view from ${site}: http://localhost:${info.port}/?model=demo`
      : `No built web view in ${site}; run pnpm start, or use the Vite dev server`,
  );
});
