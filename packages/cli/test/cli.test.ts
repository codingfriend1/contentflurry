import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compareVersions, main } from "../src/index.ts";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../testing/fixtures/${name}`, import.meta.url));

async function run(argv: string[], env: Record<string, string> = {}, node = "v24.23.0") {
  const lines: string[] = [];
  const dataDir = mkdtempSync(join(tmpdir(), "cf-doctor-"));
  const code = await main(argv, { CONTENTFLURRY_DATA_DIR: dataDir, ...env }, node, (l) =>
    lines.push(l),
  );
  return { code, output: lines.join("\n") };
}

describe("contentflurry doctor", () => {
  it("passes on a valid fixture site", async () => {
    const { code, output } = await run(["doctor", fixture("basic-site")]);
    expect(code).toBe(0);
    expect(output).toContain("Config: theme @contentflurry/theme-starter; 1 type(s)");
    expect(output).toContain("Everything looks good.");
  });

  it("fails with a code and a fix on an invalid config", async () => {
    const { code, output } = await run(["doctor", fixture("invalid-site")]);
    expect(code).toBe(1);
    expect(output).toContain("CF-CFG003");
    expect(output).toContain("How to fix:");
  });

  it("fails on an old Node.js", async () => {
    const { code, output } = await run(["doctor", fixture("basic-site")], {}, "v20.10.0");
    expect(code).toBe(1);
    expect(output).toContain("CF-SYS001");
  });
});

describe("contentflurry CLI", () => {
  it("rejects unknown commands with CF-CLI001", async () => {
    const { code, output } = await run(["launch"]);
    expect(code).toBe(1);
    expect(output).toContain("CF-CLI001");
  });

  it("prints a one-time owner setup link", async () => {
    const { code, output } = await run(["setup-link", fixture("basic-site")]);
    expect(code).toBe(0);
    expect(output).toMatch(
      /sign in as the owner and add a passkey .*http:\/\/localhost:\d+\/admin\/login\?n=.*next=/,
    );
  });

  it("prints help", async () => {
    const { code, output } = await run(["help"]);
    expect(code).toBe(0);
    expect(output).toContain("doctor");
  });
});

describe("compareVersions", () => {
  it("orders semver strings", () => {
    expect(compareVersions("v24.23.0", "24.11.0")).toBeGreaterThan(0);
    expect(compareVersions("24.11.0", "24.11.0")).toBe(0);
    expect(compareVersions("v22.1.0", "24.11.0")).toBeLessThan(0);
  });
});
