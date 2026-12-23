import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv, readNewRelease } from "@contentflurry/core";
import { afterEach, describe, expect, it } from "vitest";
import { createSite } from "../src/index.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

const onNpm = {
  name: "contentflurry",
  version: "0.5.0",
  engines: { node: ">=24.11" },
  releases: [
    { version: "0.5.0", changes: ["Faster <b>pages</b>."] },
    { version: "0.4.0", security: true, changes: ["Closes a hole."] },
    { version: "0.3.0", changes: ["Already here."] },
  ],
};

async function start(version?: string) {
  const asked: { url: string; init: RequestInit | undefined }[] = [];
  let answer = () => Response.json(onNpm);
  const s = await createSite(
    fixture,
    readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-updates-")) }),
    createLogger({ sink: () => {} }),
    version
      ? {
          updates: {
            version,
            npm: (async (url: string, init?: RequestInit) => {
              asked.push({ url: String(url), init });
              return answer();
            }) as typeof fetch,
          },
        }
      : {},
  );
  closing.push(() => s.close());
  const link = new URL(createLoginLink(s.secret, "http://localhost"));
  const signin = await s.app.request(link.pathname + link.search);
  const cookie = signin.headers.get("set-cookie")?.split(";")[0] ?? "";
  const get = async (path: string) =>
    (await s.app.request(`http://localhost${path}`, { headers: { cookie } })).text();
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await get("/admin/backups"))?.[1] ?? "";
  const post = async (path: string, fields: Record<string, string> = {}) =>
    (
      await s.app.request(`http://localhost${path}`, {
        method: "POST",
        headers: { cookie },
        body: new URLSearchParams({ _csrf: csrf, ...fields }),
      })
    ).headers.get("location");
  return {
    ...s,
    asked,
    get,
    post,
    answerWith: (next: () => Response) => {
      answer = next;
    },
  };
}

describe("checking for new versions", () => {
  it("asks nobody until someone turns it on, then says what's new and how to get it", async () => {
    const { asked, get, post, broker } = await start("0.3.0");
    expect(await get("/admin")).toContain("Want to hear about new versions?");
    expect(await get("/admin/updates")).toContain("Your site runs ContentFlurry 0.3.0");
    expect(broker.updates.due()).toBeNull();
    expect(asked).toEqual([]);

    expect(await post("/admin/updates/check", { on: "1" })).toBe("/admin/updates");
    expect(asked.map((a) => a.url)).toEqual(["https://registry.npmjs.org/contentflurry/latest"]);
    // Nothing that tells one site from another.
    expect(asked[0]?.init?.headers).toEqual({
      accept: "application/json",
      "user-agent": "contentflurry",
    });
    expect(asked[0]?.init?.body).toBeUndefined();

    const home = await get("/admin");
    expect(home).toContain("ContentFlurry 0.5.0 is ready.");
    expect(home).toContain("fixes a security problem");
    expect(home).not.toContain("Want to hear about new versions?");
    const page = await get("/admin/updates");
    expect(page).toContain("Faster &lt;b&gt;pages&lt;/b&gt;.");
    expect(page).toContain("Closes a hole.");
    expect(page).not.toContain("Already here.");
    expect(page).toContain("npm install --save-exact contentflurry@0.5.0");
    expect(broker.updates.due()).toBeGreaterThan(0);
  });

  it("remembers a no, and can still be asked to look once", async () => {
    const { asked, get, post, broker } = await start("0.5.0");
    expect(await post("/admin/updates/check", { on: "0", from: "home" })).toBe(
      "/admin?done=updated",
    );
    expect(await get("/admin")).not.toContain("Want to hear about new versions?");
    expect(asked).toEqual([]);
    await post("/admin/updates/now");
    expect(asked).toHaveLength(1);
    expect(await get("/admin/updates")).toContain("You have the newest version");
    expect(broker.updates.get(ownerPrincipal).wanted).toBe(false);
    expect(broker.updates.due()).toBeNull();
  });

  it("explains a check that didn't work, and keeps what it knew", async () => {
    const { get, post, answerWith } = await start("0.3.0");
    await post("/admin/updates/check", { on: "1" });
    answerWith(() => new Response("no", { status: 503 }));
    await post("/admin/updates/now");
    const page = await get("/admin/updates");
    expect(page).toContain("npm answered with an error (503)");
    expect(page).toContain("ContentFlurry 0.5.0 is ready");
    answerWith(() => {
      throw new TypeError("fetch failed");
    });
    await post("/admin/updates/now");
    expect(await get("/admin/updates")).toContain("npm couldn&#39;t be reached");
    for (const odd of ["<html>", "[]", '{"name":"other","version":"9.0.0"}', "x".repeat(600_000)]) {
      answerWith(() => new Response(odd));
      await post("/admin/updates/now");
      expect(await get("/admin/updates")).toMatch(/wasn&#39;t about a version|too long/);
    }
    answerWith(() => Response.json(onNpm));
    await post("/admin/updates/now");
    expect(await get("/admin/updates")).not.toContain("didn't work");
  });

  it("isn't offered where the version isn't known, or to Claude", async () => {
    const { app, get, broker } = await start();
    expect(await get("/admin")).not.toContain("new versions");
    expect((await app.request("http://localhost/admin/updates")).status).toBe(401);
    const claude = {
      id: "agent:claude",
      kind: "agent",
      name: "Claude",
      roles: ["claude"],
    } as const;
    expect(() => broker.updates.update(claude, { wanted: true })).toThrow(
      /not allowed|role doesn't open/,
    );
  });

  it("only reads finished versions", () => {
    expect(readNewRelease({ ...onNpm, version: "0.6.0-beta.1" })).toBeNull();
    expect(readNewRelease({ ...onNpm, releases: "no", engines: null })).toEqual({
      version: "0.5.0",
      releases: [],
      node: null,
      database: null,
    });
    expect(readNewRelease(null)).toBeNull();
  });
});
