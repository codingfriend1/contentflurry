import {
  type Data,
  designCss,
  isContentFlurryError,
  siteTheme,
  type ThemeRecommendation,
  themesWithSettings,
} from "@contentflurry/core";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import { when } from "../../dates.ts";
import type { AdminEnv } from "../../env.ts";
import { npmCard, npmLink, npmLookup, updateParts, whoMadeIt } from "../../extensions.ts";
import { previewCsp } from "../../html.ts";
import { andList } from "../../role-words.ts";
import { formData } from "../../session.ts";

/** The page of the site to preview. */
const pathOf = (c: Context<AdminEnv>) => {
  const path = c.req.query("path") ?? "/";
  return path.startsWith("/") ? path : "/";
};
/** A stylesheet for one of those previews, or "not found" when there is none. */
const showStyles = (c: Context<AdminEnv>, read: () => string | undefined) => {
  try {
    const css = read();
    if (css === undefined) return c.notFound();
    return c.body(css, 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-store",
    });
  } catch {
    return c.notFound();
  }
};
/** A page of the site as it would look, with the styles at `href` in place of the live theme's. */
const showPreview = (
  c: Context<AdminEnv>,
  page: { status: number; html?: string },
  sheet: "styles" | "tokens",
  href: string,
) =>
  c.html(
    // The live site's pages name their styles with a fingerprint, which a preview's sheet doesn't share.
    (page.html ?? "").replace(
      new RegExp(`href="/_theme/${sheet}\\.css(?:\\?v=[\\w-]+)?"`, "g"),
      () => `href="${href}"`,
    ),
    page.status as 200,
    {
      "Content-Security-Policy": previewCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  );

// Updating the theme in use: what's new, how it looks on this site, and what happens to changes
// Claude made. Nothing changes for visitors until the button is pressed.
// Only the theme's own settings (`opt_<name>`) travel in the preview's address.
const optionQuery = (q: Record<string, string[] | undefined>) =>
  new URLSearchParams(
    Object.entries(q)
      .filter(([k]) => k.startsWith("opt_"))
      .flatMap(([k, vs]) => (vs ?? []).map((v) => [k, v] as [string, string])),
  );

/** Pages the live theme has a design for and the site doesn't have, also not as a draft. */
export function missingPages({
  broker,
  me,
  options,
}: Pick<AdminEnv["Variables"], "broker" | "me" | "options">): ThemeRecommendation[] {
  const wanted = options.site?.recommends?.().pages ?? [];
  return wanted.filter(
    ({ id }) => !broker.find(me, "pages", { query: { slug: id }, drafts: true, limit: 1 }).length,
  );
}

/** Themes: trying one, switching, updating, and the preview beside the design. */
export const themePages = new Hono<AdminEnv>();

// Clear a theme's saved settings, so it starts from its defaults next time. Publishes straight
// away unless the design has unpublished changes, which keep waiting for the owner.
themePages.post("/theme/settings/:theme/erase", async (c) => {
  const { broker, content, me } = c.var;
  const theme = c.req.param("theme");
  const design = await content.design.get({ query: {} }, { drafts: true });
  const all = design?.themeSettings;
  if (design && all && typeof all === "object" && Object.hasOwn(all, theme)) {
    const next = { ...(all as Data) };
    delete next[theme];
    const pending = design.status !== "published";
    if (!pending) broker.confirmBefore(me, [["publish", "design"]], "change the live design");
    const message = "Erased a theme's settings";
    await content.design.update(
      design.id,
      { themeSettings: next },
      { message, version: design.version },
    );
    if (!pending) await content.design.publish(design.id);
  }
  return c.redirect("/admin/theme?done=erased");
});

/** Make a page the live theme has a design for. It's empty, since the theme fills it in. */
themePages.post("/theme/pages/:slug", async (c) => {
  const { broker, content, me } = c.var;
  const wanted = missingPages(c.var).find(({ id }) => id === c.req.param("slug"));
  if (!wanted) return c.redirect("/admin/theme#works-best", 303);
  broker.confirmBefore(me, [["publish", "pages"]], "publish a page");
  const { id } = await content.pages.create({ title: wanted.label, slug: wanted.id });
  try {
    await content.pages.publish(id);
  } catch (err) {
    if (!isContentFlurryError(err)) throw err;
    // A rule of the site's own asks for more. The editor says what.
    return c.redirect(`/admin/edit/${id}`, 303);
  }
  return c.redirect(`/admin/theme?done=page-made&page=${wanted.id}`, 303);
});

// What the live theme works best with, and whether the site has it. Nothing is added unless the
// owner asks: plugins also need their approval (D-054).
const themeSuggestions = (c: Context<AdminEnv>) => {
  const { broker, options, hidden } = c.var;
  const wants = options.site?.recommends?.() ?? { types: [], pages: [], plugins: [] };
  if (!wants.types.length && !wants.pages.length && !wants.plugins.length) return "";
  const missing = new Set(missingPages(c.var).map(({ id }) => id));
  const plugins = options.plugins?.find() ?? [];
  const items = [
    ...wants.types.map((t) => {
      const has = Boolean(broker.types[t.id]);
      return {
        ...t,
        has,
        next: has
          ? "Set up"
          : html`Not set up yet. Ask Claude to add a “${t.label}” content type, or add <code>${t.id}</code> to your site's config.`,
      };
    }),
    ...wants.pages.map((p) => ({
      ...p,
      has: !missing.has(p.id),
      next: missing.has(p.id)
        ? html`A page at /${p.id}, which the theme fills in. <form method="post" action="/admin/theme/pages/${p.id}" class="inline">${hidden(c)}<button aria-label="Make the page ${p.label}">Make this page</button></form>`
        : html`<a href="/${p.id}" target="_blank" rel="noopener">Your page at /${p.id}</a>`,
    })),
    ...wants.plugins.map((p) => {
      const found = plugins.find((s) => s.plugin.info.name === p.id);
      const has = found?.state.status === "active";
      return {
        ...p,
        has,
        next: has
          ? "Installed and running"
          : found
            ? html`Installed but not running. <a href="/admin/plugins">Review it in Plugins</a>`
            : options.pluginShelf?.entry(p.id)
              ? html`Comes with ContentFlurry. <a href="/admin/plugins/add/${p.id}">See what it does and add it</a>`
              : html`Not installed. Ask Claude to propose it; you approve what it may do in <a href="/admin/plugins">Plugins</a>.`,
      };
    }),
  ];
  return html`<section class="card suggestions" id="works-best">
    <h2>This theme works best with</h2>
    <ul class="list">${items.map(
      (i) => html`<li>
        <span class="badge ${i.has ? "published" : "draft"}">${i.has ? "Ready" : "Suggested"}</span>
        <div class="grow"><strong>${i.label}</strong>${i.why ? html` <span class="muted">· ${i.why}</span>` : ""}<br /><span class="muted">${i.next}</span></div>
      </li>`,
    )}</ul>
    <p class="muted">Your site works without these. The theme only suggests them; nothing is added unless you add it.</p>
  </section>`;
};

themePages.get("/theme", async (c) => {
  const {
    broker,
    content,
    me,
    options,
    declaredOptions,
    page,
    designPreviewSrc,
    hidden,
    button,
    manages,
    homeless,
    missingPlaces,
    who,
  } = c.var;
  const versions = broker.extensions.find(me, "theme");
  const live = versions.find((v) => v.status === "active");
  const gallery = options.themes?.gallery(me) ?? [];
  const current = gallery.find((t) => t.inUse);
  const custom = Boolean(live) && !current;
  const fromNpm = Boolean(broker.extensions.active("theme")?.source);
  const newer = options.themes?.update(me, siteTheme) ?? null;
  // Versions with nothing of Claude's in them are the theme as it comes, which is in the gallery.
  const asItComes = (v: (typeof versions)[number]) =>
    v.note.startsWith("Switched to ") ||
    (v.replaces &&
      !v.createdBy.startsWith("agent:") &&
      !v.note.endsWith(", with Claude's changes"));
  const edits = versions.filter((v) => !asItComes(v));
  const design = await content.design.get({ query: {} }, { drafts: true });
  const saved = new Set(themesWithSettings(design ?? undefined));
  const offersSettings = Object.keys(declaredOptions()).length > 0;
  const others = gallery.filter((t) => !t.inUse);
  const shot = (src: string, name: string, href: string) =>
    html`<a class="theme-shot" href="${href}" target="_blank" rel="noopener" aria-label="Preview ${name} on your site">
      <iframe src="${src}" title="${name} on your home page" loading="lazy" tabindex="-1" aria-hidden="true"></iframe>
    </a>`;
  return page(c, {
    title: "Theme",
    lede: "How your whole site looks. Each theme keeps its own settings, and switching keeps all your content.",
    frames: true,
    body: html`${
      c.req.query("done") === "page-made"
        ? html`<section class="card theme-updated" role="status">
          <h2>Your page is made</h2>
          <p>It's live at <a href="/${c.req.query("page") ?? ""}" target="_blank" rel="noopener">/${c.req.query("page") ?? ""}</a>. Add it to <a href="/admin/singleton/menus">your menu</a> so visitors find it.</p>
          </section>`
        : ""
    }${
      c.req.query("done") === "theme-updated" && live?.replaces
        ? html`<section class="card theme-updated" role="status">
          <h2>Your theme is updated</h2>
          <p>${live.note}. Visitors see it now. If something looks wrong, choose <strong>Go back</strong> below.</p>
          </section>`
        : ""
    }
      ${
        fromNpm && c.req.query("done") === "theme-checked" && !newer
          ? html`<section class="card theme-updated" role="status">
            <h2>${current?.name ?? "Your theme"} is up to date</h2>
            <p>npm has no newer version.</p>
            </section>`
          : c.req.query("done") === "theme-removed"
            ? html`<section class="card theme-updated" role="status">
              <h2>The theme is removed</h2>
              <p>Your settings for it are kept. To use it again, look it up below.</p>
              </section>`
            : ""
      }
      ${
        newer
          ? html`<section class="card theme-update">
              <div class="grow"><h2>${newer.label}${newer.to ? ` ${newer.to}` : ""} is ready</h2>
              <p>${newer.releases[0]?.changes[0] ?? "There's a newer version of the theme your site uses."}</p></div>
              <a class="button primary" href="/admin/theme/update">See the update</a>
            </section>`
          : ""
      }
      <section class="card current-theme">
        ${shot(options.site ? designPreviewSrc(design) : "/", current?.name ?? "Your theme", "/")}
        <div class="theme-info">
          <p class="eyebrow">Current theme</p>
          <h2>${current?.name ?? "Your theme, changed by Claude"}</h2>
          <p class="muted">${current?.blurb ?? live?.note ?? ""}</p>
          ${current?.npm ? html`<p class="muted">From npm: ${npmLink(current.npm.package)}, version ${current.npm.version}</p>` : ""}
          <div class="actions">
            ${offersSettings ? html`<a class="button primary" href="/admin/singleton/design">Customize</a>` : html`<span class="muted">This theme has no settings to change.</span>`}
            <a class="button" href="/" target="_blank" rel="noopener">View site</a>
            ${options.themes?.offersNpm && fromNpm && !newer ? html`<form method="post" action="/admin/theme/npm/check" class="inline" data-busy="Asking npm…">${hidden(c)}<button>Check for a new version</button></form>` : ""}
          </div>
          ${live?.replaces ? html`<div class="theme-undo muted"><span>Updated ${when(live.createdAt)}</span> ${button(c, `/admin/theme/${live.replaces}`, "Go back", "", "Go back to the theme as it was before the update? You can update again at any time.")}</div>` : ""}
        </div>
      </section>
      ${
        homeless().length
          ? html`<section class="card must-choose">
            <h2>${andList(homeless().map((x) => x.label))} ${homeless().length === 1 ? "isn't" : "aren't"} showing</h2>
            <p>${missingPlaces(homeless())} Nothing is lost.</p>
            <div class="actions"><a class="button primary" href="/admin/places">Choose a place</a></div>
            </section>`
          : ""
      }
      ${themeSuggestions(c)}
      ${
        others.length
          ? html`<h2 class="section-head">Other themes</h2>
          <ul class="theme-gallery">
            ${others.map((t) => {
              const has = t.settingsId ? saved.has(t.settingsId) : false;
              return html`<li class="card theme-card">
                ${shot(`/admin/theme/gallery/${t.id}/preview`, t.name, `/admin/theme/gallery/${t.id}/preview`)}
                <div class="theme-info">
                  <h3>${t.name}</h3>
                  <p class="muted">${t.blurb}</p>
                  ${t.npm ? html`<p class="muted">From npm: ${npmLink(t.npm.package)}</p>` : ""}
                  ${has ? html`<p class="saved-note"><span class="badge draft">Your settings are saved</span> They come back if you switch to it.</p>` : ""}
                  <div class="actions">
                    <a class="button" href="/admin/theme/gallery/${t.id}/preview" target="_blank" rel="noopener">Preview</a>
                    <form method="post" action="/admin/theme/gallery/${t.id}" class="inline" data-confirm="Switch your site to ${t.name}? Your posts, pages and menus stay as they are${has ? ", and your saved settings for it come back" : ""}. You can switch back at any time." data-confirm-action="Use ${t.name}">${hidden(c)}<button class="primary">Use this theme</button></form>
                    ${has ? html`<form method="post" action="/admin/theme/settings/${t.settingsId}/erase" class="inline" data-confirm="Erase your settings for ${t.name}? It will use its defaults if you switch to it. You can still restore them from the design's history." data-confirm-action="Erase settings">${hidden(c)}<button class="quiet">Erase settings</button></form>` : ""}
                    ${t.npm ? html`<form method="post" action="/admin/theme/npm/remove" class="inline" data-confirm="Remove ${t.name} from your themes? Your settings for it are kept, and you can add it again by its name." data-confirm-action="Remove ${t.name}">${hidden(c)}<button class="quiet" name="package" value="${t.npm.package}" aria-label="Remove ${t.name}">Remove</button></form>` : ""}
                  </div>
                </div>
              </li>`;
            })}
          </ul>`
          : ""
      }
      ${options.themes?.offersNpm && manages() ? npmCard("theme", hidden(c)) : ""}
      ${custom ? html`<p class="notice">Your site is using a version of its theme that Claude changed: ${live?.note}.</p>` : ""}
      <section class="card">
        <h2>Changes from Claude</h2>
        <p class="muted">When Claude changes your theme's code, each change is kept here as a version.
          Nothing changes on your site until you switch to it.</p>
        ${
          edits.length
            ? html`<ul class="list">${edits.map(
                (v) => html`<li>
                  <div class="grow"><strong>${v.note}</strong> ${v.status === "active" ? html`<span class="badge published">In use</span>` : v.status === "proposed" ? html`<span class="badge scheduled">New</span>` : ""}
                  <br /><span class="muted">${who(v.createdBy)} · ${when(v.createdAt)}</span></div>
                  <a class="button" href="/admin/theme/${v.id}/preview" target="_blank" rel="noopener">Preview</a>
                  ${v.status === "active" ? "" : button(c, `/admin/theme/${v.id}`, "Use this version", "primary")}
                </li>`,
              )}</ul>`
            : html`<p>None yet. Ask Claude to change something about how your site looks.</p>`
        }
      </section>`,
  });
});

// A theme from npm: look it up, see the site in it, then use exactly that version (D-121).
themePages.post(
  "/theme/npm/look",
  npmLookup("theme", (c) => c.var.options.themes),
);

themePages.get("/theme/npm/look", (c) => {
  const { me, options, page, hidden } = c.var;
  const offer =
    options.themes?.npmOffer(me, c.req.query("package") ?? "", c.req.query("version") ?? "") ??
    null;
  if (!offer) return c.redirect("/admin/theme");
  const { name, package: pkg, version } = offer;
  const preview = `/admin/theme/npm/preview?${new URLSearchParams({ package: pkg, version })}`;
  const usable = !offer.problem && !offer.inUse;
  return page(c, {
    title: `Use ${name}`,
    heading: name,
    back: ["Theme", "/admin/theme"],
    lede: offer.description,
    frames: true,
    body: html`${
      offer.problem
        ? html`<section class="card error" role="alert">
      <h2>Your site can't use it</h2>
      <p>It can't be used because ${offer.problem}. Nothing on your site changed.</p>
      </section>`
        : ""
    }
      ${
        offer.inUse
          ? html`<section class="card">
        <h2>Your site uses this theme already</h2>
        <p>When there's a newer version, the <a href="/admin/theme">Theme</a> page offers it as an update.</p>
        </section>`
          : ""
      }
      <section class="card current-theme">
        <a class="theme-shot" href="${preview}" target="_blank" rel="noopener" aria-label="Preview ${name} on your site">
          <iframe src="${preview}" title="${name} on your home page" loading="lazy" tabindex="-1" aria-hidden="true"></iframe>
        </a>
        <div class="theme-info">
          <p class="eyebrow">Preview</p>
          <h2>Your site in ${name}</h2>
          ${offer.inUse ? "" : html`<p class="muted">Visitors still see your site as it is now.</p>`}
          <div class="actions"><a class="button" href="${preview}" target="_blank" rel="noopener">Open preview</a></div>
        </div>
      </section>
      ${whoMadeIt("theme", offer)}
      <section class="card"><h2>What it can do</h2>
        <ul>
          <li>Decide everything visitors see on your pages, words and links included</li>
          <li>Read everything you publish, pages for members too</li>
          <li>Show pictures and players from other sites, which then see your visitors' addresses</li>
        </ul>
        <p class="muted">It can't see drafts, your files, passwords, or who your visitors and members are.
          It runs in a sandbox, and can't change your content.</p>
        ${
          usable
            ? html`<form method="post" action="/admin/theme/npm/use">${hidden(c)}<input type="hidden" name="package" value="${pkg}" /><input type="hidden" name="version" value="${version}" />
          <div class="actions"><button class="primary">Use this theme</button><a class="button" href="/admin/theme">Cancel</a></div></form>
          <p class="muted">Your posts, pages and menus stay as they are, and you can switch back at any time.</p>`
            : html`<div class="actions"><a class="button" href="/admin/theme">Back to Theme</a></div>`
        }
      </section>`,
  });
});

themePages.post("/theme/npm/use", async (c) => {
  const { me, options } = c.var;
  const themes = options.themes;
  if (!themes?.offersNpm) return c.notFound();
  const body = formData(c);
  await themes.useFromNpm(me, String(body.package ?? ""), String(body.version ?? ""));
  return c.redirect("/admin/theme?done=theme", 303);
});

themePages.post("/theme/npm/check", async (c) => {
  const { me, options } = c.var;
  const themes = options.themes;
  if (!themes?.offersNpm) return c.notFound();
  await themes.checkNpm(me, siteTheme);
  return c.redirect("/admin/theme?done=theme-checked", 303);
});

themePages.post("/theme/npm/remove", (c) => {
  const { me, options } = c.var;
  if (!options.themes) return c.notFound();
  options.themes.removeNpm(me, String(formData(c).package ?? ""));
  return c.redirect("/admin/theme?done=theme-removed", 303);
});

themePages.get("/theme/npm/preview", async (c) => {
  const { me, options } = c.var;
  if (!options.themes) return c.notFound();
  const at = { package: c.req.query("package") ?? "", version: c.req.query("version") ?? "" };
  const result = await options.themes.previewNpm(me, at.package, at.version, pathOf(c));
  return showPreview(
    c,
    result,
    "styles",
    `/admin/theme/npm/styles.css?${new URLSearchParams(at).toString().replaceAll("&", "&amp;")}`,
  );
});

themePages.get("/theme/npm/styles.css", (c) => {
  const { me, options } = c.var;
  return showStyles(c, () =>
    options.themes?.npmCss(me, c.req.query("package") ?? "", c.req.query("version") ?? ""),
  );
});

themePages.get("/theme/fonts/:from/:name", (c) => {
  const { me, options } = c.var;
  let font: Buffer | undefined;
  try {
    font = options.themes?.previewFont(me, c.req.param("from"), c.req.param("name"));
  } catch {
    return c.notFound();
  }
  if (!font) return c.notFound();
  return c.body(new Uint8Array(font), 200, {
    "Content-Type": "font/woff2",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  });
});

themePages.post("/theme/gallery/:id", async (c) => {
  const { me, options } = c.var;
  if (!options.themes) return c.notFound();
  await options.themes.switchTo(me, c.req.param("id"));
  return c.redirect("/admin/theme?done=theme");
});

themePages.get("/theme/gallery/:id/preview", async (c) => {
  const { me, options } = c.var;
  if (!options.themes) return c.notFound();
  const id = c.req.param("id");
  const result = await options.themes.previewEntry(me, id, pathOf(c));
  return showPreview(
    c,
    result,
    "styles",
    `/admin/theme/gallery/${encodeURIComponent(id)}/styles.css`,
  );
});

themePages.get("/theme/gallery/:id/styles.css", (c) => {
  const { me, options } = c.var;
  return showStyles(c, () => options.themes?.entryCss(me, c.req.param("id")));
});
themePages.get("/theme/update", (c) => {
  const { me, options, page, hidden } = c.var;
  const u = options.themes?.update(me, siteTheme) ?? null;
  if (!u) return c.redirect("/admin/theme");
  const { label, to } = u;
  const { stuck, versions, news, claudes, button } = updateParts(
    "theme",
    u,
    "/admin/theme/update",
    hidden(c),
  );
  const preview = `/admin/theme/update/preview${stuck ? "?plain=1" : ""}`;
  return page(c, {
    title: `Update ${label}`,
    back: ["Theme", "/admin/theme"],
    lede: `${versions}Your posts, pages, menus and theme settings stay as they are, and you can go back at any time.`,
    frames: true,
    body: html`${news}${claudes}
      <section class="card current-theme">
        <a class="theme-shot" href="${preview}" target="_blank" rel="noopener" aria-label="Preview the new version on your site">
          <iframe src="${preview}" title="The new version on your home page" loading="lazy" tabindex="-1" aria-hidden="true"></iframe>
        </a>
        <div class="theme-info">
          <p class="eyebrow">Preview</p>
          <h2>Your site with ${label}${to ? ` ${to}` : ""}</h2>
          <p class="muted">${stuck ? "Without Claude's changes. " : ""}Visitors still see your site as it is now.</p>
          <div class="actions">
            ${button("Update theme")}
            <a class="button" href="${preview}" target="_blank" rel="noopener">Open preview</a>
          </div>
        </div>
      </section>`,
  });
});

themePages.post("/theme/update", async (c) => {
  const { me, options } = c.var;
  if (!options.themes) return c.notFound();
  const body = await c.req.parseBody();
  await options.themes.applyUpdate(me, siteTheme, {
    plain: body.plain === "1",
    version: typeof body.version === "string" ? body.version : undefined,
  });
  return c.redirect("/admin/theme?done=theme-updated");
});

themePages.get("/theme/update/preview", async (c) => {
  const { me, options } = c.var;
  if (!options.themes) return c.notFound();
  const plain = c.req.query("plain") === "1";
  const result = await options.themes.previewUpdate(me, plain, pathOf(c));
  return showPreview(
    c,
    result,
    "styles",
    `/admin/theme/update/styles.css${plain ? "?plain=1" : ""}`,
  );
});

themePages.get("/theme/update/styles.css", (c) => {
  const { me, options } = c.var;
  return showStyles(c, () => options.themes?.updateCss(me, c.req.query("plain") === "1"));
});

themePages.post("/theme/original", async (c) => {
  const { broker, me } = c.var;
  await broker.extensions.use(me, "theme", siteTheme, null);
  return c.redirect("/admin/theme?done=theme");
});

themePages.post("/theme/:id", async (c) => {
  const { broker, me } = c.var;
  await broker.extensions.use(me, "theme", siteTheme, c.req.param("id"));
  return c.redirect("/admin/theme?done=theme");
});

themePages.get("/theme/:id/preview", async (c) => {
  const { me, options } = c.var;
  if (!options.themes) return c.notFound();
  const id = c.req.param("id");
  const result = await options.themes.preview(me, id, pathOf(c));
  return showPreview(c, result, "styles", `/admin/theme/${encodeURIComponent(id)}/styles.css`);
});
themePages.get("/design/preview", async (c) => {
  const { options, themeOptionsFrom } = c.var;
  if (!options.site) return c.notFound();
  const q = c.req.queries();
  const path = q._path?.[0]?.startsWith("/") ? q._path[0] : "/";
  const result = options.site.renderWithDesign
    ? await options.site.renderWithDesign(path, { options: themeOptionsFrom(q) })
    : await options.site.render(path);
  // The address carries the form, so it must not be passed on to images the page loads.
  c.header("Referrer-Policy", "no-referrer");
  return showPreview(
    c,
    result,
    "tokens",
    `/admin/design/tokens.css?${optionQuery(q).toString().replaceAll("&", "&amp;")}`,
  );
});
themePages.get("/design/tokens.css", (c) => {
  const { declaredOptions, themeOptionsFrom } = c.var;
  return c.body(designCss(themeOptionsFrom(c.req.queries()), declaredOptions()), 200, {
    "Content-Type": "text/css; charset=utf-8",
    "Cache-Control": "no-store",
  });
});

themePages.get("/theme/:id/styles.css", (c) => {
  const { me, options } = c.var;
  return showStyles(c, () => options.themes?.css(me, c.req.param("id")));
});
