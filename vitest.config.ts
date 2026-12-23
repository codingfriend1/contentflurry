import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["packages/testing/temp-folder.ts"],
    include: ["libraries/*/test/**/*.test.ts", "packages/*/test/**/*.test.ts"],
    // Most tests take well under a second, but GitHub's machines sometimes stand still for ten.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
