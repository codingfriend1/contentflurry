import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import { createSite } from "../src/index.ts";

const fixture = fileURLToPath(new URL("../../testing/fixtures/basic-site", import.meta.url));
const agent = { id: "agent:claude", kind: "agent", name: "Claude" } as const;

async function site() {
  const env = readEnv({ CONTENTFLURRY_DATA_DIR: mkdtempSync(join(tmpdir(), "cf-theme-")) });
  const s = await createSite(fixture, env, createLogger({ sink: () => {} }));
  const link = new URL(createLoginLink(s.secret, "http://localhost"));
  const login = await s.app.request(link.pathname + link.search);
  const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const post = async (path: string) => {
    const pageHtml = await (await s.app.request("/admin/theme", { headers: { cookie } })).text();
    const csrf = /name="_csrf" value="([^"]+)"/.exec(pageHtml)?.[1] ?? "";
    return s.app.request(path, {
      method: "POST",
      body: new URLSearchParams({ _csrf: csrf }),
      headers: {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
        origin: "http://localhost",
        host: "localhost",
      },
    });
  };
  return { ...s, cookie, post };
}

const changeHome = (text: string, sources: Record<string, string>) => ({
  "layouts/index.tsx": (sources["layouts/index.tsx"] ?? "").replace("No posts yet.", text),
});

describe("theme versions", () => {
  it("an agent proposes, the owner previews and switches, and can switch back", async () => {
    const { app, broker, themes, cookie, post } = await site();
    const original = await (await app.request("/")).text();
    expect(original).toContain("No posts yet.");

    const { id } = await themes.propose(
      agent,
      changeHome("Nothing here yet!", themes.sources()),
      "Friendlier empty home page",
    );
    // Proposed is not live.
    expect(await (await app.request("/")).text()).toContain("No posts yet.");
    expect(() => broker.useTheme(agent, id)).toThrow(/not allowed/);

    const listing = await (await app.request("/admin/theme", { headers: { cookie } })).text();
    expect(listing).toContain("Friendlier empty home page");
    const preview = await app.request(`/admin/theme/${id}/preview`, { headers: { cookie } });
    expect(await preview.text()).toContain("Nothing here yet!");
    expect(preview.headers.get("content-security-policy")).toContain("form-action 'none'");
    expect((await app.request(`/admin/theme/${id}/preview`)).status).toBe(401);

    expect((await post(`/admin/theme/${id}`)).status).toBe(302);
    expect(await (await app.request("/")).text()).toContain("Nothing here yet!");

    // A second change builds on the version in use.
    expect(themes.sources()["layouts/index.tsx"]).toContain("Nothing here yet!");

    expect((await post("/admin/theme/original")).status).toBe(302);
    expect(await (await app.request("/")).text()).toContain("No posts yet.");
    expect(broker.themeVersions(agent).map((v) => v.status)).toEqual(["retired"]);
  });

  it("refuses theme code that doesn't compile or render, and paths outside the theme", async () => {
    const { themes, broker } = await site();
    await expect(
      themes.propose(agent, { "layouts/index.tsx": "export function Home( {" }, "Broken"),
    ).rejects.toThrow(/CF-THM003|doesn't work/);
    await expect(
      themes.propose(
        agent,
        { "layouts/index.tsx": "export function Home() { throw new Error('boom'); }" },
        "Throws",
      ),
    ).rejects.toThrow(/boom|doesn't work/);
    await expect(themes.propose(agent, { "../secrets.ts": "x" }, "Escape")).rejects.toThrow(
      /CF-THM001|can't be part/,
    );
    await expect(themes.propose(agent, { "notes.md": "x" }, "Other file")).rejects.toThrow(
      /CF-THM001|can't be part/,
    );
    expect(broker.themeVersions(agent)).toEqual([]);
  });

  it("switches to a theme that ships with ContentFlurry from the admin, and back", async () => {
    const { app, themes, cookie, post } = await site();
    const gallery = themes.gallery(ownerPrincipal);
    expect(gallery.map((t) => t.name)).toEqual(["Starter", "Editorial"]);
    expect(gallery[0]?.inUse).toBe(true);

    const page = await (await app.request("/admin/theme", { headers: { cookie } })).text();
    expect(page).toContain("Use this theme");
    expect(page).toContain('src="/admin/theme/gallery/editorial/preview"');
    const preview = await app.request("/admin/theme/gallery/editorial/preview", {
      headers: { cookie },
    });
    expect(preview.status).toBe(200);
    expect(preview.headers.get("content-security-policy")).toContain("form-action 'none'");

    // Claude can look but not switch.
    await expect(themes.switchTo(agent, "editorial")).rejects.toThrow(/not allowed/);

    const res = await post("/admin/theme/gallery/editorial");
    expect(res.headers.get("location")).toBe("/admin/theme?done=theme");
    const after = await (await app.request("/admin/theme", { headers: { cookie } })).text();
    expect(after).toMatch(/Editorial <span class="badge published">In use/);

    expect((await post("/admin/theme/gallery/nope")).status).toBe(400);
    await post("/admin/theme/original");
    const back = await (await app.request("/admin/theme", { headers: { cookie } })).text();
    expect(back).toMatch(/Starter <span class="badge published">In use/);
  });
});
