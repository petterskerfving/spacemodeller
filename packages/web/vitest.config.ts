import { defineConfig } from "vitest/config";

// The tests load the catalogs through the products SDK first (see src/test-setup.ts).
export default defineConfig({
  test: { setupFiles: ["src/test-setup.ts"] },
});
