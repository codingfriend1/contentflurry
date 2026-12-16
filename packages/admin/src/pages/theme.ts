import {
  type Data,
  designCss,
  isContentFlurryError,
  themesWithSettings,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { when } from "../dates.ts";
import { previewCsp } from "../html.ts";
import type { NpmThemeOffer, ThemePreviews } from "../options.ts";
import { andList } from "../role-words.ts";
import { formData } from "../session.ts";
import { npmLink, whoMadeIt } from "../site-words.ts";
import type { Admin } from "../tools.ts";

// Updating the theme in use: what's new, how it looks on this site, and what happens to changes
// Claude made. Nothing changes for visitors until the button is pressed.
const askClaude =
  "My site's theme has a newer version. Please update it and keep the changes you made, then tell me how to look at it.";
// Only the theme's own settings (`opt_<name>`) travel in the preview's address.
const optionQuery = (q: Record<string, string[] | undefined>) =>
  new URLSearchParams(
    Object.entries(q)
      .filter(([k]) => k.startsWith("opt_"))
      .flatMap(([k, vs]) => (vs ?? []).map((v) => [k, v] as [string, string])),
  );

/** Themes: trying one, switching, updating, and the preview beside the design. */
export function themeRoutes(app: Hono, admin: Admin): void {
  const {
    broker,
    me,
    fail,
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
    themeOptionsFrom,
  } = admin;

  // Clear a theme's saved settings, so it starts from its defaults next time. Publishes straight
  // away unless the design has unpublished changes, which keep waiting for the owner.
  app.post("/admin/theme/settings/:theme/erase", (c) => {
    const theme = c.req.param("theme");
    try {
      const doc = broker.query(me(), "design", { drafts: true, limit: 1 })[0];
      const all = doc?.data.themeSettings;
      if (doc && all && typeof all === "object" && Object.hasOwn(all, theme)) {
        const next = { ...(all as Data) };
        delete next[theme];
        const pending = Boolean(doc.draftVersionId);
        if (!pending)
          broker.confirmBefore(me(), ["content:publish:design"], "change the live design");
        broker.updateDraft(
          me(),
          doc.id,
          { themeSettings: next },
          { baseVersionId: doc.versionId, message: "Erased a theme's settings" },
        );
        if (!pending) broker.publish(me(), doc.id);
      }
      return c.redirect("/admin/theme?done=erased");
    } catch (err) {
      return fail(c, err);
    }
  });

  // What the live theme works best with, and whether the site has it. Nothing is added for the
  // owner: types come from the site's config, and plugins need their approval (D-054).
  const themeSuggestions = () => {
    const wants = options.site?.recommends?.() ?? { types: [], plugins: [] };
    if (!wants.types.length && !wants.plugins.length) return "";
    const plugins = options.plugins?.list() ?? [];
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
    return html`<section class="card suggestions">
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

  app.get("/admin/theme", (c) => {
    const versions = broker.themeVersions(me());
    const live = versions.find((v) => v.status === "active");
    const gallery = options.themes?.gallery?.(me()) ?? [];
    const current = gallery.find((t) => t.inUse);
    const custom = Boolean(live) && !current;
    const fromNpm = Boolean(broker.activeTheme()?.source);
    const newer = options.themes?.update?.(me()) ?? null;
    // Versions with nothing of Claude's in them are the theme as it comes, which is in the gallery.
    const asItComes = (v: (typeof versions)[number]) =>
      v.note.startsWith("Switched to ") ||
      (v.replaces &&
        !v.createdBy.startsWith("agent:") &&
        !v.note.endsWith(", with Claude's changes"));
    const edits = versions.filter((v) => !asItComes(v));
    const design = broker.query(me(), "design", { drafts: true, limit: 1 })[0];
    const saved = new Set(themesWithSettings(design?.data));
    const offersSettings = Object.keys(declaredOptions()).length > 0;
    const others = gallery.filter((t) => !t.inUse);
    const shot = (src: string, name: string, href: string) =>
      html`<a class="theme-shot" href="${href}" target="_blank" rel="noopener" aria-label="Preview ${name} on your site">
        <iframe src="${src}" title="${name} on your home page" loading="lazy" tabindex="-1" aria-hidden="true"></iframe>
      </a>`;
    return page(
      c,
      "Theme",
      html`<div class="page-head"><div><h1>Theme</h1>
          <p class="lede">How your whole site looks. Each theme keeps its own settings, and switching keeps all your content.</p></div></div>
        ${
          c.req.query("done") === "theme-updated" && live?.replaces
            ? html`<section class="card theme-updated" role="status"><h2>Your theme is updated</h2><p>${live.note}. Visitors see it now. If something looks wrong, choose <strong>Go back</strong> below.</p></section>`
            : ""
        }
        ${
          fromNpm && c.req.query("done") === "theme-checked" && !newer
            ? html`<section class="card theme-updated" role="status"><h2>${current?.name ?? "Your theme"} is up to date</h2><p>npm has no newer version.</p></section>`
            : c.req.query("done") === "theme-removed"
              ? html`<section class="card theme-updated" role="status"><h2>The theme is removed</h2><p>Your settings for it are kept. To use it again, look it up below.</p></section>`
              : ""
        }
        ${
          newer
            ? html`<section class="card theme-update">
                <div class="grow"><h2>${newer.name}${newer.to ? ` ${newer.to}` : ""} is ready</h2>
                <p>${newer.releases[0]?.changes[0] ?? "There's a newer version of the theme your site uses."}</p></div>
                <a class="button primary" href="/admin/theme/update">See the update</a>
              </section>`
            : ""
        }
        <section class="card current-theme">
          ${shot(options.site ? designPreviewSrc(design ?? null) : "/", current?.name ?? "Your theme", "/")}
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
          manages() && homeless().length
            ? html`<section class="card must-choose"><h2>${andList(homeless().map((x) => x.label))} ${homeless().length === 1 ? "isn't" : "aren't"} showing</h2><p>${missingPlaces(homeless())} Nothing is lost.</p><div class="actions"><a class="button primary" href="/admin/places">Choose a place</a></div></section>`
            : ""
        }
        ${themeSuggestions()}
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
        ${
          options.themes?.offersNpm
            ? html`<section class="card"><h2>Get a theme from npm</h2>
              <p>Anyone can publish a theme on npm, a public library of code. <a href="https://www.npmjs.com/search?q=keywords:contentflurry-theme" target="_blank" rel="noopener noreferrer">Browse ContentFlurry themes on npm</a>, then copy the name of the one you want.</p>
              ${npmThemeForm(c)}</section>`
            : ""
        }
        ${custom ? html`<p class="notice">Your site is using a version of its theme that Claude changed: ${live?.note}.</p>` : ""}
        <section class="card">
          <h2>Changes from Claude</h2>
          <p class="muted">When Claude changes your theme's code, each change is kept here as a version. Nothing changes on your site until you switch to it.</p>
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
      200,
      true,
    );
  });

  const npmThemeForm = (c: Context, typed = "") =>
    html`<form method="post" action="/admin/theme/npm/look" data-busy="Asking npm…">${hidden(c)}
      <label for="npm-theme">Name on npm</label>
      <div class="copy-row"><input id="npm-theme" name="package" value="${typed}" required maxlength="300" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="contentflurry-theme-harbor" /><button class="primary">Look it up</button></div>
      <p class="muted">You see your own site in it before anything changes for visitors. npm sees your server's address, and nothing about you or your visitors.</p></form>`;

  // A theme from npm: look it up, see the site in it, then use exactly that version (D-121).
  app.post("/admin/theme/npm/look", async (c) => {
    const themes = options.themes;
    if (!themes?.offersNpm || !themes.look) return c.notFound();
    const typed = String(formData(c).package ?? "");
    try {
      const found = await themes.look(me(), typed);
      return c.redirect(`/admin/theme/npm/look?${new URLSearchParams({ ...found })}`, 303);
    } catch (err) {
      if (!isContentFlurryError(err) || !err.code.startsWith("CF-THM")) return fail(c, err);
      return page(
        c,
        "Get a theme from npm",
        html`<p><a href="/admin/theme">← Theme</a></p><h1>Get a theme from npm</h1>
          <section class="card error" role="alert"><h2>${err.message}</h2><p>${err.fix}</p><p class="muted">Code ${err.code}</p></section>
          <section class="card">${npmThemeForm(c, typed)}</section>`,
        400,
      );
    }
  });

  app.get("/admin/theme/npm/look", (c) => {
    let offer: NpmThemeOffer | null;
    try {
      offer =
        options.themes?.npmOffer?.(
          me(),
          c.req.query("package") ?? "",
          c.req.query("version") ?? "",
        ) ?? null;
    } catch (err) {
      return fail(c, err);
    }
    if (!offer) return c.redirect("/admin/theme");
    const { name, package: pkg, version } = offer;
    const preview = `/admin/theme/npm/preview?${new URLSearchParams({ package: pkg, version })}`;
    const usable = !offer.problem && !offer.inUse;
    return page(
      c,
      `Use ${name}`,
      html`<p><a href="/admin/theme">← Theme</a></p>
        <div class="page-head"><div><h1>${name}</h1><p class="lede">${offer.description}</p></div></div>
        ${offer.problem ? html`<section class="card error" role="alert"><h2>Your site can't use it</h2><p>It can't be used because ${offer.problem}. Nothing on your site changed.</p></section>` : ""}
        ${offer.inUse ? html`<section class="card"><h2>Your site uses this theme already</h2><p>When there's a newer version, the <a href="/admin/theme">Theme</a> page offers it as an update.</p></section>` : ""}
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
        ${whoMadeIt(offer, "theme")}
        <section class="card"><h2>What it can do</h2>
          <ul>
            <li>Decide everything visitors see on your pages, words and links included</li>
            <li>Read everything you publish, pages for members too</li>
            <li>Show pictures and players from other sites, which then see your visitors' addresses</li>
          </ul>
          <p class="muted">It can't see drafts, your files, passwords, or who your visitors and members are. It runs in a sandbox, and can't change your content.</p>
          ${
            usable
              ? html`<form method="post" action="/admin/theme/npm/use">${hidden(c)}<input type="hidden" name="package" value="${pkg}" /><input type="hidden" name="version" value="${version}" />
            <div class="actions"><button class="primary">Use this theme</button><a class="button" href="/admin/theme">Cancel</a></div></form>
            <p class="muted">Your posts, pages and menus stay as they are, and you can switch back at any time.</p>`
              : html`<div class="actions"><a class="button" href="/admin/theme">Back to Theme</a></div>`
          }
        </section>`,
      200,
      true,
    );
  });

  app.post("/admin/theme/npm/use", async (c) => {
    const themes = options.themes;
    if (!themes?.offersNpm || !themes.useFromNpm) return c.notFound();
    const body = formData(c);
    try {
      await themes.useFromNpm(me(), String(body.package ?? ""), String(body.version ?? ""));
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme", 303);
  });

  app.post("/admin/theme/npm/check", async (c) => {
    const themes = options.themes;
    if (!themes?.offersNpm || !themes.checkNpm) return c.notFound();
    try {
      await themes.checkNpm(me());
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme-checked", 303);
  });

  app.post("/admin/theme/npm/remove", (c) => {
    if (!options.themes?.removeNpm) return c.notFound();
    try {
      options.themes.removeNpm(me(), String(formData(c).package ?? ""));
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme-removed", 303);
  });

  app.get("/admin/theme/npm/preview", async (c) => {
    if (!options.themes?.previewNpm) return c.notFound();
    const at = { package: c.req.query("package") ?? "", version: c.req.query("version") ?? "" };
    const path = c.req.query("path") ?? "/";
    let result: { status: number; html?: string };
    try {
      result = await options.themes.previewNpm(
        me(),
        at.package,
        at.version,
        path.startsWith("/") ? path : "/",
      );
    } catch (err) {
      return fail(c, err);
    }
    const body = (result.html ?? "").replaceAll(
      'href="/_theme/styles.css"',
      `href="/admin/theme/npm/styles.css?${new URLSearchParams(at).toString().replaceAll("&", "&amp;")}"`,
    );
    return c.html(body, result.status as 200, {
      "Content-Security-Policy": previewCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });

  app.get("/admin/theme/npm/styles.css", (c) => {
    if (!options.themes?.npmCss) return c.notFound();
    try {
      const css = options.themes.npmCss(
        me(),
        c.req.query("package") ?? "",
        c.req.query("version") ?? "",
      );
      return c.body(css, 200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-store",
      });
    } catch {
      return c.notFound();
    }
  });

  app.get("/admin/theme/fonts/:from/:name", (c) => {
    let font: Buffer | undefined;
    try {
      font = options.themes?.previewFont?.(me(), c.req.param("from"), c.req.param("name"));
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

  app.post("/admin/theme/gallery/:id", async (c) => {
    if (!options.themes?.switchTo) return c.notFound();
    try {
      await options.themes.switchTo(me(), c.req.param("id"));
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme");
  });

  app.get("/admin/theme/gallery/:id/preview", async (c) => {
    if (!options.themes?.previewEntry) return c.notFound();
    const id = c.req.param("id");
    const path = c.req.query("path") ?? "/";
    let result: { status: number; html?: string };
    try {
      result = await options.themes.previewEntry(me(), id, path.startsWith("/") ? path : "/");
    } catch (err) {
      return fail(c, err);
    }
    const body = (result.html ?? "").replaceAll(
      'href="/_theme/styles.css"',
      `href="/admin/theme/gallery/${encodeURIComponent(id)}/styles.css"`,
    );
    return c.html(body, result.status as 200, {
      "Content-Security-Policy": previewCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });

  app.get("/admin/theme/gallery/:id/styles.css", (c) => {
    if (!options.themes?.entryCss) return c.notFound();
    try {
      return c.body(options.themes.entryCss(me(), c.req.param("id")), 200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-store",
      });
    } catch {
      return c.notFound();
    }
  });
  app.get("/admin/theme/update", (c) => {
    let u: ReturnType<NonNullable<ThemePreviews["update"]>>;
    try {
      u = options.themes?.update?.(me()) ?? null;
    } catch (err) {
      return fail(c, err);
    }
    if (!u) return c.redirect("/admin/theme");
    const { name, from, to, releases, changed, clashes } = u;
    const stuck = clashes.length > 0;
    const preview = `/admin/theme/update/preview${stuck ? "?plain=1" : ""}`;
    const form = (label: string, kind: string, plain: boolean, ask = "") =>
      html`<form method="post" action="/admin/theme/update" class="inline" data-busy="Updating your theme…" ${ask ? html`data-confirm="${ask}" data-confirm-action="${label}"` : ""}>${hidden(c)}<input type="hidden" name="version" value="${to ?? ""}" />${plain ? html`<input type="hidden" name="plain" value="1" />` : ""}<button class="${kind}">${label}</button></form>`;
    const without = form(
      "Update without Claude's changes",
      "",
      true,
      "Use the new version without Claude's changes? Your theme as it is now is kept, so you can go back.",
    );
    return page(
      c,
      `Update ${name}`,
      html`<p><a href="/admin/theme">← Theme</a></p>
        <div class="page-head"><div><h1>Update ${name}</h1>
          <p class="lede">${to ? `${from ? `From version ${from} to ${to}` : `The new version is ${to}`}. ` : ""}Your posts, pages, menus and theme settings stay as they are, and you can go back at any time.</p></div></div>
        <section class="card"><h2>What's new</h2>
          ${
            releases.length
              ? releases.map(
                  (r) =>
                    html`${releases.length > 1 ? html`<h3>${r.version}</h3>` : ""}<ul>${r.changes.map((x) => html`<li>${x}</li>`)}</ul>`,
                )
              : html`<p>The theme doesn't say what changed. Look at the preview to compare it with your site.</p>`
          }
        </section>
        ${
          changed && !stuck
            ? html`<section class="card"><h2>Claude's changes come along</h2><p>Claude changed this theme for you. Those changes and what's new are in different places, so you keep both. The preview shows them together.</p><div class="actions"><span class="muted">Something not right in the preview?</span> ${without}</div></section>`
            : ""
        }
        ${
          stuck
            ? html`<section class="card must-choose"><h2>Claude's changes need a hand</h2>
              <p>Claude changed this theme for you, and those changes can't be combined with the new version automatically. This is about ${clashes.length === 1 ? "one file" : `${clashes.length} files`}: ${clashes.map((f, i) => html`${i ? ", " : ""}<code>${f}</code>`)}.</p>
              <h3>To keep Claude's changes</h3>
              <p>Ask Claude to combine them. Copy this into Claude:</p>
              <p class="copy-row"><input readonly value="${askClaude}" aria-label="What to ask Claude" /><button type="button" class="primary" data-copy hidden>Copy</button></p>
              <p class="muted">The result shows up on the <a href="/admin/theme">Theme</a> page under “Changes from Claude”, where you can preview it and choose <strong>Use this version</strong>.</p>
              <h3>To go on without them</h3>
              <p>Use the new version as it comes, shown below. Your theme with Claude's changes is kept, so you can go back to it.</p>
            </section>`
            : ""
        }
        <section class="card current-theme">
          <a class="theme-shot" href="${preview}" target="_blank" rel="noopener" aria-label="Preview the new version on your site">
            <iframe src="${preview}" title="The new version on your home page" loading="lazy" tabindex="-1" aria-hidden="true"></iframe>
          </a>
          <div class="theme-info">
            <p class="eyebrow">Preview</p>
            <h2>Your site with ${name}${to ? ` ${to}` : ""}</h2>
            <p class="muted">${stuck ? "Without Claude's changes. " : ""}Visitors still see your site as it is now.</p>
            <div class="actions">
              ${stuck ? without : form("Update theme", "primary", false)}
              <a class="button" href="${preview}" target="_blank" rel="noopener">Open preview</a>
            </div>
          </div>
        </section>`,
      200,
      true,
    );
  });

  app.post("/admin/theme/update", async (c) => {
    if (!options.themes?.applyUpdate) return c.notFound();
    const body = await c.req.parseBody();
    try {
      await options.themes.applyUpdate(
        me(),
        body.plain === "1",
        typeof body.version === "string" ? body.version : undefined,
      );
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme-updated");
  });

  app.get("/admin/theme/update/preview", async (c) => {
    if (!options.themes?.previewUpdate) return c.notFound();
    const plain = c.req.query("plain") === "1";
    const path = c.req.query("path") ?? "/";
    let result: { status: number; html?: string };
    try {
      result = await options.themes.previewUpdate(me(), plain, path.startsWith("/") ? path : "/");
    } catch (err) {
      return fail(c, err);
    }
    const body = (result.html ?? "").replaceAll(
      'href="/_theme/styles.css"',
      `href="/admin/theme/update/styles.css${plain ? "?plain=1" : ""}"`,
    );
    return c.html(body, result.status as 200, {
      "Content-Security-Policy": previewCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });

  app.get("/admin/theme/update/styles.css", (c) => {
    if (!options.themes?.updateCss) return c.notFound();
    try {
      return c.body(options.themes.updateCss(me(), c.req.query("plain") === "1"), 200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-store",
      });
    } catch {
      return c.notFound();
    }
  });

  app.post("/admin/theme/original", (c) => {
    try {
      broker.useTheme(me(), null);
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme");
  });

  app.post("/admin/theme/:id", (c) => {
    try {
      broker.useTheme(me(), c.req.param("id"));
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/theme?done=theme");
  });

  app.get("/admin/theme/:id/preview", async (c) => {
    if (!options.themes) return c.notFound();
    const id = c.req.param("id");
    const path = c.req.query("path") ?? "/";
    let result: { status: number; html?: string };
    try {
      result = await options.themes.preview(me(), id, path.startsWith("/") ? path : "/");
    } catch (err) {
      return fail(c, err);
    }
    // Point the page at this version's styles instead of the live theme's.
    const body = (result.html ?? "").replaceAll(
      'href="/_theme/styles.css"',
      `href="/admin/theme/${encodeURIComponent(id)}/styles.css"`,
    );
    return c.html(body, result.status as 200, {
      "Content-Security-Policy": previewCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });
  app.get("/admin/design/preview", async (c) => {
    if (!options.site) return c.notFound();
    const q = c.req.queries();
    const path = q._path?.[0]?.startsWith("/") ? q._path[0] : "/";
    const result = options.site.renderWithDesign
      ? await options.site.renderWithDesign(path, { options: themeOptionsFrom(q) })
      : await options.site.render(path);
    const body = (result.html ?? "").replaceAll(
      'href="/_theme/tokens.css"',
      `href="/admin/design/tokens.css?${optionQuery(q).toString().replaceAll("&", "&amp;")}"`,
    );
    return c.html(body, result.status as 200, {
      "Content-Security-Policy": previewCsp,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      // The address carries the form, so it must not be passed on to images the page loads.
      "Referrer-Policy": "no-referrer",
    });
  });
  app.get("/admin/design/tokens.css", (c) =>
    c.body(designCss({ options: themeOptionsFrom(c.req.queries()) }, declaredOptions()), 200, {
      "Content-Type": "text/css; charset=utf-8",
      "Cache-Control": "no-store",
    }),
  );

  app.get("/admin/theme/:id/styles.css", (c) => {
    if (!options.themes) return c.notFound();
    try {
      return c.body(options.themes.css(me(), c.req.param("id")), 200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-store",
      });
    } catch {
      return c.notFound();
    }
  });
}
