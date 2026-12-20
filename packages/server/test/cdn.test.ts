import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSite } from "../src/index.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const zone = "0123456789abcdef0123456789abcdef";
const token = "a-token-that-may-only-clear-copies";

/** Cloudflare, as far as it matters here: it keeps what the headers allow, and clears by tag. */
class Cloudflare {
  kept = new Map<string, { body: string; tags: string[]; until: number }>();
  asked: { tags: string[]; token: string }[] = [];
  down = false;
  inFront = true;
  rule = true;
  memberRule = true;
  ask = async (url: string, m: { headers: Record<string, string>; body?: string | undefined }) => {
    const target = new URL(url);
    if (target.host !== "api.cloudflare.com") {
      if (!this.inFront) return { status: 200, headers: {}, body: "" };
      const { status } = await this.visit(target.pathname, m.headers.Cookie);
      return { status: 200, headers: { "cf-ray": "1", "cf-cache-status": status }, body: "" };
    }
    if (this.down) return { problem: "The connection failed" };
    const given = m.headers.Authorization?.slice("Bearer ".length) ?? "";
    if (given !== token)
      return { status: 403, headers: {}, body: '{"success":false,"errors":[{"code":10000}]}' };
    if (target.pathname !== `/client/v4/zones/${zone}/purge_cache`)
      return { status: 400, headers: {}, body: '{"success":false,"errors":[{"code":7003}]}' };
    const { tags } = JSON.parse(m.body ?? "{}") as { tags: string[] };
    expect(tags.length).toBeLessThanOrEqual(100);
    this.asked.push({ tags, token: given });
    for (const [key, k] of this.kept)
      if (k.tags.some((t) => tags.includes(t))) this.kept.delete(key);
    return { status: 200, headers: {}, body: '{"success":true,"errors":[]}' };
  };
  async visit(path: string, cookie = "") {
    if (!this.rule || (cookie && this.memberRule))
      return { status: "DYNAMIC", body: await (await this.origin(path, cookie)).text() };
    const hit = this.kept.get(path);
    if (hit && hit.until > Date.now()) return { status: "HIT", body: hit.body };
    const res = await this.origin(path, cookie);
    const body = await res.text();
    const seconds = /max-age=(\d+)/.exec(res.headers.get("cloudflare-cdn-cache-control") ?? "");
    if (seconds)
      this.kept.set(path, {
        body,
        tags: res.headers.get("cache-tag")?.split(",") ?? [],
        until: Date.now() + Number(seconds[1]) * 1000,
      });
    return { status: "MISS", body };
  }
  origin = (path: string, cookie: string) =>
    Promise.resolve(site.app.request(`https://example.com${path}`, { headers: { cookie } }));
}

let edge: Cloudflare;
let site: Awaited<ReturnType<typeof createSite>>;
const owner = ownerPrincipal;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  edge = new Cloudflare();
  const dir = mkdtempSync(join(tmpdir(), "cf-cdn-"));
  site = await createSite(
    fixture,
    readEnv({ CONTENTFLURRY_DATA_DIR: dir, CONTENTFLURRY_PUBLIC_URL: "https://example.com" }),
    createLogger({ sink: () => {} }),
    { noBackups: true, noConfirm: true, askCdn: edge.ask },
  );
  site.broker.principal(owner);
});
afterEach(() => {
  site.close();
  vi.useRealTimers();
});

const turnOn = () => site.broker.cdn.save(owner, site.secret, { zone, token });
const post = (title: string, slug: string) => {
  const doc = site.broker.createDraft(owner, "posts", { title, slug });
  site.broker.publish(owner, doc.id);
  return doc.id;
};
const see = async (path: string) => (await edge.visit(path)).body;

describe("Cloudflare", () => {
  it("is told what changed, and keeps the rest", async () => {
    turnOn();
    const first = post("First title", "first");
    post("Second title", "second");
    await vi.advanceTimersByTimeAsync(60_000);
    for (const path of ["/", "/blog/first", "/blog/second", "/_theme/tokens.css"]) {
      expect((await edge.visit(path)).status, path).toBe("MISS");
      expect((await edge.visit(path)).status, path).toBe("HIT");
    }
    const { versionId } = site.broker.get(owner, first);
    site.broker.updateDraft(owner, first, { title: "Better title" }, { baseVersionId: versionId });
    site.broker.publish(owner, first);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await see("/blog/first")).toContain("Better title");
    expect(await see("/")).toBe(await (await edge.origin("/", "")).text());
    expect((await edge.visit("/_theme/tokens.css")).status).toBe("HIT");
    // A copy made from what was sent just before the change is cleared soon after.
    const before = edge.asked.length;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(edge.asked.length).toBe(before + 1);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(edge.asked.length).toBe(before + 1);
    // Tags don't say what's in the site.
    expect(edge.asked.flatMap((a) => a.tags).every((t) => /^cf[0-9a-f]{12}$/.test(t))).toBe(true);
    site.broker.unpublish(owner, first);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await see("/blog/first")).not.toContain("Better title");
  });

  it("never keeps the admin, a search, an error or a page for someone signed in", async () => {
    turnOn();
    for (const path of ["/admin", "/admin/login", "/search?q=a", "/robots.txt", "/api/v1/nope"]) {
      const res = await edge.origin(path, "");
      expect(res.headers.get("cloudflare-cdn-cache-control"), path).toBeNull();
      expect(res.headers.get("cdn-cache-control"), path).toBe("no-store");
    }
    const page = await edge.origin("/", "");
    expect(page.headers.get("cache-control")).toBe("no-cache");
    expect(page.headers.get("cloudflare-cdn-cache-control")).toBe("max-age=3600");
  });

  it("keeps nothing while it's off", async () => {
    const page = await edge.origin("/", "");
    expect(page.headers.get("cache-tag")).toBeNull();
    // Only the minute any network in front of the site may keep a page for (D-203).
    expect(page.headers.get("cache-control")).toBe("public, max-age=0, s-maxage=60");
    post("Any", "any");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(edge.asked).toEqual([]);
  });

  it("is told later when it can't be reached, and the owner hears about it", async () => {
    turnOn();
    const id = post("Secret plan", "plan");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await see("/blog/plan")).toContain("Secret plan");
    edge.down = true;
    site.broker.unpublish(owner, id);
    await vi.advanceTimersByTimeAsync(2000);
    expect(site.broker.cdn.get(owner)?.problem).toContain("The connection failed");
    edge.down = false;
    await vi.advanceTimersByTimeAsync(16_000);
    expect(site.broker.cdn.get(owner)?.problem).toBeNull();
    expect(await see("/blog/plan")).not.toContain("Secret plan");
  });

  it("is set up, checked and turned off in the admin", async () => {
    const link = new URL(createLoginLink(site.secret, "https://example.com"));
    const signin = await site.app.request(link.href);
    const cookie = signin.headers.get("set-cookie")?.split(";")[0] ?? "";
    const get = async (path: string) => (await edge.origin(path, cookie)).text();
    const csrf = /name="_csrf" value="([^"]+)"/.exec(await get("/admin/cdn/edit"))?.[1] ?? "";
    const send = async (path: string, fields: Record<string, string> = {}) => {
      const res = await site.app.request(`https://example.com${path}`, {
        method: "POST",
        headers: { cookie },
        body: new URLSearchParams({ _csrf: csrf, ...fields }),
      });
      return { status: res.status, text: await res.text() };
    };
    expect(await get("/admin/cdn")).toContain("What it adds");
    expect((await send("/admin/cdn", { zone: "my-site", token })).text).toContain("32 characters");
    const refused = await send("/admin/cdn", { zone, token: "another-token-that-is-wrong" });
    expect(refused.text).toContain("Cloudflare didn&#39;t accept the token");
    expect(refused.text).not.toContain("another-token");
    const unknown = await send("/admin/cdn", { zone: zone.replace("0", "f"), token });
    expect(unknown.text).toContain("know that Zone ID");
    expect(site.broker.cdn.isOn()).toBe(false);
    expect((await send("/admin/cdn", { zone, token })).status).toBe(303);
    const shown = await get("/admin/cdn");
    expect(shown).toContain("http.host eq &quot;example.com&quot;");
    expect((await get("/admin/cdn/edit")) + shown).not.toContain(token);

    const check = async () => (await send("/admin/cdn/check")).text;
    expect(await check()).toContain("It works");
    edge.memberRule = false;
    expect(await check()).toContain("also covers people who are signed in");
    edge.rule = false;
    expect(await check()).toContain("use the rule yet");
    edge.inFront = false;
    expect(await check()).toContain("go through Cloudflare yet");

    expect(edge.kept.size).toBeGreaterThan(0);
    expect((await send("/admin/cdn/off")).text).toContain("Cloudflare is off");
    expect(edge.kept.size).toBe(0);
    expect(site.broker.cdn.isOn()).toBe(false);
  });
});
