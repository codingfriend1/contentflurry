import {
  can,
  codeMinutes,
  endedKeyDays,
  keepJobDays,
  keepMailDays,
  markdownToDoc,
  memberSessionDays,
  personalData,
  removedCommentDays,
  sessionDays,
  unjoinedDays,
} from "@contentflurry/core";
import type { Hono } from "hono";
import { html } from "hono/html";
import { privacyNotice } from "../privacy-notice.ts";
import type { Admin } from "../tools.ts";

/** What this site keeps about people, and a notice that says so. */
export function privacyRoutes(app: Hono, admin: Admin): void {
  const { broker, me, pluginLabel, fail, options, page, button } = admin;

  // The same entries as a spreadsheet, for keeping or for investigating a problem elsewhere.
  // Needs a page type with a rich text body, which a site can leave out of its config.
  const canStartNotice = () =>
    broker.types.page?.fields.body?.kind === "richText" && can(me(), "content:write:page");

  app.post("/admin/privacy/notice", (c) => {
    if (!canStartNotice()) return c.notFound();
    try {
      const site = broker.query(me(), "site", { limit: 1 })[0]?.data;
      const draft = broker.createDraft(
        me(),
        "page",
        {
          title: "Privacy",
          body: markdownToDoc(
            privacyNotice({
              name: String(site?.title ?? ""),
              activityDays: broker.keepActivityDays,
              sessionDays,
              memberSessionDays: broker.members.settings() ? memberSessionDays : null,
              comments: broker.comments.settings() !== null,
              plugins: can(me(), "principals:manage")
                ? broker
                    .plugins(me())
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
    } catch (err) {
      return fail(c, err);
    }
  });

  /** Plugins that are on and the addresses they can contact, for the privacy page. */
  const contacts = () =>
    can(me(), "principals:manage") && options.plugins?.reachesOut
      ? options.plugins.active().flatMap(({ info }) => {
          const hosts = (options.plugins?.services(me(), info.name) ?? []).flatMap(
            (s) => s.host ?? [],
          );
          return hosts.length ? [{ plugin: pluginLabel(info.name), hosts }] : [];
        })
      : [];
  app.get("/admin/privacy", (c) => {
    const kept = (text: string) =>
      text
        .replace("{sessionDays}", String(sessionDays))
        .replace("{endedKeyDays}", String(endedKeyDays))
        .replace("{mailDays}", String(keepMailDays))
        .replace("{jobDays}", String(keepJobDays))
        .replace("{removedCommentDays}", String(removedCommentDays))
        .replace("{unjoinedDays}", String(unjoinedDays))
        .replace("{memberSessionDays}", String(memberSessionDays))
        .replace("{codeMinutes}", String(codeMinutes))
        .replace("{activityDays}", String(broker.keepActivityDays));
    return page(
      c,
      "Privacy",
      html`<div class="page-head"><div><h1>Privacy</h1>
          <p class="lede">Everything this site keeps about people, why, and for how long.</p></div></div>
        <section class="card">
          <h2>People who sign in</h2>
          <ul class="list">${personalData.map(
            (d) =>
              html`<li><div><strong>${d.what}</strong><div>${d.why}</div><div class="muted">Kept: ${kept(d.kept)}</div></div></li>`,
          )}</ul>
          <p class="muted">There are no passwords. ${can(me(), "principals:manage") ? html`Download or erase someone's data in <a href="/admin/people">People</a>.` : html`Download your own data on <a href="/admin/account">your account page</a>.`}</p>
        </section>
        <section class="card">
          <h2>Visitors</h2>
          <p>ContentFlurry sets no cookies for visitors, has no tracking, and loads nothing from other companies by itself. Plugins, and videos or other embeds you add to a page, can change that.</p>
          ${contacts().length ? html`<p>These plugins send things to other companies. If it's about your visitors, say so in your privacy notice:</p><ul>${contacts().map((x) => html`<li><strong>${x.plugin}</strong>: ${x.hosts.join(", ")}</li>`)}</ul>` : ""}
          ${
            canStartNotice()
              ? html`<p>Most privacy laws ask you to tell visitors what you keep. This starts a draft page that matches your site. Fill in the parts in [square brackets], check it fits the laws where you are, then publish it.</p>
                ${button(c, "/admin/privacy/notice", "Start a privacy notice")}`
              : ""
          }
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
    );
  });
}
