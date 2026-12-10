import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Relative base, so the built page works from any folder of a static host.
export default defineConfig({
  base: "./",
  plugins: [react()],
});
