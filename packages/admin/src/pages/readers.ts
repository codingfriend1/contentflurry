import { viewAfterSeconds, viewDays } from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { shortDate } from "../dates.ts";
import { andList } from "../role-words.ts";
import type { Admin } from "../tools.ts";

/** Counting how often pages are read (D-176): the switch, and what came of it lately. */
export function readersRoutes(app: Hono, admin: Admin): void {
  const { page, broker, me, button, options, fail } = admin;
  const number = (n: number) => n.toLocaleString("en");
  const people = (n: number) => (n === 1 ? "1 read" : `${number(n)} reads`);

  /** For plugins that count something once a day for each visitor, without a cookie (D-239). */
  const days = (c: Context) => {
    const on = broker.insights.countsDays();
    const uses = broker.insights
      .counted()
      .flatMap(({ events }) => Object.values(events))
      .filter(({ onePer }) => onePer?.includes("day"))
      .map(({ label }) => `“${label}”`);
    if (!on && !uses.length) return "";
    return html`<section class="card" id="days"><h2>Count people once a day</h2>
      <p>${uses.length ? `Your plugins can count ${andList(uses)} once a day for each visitor. ` : ""}${on ? "That's on." : "Until you turn that on, every time counts."}</p>
      <p class="muted">Nothing is put on their device.
        Your site makes a scrambled mark from their internet address and browser, and deletes it the next day.
        Some laws count that as personal data, so say it in your privacy notice.</p>
      <div class="actions">${on ? button(c, "/admin/readers/days-off", "Stop counting once a day") : button(c, "/admin/readers/days-on", "Count once a day")}</div>
        </section>`;
  };

  app.get("/admin/readers", (c) => {
    const { views } = broker;
    const summary = views.summary(me());
    const since = views.since();
    const how = html`<ul>
        <li>A view counts once someone has really been on a page for ${viewAfterSeconds} seconds. It's a read when they got most
          of the way down, in a time that fits.</li>
        <li>It keeps the day, the page, how long and how far, which website or app they came from, and whether it was a phone, a tablet or a computer.
          Each view is deleted after ${viewDays} days, and only the totals stay.</li>
        <li>It doesn't keep who it was, their address, or what time it was, and it puts nothing on their device.
          So it can't tell you how many different people there were.</li>
        <li>Robots, you and your team aren't counted, and neither is anyone whose browser asks not to be followed.</li></ul>
      <p class="muted">Because nothing is stored on your readers' devices and nobody can be recognized, most sites don't need a cookie banner for this.
        The rules differ by country. <a href="/admin/privacy">See everything your site keeps</a></p>`;
    if (!since)
      return page(c, {
        title: "Readers",
        lede: "Find out which pages people really read, without knowing who they are.",
        body: html`${
          options.site?.showsMostRead?.()
            ? html`<p class="warning" role="status"><strong>Your theme has a list
          of what's read most.</strong> Until you turn this on, it shows the newest first.</p>`
            : ""
        }
          <section class="card"><h2>What it counts</h2>${how}
            <div class="actions">${button(c, "/admin/readers/on", "Count readers", "primary")}</div></section>
          ${days(c)}${summary.views ? clear() : ""}`,
      });
    function clear() {
      return html`<section class="card"><h2>What was counted before</h2>
        <p>It's still here, in case you turn this on again.</p>
        <div class="actions">${button(c, "/admin/readers/clear", "Delete all counts", "danger", "Delete every count of how often pages were read? This can't be undone.")}</div>
          </section>`;
    }
    return page(c, {
      title: "Readers",
      lede: html`Counting since ${shortDate(since).replace(/^(Today|Yesterday)/, (day) => day.toLowerCase())}.`,
      body: html`<section class="card"><h2>The last 30 days</h2>
          ${
            summary.views
              ? html`<p><strong>${summary.views === 1 ? "1 view" : `${number(summary.views)} views`}</strong>, and <strong>${people(summary.reads)}</strong> most of the way to the end.</p>
                <ul class="list">${summary.pages.map(
                  (p) =>
                    html`<li><a href="${p.url}">${p.title}</a> <span class="muted">${people(p.reads)} of ${p.views === 1 ? "1 view" : `${number(p.views)} views`}</span></li>`,
                )}</ul>`
              : html`<p>Nothing yet. The first views show here once someone has stayed on a page for ${viewAfterSeconds} seconds. Your own don't count.</p>`
          }
          ${summary.leftOut ? html`<p class="muted">Left out: ${number(summary.leftOut)} by robots, or too many from one place.</p>` : ""}</section>
        <section class="card"><h2>What it counts</h2>${how}
          <div class="actions">${button(c, "/admin/readers/off", "Stop counting")}${button(c, "/admin/readers/clear", "Delete all counts", "danger", "Delete every count of how often pages were read? Lists of what's read most start over too. This can't be undone.")}</div>
            </section>${days(c)}`,
    });
  });

  app.post("/admin/readers/:action", (c) => {
    const action = c.req.param("action");
    try {
      if (action === "clear") broker.views.clear(me());
      else if (action === "on" || action === "off") broker.views.turn(me(), action === "on");
      else if (action === "days-on" || action === "days-off")
        broker.insights.turnDays(me(), action === "days-on");
      else return c.notFound();
      return c.redirect("/admin/readers", 303);
    } catch (err) {
      return fail(c, err);
    }
  });
}
