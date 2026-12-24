import { ownerPrincipal } from "@contentflurry/admin";
import { siteTheme } from "@contentflurry/core";
import { describe, expect, it } from "vitest";
import type { SiteOptions } from "../src/index.ts";
import { memberCss } from "../src/members/member-styles.ts";
import { openWithNpm } from "./npm-registry.ts";

const pkg = "@ada/contentflurry-theme-harbor";
const claude = { id: "agent:claude", kind: "agent", name: "Claude", roles: ["claude"] } as const;
const font = Buffer.from("wOF2 harbor");

interface Over {
  text?: string;
  id?: string;
  changes?: string[];
  inside?: string;
}
const theme = (version: string, over: Over = {}): Record<string, string | Buffer> => ({
  "package.json": "{}",
  "README.md": "Harbor",
  "theme.json": JSON.stringify({
    id: over.id ?? "harbor",
    name: "Harbor",
    description: "Calm and blue.",
    version: over.inside ?? version,
    releases: over.changes ? [{ version, changes: over.changes }] : [],
  }),
  "styles.css": `@font-face{font-family:H;src:url(/_theme/fonts/harbor.woff2)}\nbody{color:navy}\n`,
  "index.tsx": `import { defineTheme } from "@contentflurry/theme-sdk";
import { words } from "./words.ts";
const Shell = ({ children }: any) => <html lang="en"><head><title>H</title><link rel="stylesheet" href="/_theme/styles.css" /></head><body>{children}</body></html>;
const Home = () => <main><h1>{words}</h1><p>Boats</p></main>;
export default defineTheme({ Document: Shell, layouts: { home: Home, notFound: Home } });
`,
  "words.ts": `export const words = "${over.text ?? "Ahoy"}";\n`,
  "fonts/harbor.woff2": font,
});

async function open(options?: SiteOptions) {
  const s = await openWithNpm(options);
  const publish = (version: string, over: Over = {}, extra = {}) =>
    s.npm.set(pkg, { version, files: theme(version, over), ...extra });
  const ask = (name = pkg) => s.post("/admin/theme/npm/look", { package: name });
  const use = (version = "1.0.0", name = pkg) =>
    s.post("/admin/theme/npm/use", { package: name, version });
  const add = async () => {
    await ask();
    return use();
  };
  const text = async (res: Response | Promise<Response>) =>
    (await (await res).text()).replaceAll("&#39;", "'");
  return { ...s, publish, ask, use, add, text, owner: s.broker.principal(ownerPrincipal) };
}

describe("themes from npm", () => {
  it("shows the site in it and who made it, then uses exactly that", async () => {
    const s = await open();
    s.publish("1.0.0");
    const found = await s.ask(`https://www.npmjs.com/package/${pkg}`);
    const page = await s.look(found.headers.get("location") ?? "");
    for (const words of ["Harbor", "Calm and blue.", "ada", "MIT", "didn't check this theme"])
      expect(page.replaceAll("&#39;", "'")).toContain(words);

    const preview = /<iframe src="([^"]+)"/.exec(page)?.[1]?.replaceAll("&amp;", "&") ?? "";
    const shown = await s.look(preview);
    expect(shown).toContain("Ahoy");
    const css = /href="(\/admin\/theme\/npm\/styles\.css[^"]*)"/.exec(shown)?.[1] ?? "";
    const fontAt = /url\(([^)]+)\)/.exec(await s.look(css.replaceAll("&amp;", "&")))?.[1] ?? "";
    expect(fontAt).toMatch(/^\/admin\/theme\/fonts\//);
    expect(await s.look(fontAt)).toBe(String(font));
    // Nothing changed for visitors, and the font is theirs only once the theme is.
    expect(await s.home()).not.toContain("Ahoy");
    expect((await s.app.request("http://localhost/_theme/fonts/harbor.woff2")).status).toBe(404);

    // A newer one came out in between: what's used is still what was shown.
    s.publish("1.1.0", { text: "Something else" });
    await s.ask();
    await s.use("1.0.0");
    expect(await s.home()).toContain("Ahoy");
    const live = await s.app.request("http://localhost/_theme/fonts/harbor.woff2");
    expect(await live.text()).toBe(String(font));
    // The styles name it with its fingerprint, which may be kept for a year.
    const styles = await (await s.app.request("http://localhost/_theme/styles.css")).text();
    const at = /\/_theme\/fonts\/harbor\.woff2\?v=[\w-]{12}/.exec(styles)?.[0] ?? "";
    expect(at).not.toBe("");
    const kept = await s.app.request(`http://localhost${at}`);
    expect(kept.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(live.headers.get("cache-control")).toBe("public, max-age=86400");
    const old = await s.app.request("http://localhost/_theme/fonts/harbor.woff2?v=old");
    expect(old.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(await s.look("/admin/theme")).toContain(`https://www.npmjs.com/package/${pkg}`);
  });

  it("stays on the Theme page after switching away, until it's removed", async () => {
    const s = await open();
    s.publish("1.0.0");
    await s.add();
    expect(await s.text(s.post("/admin/theme/npm/remove", { package: pkg }))).toContain(
      "CF-THM011",
    );
    await s.post("/admin/theme/gallery/editorial", {});
    expect(await s.home()).not.toContain("Ahoy");
    // Editorial's own font still works while the other theme is previewed, and the other way round.
    expect(await s.look("/admin/theme/gallery/harbor/preview")).toContain("Ahoy");
    await s.post("/admin/theme/gallery/harbor", {});
    expect(await s.home()).toContain("Ahoy");
    const editorial = await s.look("/admin/theme/gallery/editorial/styles.css");
    const fontAt = /url\((\/admin\/theme\/fonts\/site\/[^)]+)\)/.exec(editorial)?.[1] ?? "";
    expect((await s.look(fontAt)).slice(0, 4)).toBe("wOF2");

    await s.post("/admin/theme/original", {});
    await s.post("/admin/theme/npm/remove", { package: pkg });
    expect(await s.look("/admin/theme")).not.toContain("/admin/theme/gallery/harbor");
  });

  it("finds a new version, keeps Claude's changes, and goes back", async () => {
    const s = await open();
    s.publish("1.0.0");
    await s.add();
    const check = async () =>
      s.look((await s.post("/admin/theme/npm/check", {})).headers.get("location") ?? "");
    expect(await check()).toContain("is up to date");

    const index = s.themes.sources()["index.tsx"] ?? "";
    const { id } = await s.themes.propose(
      claude,
      siteTheme,
      { "index.tsx": index.replace("Boats", "Ships") },
      "Ships",
    );
    await s.broker.extensions.use(s.owner, "theme", siteTheme, id);
    s.publish("1.1.0", { text: "Land ahoy", changes: ["A louder welcome."] });
    expect(await check()).toContain("Harbor 1.1.0 is ready");
    expect(await s.look("/admin/theme/update")).toContain("A louder welcome.");
    expect(await s.home()).toContain("Ahoy");

    // npm moved on while the page was open.
    expect(await s.text(s.post("/admin/theme/update", { version: "1.0.5" }))).toContain(
      "CF-EXT004",
    );
    await s.post("/admin/theme/update", { version: "1.1.0" });
    expect(await s.home()).toMatch(/Land ahoy.*Ships/);
    expect((await s.app.request("http://localhost/_theme/fonts/harbor.woff2")).status).toBe(200);
    await s.broker.extensions.use(s.owner, "theme", siteTheme, id);
    expect(await s.home()).toMatch(/Ahoy.*Ships/);
  });

  it("looks for a new version with the daily check", async () => {
    const s = await open();
    s.publish("1.0.0");
    await s.add();
    s.publish("1.2.0");
    await s.post("/admin/updates/now", {});
    expect(await s.look("/admin/theme")).toContain("Harbor 1.2.0 is ready");
  });

  const without = (path: string) => {
    const { [path]: _, ...rest } = theme("1.0.0");
    return { files: rest };
  };
  it.each([
    [
      "isn't what was published",
      { integrity: `sha512-${"A".repeat(86)}==` },
      /isn't what npm says/,
    ],
    ["has no theme in it", without("index.tsx"), /no index\.tsx/],
    ["has no theme.json", without("theme.json"), /no theme\.json/],
    ["has another version inside", { files: theme("1.0.0", { inside: "2.0.0" }) }, /says it's 2/],
    ["has no id of its own", { files: theme("1.0.0", { id: "" }) }, /an id of its own/],
    [
      "has a font that isn't one",
      { files: { ...theme("1.0.0"), "fonts/x.woff2": "<script>" } },
      /isn't a font/,
    ],
    [
      "doesn't work",
      { files: { ...theme("1.0.0"), "index.tsx": "throw new Error('no')" } },
      /can't show your home page/,
    ],
    [
      "needs another package",
      { files: { ...theme("1.0.0"), "words.ts": `export { words } from "left-pad";` } },
      /can't show your home page/,
    ],
    [
      "is too large",
      { files: { ...theme("1.0.0"), "big.ts": `//${"x".repeat(1_100_000)}` } },
      /too large/,
    ],
  ])("refuses a package that %s, and keeps what was typed", async (_, over, says) => {
    const s = await open();
    s.publish("1.0.0", {}, over);
    const res = await s.ask();
    expect(res.status).toBe(400);
    const page = await s.text(res);
    expect(page).toMatch(says);
    expect(page).toContain(`value="${pkg}"`);
    expect(s.broker.npm.get("theme", pkg)).toBeNull();
  });

  it("can't take the settings of another theme", async () => {
    const s = await open();
    for (const id of ["editorial", "starter"]) {
      s.publish("1.0.0", { id });
      s.npm.set(`copy-${id}`, { version: "1.0.0", files: theme("1.0.0", { id }) });
      const at = (await s.ask(`copy-${id}`)).headers.get("location") ?? "";
      expect(await s.look(at)).toContain("has the same id");
      expect(await s.text(s.use("1.0.0", `copy-${id}`))).toContain("CF-EXT003");
    }
    s.publish("1.0.0");
    await s.add();
    s.npm.set("harbor-too", { version: "1.0.0", files: theme("1.0.0") });
    expect(await s.look((await s.ask("harbor-too")).headers.get("location") ?? "")).toContain(
      "has the same id",
    );
    // An update that changes its id would lose what the owner chose.
    s.publish("1.1.0", { id: "harbour" });
    expect(await s.text(s.post("/admin/theme/npm/check", {}))).toContain("its id changed");
  });

  it("is for someone who manages the site, with their passkey the first time", async () => {
    const s = await open();
    s.publish("1.0.0");
    await s.ask();
    expect(() => s.broker.npm.checkMayLook(claude)).toThrow(
      /Not allowed to look for themes and plugins on npm: only a person can/,
    );
    const stale = { ...s.owner, confirmed: false };
    await expect(s.themes.useFromNpm(stale, pkg, "1.0.0")).rejects.toThrow(/CF-AUTH008|it's you/);
    const before = s.broker.extensions.find(s.owner, "theme").length;
    await expect(s.themes.useFromNpm(stale, pkg, "1.0.0")).rejects.toThrow();
    expect(s.broker.extensions.find(s.owner, "theme")).toHaveLength(before);

    const designer = {
      ...claude,
      id: "user:d",
      kind: "user",
      permissions: [
        {
          can: ["see", "create", "delete"],
          tables: ["themes"],
          fields: ["all"],
          whose: "any",
          if: true,
        },
        { can: ["write"], tables: ["themes"], fields: ["published"], whose: "any", if: true },
      ],
    } as never;
    await expect(s.themes.useFromNpm(designer, pkg, "1.0.0")).rejects.toThrow();
    await s.use();
    expect(await s.home()).toContain("Ahoy");

    // A new version is new code from outside, also when Claude combined it.
    s.publish("1.1.0", { text: "Land" });
    await s.post("/admin/theme/npm/check", {});
    const { id } = await s.themes.propose(
      claude,
      siteTheme,
      { "words.ts": `export const words = "Mix";` },
      "Mix",
      true,
    );
    await expect(s.broker.extensions.use(stale, "theme", siteTheme, id)).rejects.toThrow();
    await s.broker.extensions.use(s.owner, "theme", siteTheme, id);
    expect(await s.home()).toContain("Mix");
  });

  it("is only offered where ContentFlurry itself comes from npm", async () => {
    const s = await open();
    expect(await s.look("/admin/theme")).toContain("Get a theme from npm");
    const demo = await open({});
    expect(await demo.look("/admin/theme")).not.toContain("Get a theme from npm");
    expect((await demo.ask()).status).toBe(404);
    expect(demo.asked).toEqual([]);
  });

  it("can't run scripts, not even the admin's own", async () => {
    const s = await open();
    s.publish("1.0.0");
    await s.add();
    const rules = (await s.app.request("http://localhost/")).headers.get("content-security-policy");
    // Only named scripts of ours. Nothing by address, so not the admin's.
    expect(rules).toMatch(/script-src( 'sha256-[\w+/=]+'){5};/);
    const preview = await s.page("/admin/theme/gallery/harbor/preview");
    expect(preview.headers.get("content-security-policy")).toMatch(
      /script-src( 'sha256-[\w+/=]+'){5};/,
    );
  });

  it("can't make the sign-in page load anything from elsewhere", () => {
    const css = memberCss(
      ":root{--cf-color-background:url(https://evil.example/x);--cf-color-text:#123456;}",
      "",
    );
    expect(css).not.toContain("evil.example");
    expect(css).toContain("#123456");
  });
});
