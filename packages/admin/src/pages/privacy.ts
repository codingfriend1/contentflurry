import {
  codeMinutes,
  endedKeyDays,
  isContentFlurryError,
  keepJobDays,
  keepMailDays,
  markdownToDoc,
  personalData,
  type RecordPlace,
  recordPlaces,
  removedCommentDays,
  sessionDays,
  unconfirmedDays,
  unjoinedDays,
  viewDays,
} from "@contentflurry/core";
import type { Hono } from "hono";
import { html } from "hono/html";
import { privacyNotice } from "../privacy-notice.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

/** What this site keeps about people, and a notice that says so. */
export function privacyRoutes(app: Hono, admin: Admin): void {
  const { broker, content, me, pluginLabel, options, page, button, hidden } = admin;

  // ---------- records about people, such as orders (D-213) ----------

  const keepsRecords = () =>
    Object.values(broker.types).some((t) => t.personal) && broker.may(me(), "write", "settings");

  app.post("/admin/privacy/records", (c) => {
    if (!keepsRecords()) return c.notFound();
    const form = formData(c);
    const place = String(form.place ?? "") as RecordPlace;
    const preset = place === "other" ? undefined : recordPlaces[place as keyof typeof recordPlaces];
    // A new place brings its own years, unless the owner changed them too.
    const typed = Number(form.years);
    const was = Number(form.years_was);
    const years = preset && form.place_was !== place && typed === was ? preset.years : typed;
    try {
      broker.records.save(me(), place, years);
    } catch (err) {
      if (!isContentFlurryError(err, "CF-MEM009")) throw err;
      return c.redirect("/admin/privacy?done=records-wrong", 303);
    }
    return c.redirect("/admin/privacy?done=records#records", 303);
  });

  app.post("/admin/privacy/forget", (c) => {
    if (!keepsRecords()) return c.notFound();
    try {
      const n = broker.records.forget(me(), String(formData(c).email ?? "").slice(0, 254));
      return c.redirect(`/admin/privacy?done=forgot&n=${n}#records`, 303);
    } catch (err) {
      if (!isContentFlurryError(err, "CF-MEM009")) throw err;
      return c.redirect("/admin/privacy?done=forget-wrong#records", 303);
    }
  });

  const recordsCard = (c: Parameters<typeof hidden>[0]) => {
    if (!keepsRecords()) return "";
    const { place, years } = broker.records.get();
    const preset = place === "other" ? null : recordPlaces[place];
    const done = c.req.query("done");
    const said =
      done === "records"
        ? html`<p class="notice" role="status">Saved.</p>`
        : done === "records-wrong"
          ? html`<p class="warning" role="alert">Use a whole number of years from 1 to 30.</p>`
          : done === "forgot"
            ? html`<p class="notice" role="status">Done. Their details were taken out of ${c.req.query("n") === "1" ? "1 item" : `${Number(c.req.query("n")) || 0} items`}.</p>`
            : done === "forget-wrong"
              ? html`<p class="warning" role="alert">That doesn't look like an email address.</p>`
              : "";
    return html`<section class="card" id="records">
      <h2>Orders and other records about people</h2>
      ${said}
      <p>When someone asks to be erased, their details are taken out of orders and other records about them, in every earlier version too. What's left has no name or address: what was bought, when and for how much, for your books.</p>
      <p>Details the law needs on a record, such as a business buyer's name on an invoice, stay until the law no longer needs the record, then go by themselves. Plugins say which details those are when you approve them.</p>
      <form method="post" action="/admin/privacy/records">${hidden(c)}
        <input type="hidden" name="place_was" value="${place}" />
        <input type="hidden" name="years_was" value="${years}" />
        <label class="field" for="record-place">Where your business keeps its books
          <select id="record-place" name="place">
            ${Object.entries(recordPlaces).map(([key, p]) => html`<option value="${key}" ${key === place ? "selected" : ""}>${p.name}: ${p.years} years</option>`)}
            <option value="other" ${place === "other" ? "selected" : ""}>Somewhere else</option>
          </select></label>
        <label class="field" for="record-years">Years the law needs records, from the end of the year of the sale
          <input id="record-years" type="number" name="years" min="1" max="30" step="1" value="${years}" /></label>
        <p class="muted">${preset ? html`${preset.note} <a href="${preset.law}" target="_blank" rel="noopener">Read the rule</a>. If it changes, change the years here and records no longer needed go within the hour.` : "Ask your accountant how long the law where you are needs records, and set it here."} This is a starting point, not legal advice.</p>
        <button type="submit">Save</button>
      </form>
      <h3>Someone asked to be forgotten</h3>
      <p class="muted">Such as a guest who bought something. For a member, delete their account on their page under <strong>Audience</strong>, which does this too.</p>
      <form method="post" action="/admin/privacy/forget">${hidden(c)}
        <label class="field" for="forget-email">Their email address
          <input id="forget-email" type="email" name="email" required autocomplete="off" /></label>
        <button type="submit" class="danger" data-confirm="Take this person's details out of every record about them? It can't be undone.">Take their details out</button>
      </form>
    </section>`;
  };

  // The same entries as a spreadsheet, for keeping or for investigating a problem elsewhere.
  // Needs a page type with a rich text body, which a site can leave out of its config.
  const canStartNotice = () =>
    broker.types.pages?.fields.body?.kind === "richText" && broker.may(me(), "write", "pages");

  app.post("/admin/privacy/notice", async (c) => {
    if (!canStartNotice()) return c.notFound();
    const site = await content.site.get({ query: {} });
    const draft = await content.pages.create(
      {
        title: "Privacy",
        body: markdownToDoc(
          privacyNotice({
            name: String(site?.title ?? ""),
            activityDays: broker.keepActivityDays,
            sessionDays,
            members: broker.members.settings() !== null,
            comments: broker.comments.settings() !== null,
            votes:
              broker.may(me(), "write", "settings") &&
              broker.plugins
                .find(me())
                .some(
                  (p) =>
                    p.status === "active" &&
                    p.approved.some((a) => /^(votes|polls|remembers):/.test(a)),
                ),
            subscribers: broker.subscribers.settings() !== null,
            viewDays: broker.views.since() ? viewDays : null,
            plugins: broker.may(me(), "write", "settings")
              ? broker.plugins
                  .find(me())
                  .filter((p) => p.status === "active")
                  .map(({ name }) => ({
                    name,
                    hosts: contacts().find((x) => x.plugin === pluginLabel(name))?.hosts ?? [],
                  }))
              : [],
          }),
        ),
      },
      { message: "Started from the privacy notice" },
    );
    return c.redirect(`/admin/edit/${draft.id}`, 303);
  });

  /** Plugins that are on and the addresses they can contact, for the privacy page. */
  const contacts = () =>
    broker.may(me(), "write", "settings") && options.plugins?.reachesOut
      ? options.plugins.active().flatMap(({ info }) => {
          const hosts = (options.plugins?.services.find(me(), info.name) ?? []).flatMap(
            (s) => s.host ?? [],
          );
          return hosts.length ? [{ plugin: pluginLabel(info.name), hosts }] : [];
        })
      : [];
  app.get("/admin/privacy", (c) => {
    const kept = (text: string) =>
      text
        .replace("{endedKeyDays}", String(endedKeyDays))
        .replace("{mailDays}", String(keepMailDays))
        .replace("{jobDays}", String(keepJobDays))
        .replace("{removedCommentDays}", String(removedCommentDays))
        .replace("{unconfirmedDays}", String(unconfirmedDays))
        .replace("{unjoinedDays}", String(unjoinedDays))
        .replace("{sessionDays}", String(sessionDays))
        .replace("{codeMinutes}", String(codeMinutes))
        .replace("{viewDays}", String(viewDays))
        .replace("{activityDays}", String(broker.keepActivityDays));
    return page(c, {
      title: "Privacy",
      lede: "Everything this site keeps about people, why, and for how long.",
      body: html`${recordsCard(c)}
        <section class="card">
          <h2>Visitors</h2>
          <p>ContentFlurry sets no cookies for visitors until they sign in or press something a plugin counts, such as a heart. ${broker.views.since() ? html`It counts <a href="/admin/readers">how often pages are read</a> without knowing who, stores nothing on their device for that,` : "It has no tracking,"} and loads nothing from other companies by itself. Plugins, and videos or other embeds you add to a page, can change that.</p>
          ${contacts().length ? html`<p>These plugins send things to other companies. If it's about your visitors, say so in your privacy notice:</p><ul>${contacts().map((x) => html`<li><strong>${x.plugin}</strong>: ${x.hosts.join(", ")}</li>`)}</ul>` : ""}
          ${
            canStartNotice()
              ? html`<p>Most privacy laws ask you to tell visitors what you keep. This starts a draft page that matches your site. Fill in the parts in [square brackets], check it fits the laws where you are, then publish it.</p>
                ${button(c, "/admin/privacy/notice", "Start a privacy notice")}`
              : ""
          }
        </section>
        <section class="card">
          <h2>Everything about people who sign in or write to you</h2>
                    <details class="plugin-asks"><summary>See all ${Object.keys(personalData).length} things, why they're kept and for how long</summary>
          <ul class="list">${Object.values(personalData).map(
            (d) =>
              html`<li><div><strong>${d.what}</strong><div>${d.why}</div><div class="muted">Kept: ${kept(d.kept)}</div></div></li>`,
          )}</ul></details>
          <p class="muted">There are no passwords. ${broker.may(me(), "write", "settings") ? html`Download or erase someone's data in <a href="/admin/staff">Staff</a>.` : html`Download your own data on <a href="/admin/account">your account page</a>.`}</p>
        </section>
        <section class="card">
          <h2>Cookies in the admin</h2>
          <ul class="list">
            <li><div><strong>Sign-in</strong><div>Keeps you signed in.</div><div class="muted">Kept: ${sessionDays} days, or until you sign out</div></div></li>
            <li><div><strong>Passkey check</strong><div>Links a passkey request to its answer.</div><div class="muted">Kept: 5 minutes</div></div></li>
          </ul>
        </section>
        <section class="card">
          <h2>Copies outside the database</h2>
          <ul class="list">
            <li><div><strong>Backups</strong><div>Hold everything above, as it was that day.</div><div class="muted">Kept: daily ones for a week, then one a week for four weeks. Ones you make by hand stay until you delete them.</div></div></li>
            <li><div><strong>Server logs</strong><div>Each request, with a shortened address and the id of who was signed in.</div><div class="muted">Kept: as long as your hosting company keeps them</div></div></li>
          </ul>
        </section>`,
    });
  });
}
