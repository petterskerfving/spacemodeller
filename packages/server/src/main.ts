// Starts the server: `pnpm --filter @space-model/server dev`. Models are stored in
// SM_DATA (default: the data folder of this package), served on PORT (default 8787).

import { join } from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createHub } from "./hub.js";
import { fileStore } from "./store.js";

const port = Number(process.env.PORT ?? 8787);
const dir = process.env.SM_DATA ?? join(import.meta.dirname, "..", "data");

const app = createApp(createHub(fileStore(dir)));
serve({ fetch: app.fetch, port }, (info) => {
  console.log(
    `Space model server on http://localhost:${info.port}, data in ${dir}`,
  );
});
