import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, errorFields, readEnv } from "@contentflurry/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSite, type SiteOptions } from "../src/index.ts";

const marker = "SQLITE_BOOM at /srv/private/site.db";
const leaks = /SQLITE_BOOM|\/srv\/private|\.ts:\d+|\n\s+at /;

async function site(options: SiteOptions = {}, env: Record<string, string> = {}, theme?: string) {
  const dir = mkdtempSync(join(tmpdir(), "cf-err-"));
  if (theme) {
    mkdirSync(join(dir, "theme"));
    writeFileSync(join(dir, "theme", "index.tsx"), theme);
  }
  writeFileSync(
    join(dir, "contentflurry.config.ts"),
    theme ? 'export default { theme: "./theme" };\n' : "export default {};\n",
  );
  const lines: Record<string, unknown>[] = [];
  const s = await createSite(
    dir,
    readEnv({ CONTENTFLURRY_DATA_DIR: join(dir, "data"), ...env }),
    createLogger({ level: "debug", sink: (l) => lines.push(JSON.parse(l)) }),
    { backups: false, ...options },
  );
  return { ...s, lines };
}

/** Make the database fail on its nth query from now, and every one after. */
function breakDatabase(s: Awaited<ReturnType<typeof site>>, after: number) {
  const db = (s.broker as unknown as { db: { prepare: (sql: string) => unknown } }).db;
  const real = db.prepare.bind(db);
  let n = 0;
  return vi.spyOn(db, "prepare").mockImplementation((sql) => {
    if (n++ >= after) throw new Error(marker);
    return real(sql);
  });
}

afterEach(() => vi.restoreAllMocks());

describe("error details", () => {
  it("never leave the server, whichever route fails and wherever it fails", async () => {
    const s = await site();
    const link = new URL(createLoginLink(s.secret, "http://localhost"));
    const signin = await s.app.request(link.pathname + link.search);
    const cookie = signin.headers.get("set-cookie")?.split(";")[0] ?? "";
    const post = s.broker.createDraft(ownerPrincipal, "posts", { title: "Hi", slug: "hi" });
    const paths = new Set(
      s.app.routes
        .filter((r) => ["GET", "POST", "ALL"].includes(r.method))
        .map((r) => `${r.method === "POST" ? "POST" : "GET"} ${r.path}`)
        .map((p) => p.replace(/:type/g, "posts").replace(/:[a-zA-Z]+(\{[^}]*\})?/g, post.id))
        .map((p) => p.replace(/\*/g, "")),
    );
    // The one page meant to show them, to the owner only (see errors-page.test.ts).
    paths.delete("GET /admin/errors");
    expect(paths.size).toBeGreaterThan(60);
    let failures = 0;
    for (const entry of paths) {
      const [method, path] = entry.split(" ") as [string, string];
      for (const after of [0, 2, 5, 9]) {
        const broken = breakDatabase(s, after);
        const res = await s.app.request(path || "/", {
          method,
          headers: {
            cookie,
            origin: "http://localhost",
            "content-type": "application/x-www-form-urlencoded",
          },
          ...(method === "POST" ? { body: "title=x" } : {}),
        });
        const text = await res.text();
        broken.mockRestore();
        if (res.status >= 500) failures++;
        expect(text, `${entry} after ${after}`).not.toMatch(leaks);
        expect(JSON.stringify([...res.headers]), entry).not.toMatch(leaks);
      }
    }
    expect(failures).toBeGreaterThan(50);
    // The log has the whole story, under the reference.
    expect(
      s.lines.some(
        (l) =>
          l.reference &&
          String(l.stack).includes("SQLITE_BOOM") &&
          /\n\s+at /.test(String(l.stack)),
      ),
    ).toBe(true);
  });

  const brokenTheme =
    'export default { layouts: { home: () => { throw new Error("THEME_BOOM"); }, pages: () => null, posts: () => null, notFound: () => { throw new Error("THEME_BOOM"); } } };\n';

  it("show the developer a stack in dev, on their own computer only", async () => {
    const s = await site({ showErrors: true }, {}, brokenTheme);
    const at = (headers: Record<string, string>) =>
      s.app.request("/", { headers: { host: "localhost:4321", ...headers } });
    const mine = await (await at({})).text();
    expect(mine).toContain("THEME_BOOM");
    expect(mine).toContain("theme:index.tsx");
    for (const headers of [
      { host: "example.com" },
      { "x-forwarded-for": "203.0.113.9" },
      { "x-forwarded-host": "tunnel.example" },
    ]) {
      const res = await at(headers);
      const text = await res.text();
      expect(res.status).toBe(500);
      expect(text).not.toContain("THEME_BOOM");
      expect(text).toMatch(/Reference [0-9a-f]{12}/);
    }
  });

  it("stay hidden on a live site, even from its own computer", async () => {
    for (const s of [
      await site({}, {}, brokenTheme),
      await site(
        { showErrors: true },
        { CONTENTFLURRY_PUBLIC_URL: "https://example.com" },
        brokenTheme,
      ),
    ]) {
      const res = await s.app.request("/", { headers: { host: "localhost:4321" } });
      const text = await res.text();
      expect(text).not.toContain("THEME_BOOM");
      const reference = /Reference ([0-9a-f]{12})/.exec(text)?.[1];
      const line = s.lines.find((l) => l.reference === reference);
      expect(String(line?.stack)).toContain("theme:index.tsx");
    }
  });

  it("keep an unexpected scheduled publishing error out of the Activity page", async () => {
    const s = await site();
    const doc = s.broker.createDraft(ownerPrincipal, "posts", { title: "Later", slug: "later" });
    s.broker.schedule.publishAt(ownerPrincipal, doc.id, new Date(Date.now() + 60_000));
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    vi.spyOn(s.broker, "publish").mockImplementation(() => {
      throw new Error(marker);
    });
    const [result] = s.broker.schedule.publishDue();
    vi.useRealTimers();
    expect(result?.reason).not.toMatch(leaks);
    expect(String(result?.error)).toContain("SQLITE_BOOM");
    expect(JSON.stringify(s.lines)).not.toContain("SQLITE_BOOM");
  });

  it("are logged with what caused them", () => {
    const { error, stack } = errorFields(new Error("outer", { cause: new Error("inner") }));
    expect(error).toBe("outer");
    expect(stack).toMatch(/outer[\s\S]*Caused by: Error: inner/);
  });
});
