import { publish } from "@space-model/products/publish";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * The published catalog files at products/, beside the page, as a CDN would serve them:
 * served from memory in development and written out with the build. The page reads them
 * only through the products SDK (see "Products domain" in the spec).
 */
function products(): Plugin {
  return {
    name: "space-model-products",
    configureServer(server) {
      // Published afresh when the index is read, so edits to a catalog show on reload;
      // the hashed files the index names come from that same publishing.
      let files = publish();
      server.middlewares.use("/products/", (req, res) => {
        const path = (req.url ?? "").split("?")[0]?.replace(/^\//, "") ?? "";
        if (path === "index.json") files = publish();
        const file = files.get(path);
        if (file === undefined) {
          res.statusCode = 404;
          res.end("not found");
          return;
        }
        res.setHeader(
          "content-type",
          path.endsWith(".json") ? "application/json" : "model/gltf-binary",
        );
        res.end(file);
      });
    },
    generateBundle() {
      for (const [path, source] of publish()) {
        this.emitFile({ type: "asset", fileName: `products/${path}`, source });
      }
    },
  };
}

// Loaded with Vite's module runner (`--configLoader runner` in the scripts), since the
// products package is TypeScript. Relative base, so the built page works from any folder
// of a static host. In development, /api goes to the model server (`pnpm server`), for
// shared models.
export default defineConfig({
  base: "./",
  plugins: [react(), products()],
  server: {
    proxy: { "/api": `http://localhost:${process.env.SM_SERVER_PORT ?? 8787}` },
  },
});
