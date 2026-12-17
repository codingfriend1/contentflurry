import { createRequire } from "node:module";
import { markdownToDoc } from "@contentflurry/core";
import type { AxeResults } from "axe-core";
import type { BrowserContext, Page } from "playwright-core";
import { afterAll, describe, expect, it } from "vitest";
import { type BrowserSite, browserSite, fill, npmPlugin, npmTheme } from "./browser-site.ts";

// Opens every page a person can reach, at a desktop and a phone size, and checks each with axe
// against WCAG 2.2 level AA. Admin pages are found by following links, so a new one is checked
// without anyone adding it here.
const axe = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const rules = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const sizes = {
  desktop: { viewport: { width: 1280, height: 900 } },
  phone: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true },
};

/** What's wrong on the page that's open, a line for each, or nothing. */
async function check(page: Page, where: string): Promise<string[]> {
  // Playwright adds the script past the page's own security rules, which block it otherwise.
  await page.evaluate(await axeSource());
  const { violations } = (await page.evaluate(
    (values) =>
      (
        globalThis as unknown as { axe: { run(on: unknown, how: unknown): Promise<unknown> } }
      ).axe.run(document, { runOnly: { type: "tag", values }, iframes: false }),
    rules,
  )) as AxeResults;
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  return [
    ...violations.map(
      (v) =>
        `${where}: ${v.id} (${v.help}) at ${v.nodes
          .slice(0, 4)
          .map((n) => `${n.target.join(" ")} ${n.any[0]?.message ?? ""}`)
          .join(" | ")}`,
    ),
    ...(wide > 1 ? [`${where}: scrolls sideways by ${wide}px`] : []),
  ];
}
let source: string | undefined;
async function axeSource(): Promise<string> {
  source ??= await (await import("node:fs/promises")).readFile(axe, "utf8");
  return source;
}

/** Which page an address is, with ids left out, so each kind is opened once. */
const kind = (path: string) =>
  path
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id")
    .replace(/\d{4}-\d\d-\d\dT[\w-]+/g, ":backup")
    .replace(/\?.*$/, "");

/** Follow links from Home until there's nothing new. */
async function adminPages(context: BrowserContext): Promise<string[]> {
  const page = await context.newPage();
  const found = new Map<string, string>([["/admin", "/admin"]]);
  // Reached by a form or only at the start, so no link leads to them.
  for (const path of [
    "/admin/welcome?step=1",
    "/admin/welcome?step=2",
    "/admin/welcome?step=3",
    `/admin/plugins/npm/look?package=${npmPlugin}`,
    `/admin/theme/npm/look?package=${npmTheme}&version=1.0.0`,
    "/admin/plugins/digest/settings",
  ])
    found.set(path, path);
  const queue = [...found.values()];
  for (let path = queue.shift(); path; path = queue.shift()) {
    await page.goto(path);
    const links = await page.$$eval("a[href]:not([download])", (as) =>
      as.map((a) => (a as HTMLAnchorElement).href),
    );
    for (const link of links) {
      const url = new URL(link);
      const next = url.pathname + url.search;
      if (url.origin !== new URL(page.url()).origin || !url.pathname.startsWith("/admin")) continue;
      // Previews show the site's own pages, which are checked below.
      if (/\/(preview|styles\.css)|\.(csv|json)$|^\/admin\/(preview|compare)/.test(url.pathname))
        continue;
      if (found.has(kind(next))) continue;
      found.set(kind(next), next);
      queue.push(next);
    }
  }
  await page.close();
  return [...found.values()];
}

describe("the admin", () => {
  let s: BrowserSite;
  afterAll(() => s?.close());

  it("has no accessibility problems on any page, at desktop and phone size and in dark", async () => {
    s = await browserSite();
    await fill(s);
    const problems: string[] = [];
    let pages: string[] = [];
    for (const [size, options] of Object.entries({
      ...sizes,
      "desktop, dark": { ...sizes.desktop, colorScheme: "dark" as const },
    })) {
      const context = await s.signedIn(options);
      pages = await adminPages(context);
      const page = await context.newPage();
      for (const path of pages) {
        const res = await page.goto(path);
        if (!res?.ok()) problems.push(`${path}: answered ${res?.status()}`);
        problems.push(...(await check(page, `${kind(path)} (${size})`)));
        // The editor shows one section at a time, and axe skips what isn't showing.
        const sections = page.locator('nav[aria-label="Edit sections"] label');
        for (let i = 1; i < (await sections.count()); i++) {
          await sections.nth(i).click();
          problems.push(...(await check(page, `${kind(path)} section ${i + 1} (${size})`)));
        }
      }
      await page.goto("/admin");
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByRole("combobox").fill("garlic");
      await page.getByRole("option", { name: /garlic/ }).waitFor();
      problems.push(...(await check(page, `the search box (${size})`)));
      if (size !== "phone") {
        await page.goto("/admin/media");
        await page.locator("a.tile").first().click();
        await page.getByRole("button", { name: "Close details" }).waitFor();
        problems.push(...(await check(page, `an image's details (${size})`)));
      }
      await page.goto("/admin/new/post");
      await page.locator('nav[aria-label="Edit sections"]').getByText("Details").click();
      await page.getByRole("button", { name: "Choose image" }).first().click();
      await page.locator("dialog a.tile").first().waitFor();
      problems.push(...(await check(page, `the image chooser (${size})`)));
      await context.close();
    }
    // Enough to notice if following links ever stops working.
    expect(pages.length).toBeGreaterThan(45);
    // One that fails on some pages is turned off, and then nothing of it was checked.
    for (const { plugin, state } of s.site.plugins.list())
      expect(`${plugin.info.name} ${state.status} ${state.lastError}`).toBe(
        `${plugin.info.name} active null`,
      );
    expect(problems.join("\n")).toBe("");
    expect(s.problems.join("\n")).toBe("");
    // Every page, three times, takes GitHub's computers about two minutes.
  }, 300_000);
});

describe.each(["editorial", "starter"])("the %s theme", (theme) => {
  let s: BrowserSite;
  afterAll(() => s?.close());

  it("has no accessibility problems, in light and dark, at desktop and phone size", async () => {
    s = await browserSite({ theme: `@contentflurry/theme-${theme}` });
    await fill(s);
    // Editorial's dark colors are a setting; themes without it ignore this.
    const design = s.site.broker.createDraft(s.owner, "design", {
      themeSettings: { [s.site.renderer.themeId]: { darkToo: true } },
    });
    s.site.broker.publish(s.owner, design.id);
    s.site.broker.saveMail(s.owner, s.site.secret, {
      host: "smtp.example.com",
      port: 465,
      password: "pw",
      fromAddress: "site@example.com",
      topics: [],
    });
    s.site.broker.subscribers.saveSettings(s.owner, {
      types: ["post"],
      place: "footer",
      perDay: 100,
      heading: "Get new posts by email",
      intro: "We write when there's something new.",
      sendAt: "",
      opening: "",
      footer: "",
      color: "#2f6f5e",
      logo: true,
      pictures: true,
    });
    await s.site.pluginVersions.add(s.owner, "related-posts", ["content:read:post"]);
    await s.site.pluginVersions.add(s.owner, "reactions", []);
    const reactions = s.site.plugins.status("reactions").plugin.info.permissions;
    s.site.broker.approvePlugin(s.owner, "reactions", reactions);
    await s.site.pluginVersions.add(s.owner, "book", ["pages:book", "pages:book_chapter"]);
    const put = (type: string, data: Record<string, unknown>) =>
      s.site.broker.publish(s.owner, s.site.broker.createDraft(s.owner, type, data).id);
    const book = put("book", { title: "The garlic book", slug: "garlic", author: "Ann" });
    for (const [i, title] of ["Planting", "Watering", "Harvest"].entries())
      put("book_chapter", { title, slug: title.toLowerCase(), book: book.id, number: i + 1 });
    put("page", { title: "Books", slug: "library", body: markdownToDoc("::plugin book") });
    const garlic = s.site.broker.bySlug(s.owner, "post", "planting-garlic");
    for (const [title, slug] of [
      ["Saving seeds", "saving-seeds"],
      ["A raised bed in an afternoon", "raised-bed"],
    ] as const) {
      const { categories, cover } = garlic?.data ?? {};
      const data = { title, slug, categories, cover, excerpt: "What to do, and when to do it." };
      s.site.broker.publish(s.owner, s.site.broker.createDraft(s.owner, "post", data).id);
    }
    const article = await (await fetch(`${s.url}/blog/planting-garlic`)).text();
    expect(article).toMatch(/cf-related.*<img[^>]*src="\/media\/.*Saving seeds/s);
    expect(article).toContain("cf-newsletter");
    expect(await (await fetch(`${s.url}/contact`)).text()).toContain("cf-contact");
    const problems: string[] = [];
    // Everything in the sitemap, and the pages that aren't in one.
    const map = await (await fetch(`${s.url}/sitemap.xml`)).text();
    const listed = [...map.matchAll(/<loc>([^<]+)/g)].map((m) => new URL(m[1] as string).pathname);
    expect(listed).toContain("/blog/planting-garlic");
    const paths = new Map([
      ...[...listed, "/search?q=garlic", "/account/sign-in"].map((p) => [p, 200] as const),
      ["/nothing-here", 404],
      ["/admin", 401],
    ]);
    for (const [size, options] of Object.entries(sizes))
      for (const colorScheme of ["light", "dark"] as const) {
        const context = await s.visitor({ ...options, colorScheme });
        const page = await context.newPage();
        for (const [path, status] of paths) {
          expect((await page.goto(path))?.status(), path).toBe(status);
          problems.push(...(await check(page, `${path} (${size}, ${colorScheme})`)));
          if (process.env.CF_SHOTS && /garlic|library|watering/.test(path))
            await page.screenshot({
              path: `${process.env.CF_SHOTS}/${path.replace(/\W+/g, "-").slice(1)}-${theme}-${size}-${colorScheme}.png`,
              fullPage: true,
            });
        }
        await context.close();
      }
    expect(problems.join("\n")).toBe("");
    expect(s.problems.join("\n")).toBe("");
  });
});
