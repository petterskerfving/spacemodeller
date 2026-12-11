import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Relative base, so the built page works from any folder of a static host. In
// development, /api goes to the model server (`pnpm server`), for shared models.
export default defineConfig({
  base: "./",
  plugins: [react()],
  server: {
    proxy: { "/api": `http://localhost:${process.env.SM_SERVER_PORT ?? 8787}` },
  },
});
