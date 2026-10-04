import { defineConfig } from "vitest/config";

// The story test describes the phase 1 exit criterion and fails until the core
// exists, so the normal run leaves it out. Run it with `pnpm test:story`.
export default defineConfig({
  test: { exclude: ["**/node_modules/**", "**/*.story.test.ts"] },
});
