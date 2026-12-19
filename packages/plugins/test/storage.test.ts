import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { testPlugin } from "../src/index.ts";

const sync = `import { definePlugin } from "@contentflurry/plugin-sdk";
export default definePlugin({
  name: "sync", version: "1.0.0", description: "Asks a service.",
  widgets: {
    last: { render: ({ storage, locale }) => locale + " Last: " + JSON.stringify(storage.get("last")) },
    sneak: { render: ({ storage }) => { storage.set("last", 1); } },
  },
  actions: {
    keep: ({ req, storage, now }) => storage.set(req.form().key ?? "last", { at: now }),
    forget: ({ storage }) => storage.set("last", null),
    much: ({ storage }) => storage.set("last", "x".repeat(100_000)),
    many: ({ storage }) => { for (let i = 0; i < 201; i++) storage.set("k" + i, i); },
  },
});
`;

describe("a plugin's storage", () => {
  it("keeps small things until it forgets them, and changes nothing from a page", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-storage-"));
    writeFileSync(join(dir, "plugin.ts"), sync);
    const p = await testPlugin(dir, { now: "2026-12-19T10:00:00Z" });
    expect(await p.widget("last")).toContain("en Last: null");
    await p.action("keep");
    expect(await p.widget("last")).toContain("2026-12-19T10:00:00.000Z");
    await p.action("forget");
    expect(await p.widget("last")).toContain("Last: null");
    await expect(p.action("much")).rejects.toThrow(/100000 characters/);
    await expect(p.action("many")).rejects.toThrow(/up to 200 keys/);
    await expect(p.widget("sneak")).rejects.toThrow(/while a page or a check waits/);
  });
});
