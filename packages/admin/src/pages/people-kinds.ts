import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { shortDate } from "../dates.ts";
import { loadMore } from "../frame.ts";
import { icon } from "../html.ts";
import { formData, shownOf } from "../session.ts";
import type { Admin } from "../tools.ts";

const step = 50;
const most = 500;

/** Audience → Customers and the like: the kinds of people plugins keep (D-220), each with a page. */
export function peopleKindRoutes(app: Hono, { broker, me, people, page, hidden }: Admin): void {
  const { users } = broker;
  const pathOf = (name: string) => `/admin/people/${name}`;

  app.get("/admin/people/:kind", (c: Context) => {
    const name = c.req.param("kind") ?? "";
    const all = users.count(me(), name); // Refuses anyone who can't see members.
    const kind = users.kind(name);
    if (!kind) return c.notFound();
    const search = (c.req.query("q") ?? "").trim().slice(0, 254);
    const shown = shownOf(c, step, most);
    const query = search ? { search } : {};
    const found = users.find(me(), name, { query, limit: shown });
    const total = search ? users.count(me(), name, query) : all;
    const label = kind.label.toLowerCase();
    const more = new URLSearchParams({
      ...(search ? { q: search } : {}),
      shown: String(shown + step),
    });
    return page(c, {
      title: kind.label,
      lede: `Kept by the plugin ${name.split(":")[0]}. Each is forgotten ${kind.days} days after it last had to do with them.`,
      body: html`${
        all
          ? html`<form method="get" action="${pathOf(name)}" class="toolbar" role="search" data-instant aria-label="Find ${label}">
              <label class="search">${icon("Search")}<input type="search" name="q" value="${search}" maxlength="254" placeholder="Find an email address" aria-label="Find an email address" /></label>
              <button data-autosubmit-button>Search</button></form>`
          : ""
      }
      <div data-results>${
        found.length
          ? html`<section class="card"><ul class="choices-list">${found.map(
              (user, i) => html`<li id="n${i + 1}"><div><strong>${user.email}</strong>
                <span class="muted">Since ${shortDate(user.addedAt).replace(/^(Today|Yesterday)/, (day) => day.toLowerCase())}</span></div>
                <form method="post" action="${pathOf(name)}/erase" class="inline">${hidden(c)}<input type="hidden" name="id" value="${user.id}" />
                  <button class="danger" aria-label="Erase ${user.email}" data-confirm="Erase ${user.email} for good? What the plugin keeps about them goes too, except records you have to keep, such as purchases.">Erase</button></form>
                    </li>`,
            )}</ul></section>
            <p class="muted" role="status">${total} ${total === 1 ? kind.one.toLowerCase() : label}${found.length < total ? `, showing ${found.length}` : ""}</p>`
          : html`<section class="card empty">
            <p><strong>${search ? "Nobody matches." : `No ${label} yet.`}</strong></p>
            <p class="muted">${search ? "Try another part of the address." : "The plugin adds them, such as when someone fills in a form or pays."}</p>
            </section>`
      }
      ${
        shown < most
          ? loadMore(`${pathOf(name)}?${more}#n${found.length + 1}`, step, total - found.length)
          : found.length < total
            ? html`<p class="muted">Search for an address to find the rest.</p>`
            : ""
      }</div>`,
    });
  });

  app.post("/admin/people/:kind/erase", async (c) => {
    const name = c.req.param("kind");
    await people
      .of(name)
      .get(String(formData(c).id ?? ""))
      .remove();
    return c.redirect(`${pathOf(name)}?done=removed`, 303);
  });
}
