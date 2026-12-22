import { placeLabel } from "@contentflurry/core";
import { placesAgain } from "@contentflurry/plugins";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { formData } from "../session.ts";
import { sentOptions } from "../site-words.ts";
import type { Admin } from "../tools.ts";

/** Where plugins show on the site. */
export function placeRoutes(app: Hono, admin: Admin): void {
  const {
    options,
    themePlaces,
    placed,
    hidden,
    broker,
    content,
    me,
    page,
    designPreviewSrc,
    settingsPicker,
  } = admin;
  const open = () =>
    broker.may(me(), "publish", "themes") && options.site?.places ? options.plugins : undefined;
  const find = (plugin: string, id: string) =>
    placed().find((x) => x.plugin === plugin && x.id === id);
  const widgetAt = (at: unknown): [plugin: string, id: string] => {
    const [plugin = "", id = ""] = String(at).split("/");
    return [plugin, id];
  };
  const optionsHref = ({ plugin, id }: { plugin: string; id: string }) =>
    `/admin/places/${plugin}/${id}`;

  // Where plugins show (D-122): the theme says where the places are, the owner says what goes in each.
  app.get("/admin/places", async (c) => {
    if (!open()) return c.notFound();
    const places = themePlaces();
    const widgets = placed();
    const changed = widgets.find((x) => `${x.plugin}/${x.id}` === c.req.query("changed"));
    const row = (x: (typeof widgets)[number], i: number, all: typeof widgets) => {
      const choices = places.filter(
        (p) => p.id !== x.area && (!x.widget.places || x.widget.places.includes(p.id)),
      );
      const id = `to-${x.plugin}-${x.id.replaceAll(".", "-")}`;
      const only = options.pluginShelf?.entry(x.plugin)?.page;
      const fits = [...choices.map((p) => p.id), ""].join(" ");
      return html`<li data-widget="${x.plugin}/${x.id}" data-fits="${fits}"${x.id !== x.name ? " data-again" : ""}${x === changed ? html` class="just-moved"` : ""}>
        <div class="grow"><strong>${x.label}</strong>
          ${x.area !== null && !x.shows ? html`<br /><span class="warning">Your theme has no “${placeLabel(x.area)}”. Pick another place, or hide it. It comes back by itself if you switch to a theme that has one.</span>` : ""}
          ${only ? html`<br /><span class="muted">Only on your ${only.title.toLowerCase()} page</span>` : ""}
        </div>
        <form method="post" action="/admin/places" class="inline actions">${hidden(c)}<input type="hidden" name="plugin" value="${x.plugin}" /><input type="hidden" name="id" value="${x.id}" />
          ${
            x.shows && all.length > 1
              ? html`<button name="go" value="up" class="quiet" aria-label="Move ${x.label} up" title="Move up" ${i === 0 ? "disabled" : ""}>↑</button><button name="go" value="down" class="quiet" aria-label="Move ${x.label} down" title="Move down" ${i === all.length - 1 ? "disabled" : ""}>↓</button>`
              : ""
          }
          <label class="visually-hidden" for="${id}">Where ${x.label} shows</label>
          <select id="${id}" name="area">${choices.map((p) => html`<option value="${p.id}">${p.label}</option>`)}${x.id !== x.name ? html`<option value="">Nowhere (take it away)</option>` : x.area !== null ? html`<option value="">Nowhere (hide it)</option>` : ""}</select>
          <button name="go" value="move" aria-label="Move ${x.label} there">Move</button>
        </form>
        ${
          placesAgain(x.widget)
            ? html`<form method="post" action="/admin/places" class="inline actions">${hidden(c)}<input type="hidden" name="plugin" value="${x.plugin}" /><input type="hidden" name="id" value="${x.id}" />
          <a class="button" href="${optionsHref(x)}" aria-label="Options of ${x.label}">Options</a>${x.shows ? html`<button name="go" value="again" class="quiet" aria-label="Show ${x.label} once more">Show once more</button>` : ""}</form>`
            : ""
        }
      </li>`;
    };
    const group = (id: string, heading: string, list: typeof widgets, empty: string) =>
      html`<section class="card place" data-place="${id}"><h2>${heading}</h2><ul class="list">${list.map(row)}</ul><p class="muted">${empty}</p></section>`;
    const design = await content.design.get({ query: {} }, { drafts: true });
    // One that everyone can open, since the preview shows what a visitor gets.
    const newest = broker
      .find(me(), "posts", { sort: { publishedAt: -1 }, limit: 20 })
      .find((d) => d.audience === "everyone");
    const article =
      (newest?.slug && broker.types.posts?.route?.replace(":slug", newest.slug)) || null;
    const see = c.req.query("see") === "home" || !article ? "home" : "article";
    const at = see === "home" ? "/" : (article ?? "/");
    return page(c, {
      title: "Plugin places",
      lede: places.length
        ? `Your theme has ${places.length === 1 ? "one place" : `${places.length} places`} where plugins can show. Drag a plugin to where you want it, or use its menu. Changes are live straight away.`
        : "Your theme has no places for plugins yet. Ask Claude to add some, or switch to a theme that has them.",
      frames: true,
      body: html`${
        c.req.query("saved") && changed
          ? html`<section class="card theme-updated" role="status">
        <h2>Options saved</h2>
        <p>Your pages show ${changed.label} with them now.</p>
        </section>`
          : changed
            ? html`<section class="card theme-updated" role="status">
        <h2>${changed.area === null ? `${changed.label} is hidden` : `${changed.label} is moved`}</h2>
        <p>${changed.area === null ? "It's off your pages, except where someone put it in the text of one. Nothing it collected is lost. Move it to a place to show it again." : html`Its place is now <strong>${placeLabel(changed.area, places)}</strong>.`}</p>
        </section>`
            : ""
      }
        ${
          widgets.length
            ? html`<div class="places-grid"><div class="places-list">
              ${places.map((p) =>
                group(
                  p.id,
                  p.label,
                  widgets.filter((x) => x.area === p.id),
                  "Nothing here, and visitors see no gap.",
                ),
              )}
              ${group(
                "",
                "Not showing",
                widgets.filter((x) => !x.shows),
                "Every plugin that has something to show is in a place above.",
              )}
            </div>
            <section class="card places-preview"><h2>${see === "home" ? "Your home page" : "Your newest article"}</h2>
              <iframe title="${see === "home" ? "Your home page" : "Your newest article"}" src="${designPreviewSrc(design)}&amp;_path=${encodeURIComponent(at)}"></iframe>
              <div class="actions">${article ? html`<a class="button" href="/admin/places?see=${see === "home" ? "article" : "home"}">${see === "home" ? "Show an article" : "Show the home page"}</a>` : ""}<a class="button" href="${at}" target="_blank" rel="noopener">Open it</a></div>
            </section></div>`
            : html`<section class="card">
              <h2>No plugin shows on your pages yet</h2>
              <p>When you add one that does, such as a contact form, you choose its place here.</p>
              <div class="actions"><a class="button primary" href="/admin/plugins">See the plugins</a></div>
              </section>`
        }`,
    });
  });

  app.post("/admin/places", (c) => {
    const plugins = open();
    if (!plugins) return c.notFound();
    const body = formData(c);
    const which = { plugin: String(body.plugin ?? ""), id: String(body.id ?? "") };
    if (!find(which.plugin, which.id)) return c.notFound();
    if (body.go === "again") return c.redirect(optionsHref(plugins.widgets.copy(me(), which)), 303);
    const go = body.go === "up" || body.go === "down" ? body.go : null;
    plugins.widgets.move(
      me(),
      which,
      go ?? {
        area: String(body.area ?? "") || null,
        // Dragging says which one it was dropped in front of, with nothing for the end.
        ...(body.before === undefined ? {} : { before: find(...widgetAt(body.before)) ?? null }),
      },
      themePlaces(),
    );
    return c.redirect(
      `/admin/places?changed=${encodeURIComponent(`${which.plugin}/${which.id}`)}`,
      303,
    );
  });

  // What the owner chooses for a widget in one place (D-223).
  const optionsPage = (
    c: Context,
    it: NonNullable<ReturnType<typeof find>>,
    sent?: Record<string, unknown>,
    problems: string[] = [],
  ) =>
    page(c, {
      title: `${it.label} options`,
      back: ["Plugin places", "/admin/places"],
      lede: it.area
        ? `For the one at “${placeLabel(it.area, themePlaces())}”. Changes show on your site as soon as you save.`
        : "For when you give it a place.",
      status: problems.length ? 400 : 200,
      body: html`${
        problems.length
          ? html`<section class="card error" role="alert">
        <h2>Nothing is saved yet</h2>
        <ul>${problems.map((x) => html`<li>${x}</li>`)}</ul>
        </section>`
          : ""
      }
        <section class="card"><form method="post" action="${optionsHref(it)}">${hidden(c)}
          ${settingsPicker(it.widget.options, sent ?? it.options)}
          <div class="actions"><button class="primary">Save options</button><a class="button" href="/admin/places">Cancel</a></div></form></section>`,
    });
  app.get("/admin/places/:plugin/:id", (c) => {
    const it = open() && find(c.req.param("plugin"), c.req.param("id"));
    return it && placesAgain(it.widget) ? optionsPage(c, it) : c.notFound();
  });
  app.post("/admin/places/:plugin/:id", (c) => {
    const plugins = open();
    const it = plugins && find(c.req.param("plugin"), c.req.param("id"));
    if (!it || !placesAgain(it.widget)) return c.notFound();
    const sent = sentOptions(it.widget.options, formData(c));
    const problems = plugins.widgets.saveOptions(me(), it, sent);
    if (problems.length) return optionsPage(c, it, sent, problems);
    return c.redirect(
      `/admin/places?saved=1&changed=${encodeURIComponent(`${it.plugin}/${it.id}`)}`,
      303,
    );
  });
}
