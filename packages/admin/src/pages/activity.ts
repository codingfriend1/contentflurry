import { isOwner, keepErrorDays } from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { when } from "../dates.ts";
import { loadMore } from "../frame.ts";
import { icon } from "../html.ts";
import { shownOf } from "../session.ts";
import type { Admin } from "../tools.ts";

// Who did what, and every sign-in and refused request, filtered by person, kind and date.
const activityFilter = (c: Context) => {
  const person = c.req.query("person") ?? "";
  const kind = (["security", "changes"] as const).find((k) => k === c.req.query("kind"));
  const day = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
  const from = day(c.req.query("from"));
  const to = day(c.req.query("to"));
  const until = to ? new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString() : "";
  return {
    query: { person, kind: kind ?? "", from, to },
    filter: {
      ...(person ? { principalId: person } : {}),
      ...(kind ? { kind } : {}),
      ...(from ? { since: `${from}T00:00:00.000Z` } : {}),
      ...(until ? { until } : {}),
    },
  };
};
const kindLabel = (action: string) =>
  action.startsWith("signin.failed")
    ? ["Failed sign-in", "failed"]
    : action.startsWith("signin")
      ? ["Sign-in", "signin"]
      : action === "signout" || action === "person.signOut"
        ? ["Sign-out", "signin"]
        : action.startsWith("request.")
          ? ["Refused", "failed"]
          : ["Change", ""];

/** What happened here, and what went wrong. */
export function activityRoutes(app: Hono, admin: Admin): void {
  const { broker, me, page, button, now, nameOf, options, csv } = admin;

  // For the owner only: the broker refuses everyone else, managers included.
  app.get("/admin/errors", (c) => {
    const all = broker.errors.find(me());
    if (!all) return c.notFound();
    const search = (c.req.query("q") ?? "").trim().slice(0, 200);
    const q = search.toLowerCase();
    const found = all.filter(
      (e) =>
        !q ||
        [e.what, e.error, e.where ?? "", e.plugin ?? "", ...e.references].some((t) =>
          t.toLowerCase().includes(q),
        ),
    );
    return page(c, {
      title: "Errors",
      lede: html`What went wrong on the server. Only you can see this.
        Errors are kept for ${keepErrorDays} days after they last happened, up to 100 different ones, and aren't in backups.`,
      actions: all.length
        ? button(
            c,
            "/admin/errors/clear",
            "Clear all",
            "",
            "Clear every error in this list? The server log keeps its own copy.",
          )
        : "",
      body: html`${
        all.length
          ? html`<form method="get" class="toolbar" role="search">
                <label class="search">${icon("Search")}<span class="visually-hidden">Search</span><input type="search" name="q" value="${search}" placeholder="Search, or paste a reference" aria-label="Search errors, or paste a reference" /></label>
                <button>Search</button>${search ? html`<a class="button quiet" href="/admin/errors">Show all</a>` : ""}
              </form>`
          : ""
      }
          ${
            found.length
              ? found.map(
                  (e) => html`<section class="card error-entry">
                    <h2>${e.what}</h2>
                    <p class="error-text">${e.error || "No message"}</p>
                    <p class="muted">${e.count === 1 ? `Happened once, ${when(e.last)}` : `Happened ${e.count} times, last ${when(e.last)}, first ${when(e.first)}`}${e.where ? html` · <code>${e.where}</code>` : ""}${e.plugin ? ` · Plugin ${e.plugin}` : ""}</p>
                    ${e.references.length ? html`<p class="muted">${e.references.length === 1 ? "Reference" : "Latest references"} ${e.references.slice(0, q ? 20 : 3).join(", ")}</p>` : ""}
                    ${
                      e.stack
                        ? html`<details ${found.length === 1 ? "open" : ""}>
                      <summary>Technical details</summary><pre tabindex="0">${e.stack}</pre></details>`
                        : ""
                    }
                  </section>`,
                )
              : html`<section class="card empty">
                <p><strong>${search ? "Nothing matches." : "No errors."}</strong></p>
                <p class="muted">${search ? "It may have been cleared, or be older than the list goes back. The server log may still have it." : "If something goes wrong, you'll find it here."}</p>
                </section>`
          }`,
    });
  });
  app.post("/admin/errors/clear", (c) => {
    broker.errors.clear(me());
    return c.redirect("/admin/errors?done=errors-cleared");
  });

  app.get("/admin/activity", (c) => {
    const { query, filter } = activityFilter(c);
    const step = 100;
    const shown = shownOf(c, step, 5000);
    const { entries, total } = broker.activity.find(me(), { ...filter, limit: shown });
    const people = broker.may(me(), "write", "settings") ? broker.staff.find(me()) : [];
    const params = (more: Record<string, string>) => {
      const q = new URLSearchParams({ ...query, ...more });
      for (const [k, v] of [...q]) if (!v) q.delete(k);
      return q.toString();
    };
    const failed = broker.activity
      .find(me(), {
        kind: "security",
        since: new Date(now() - 86_400_000).toISOString(),
        limit: 1000,
      })
      .entries.filter(
        (e) => e.action === "signin.failed" || e.action.startsWith("request."),
      ).length;
    const { broken } = broker.activity.check(me());
    const seal = broken
      ? html`<section class="card notice" role="alert" id="changed"><h2>Something changed this log</h2>
          <p>${
            broken.at
              ? html`An entry from <strong>${when(broken.at)}</strong>, or one just before it, isn't as your site wrote
            it.`
              : "Entries are missing at the end."
          } Only your site should ever change this log, so someone may have opened its database another way.</p>
          <p>It can also happen after you change the secret of your site (<code>CONTENTFLURRY_SECRET</code>), or restore a backup from before that.
            If that's it, nothing is wrong.</p>
          <p>If it isn't: change the passwords of your
            server and your host, <a href="/admin/staff">check who has access</a>, and compare this list with your server's log, which has
            a copy of each entry.</p>
          ${isOwner(me()) ? button(c, "/admin/activity/accept", "I've looked into it", "", "Take the log as it is now? This warning goes away, and the log keeps a line that says you saw it.") : html`<p>Tell the owner of this site.</p>`}</section>`
      : "";
    return page(c, {
      title: "Activity",
      lede: html`Every change, sign-in and
        refused request, kept for ${broker.keepActivityDays} days. Addresses are shortened. ${broken ? "" : "Nothing but your site has changed this list. "}<a href="/admin/privacy">What this site keeps about people</a>`,
      actions: html`<a class="button" href="/admin/activity.csv?${params({})}" download>Download CSV</a>`,
      body: html`${seal}${failed ? html`<p class="notice">${failed} failed sign-in${failed === 1 ? "" : "s"} or refused request${failed === 1 ? "" : "s"} in the last 24 hours. <a href="/admin/activity?kind=security">Show them</a></p>` : ""}
        <form method="get" class="toolbar filters" aria-label="Filter activity">
          <label>Kind <select name="kind">
            <option value="">Everything</option>
            <option value="security" ${query.kind === "security" ? "selected" : ""}>Sign-ins and refused requests</option>
            <option value="changes" ${query.kind === "changes" ? "selected" : ""}>Changes</option>
          </select></label>
          ${
            people.length
              ? html`<label>Person <select name="person">
                <option value="">Everyone</option>
                ${people.map((p) => html`<option value="${p.id}" ${query.person === p.id ? "selected" : ""}>${nameOf(p.id, people)}</option>`)}
                <option value="${options.agentId}" ${query.person === options.agentId ? "selected" : ""}>Claude</option>
              </select></label>`
              : ""
          }
          <label>From <input type="date" name="from" value="${query.from}" /></label>
          <label>To <input type="date" name="to" value="${query.to}" /></label>
          <button>Filter</button>
          ${query.kind || query.person || query.from || query.to ? html`<a class="button quiet" href="/admin/activity">Clear</a>` : ""}
        </form>
        <section class="card">
          ${
            entries.length
              ? html`<div class="table-wrap"><table class="table activity">
                <thead><tr><th>When</th><th>Who</th><th>What</th><th>Where from</th></tr></thead>
                <tbody>${entries.map((e) => {
                  const [label, tone] = kindLabel(e.action);
                  return html`<tr>
                    <td class="muted nowrap">${when(e.at)}</td>
                    <td>${nameOf(e.principalId, people)}${e.forId ? html` <span class="muted">for ${nameOf(e.forId, people)}</span>` : ""}</td>
                    <td>${tone || label !== "Change" ? html`<span class="badge ${tone === "failed" ? "low" : "draft"}">${label}</span> ` : ""}${e.summary}</td>
                    <td class="muted">${e.ip ?? ""}</td>
                  </tr>`;
                })}</tbody>
              </table></div>
              ${loadMore(`/admin/activity?${params({ shown: String(shown + step) })}`, step, total - entries.length)}`
              : html`<p class="muted">Nothing matches these filters.</p>`
          }
        </section>`,
    });
  });

  app.post("/admin/activity/accept", (c) => {
    broker.activity.accept(me());
    return c.redirect("/admin/activity?done=activity-accepted", 303);
  });

  app.get("/admin/activity.csv", (c) => {
    const { filter } = activityFilter(c);
    const { entries } = broker.activity.find(me(), { ...filter, limit: 10_000 });
    const people = broker.may(me(), "write", "settings") ? broker.staff.find(me()) : [];
    const rows = [
      ["time", "person", "for", "action", "summary", "target", "address", "seal"],
      ...entries.map((e) => [
        e.at,
        nameOf(e.principalId, people),
        e.forId ? nameOf(e.forId, people) : "",
        e.action,
        e.summary,
        e.target,
        e.ip ?? "",
        e.seal ?? "",
      ]),
    ];
    return csv(c, "activity", rows);
  });
}
