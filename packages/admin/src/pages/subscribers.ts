import {
  type ContentFlurryError,
  isContentFlurryError,
  type Mailing,
  mailingWaitMinutes,
  perDayLimits,
  readAddresses,
  type SubscriberSettings,
  unconfirmedDays,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { clockZone, localTime, shortDate } from "../dates.ts";
import { loadMore } from "../frame.ts";
import type { Html } from "../html.ts";
import { typeWords } from "../html.ts";
import { formData, shownOf } from "../session.ts";
import type { Admin } from "../tools.ts";

/** What a file would change, kept while someone looks at it. */
type Changes = { fresh: string[]; gone: string[] };

const countPeople = (n: number) => (n === 1 ? "1 person" : `${n.toLocaleString("en")} people`);
const step = 50;
/** What's filled in for someone who chooses a time of day. */
const morning = "08:00";
const usual: SubscriberSettings = {
  types: ["posts"],
  place: "footer",
  perDay: perDayLimits.usual,
  heading: "Get new posts by email",
  intro: "Leave your address, and we'll write when there's something new to read.",
  sendAt: "",
  opening: "",
  footer: "",
  color: "#2f6f5e",
  logo: true,
  pictures: true,
};

/**
 * Audience → Subscribers (D-183): who gets an email when something new is published, and how those
 * emails are going. Only for who runs the site, since it's a list of addresses.
 */
export function subscriberRoutes(app: Hono, admin: Admin): void {
  const {
    broker,
    me,
    people,
    page,
    hidden,
    button,
    csv,
    fail,
    holdForm,
    takeHeld,
    themePlaces,
    options,
    originOf,
  } = admin;
  const { plural } = typeWords(broker);
  const { subscribers } = broker;

  const problem = (err: unknown): Html => {
    if (!isContentFlurryError(err, "CF-SUB001")) throw err;
    const said = (err as ContentFlurryError).message.replace(/^That can't be done: /, "");
    return html`<p class="warning" role="alert">${said[0]?.toUpperCase()}${said.slice(1)}</p>`;
  };

  // ---------- how it works ----------

  const settingsPage = (c: Context, s: SubscriberSettings, error?: Html) => {
    const on = subscribers.settings() !== null;
    const places = themePlaces();
    const types = Object.entries(broker.types).flatMap(([type, def]) =>
      // Something to read is news. A list of posts under a category isn't.
      def.route &&
      !broker.isCollected(type) &&
      Object.values(def.fields).some((f) => f.kind === "richText")
        ? [type]
        : [],
    );
    const at = (on || places.some((p) => p.id === s.place)) && s.place;
    return page(c, {
      title: on ? "How subscribers work" : "Subscribers",
      ...(on
        ? { back: ["Subscribers", "/admin/subscribers"] as const }
        : { lede: "Let people get your new posts by email, without an account." }),
      status: error ? 422 : 200,
      body: html`${
        on
          ? ""
          : html`<section class="card"><h2>How it works</h2>
              <p>Someone types their address in a form on your site, and presses a button in the email they get. Then they're on the list.
                That way nobody can sign up someone else.</p>
              <p>When you publish something new, everyone on the list gets an email with its title, its summary and a link.
                It goes out through your own mail account, ${mailingWaitMinutes} minutes later or at a time of day you choose, so you have time to stop it.
                Every email has a link that takes them off the list with one press.</p>
              <p>Your site keeps their address and nothing else. It can't tell who opened an email.</p></section>`
      }
      ${
        broker.mail.get(me())
          ? html`${error ?? ""}<form method="post" action="/admin/subscribers/settings" class="hook-form">${hidden(c)}
            <section class="card"><h2>What they hear about</h2>
              <fieldset class="checks"><legend class="visually-hidden">What they hear about</legend>
                ${types.map((t) => html`<label class="check"><input type="checkbox" name="type" value="${t}" ${s.types.includes(t) ? "checked" : ""} /> <span>New ${plural(t).toLowerCase()}</span></label>`)}</fieldset>
              <p class="muted">Only what everyone can open, once, when it first goes live.
                Changes to something that's live, what you import, and anything dated more than a day ago send nothing.
                You can leave a single page out under its <strong>Status</strong> tab.</p>
                </section>
            <section class="card"><h2>The form</h2>
              <label>Where it shows <select name="place">${places.map((p) => html`<option value="${p.id}" ${p.id === at ? "selected" : ""}>${p.label}</option>`)}<option value="" ${at ? "" : "selected"}>Nowhere, I'll link to it</option></select></label>
              <p class="muted">It also has a page of its own at <code>/subscribe</code>, for a menu or a button.</p>
              <label>Heading <input name="heading" required maxlength="100" value="${s.heading}" /></label>
              <label>Text under it <textarea name="intro" rows="2" maxlength="500">${s.intro}</textarea></label></section>
            <section class="card"><h2>When they go out</h2>
              <fieldset class="checks"><legend class="visually-hidden">When they go out</legend>
                <label class="check"><input type="radio" name="when" value="soon" ${s.sendAt ? "" : "checked"} /> <span><strong>${mailingWaitMinutes} minutes after each one</strong></span></label>
                <label class="check"><input type="radio" name="when" value="daily" ${s.sendAt ? "checked" : ""} /> <span><strong>Once a day</strong>, on days with something new, in one email</span></label></fieldset>
              <label class="only-daily">Time of day <input name="sendAt" type="time" value="${s.sendAt || morning}" /></label>
              <p class="muted">By the clock in ${clockZone().replaceAll("_", " ")}, which you can change in <a href="/admin/singleton/site">your site's settings</a>. What you publish less than ${mailingWaitMinutes} minutes before waits for the next day, so there's always time to stop it.</p>
                </section>
            <section class="card"><h2>How many</h2>
              <label>The most in 24 hours <input name="perDay" type="number" required min="${perDayLimits.least}" max="${perDayLimits.most}" value="${s.perDay}" /></label>
              <p class="muted">Mail providers stop an account that sends too many.
                Choose less than yours allows, because invites and sign-in codes need some too.
                A longer list gets the rest the next day. <a href="https://www.hostinger.com/support/4625828-parameters-and-limits-of-hostinger-email" target="_blank" rel="noreferrer">Hostinger's limit</a> is 1,000 or 3,000 a day, depending on your plan, and 100 on a free trial.</p>
              ${on ? "" : html`<p class="muted">You choose their look in the next step.</p>`}</section>
            <div class="actions"><button class="primary">${on ? "Save" : "Turn on subscribers"}</button>${on ? html`<a class="button quiet" href="/admin/subscribers">Cancel</a>` : ""}</div>
              </form>`
          : html`<section class="card"><h2>Set up email first</h2><p>The emails go out through a mail account you already have.</p>
            <div class="actions"><a class="button primary" href="/admin/email">Set up email</a></div></section>`
      }
      ${
        on
          ? html`<section class="card">
            <h2>Turn subscribers off</h2>
            <p class="muted">The form goes away and nothing more is sent, also not what's on its way. The list is kept, so you can turn it on again.</p>
            ${button(c, "/admin/subscribers/off", "Turn subscribers off", "danger", "Turn subscribers off? Nothing more is sent until you turn it on again. The list is kept.")}</section>`
          : ""
      }`,
    });
  };

  app.get("/admin/subscribers/settings", (c) => {
    subscribers.list(me(), { limit: 0 }); // Refuses anyone who can't manage them.
    return settingsPage(c, subscribers.settings() ?? usual);
  });
  app.post("/admin/subscribers/settings", (c) => {
    const body = formData(c);
    const old = subscribers.settings();
    const s: SubscriberSettings = {
      ...(old ?? { ...usual, color: options.news?.color() ?? usual.color }),
      types: [body.type ?? []].flat().map(String),
      place: themePlaces().some((p) => p.id === body.place) ? String(body.place) : "",
      perDay: Number(body.perDay),
      heading: String(body.heading ?? ""),
      intro: String(body.intro ?? ""),
      sendAt: body.when === "daily" ? String(body.sendAt ?? "") || morning : "",
    };
    try {
      subscribers.saveSettings(me(), s);
      return c.redirect(
        old ? "/admin/subscribers?done=updated" : "/admin/subscribers/look?done=subscribers-on",
        303,
      );
    } catch (err) {
      try {
        return settingsPage(c, s, problem(err));
      } catch (other) {
        return fail(c, other);
      }
    }
  });

  // ---------- how the emails look ----------

  const lookPage = (c: Context, s: SubscriberSettings, error?: Html) =>
    page(c, {
      title: "How the emails look",
      back: ["Subscribers", "/admin/subscribers"],
      status: error ? 422 : 200,
      frames: true,
      body: html`${error ?? ""}<div class="places-grid"><form method="post" action="/admin/subscribers/look" class="hook-form">${hidden(c)}
          <section class="card"><h2>Look</h2>
            <label class="check"><input type="checkbox" name="logo" value="1" ${s.logo ? "checked" : ""} /> <span>Your logo at the top <span class="muted">From <a href="/admin/singleton/site">your site's settings</a>. Without one, it's your site's name.</span></span></label>
            <label class="check"><input type="checkbox" name="pictures" value="1" ${s.pictures ? "checked" : ""} /> <span>The cover picture of each post</span></label>
            <label>Color of the button <span class="swatch-row"><input type="color" name="color" value="${s.color}" /></span></label></section>
          <section class="card"><h2>Words</h2>
            <label>At the start (optional) <textarea name="opening" rows="2" maxlength="500">${s.opening}</textarea></label>
            <label>At the end (optional) <textarea name="footer" rows="2" maxlength="500">${s.footer}</textarea></label>
            <p class="muted">Such as your postal address. Some countries, like the United States, ask for one in emails that sell something.
              The link that stops the emails is always there.</p>
              </section>
          <div class="actions"><button class="primary">Save and show it</button></div>
          <p class="muted">Want a design of your
            own? Ask Claude to add <code>email.tsx</code> to your theme. <a href="https://contentflurry.com/docs/comments-search-email#the-email-to-subscribers" target="_blank" rel="noreferrer">How that works</a></p>
            </form>
        <section class="card places-preview"><h2>What people get</h2>
          <iframe title="An email with your newest posts" src="/admin/subscribers/preview"></iframe>
          <div class="actions">${button(c, "/admin/subscribers/test", "Send me this one")}</div></section></div>`,
    });

  app.get("/admin/subscribers/look", (c) => {
    subscribers.list(me(), { limit: 0 }); // Refuses anyone who can't manage them.
    const settings = subscribers.settings();
    return settings ? lookPage(c, settings) : c.redirect("/admin/subscribers", 303);
  });
  app.post("/admin/subscribers/look", (c) => {
    const body = formData(c);
    const settings = subscribers.settings();
    if (!settings) return c.redirect("/admin/subscribers", 303);
    const s = {
      ...settings,
      color: String(body.color ?? ""),
      logo: body.logo === "1",
      pictures: body.pictures === "1",
      opening: String(body.opening ?? ""),
      footer: String(body.footer ?? ""),
    };
    try {
      subscribers.saveSettings(me(), s);
      return c.redirect("/admin/subscribers/look?done=updated", 303);
    } catch (err) {
      return lookPage(c, s, problem(err));
    }
  });
  app.get("/admin/subscribers/preview", async (c) => {
    subscribers.list(me(), { limit: 0 });
    const email = await options.news?.preview(originOf(c));
    return c.html(
      // Its links open next to this page.
      email?.replace(/<head>/i, '<head><base target="_blank">') ??
        "<!doctype html><title>Nothing yet</title><p>Publish something first. Then you see it here the way people get it.</p>",
      200,
      {
        "Cache-Control": "no-store",
        // An email runs nothing, and a theme may have drawn this one.
        "Content-Security-Policy":
          "default-src 'none'; img-src 'self' https: data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-popups",
      },
    );
  });
  app.post("/admin/subscribers/test", async (c) => {
    subscribers.list(me(), { limit: 0 });
    const to = broker.mail.get(me())?.notifyTo;
    const settings = subscribers.settings();
    if (!to || !settings) return c.redirect("/admin/subscribers", 303);
    const sent = await options.news?.test(to);
    if (!sent)
      return lookPage(
        c,
        settings,
        html`<p class="warning" role="alert">Publish something first, so there's something to send.</p>`,
      );
    return sent.problem
      ? lookPage(
          c,
          settings,
          html`<p class="warning" role="alert"><strong>It didn't go out.</strong> ${sent.problem}. <a href="/admin/email">Check your email settings</a></p>`,
        )
      : lookPage(
          c,
          settings,
          html`<p class="notice" role="status">We sent it to ${to}. If it isn't there in a few minutes, look in your spam folder.</p>`,
        );
  });

  // ---------- the list ----------

  const progress = (c: Context, m: Mailing) => {
    const stop = (text: string, ask: string) =>
      button(c, `/admin/subscribers/about/${m.documentId}/stop`, text, "", ask);
    const at = html`<a href="/admin/edit/${m.documentId}">${m.title}</a>`;
    if (m.status === "waiting")
      return html`<li>
        <div class="grow"><strong>${at}</strong><br /><span class="muted">Goes out at ${localTime(m.startsAt)}</span></div>${stop("Don't send it", "Don't email subscribers about this? The page stays live.")}</li>`;
    if (m.status === "sending")
      return html`<li>
        <div class="grow"><strong>${at}</strong><br /><span class="muted">Sending: ${m.sent.toLocaleString("en")} of ${m.total.toLocaleString("en")} so far</span></div>${stop("Stop sending", "Stop sending this? Whoever has it already keeps it, and you can't send it to the rest later.")}</li>`;
    return html`<li>
      <div class="grow"><strong>${at}</strong><br /><span class="muted">Sent to ${countPeople(m.sent)}${m.sent < m.total ? ` of ${m.total.toLocaleString("en")}` : ""}, ${shortDate(m.startsAt)}</span></div>
      </li>`;
  };

  app.get("/admin/subscribers", (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 100);
    const shown = shownOf(c, step, 500);
    const {
      subscribers: rows,
      total,
      unconfirmed,
    } = subscribers.list(me(), {
      search: q,
      limit: shown,
    });
    const settings = subscribers.settings();
    if (!settings) return settingsPage(c, usual);
    const sent = subscribers.mailings(me());
    const perDay = subscribers.sentToday() >= settings.perDay;
    const hasPlace = !settings.place || themePlaces().some((p) => p.id === settings.place);
    const link = (more: Record<string, string | number>) =>
      `/admin/subscribers?${new URLSearchParams({ ...(q ? { q } : {}), ...Object.fromEntries(Object.entries(more).map(([k, v]) => [k, String(v)])) })}`;
    return page(c, {
      title: "Subscribers",
      lede: "People who get your new posts by email.",
      actions: html`<div class="actions"><a class="button" href="/admin/subscribers/import">Bring over a list</a><a class="button" href="/admin/subscribers/look">Look</a><a class="button" href="/admin/subscribers/settings">Settings</a></div>`,
      body: html`
        ${
          hasPlace
            ? ""
            : html`<p class="warning" role="status"><strong>Your theme doesn't have the place
          you chose for the form.</strong> <a href="/admin/subscribers/settings">Choose another</a></p>`
        }
        ${perDay ? html`<p class="warning" role="status"><strong>Today's limit of ${settings.perDay.toLocaleString("en")} emails is reached.</strong> The rest goes out by itself as soon as there's room.</p>` : ""}
        <section class="card">
          <h2>Emails</h2>${sent.length ? html`<ul class="list">${sent.map((m) => progress(c, m))}</ul>` : html`<p class="muted">Nothing yet. The next thing you publish shows here before it goes out, ${settings.sendAt ? html`once a day at ${settings.sendAt}` : `${mailingWaitMinutes} minutes later`}.</p>`}</section>
        ${total > 8 || q ? html`<form method="get" action="/admin/subscribers" class="toolbar" role="search" aria-label="Find a subscriber"><label class="search"><svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" name="q" value="${q}" maxlength="100" placeholder="Find an email address" aria-label="Find an email address" /></label><button>Search</button></form>` : ""}
        <section class="card"><h2>${q ? "Found" : "On the list"}: ${countPeople(total)}</h2>
          ${
            rows.length
              ? html`<ul class="list">${rows.map(
                  (s, i) =>
                    html`<li id="n${i + 1}">
                      <div class="grow">${s.email}<br /><span class="muted">${shortDate(s.addedAt)}</span></div>${button(c, `/admin/subscribers/${s.id}/remove`, "Remove", "danger", `Take ${s.email} off the list? They can sign up again.`)}</li>`,
                )}</ul>`
              : html`<p class="muted">${
                  q
                    ? "Nobody has that in their address."
                    : html`Nobody
                yet. Try it yourself at <a href="/subscribe">/subscribe</a>, or <a href="/admin/subscribers/import">bring over a list</a> you already have.`
                }</p>`
          }
          ${shown < 500 ? loadMore(`${link({ shown: shown + step })}#n${rows.length + 1}`, step, total - rows.length) : ""}
          ${unconfirmed && !q ? html`<p class="muted">${countPeople(unconfirmed)} asked and ${unconfirmed === 1 ? "hasn't" : "haven't"} confirmed yet. Addresses that aren't confirmed in ${unconfirmedDays} days are deleted.</p>` : ""}
          ${total && !q ? html`<div class="actions">${button(c, "/admin/subscribers/download", "Download the list")}<a class="button quiet" href="/admin/export#subscribers">Move them to WordPress</a></div>` : ""}</section>`,
    });
  });

  // ---------- bringing over a list ----------

  const importPage = (c: Context, error = "") => {
    subscribers.list(me(), { limit: 0 }); // Refuses anyone who can't manage them.
    return page(c, {
      title: "Bring over a list",
      back: ["Subscribers", "/admin/subscribers"],
      lede: "People who already get emails from you, from the service you used until now.",
      status: error ? 422 : 200,
      body: html`${error ? html`<p class="warning" role="alert">${error}</p>` : ""}
        <section class="card"><h2>Get the file</h2><ul>
          <li><strong>MailPoet</strong>: in WordPress, open <strong>MailPoet → Subscribers → Export</strong>. Choose the list, keep the email and status fields, and choose <strong>CSV</strong>.</li>
          <li><strong>Mailchimp</strong>: open <strong>Audience → Export audience</strong> and choose <strong>Export CSV</strong>. Unpack what you get, and use the file of <strong>subscribed</strong> contacts.</li>
          <li><strong>Anything else</strong>: a CSV file with a column of email addresses.</li></ul></section>
        <section class="card"><h2>Look at it first</h2>
          <form method="post" action="/admin/subscribers/import" enctype="multipart/form-data">${hidden(c)}
            <label>CSV file <input type="file" name="file" accept=".csv,.txt,text/csv,text/plain" required /></label>
            <p class="muted">Only the addresses are used. Names and anything else in the file are ignored, and the file isn't kept.
              The next page says who would be added.</p>
            <div class="actions"><button class="primary">Next</button></div></form></section>`,
    });
  };
  app.get("/admin/subscribers/import", (c) =>
    subscribers.settings() ? importPage(c) : c.redirect("/admin/subscribers", 303),
  );
  app.post("/admin/subscribers/import", async (c) => {
    const { file, _kept, agreed, takeOff } = formData(c);
    const perDay = subscribers.settings()?.perDay;
    if (!perDay) return c.redirect("/admin/subscribers", 303);
    if (typeof _kept === "string") {
      const kept = agreed === "1" ? (takeHeld(c, _kept) as Changes | null) : null;
      if (!kept) return importPage(c, "Nothing was changed. Choose the file again.");
      subscribers.bringOver(me(), {
        emails: kept.fresh,
        stopped: takeOff === "1" ? kept.gone : [],
      });
      return c.redirect("/admin/subscribers?done=subscribers-added", 303);
    }
    if (!(file instanceof File) || !file.size) return importPage(c, "Choose a file first.");
    // Mailchimp puts each kind of contact in a file of its own, and only the name says which.
    if (/unsub|non-?sub|cleaned/i.test(file.name))
      return importPage(
        c,
        `By its name, ${file.name} has people who don't get emails. Choose the file of subscribed contacts.`,
      );
    const text = await file.text();
    // Excel's own files are a zip.
    if (text.startsWith("PK"))
      return importPage(
        c,
        "That's an Excel or zip file. Choose CSV when you export the list, or open it in a spreadsheet and save it as CSV.",
      );
    const { emails, leftOut, stopped, unreadable } = readAddresses(text);
    const changes: Changes = subscribers.compared(me(), { emails, stopped });
    const { fresh, gone } = changes;
    const known = emails.length - fresh.length;
    const left = Object.entries(leftOut);
    if (!emails.length && !left.length)
      return importPage(
        c,
        "There are no email addresses in that file. Check that it's the right one.",
      );
    const all = subscribers.count() + fresh.length - gone.length;
    const save = fresh.length
      ? `Add ${countPeople(fresh.length)}`
      : `Take off ${countPeople(gone.length)}`;
    return page(c, {
      title: fresh.length || gone.length ? `${save}?` : "Nothing to change from that file",
      back: ["Bring over a list", "/admin/subscribers/import"],
      body: html`<section class="card"><h2>In ${file.name}</h2><ul class="list">
          <li><span>${countPeople(fresh.length)} to add</span><span class="muted">Such as ${fresh.slice(0, 3).join(", ") || "nobody"}</span></li>
          ${known ? html`<li><span>${countPeople(known)} on your list already</span><span class="muted">Nothing changes for them</span></li>` : ""}
          ${left.map(([why, n]) => html`<li><span>${countPeople(n)} left out</span><span class="muted">The file says “${why}”</span></li>`)}
          ${unreadable ? html`<li><span>${unreadable === 1 ? "1 row" : `${unreadable.toLocaleString("en")} rows`} left out</span><span class="muted">No address that could work</span></li>` : ""}</ul>
            </section>
        ${
          fresh.length || gone.length
            ? html`<section class="card">
              <form method="post" action="/admin/subscribers/import">${hidden(c)}<input type="hidden" name="_kept" value="${holdForm(c, changes)}" />
              ${gone.length ? html`<label class="check"><input type="checkbox" name="takeOff" value="1" checked /> <span>Take ${countPeople(gone.length)} off your list here, because the file says they stopped</span></label>` : ""}
              <label class="check"><input type="checkbox" name="agreed" value="1" required /> <span>These people asked for emails
                from this site, and haven't stopped them since</span></label>
              <p class="muted">They're on the list right away and don't have to confirm again.
                They hear from you when you publish the next new thing. An old file can have people in it who stopped later, so use a fresh one.</p>
              ${all > perDay ? html`<p class="muted">With ${countPeople(all)} on the list and ${perDay.toLocaleString("en")} emails a day, each new post takes ${Math.ceil(all / perDay)} days to reach everyone. You can change that number in <a href="/admin/subscribers/settings">Settings</a>.</p>` : ""}
              <div class="actions"><button class="primary">${save}</button><a class="button quiet" href="/admin/subscribers">Cancel</a></div></form></section>`
            : html`<p><a class="button" href="/admin/subscribers">Back to subscribers</a></p>`
        }`,
    });
  });

  app.post("/admin/subscribers/off", (c) => {
    subscribers.turnOff(me());
    return c.redirect("/admin/subscribers?done=subscribers-off", 303);
  });
  app.post("/admin/subscribers/download", (c) =>
    csv(c, "subscribers", [
      ["Email", "On the list since"],
      ...subscribers.exported(me()).map((s) => [s.email, s.addedAt]),
    ]),
  );
  app.post("/admin/subscribers/:id/remove", async (c) => {
    await people.subscribers.get(c.req.param("id")).remove();
    return c.redirect("/admin/subscribers?done=subscriber-removed", 303);
  });

  // From the list, and from the page in the editor.
  app.post("/admin/subscribers/about/:id/:what", (c) => {
    const id = c.req.param("id");
    const what = c.req.param("what");
    if (what !== "stop" && what !== "skip" && what !== "send") return c.notFound();
    subscribers.choose(me(), id, what === "send");
    const done = what === "send" ? "mailing-on" : "mailing-off";
    return c.redirect(
      `${what === "stop" ? "/admin/subscribers" : `/admin/edit/${id}`}?done=${done}`,
      303,
    );
  });
}
