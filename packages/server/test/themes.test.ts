import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLoginLink, ownerPrincipal } from "@contentflurry/admin";
import { createLogger, parseThemeReleases, readEnv } from "@contentflurry/core";
import { focusCss, readThemeSources } from "@contentflurry/render";
import { describe, expect, it } from "vitest";
import { createSite } from "../src/index.ts";
import { mergeText } from "../src/merge.ts";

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

    expect((await post("/admin/theme/gallery/nope")).status).toBe(404);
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

describe("updating a theme", () => {
  const now = readThemeSources(
    fileURLToPath(new URL("../../../themes/editorial", import.meta.url)),
  );
  const css = now["styles.css"] as string;
  const { version: newest } = JSON.parse(now["theme.json"] as string);
  /** Editorial as it was before: no version, and without the newest styles. */
  const old = () => {
    const { version: _v, releases: _r, ...json } = JSON.parse(now["theme.json"] as string);
    return {
      ...now,
      "theme.json": JSON.stringify(json, null, 2),
      "styles.css": css.slice(0, css.indexOf("/* Old HTML kept")),
    };
  };

  it("every theme that ships says what its newest version changed", () => {
    for (const theme of ["editorial", "starter"]) {
      const files = readThemeSources(
        fileURLToPath(new URL(`../../../themes/${theme}`, import.meta.url)),
      );
      const { version, releases } = parseThemeReleases(files["theme.json"]);
      expect(releases[0]?.version).toBe(version);
    }
  });

  it("says when there's a newer version, updates from the admin, and goes back", async () => {
    const { app, broker, themes, cookie, post } = await site();
    const look = async (path: string) => (await app.request(path, { headers: { cookie } })).text();
    expect(themes.update(ownerPrincipal)).toBeNull();
    // Switched to by a version of ContentFlurry that didn't keep what a theme was made from.
    const before = broker.proposeTheme(ownerPrincipal, old(), "Switched to Editorial");
    broker.useTheme(ownerPrincipal, before.id);

    expect(themes.update(ownerPrincipal)).toMatchObject({
      name: "Editorial",
      from: null,
      to: newest,
      changed: false,
      clashes: [],
    });
    expect(await look("/admin")).toContain(`Editorial ${newest} is ready`);
    expect(await look("/admin/theme")).toContain('href="/admin/theme/update"');
    const page = await look("/admin/theme/update");
    expect(page).toContain("Old HTML brought in from another site");
    expect(page).not.toContain("Claude's changes");
    expect(await look("/admin/theme/update/preview")).toContain("/admin/theme/update/styles.css");
    // The same styles, with the fonts of the theme on show.
    expect(await look("/admin/theme/update/styles.css")).toBe(
      css.replaceAll("/_theme/fonts/", "/admin/theme/fonts/site/") + focusCss,
    );
    // Looking changes nothing.
    expect(await (await app.request("/_theme/styles.css")).text()).not.toContain(".html-block");

    await expect(themes.applyUpdate(agent, false)).rejects.toThrow(/not allowed/);
    const res = await post("/admin/theme/update");
    expect(res.headers.get("location")).toBe("/admin/theme?done=theme-updated");
    expect(await (await app.request("/_theme/styles.css")).text()).toContain(".html-block");
    expect(themes.update(ownerPrincipal)).toBeNull();
    const after = await look("/admin/theme?done=theme-updated");
    expect(after).toContain("Your theme is updated");
    expect(after).toMatch(/<h2>Editorial<\/h2>/);
    expect(after).toContain(`action="/admin/theme/${before.id}"`);
    expect((await app.request("/admin/theme/update", { headers: { cookie } })).status).toBe(302);

    await post(`/admin/theme/${before.id}`);
    expect(await (await app.request("/_theme/styles.css")).text()).not.toContain(".html-block");
    expect(themes.update(ownerPrincipal)?.to).toBe(newest);
  });

  it("keeps Claude's changes when they're somewhere else", async () => {
    const { app, broker, themes, cookie, post } = await site();
    const start = broker.proposeTheme(ownerPrincipal, old(), "Switched to Editorial");
    broker.useTheme(ownerPrincipal, start.id);
    const { id } = await themes.propose(
      agent,
      { "styles.css": `.claude { color: red; }\n${old()["styles.css"]}` },
      "Red",
    );
    broker.useTheme(ownerPrincipal, id);
    expect(themes.update(ownerPrincipal)).toMatchObject({ changed: true, clashes: [] });
    await post("/admin/theme/update");
    const live = await (await app.request("/_theme/styles.css")).text();
    expect(live).toBe(`.claude { color: red; }\n${css}${focusCss}`);
    const page = await (await app.request("/admin/theme", { headers: { cookie } })).text();
    expect(page).toContain(`Updated Editorial to ${newest}, with Claude&#39;s changes`);
    expect(themes.update(ownerPrincipal)).toBeNull();
  });

  it("doesn't guess when both changed the same place: Claude combines them, or they're left out", async () => {
    const { app, broker, themes, cookie, post } = await site();
    const start = broker.proposeTheme(ownerPrincipal, old(), "Switched to Editorial");
    broker.useTheme(ownerPrincipal, start.id);
    const { id } = await themes.propose(
      agent,
      { "styles.css": `${old()["styles.css"]}.claude { color: red; }\n` },
      "Red at the end",
    );
    broker.useTheme(ownerPrincipal, id);
    expect(themes.update(ownerPrincipal)?.clashes).toEqual(["styles.css"]);
    const page = await (await app.request("/admin/theme/update", { headers: { cookie } })).text();
    expect(page).toContain("Claude's changes need a hand");
    expect((await post("/admin/theme/update")).status).toBe(409);
    expect(broker.activeTheme()?.id).toBe(id);

    await expect(themes.propose(agent, {}, "Update", true)).rejects.toThrow(/styles\.css/);
    const combined = `${themes.newSources(agent)["styles.css"]}.claude { color: red; }\n`;
    const made = await themes.propose(agent, { "styles.css": combined }, "Update", true);
    // Still the owner's choice.
    expect(broker.activeTheme()?.id).toBe(id);
    broker.useTheme(ownerPrincipal, made.id);
    expect(themes.update(ownerPrincipal)).toBeNull();
    expect(themes.sources()["theme.json"]).toBe(now["theme.json"]);

    broker.useTheme(ownerPrincipal, id);
    await post("/admin/theme/update", { plain: "1" });
    expect(await (await app.request("/_theme/styles.css")).text()).toBe(css + focusCss);
  });

  it("offers an update when it can't tell what Claude changed, and lists what differs", async () => {
    const { broker, themes } = await site();
    const v = broker.proposeTheme(
      agent,
      { ...old(), "layouts/Page.tsx": `${now["layouts/Page.tsx"]}\n// changed` },
      "From before",
    );
    broker.useTheme(ownerPrincipal, v.id);
    expect(themes.update(ownerPrincipal)).toMatchObject({
      name: "Editorial",
      changed: true,
      clashes: ["layouts/Page.tsx", "styles.css", "theme.json"],
    });
  });

  it("combines text only where the two sides changed different lines", () => {
    const base = "a\nb\nc\nd\ne\n";
    expect(mergeText(base, "A\nb\nc\nd\ne\n", "a\nb\nc\nd\nE\n")).toBe("A\nb\nc\nd\nE\n");
    expect(mergeText(base, "a\nc\nd\ne\n", "a\nb\nc\nd\ne\nf\n")).toBe("a\nc\nd\ne\nf\n");
    expect(mergeText(base, "x\na\nb\nc\nd\ne\n", "a\nb\nc\ne\n")).toBe("x\na\nb\nc\ne\n");
    expect(mergeText(base, "a\nB\nc\nd\ne\n", "a\nB\nc\nd\ne\n")).toBe("a\nB\nc\nd\ne\n");
    expect(mergeText(base, "a\nB\nc\nd\ne\n", "a\nX\nc\nd\ne\n")).toBeNull();
    expect(mergeText(base, "a\nb\nc\nd\ne\nmine", "a\nb\nc\nd\ne\ntheirs")).toBeNull();
    expect(mergeText("", "mine", "theirs")).toBeNull();
  });
});
