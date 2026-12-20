import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, ErrorLog, type Principal, readEnv } from "@contentflurry/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSite, type SiteOptions } from "../src/index.ts";

async function site(options: SiteOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cf-errors-"));
  writeFileSync(join(dir, "contentflurry.config.ts"), "export default {};\n");
  const s = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data") }),
    createLogger({ sink: () => {} }),
    { noBackups: true, ...options },
  );
  const link = new URL(createLoginLink(s.secret, "http://localhost"));
  const signin = await s.app.request(link.pathname + link.search);
  const cookie = signin.headers.get("set-cookie")?.split(";")[0] ?? "";
  const get = async (path: string) => {
    const res = await s.app.request(path, { headers: { cookie } });
    return { status: res.status, text: await res.text() };
  };
  return { ...s, dir, cookie, get };
}

/** Fail the next request with this message, and give back the reference it was answered with. */
async function failOnce(s: Awaited<ReturnType<typeof site>>, message: string) {
  const spy = vi.spyOn(s.broker.activity, "find").mockImplementation(() => {
    throw new Error(message);
  });
  const { text } = await s.get("/admin/activity?person=someone%40example.com");
  spy.mockRestore();
  return /Reference (\w[\w-]*)/.exec(text)?.[1] ?? "";
}

afterEach(() => vi.restoreAllMocks());

describe("the Errors page", () => {
  it("shows the owner what failed, grouped, and finds it by reference", async () => {
    const s = await site();
    expect((await s.get("/admin/errors")).text).toContain("No errors.");
    const first = await failOnce(s, "Couldn't read row 12");
    const second = await failOnce(s, "Couldn't read row 13");
    expect(first).not.toBe("");

    const page = (await s.get("/admin/errors")).text;
    expect(page).toContain("Happened 2 times");
    expect(page).toContain("GET /admin/activity");
    expect(page).toContain("errors-page.test.ts");
    for (const ref of [first, second]) {
      const found = (await s.get(`/admin/errors?q=${ref}`)).text;
      expect(found).toContain(ref);
      expect(found).toContain("read row 13");
    }
    expect((await s.get("/admin/errors?q=nothing-like-it")).text).toContain("Nothing matches.");
    expect((await s.get("/admin/area/health")).text).toContain("Errors in the last 24 hours");

    s.broker.errors.clear(ownerPrincipal);
    expect((await s.get("/admin/errors")).text).toContain("No errors.");
    s.close();
  });

  it("refuses everyone but the owner", async () => {
    const s = await site();
    await failOnce(s, "Private detail");
    const others: Principal[] = [
      { id: "user:a", kind: "user", name: "A", roles: ["manager"] },
      { id: "user:e", kind: "user", name: "E", roles: ["editor"] },
      {
        id: "agent:claude",
        kind: "agent",
        name: "Claude",
        permissions: [
          {
            can: ["see", "create", "write", "delete", "share"],
            tables: ["all"],
            fields: ["all", "published"],
            whose: "any",
            if: true,
          },
        ],
      },
      {
        id: "plugin:x",
        kind: "plugin",
        name: "X",
        permissions: [
          {
            can: ["see", "create", "write", "delete", "share"],
            tables: ["all"],
            fields: ["all", "published"],
            whose: "any",
            if: true,
          },
        ],
      },
    ];
    for (const p of others) {
      expect(() => s.broker.errors.find(p), p.id).toThrow(/Not allowed|not allowed|can't/i);
      expect(() => s.broker.errors.clear(p), p.id).toThrow();
      expect(s.broker.errors.mayOpen(p)).toBe(false);
    }
    expect((await s.app.request("/admin/errors")).status).not.toBe(200);
    s.close();
  });

  it("keeps no address, query, secret, email or home folder", async () => {
    const s = await site();
    await failOnce(s, `token=abc123 for pat@example.com in ${homedir()}/site`);
    s.close();
    const file = readFileSync(join(s.dir, "data", "errors.json"), "utf8");
    expect(file).toContain("[email]");
    for (const secret of ["abc123", "example.com", homedir()]) expect(file).not.toContain(secret);
  });

  it("keeps none where that's turned off, and drops them after 30 days", async () => {
    const s = await site({ noErrorLog: true });
    await failOnce(s, "Nope");
    expect((await s.get("/admin/errors")).status).toBe(404);
    expect((await s.get("/admin/area/health")).text).not.toContain("/admin/errors");
    s.close();

    let now = new Date("2026-01-01T00:00:00Z");
    const file = join(mkdtempSync(join(tmpdir(), "cf-errors-")), "errors.json");
    const log = new ErrorLog(file, () => now);
    log.add("Backup failed", { error: "Disk full" });
    now = new Date("2026-01-30T00:00:00Z");
    expect(log.list()).toHaveLength(1);
    now = new Date("2026-02-01T00:00:00Z");
    expect(log.list()).toHaveLength(0);
    for (let i = 0; i < 300; i++)
      log.add(`Problem ${String.fromCharCode(97 + (i % 26))}${"x".repeat(i)}`);
    expect(log.list()).toHaveLength(100);
    log.add("Later");
    expect(log.list()[0]?.what).toBeDefined();
    expect(log.list()).toHaveLength(100);
  });

  it("still lists errors it couldn't write down", () => {
    const log = new ErrorLog("/nonexistent-folder/errors.json");
    log.add("Backup failed", { error: "Disk full" });
    expect(log.list()[0]?.error).toBe("Disk full");
    expect(log.list()[0]?.count).toBe(1);
  });
});
