import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const before = process.env.TMPDIR;
const dir = mkdtempSync(join(tmpdir(), "cf-tests-"));

/** Every test makes its folders inside this one, which goes when they're done, passed or not. */
export function setup(): void {
  process.env.TMPDIR = dir;
}

export function teardown(): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  if (before === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = before;
}
