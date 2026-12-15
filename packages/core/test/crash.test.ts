import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
    expect(run.stderr).not.toMatch(/a@b\.example|abc123/);
  });

  it("are kept for the owner's Errors page, and still stop the process", () => {
    const file = join(mkdtempSync(join(tmpdir(), "cf-crash-")), "errors.json");
    const run = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { ErrorLog, keepCrashes } from ${JSON.stringify(core)}; keepCrashes(new ErrorLog(${JSON.stringify(file)})); setTimeout(() => { throw new Error("boom"); }); setTimeout(() => {}, 5000);`,
      ],
      { encoding: "utf8" },
    );
    expect(run.status).not.toBe(0);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject([{ error: "boom", count: 1 }]);
  });
});
