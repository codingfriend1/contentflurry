import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const core = join(import.meta.dirname, "../src/index.ts");

describe("crashes", () => {
  it.each([
    ["throw", "setTimeout(() => { throw new Error('token=abc123 for a@b.example'); })"],
    [
      "rejection",
      "Promise.reject(new Error('token=abc123 for a@b.example', { cause: new Error('why') }))",
    ],
  ])("log an uncaught %s with its stack and secrets hidden, then stop", (_kind, code) => {
    const run = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { createLogger, logCrashes } from ${JSON.stringify(core)}; logCrashes(createLogger()); ${code}; setTimeout(() => {}, 5000);`,
      ],
      { encoding: "utf8" },
    );
    expect(run.status).toBe(1);
    const lines = run.stderr.trim().split("\n");
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0] ?? "");
    expect(line).toMatchObject({ level: "error", event: "process.crash" });
    expect(line.stack).toContain("at ");
    expect(run.stderr).not.toMatch(/a@b\.example/);
  });
});
