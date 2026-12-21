import { toWordPress, zipOf } from "@contentflurry/import-wordpress";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { andList, countOf } from "../role-words.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

/** Taking the site to WordPress. */
export function exportRoutes(app: Hono, admin: Admin): void {
  const { broker, me, page, hidden, notFor, originOf } = admin;
  const mayTake = () => broker.may(me(), "write", "settings");
  const addressIn = (c: Context) => {
    const { address } = formData(c);
    return typeof address === "string" ? address.trim() : "";
  };
  const send = (c: Context, name: string, type: string, body: string | Uint8Array<ArrayBuffer>) =>
    c.body(body, 200, {
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    });

  app.get("/admin/export", (c) =>
    mayTake()
      ? page(c, {
          title: "Export to WordPress",
          lede: "Makes a file that WordPress can import, with your posts, pages, categories, tags, menus and comments. Nothing changes on this site.",
          body: html`<section class="card">
            <form method="post" action="/admin/export" data-busy="Preparing your file…">
              ${hidden(c)}
              <label for="address">Address of this site</label>
              <input id="address" name="address" type="url" required value="${originOf(c)}" aria-describedby="address-help" />
              <p class="muted" id="address-help">WordPress fetches your images from here, so this site has to be online while it imports.</p>
              <button class="primary">Prepare my file</button>
            </form>
          </section>
          <p class="muted">Members, subscribers, staff accounts, email addresses, your theme and what plugins do stay here. You can download your subscribers under <a href="/admin/subscribers">Audience → Subscribers</a>.</p>`,
        })
      : notFor(c, "export the site", "manage settings"),
  );

  app.post("/admin/export", (c) => {
    if (!mayTake()) return notFor(c, "export the site", "manage settings");
    const address = addressIn(c);
    const { counts, plugin, steps, notes } = toWordPress(broker, me(), address);
    const has = (
      [
        ["posts", "post"],
        ["pages", "page"],
        ["others", "other item"],
        ["categories", "category", "categories"],
        ["tags", "tag"],
        ["images", "image"],
        ["comments", "comment"],
      ] as const
    ).flatMap(([what, one, many]) => (counts[what] ? [countOf(counts[what], one, many)] : []));
    const { hostname } = new URL(address);
    const here = /^(localhost|127\.|\[::1\])|\.(localhost|local|test)$/.test(hostname);
    const download = (path: string, label: string) => html`<form method="post" action="${path}">
      ${hidden(c)}<input type="hidden" name="address" value="${address}" /><button class="primary">${label}</button></form>`;
    return page(c, {
      title: "Export to WordPress",
      heading: "Your file is ready",
      back: ["Export to WordPress", "/admin/export"],
      lede: has.length ? `It has ${andList(has)}.` : "There's nothing on this site yet.",
      body: html`${
        here && counts.images
          ? html`<p class="notice"><strong>WordPress can't fetch your images from ${hostname}.</strong> Only this computer can open that address. <a href="/admin/export">Give the one visitors use</a>.</p>`
          : ""
      }
      <section class="card"><h2>1. Download it</h2>
        ${download("/admin/export/file", "Download the file")}
        ${
          plugin
            ? html`<p>Your site has content types of its own, which WordPress doesn't know. This small plugin adds them, and has to stay turned on there.</p>
              ${download("/admin/export/plugin", "Download the plugin")}`
            : ""
        }
      </section>
      <section class="card"><h2>2. Import it in WordPress</h2>
        <ol>
          ${plugin ? html`<li>Open <strong>Plugins → Add Plugin → Upload Plugin</strong>. Choose the plugin, install it and activate it.</li>` : ""}
          <li>Open <strong>Tools → Import</strong>. Under <strong>WordPress</strong>, choose <strong>Install Now</strong>, then <strong>Run Importer</strong>. (<a href="https://wordpress.org/documentation/article/importing-content/" target="_blank" rel="noopener noreferrer">WordPress's own steps</a>)</li>
          <li>Choose the file, and say who wrote what.</li>
          <li>Tick <strong>Download and import file attachments</strong>, so your images come along.</li>
        </ol>
        <p>Keep this site online until your images are there.</p>
      </section>
      <section class="card"><h2>3. Set these in WordPress</h2>
        <p>The first ones keep your addresses the same, so links and search results still work.</p>
        <div class="table-wrap"><table class="table"><thead><tr><th>Where</th><th>What</th><th>Value</th></tr></thead><tbody>
          ${steps.map(({ where, what, value }) => html`<tr><td>${where}</td><td>${what}</td><td><code>${value}</code></td></tr>`)}
        </tbody></table></div>
      </section>
      ${
        notes.length
          ? html`<section class="card"><h2>Good to know</h2><ul>${notes.map((note) => html`<li>${note}</li>`)}</ul></section>`
          : ""
      }`,
    });
  });

  // Downloads are POSTs, so another site can't start one with a link.
  app.post("/admin/export/file", (c) => {
    broker.imports.takeOut(me(), "WordPress");
    const { xml } = toWordPress(broker, me(), addressIn(c));
    return send(c, "for-wordpress.xml", "text/xml; charset=utf-8", xml);
  });
  app.post("/admin/export/plugin", (c) => {
    broker.imports.takeOut(me(), "WordPress");
    const { plugin } = toWordPress(broker, me(), addressIn(c));
    if (!plugin) return c.notFound();
    const name = "contentflurry-content-types";
    return send(c, `${name}.zip`, "application/zip", zipOf(`${name}/${name}.php`, plugin));
  });
}
