import { placeLabel } from "@contentflurry/core";
import type { Hono } from "hono";
import { html } from "hono/html";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

/** Where plugins show on the site. */
export function placeRoutes(app: Hono, admin: Admin): void {
  const {
    manages,
    options,
    themePlaces,
    placed,
    hidden,
    broker,
    me,
    page,
    designPreviewSrc,
    fail,
  } = admin;

  // Where plugins show (D-122): the theme says where the places are, the owner says what goes in each.
  app.get("/admin/places", (c) => {
    if (!manages() || !options.plugins || !options.site?.places) return c.notFound();
    const places = themePlaces();
    const pieces = placed();
    const moved = pieces.find((x) => `${x.plugin}/${x.slot}` === c.req.query("moved"));
    const row = (x: (typeof pieces)[number], i: number, all: typeof pieces) => {
      const choices = places.filter(
        (p) => p.id !== x.place && (!x.piece.places || [...x.piece.places, x.slot].includes(p.id)),
      );
      const id = `to-${x.plugin}-${x.slot.replaceAll(".", "-")}`;
      const only = options.pluginShelf?.entry(x.plugin)?.page;
      return html`<li${x === moved ? html` class="just-moved"` : ""}>
        <div class="grow"><strong>${x.label}</strong>
          ${x.place !== null && !x.shows ? html`<br /><span class="warning">Your theme has no “${placeLabel(x.place)}”. Pick another place, or hide it. It comes back by itself if you switch to a theme that has one.</span>` : ""}
          ${only ? html`<br /><span class="muted">Only on your ${only.title.toLowerCase()} page</span>` : ""}
        </div>
        <form method="post" action="/admin/places" class="inline actions">${hidden(c)}<input type="hidden" name="plugin" value="${x.plugin}" /><input type="hidden" name="slot" value="${x.slot}" />
          ${
            x.shows && all.length > 1
              ? html`<button name="go" value="up" class="quiet" aria-label="Move ${x.label} up" title="Move up" ${i === 0 ? "disabled" : ""}>↑</button><button name="go" value="down" class="quiet" aria-label="Move ${x.label} down" title="Move down" ${i === all.length - 1 ? "disabled" : ""}>↓</button>`
              : ""
          }
          <label class="visually-hidden" for="${id}">Where ${x.label} shows</label>
          <select id="${id}" name="place">${choices.map((p) => html`<option value="${p.id}">${p.label}</option>`)}${x.place !== null ? html`<option value="">Nowhere (hide it)</option>` : ""}</select>
          <button name="go" value="move" aria-label="Move ${x.label} there">Move</button>
        </form>
      </li>`;
    };
    const group = (heading: string, list: typeof pieces, empty: string) =>
      html`<section class="card place"><h2>${heading}</h2>${list.length ? html`<ul class="list">${list.map(row)}</ul>` : html`<p class="muted">${empty}</p>`}</section>`;
    const design = broker.query(me(), "design", { drafts: true, limit: 1 })[0] ?? null;
    // One that everyone can open, since the preview shows what a visitor gets.
    const newest = broker
      .query(me(), "post", { orderBy: ["publishedAt", "desc"], limit: 20 })
      .find((d) => d.audience === "everyone");
    const article =
      (newest?.slug && broker.types.post?.route?.replace(":slug", newest.slug)) || null;
    const see = c.req.query("see") === "home" || !article ? "home" : "article";
    const at = see === "home" ? "/" : (article ?? "/");
    return page(
      c,
      "Plugin places",
      html`<div class="page-head"><div><h1>Plugin places</h1>
          <p class="lede">${places.length ? `Your theme has ${places.length === 1 ? "one place" : `${places.length} places`} where plugins can show. Choose what goes in each. Changes are live straight away.` : "Your theme has no places for plugins yet. Ask Claude to add some, or switch to a theme that has them."}</p></div></div>
        ${moved ? html`<section class="card theme-updated" role="status"><h2>${moved.place === null ? `${moved.label} is hidden` : `${moved.label} is moved`}</h2><p>${moved.place === null ? "It's off your pages, except where someone put it in the text of one. Nothing it collected is lost. Move it to a place to show it again." : html`Its place is now <strong>${placeLabel(moved.place, places)}</strong>.`}</p></section>` : ""}
        ${
          pieces.length
            ? html`<div class="places-grid"><div>
              ${places.map((p) =>
                group(
                  p.label,
                  pieces.filter((x) => x.place === p.id),
                  "Nothing here, and visitors see no gap.",
                ),
              )}
              ${group(
                "Not showing",
                pieces.filter((x) => !x.shows),
                "Every plugin that has something to show is in a place above.",
              )}
            </div>
            <section class="card places-preview"><h2>${see === "home" ? "Your home page" : "Your newest article"}</h2>
              <iframe title="${see === "home" ? "Your home page" : "Your newest article"}" src="${designPreviewSrc(design)}&amp;_path=${encodeURIComponent(at)}"></iframe>
              <div class="actions">${article ? html`<a class="button" href="/admin/places?see=${see === "home" ? "article" : "home"}">${see === "home" ? "Show an article" : "Show the home page"}</a>` : ""}<a class="button" href="${at}" target="_blank" rel="noopener">Open it</a></div>
            </section></div>`
            : html`<section class="card"><h2>No plugin shows on your pages yet</h2><p>When you add one that does, such as a newsletter signup, you choose its place here.</p><div class="actions"><a class="button primary" href="/admin/plugins">See the plugins</a></div></section>`
        }`,
      200,
      true,
    );
  });

  app.post("/admin/places", (c) => {
    if (!manages() || !options.plugins || !options.site?.places) return c.notFound();
    const body = formData(c);
    const which = { plugin: String(body.plugin ?? ""), slot: String(body.slot ?? "") };
    if (!placed().some((x) => x.plugin === which.plugin && x.slot === which.slot))
      return c.notFound();
    const go = body.go === "up" || body.go === "down" ? body.go : null;
    try {
      options.plugins.movePiece(
        me(),
        which,
        go ?? { place: String(body.place ?? "") || null },
        themePlaces(),
      );
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect(
      `/admin/places?moved=${encodeURIComponent(`${which.plugin}/${which.slot}`)}`,
      303,
    );
  });
}
