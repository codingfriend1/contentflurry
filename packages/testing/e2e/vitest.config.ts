import { defineConfig } from "vitest/config";

// Tests that open a real site in a real browser. They're apart from the others because they're
// slower and need Chrome: `pnpm test:e2e`.
export default defineConfig({
  root: import.meta.dirname,
  test: {
    globalSetup: ["../temp-folder.ts"],
    include: ["*.test.ts"],
    testTimeout: 120_000,
    hookTimeout: 60_000,
    // Each file runs a site and a Chrome of its own.
    maxWorkers: 2,
  },
});
