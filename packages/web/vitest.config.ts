import { defineConfig } from "vitest/config";

// The tests load the catalogs through the products SDK first (see test/test-setup.ts).
export default defineConfig({
  test: { setupFiles: ["test/test-setup.ts"] },
});
