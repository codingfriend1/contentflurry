import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, readEnv } from "@contentflurry/core";
import { readThemeSources } from "@contentflurry/render";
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
  const post = async (path: string, fields: Record<string, string> = {}) => {
    const pageHtml = await (await s.app.request("/admin/theme", { headers: { cookie } })).text();
    const csrf = /name="_csrf" value="([^"]+)"/.exec(pageHtml)?.[1] ?? "";
    return s.app.request(path, {
      method: "POST",
      body: new URLSearchParams({ _csrf: csrf, ...fields }),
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
    expect(after).toMatch(/<p class="eyebrow">Current theme<\/p>\s*<h2>Editorial<\/h2>/);

    expect((await post("/admin/theme/gallery/nope")).status).toBe(400);
    await post("/admin/theme/original");
    const back = await (await app.request("/admin/theme", { headers: { cookie } })).text();
    expect(back).toMatch(/<p class="eyebrow">Current theme<\/p>\s*<h2>Starter<\/h2>/);
  });

  it("keeps each theme's settings apart, so switching back restores them, and can erase them", async () => {
    const { app, broker, cookie, post } = await site();
    const design = () => broker.query(ownerPrincipal, "design", { drafts: true, limit: 1 })[0];
    const saveSettings = (fields: Record<string, string>) =>
      post("/admin/save/design", {
        _id: design()?.id ?? "",
        _version: design()?.versionId ?? "",
        _then: "publish",
        ...fields,
      });
    const tokens = async () => (await app.request("/_theme/tokens.css")).text();

    await saveSettings({ opt_accent: "#aa3300", opt_showSummaries: "0" });
    expect(await tokens()).toContain("#aa3300");

    await post("/admin/theme/gallery/editorial");
    // Editorial starts from its own defaults: Starter's accent doesn't leak into it.
    expect(await tokens()).not.toContain("#aa3300");
    await saveSettings({ opt_header: "centered", opt_colors: "night" });

    const page = await (await app.request("/admin/theme", { headers: { cookie } })).text();
    expect(page).toMatch(/<h2>Editorial<\/h2>/);
    expect(page).toContain("Customize");
    expect(page).toContain("Your settings are saved");
    expect(page).toContain("/admin/theme/settings/starter/erase");

    await post("/admin/theme/original");
    expect(await tokens()).toContain("#aa3300");
    const all = design()?.data.themeSettings as Record<string, Record<string, unknown>>;
    expect(all.starter).toMatchObject({ accent: "#aa3300", showSummaries: false });
    expect(all.editorial).toMatchObject({ header: "centered", colors: "night" });

    const erased = await post("/admin/theme/settings/editorial/erase");
    expect(erased.headers.get("location")).toBe("/admin/theme?done=erased");
    const after = design()?.data.themeSettings as Record<string, unknown>;
    expect(after).not.toHaveProperty("editorial");
    expect(after).toHaveProperty("starter");
    expect(design()?.draftVersionId).toBeNull();

    // Reset clears only the live theme's settings.
    await saveSettings({ _reset: "1" });
    expect(design()?.data.themeSettings).toEqual({});
  });

  it("recognizes a theme switched to before themes had ids, and keeps its settings its own", async () => {
    const { app, broker, themes, cookie } = await site();
    const editorial = readThemeSources(
      fileURLToPath(new URL("../../../themes/editorial", import.meta.url)),
    );
    const { id: _id, ...unnamed } = JSON.parse(editorial["theme.json"] ?? "{}");
    const old = broker.proposeTheme(
      ownerPrincipal,
      { ...editorial, "theme.json": JSON.stringify(unnamed) },
      "Switched to Editorial",
    );
    broker.useTheme(ownerPrincipal, old.id);
    expect(themes.gallery(ownerPrincipal).find((t) => t.inUse)?.name).toBe("Editorial");
    expect(themes.live().id).toBe("editorial");
    const page = await (await app.request("/admin/theme", { headers: { cookie } })).text();
    expect(page).toMatch(/<h2>Editorial<\/h2>/);
  });
});
