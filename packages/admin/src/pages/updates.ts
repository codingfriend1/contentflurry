import { latestVersion, olderVersion } from "@contentflurry/core";
import type { Hono } from "hono";
import { html } from "hono/html";
import { when } from "../dates.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

/** New versions of ContentFlurry. */
export function updateRoutes(app: Hono, admin: Admin): void {
  const { options, broker, me, newRelease, page, hidden } = admin;

  app.get("/admin/updates", (c) => {
    if (!options.updates) return c.notFound();
    const { version, install, updater } = options.updates;
    const now = broker.updates.get(me());
    const next = newRelease();
    const oldNode = next?.node && olderVersion(process.versions.node, next.node) ? next.node : null;
    const { doing, last } = updater?.status() ?? { doing: null, last: null };
    if (doing) {
      // Works without a script. While the site switches, this request simply waits for the new version.
      c.header("Refresh", "3; url=/admin/updates");
      const step = (name: string, state: "done" | "now" | "later") =>
        html`<li class="${state}" ${state === "now" ? html`aria-current="step"` : ""}>${name}</li>`;
      const switching = doing.step === "switching";
      return page(c, {
        title: "Updating",
        heading: false,
        body: html`<section class="card" role="status"><h1>Updating to ContentFlurry ${doing.version}</h1>
          <p>This usually takes a minute or two. Your site stays online. You can leave this page; the update goes on.</p>
          <ol class="update-progress">
            ${step("Download the new version", switching ? "done" : "now")}
            ${step("Make a backup, switch over and check your pages", switching ? "now" : "later")}
          </ol></section>`,
      });
    }
    const manual =
      next &&
      html`<ol class="update-steps">
          <li>Make a backup and download it, under <a href="/admin/backups">Backups</a>. An update can change the database so that
            an older version can't open it.</li>
          <li>In a terminal on the server, in your site's folder, run:
            <div class="copy-row"><input readonly class="mono" value="${install} contentflurry@${next.version}" aria-label="The command that installs the new version" /><button type="button" class="primary" data-copy hidden>Copy</button></div>
              </li>
          <li>Stop your site and start it again. This page then says ${next.version}.</li>
        </ol>
        <p class="muted">If your site is deployed from GitHub, do step 2 on your own computer instead, then push
          the change and deploy. <a href="https://contentflurry.com/guides/install" target="_blank" rel="noopener noreferrer">The guide</a> has more.</p>`;
    return page(c, {
      title: "Updates",
      lede: html`Your site runs ContentFlurry ${version}.`,
      body: html`${
        last?.ok && last.version === version && Date.now() - Date.parse(last.at) < 86_400_000
          ? html`<section class="card theme-updated" role="status">
            <h2>Your site now runs ContentFlurry ${version}</h2>
            <p>Updated from ${last.from}, ${when(last.at)}. Your pages were checked and still open.
            A backup from just before is under <a href="/admin/backups">Backups</a>.</p>
            </section>`
          : last && !last.ok && next
            ? html`<section class="card error" role="alert">
              <h2>The update to ${last.version} didn't work</h2>
              <p>${last.problem}. Your site ${last.backup ? "went back to" : "still runs"} ${version}, and nothing was lost. (${when(last.at)})</p>
              <p>You can try again. If it keeps happening, look at <a href="/admin/errors">Errors</a>, or <a href="https://github.com/codingfriend1/contentflurry/issues" target="_blank" rel="noopener noreferrer">tell us about it on GitHub</a>.</p>
              </section>`
            : ""
      }
        ${now.problem ? html`<p class="warning" role="status">The last check didn't work: ${now.problem}. ${now.wanted ? "Your site tries again every hour." : "Try again in a while."}</p>` : ""}
        ${
          next
            ? html`<section class="card theme-update"><div class="grow"><h2>ContentFlurry ${next.version} is ready</h2>
                <p>${
                  next.security
                    ? html`<strong>It fixes a security
                  problem, so update soon.</strong>`
                    : "Your site keeps working as it is until you update."
                }</p>
                  </div>
                  </section>
              <section class="card"><h2>What's new</h2>
                ${
                  next.releases.length
                    ? next.releases.map(
                        (r) =>
                          html`<h3>${r.version}${r.security ? html` <span class="badge scheduled">Security fix</span>` : ""}</h3>
                            <ul>${r.changes.map((x) => html`<li>${x}</li>`)}</ul>`,
                      )
                    : html`<p>This version doesn't say what changed. <a href="https://github.com/codingfriend1/contentflurry/commits/main" target="_blank" rel="noopener noreferrer">See every change on GitHub</a>.</p>`
                }
              </section>
              <section class="card"><h2>What an update does to your site</h2>
                <ul><li>${
                  next.database === undefined || next.database === null
                    ? "It may change how your data is stored. Nothing you wrote or collected is deleted."
                    : next.database > latestVersion
                      ? "It changes how your data is stored. Nothing you wrote or collected is deleted. An older version can't read it afterward, so going back means putting back the backup."
                      : "Your data stays stored as it is."
                }</li>
                <li>Your theme, plugins, settings and what you approved stay as they are.
                  If a plugin that's on or your theme doesn't work with the new version, the update stops, says which one and why, and your
                  site stays as it was.</li>
                  </ul>
              </section>
              <section class="card"><h2>How to update</h2>
                ${oldNode ? html`<p class="warning">This version needs Node.js ${oldNode} or newer, and your server has ${process.versions.node}. <a href="https://nodejs.org/en/download" target="_blank" rel="noopener noreferrer">Get a newer Node.js</a> first, or choose it in your host's settings.</p>` : ""}
                ${
                  updater && !oldNode
                    ? html`<p>Your site makes a backup, installs the new version and checks that your pages, theme and plugins still work.
                      If they don't, it goes back to ${version} by itself. Visitors may wait a few seconds while it switches.</p>
                      <form method="post" action="/admin/updates/install" data-busy="Starting…">${hidden(c)}<input type="hidden" name="version" value="${next.version}" /><button class="primary">Update to ${next.version}</button></form>
                      <details class="update-manual"><summary>Update it yourself instead</summary>${manual}</details>`
                    : manual
                }
              </section>`
            : now.latest && now.checkedAt
              ? html`<section class="card"><h2>You have the newest version</h2><p class="muted">Checked ${when(now.checkedAt)}.</p></section>`
              : ""
        }
        <section class="card"><h2>Check for new versions</h2>
          <p>${
            now.wanted
              ? html`<strong>On.</strong> Your site looks once a day, and Home tells you when there's
            something new.`
              : html`<strong>Off.</strong> Your site doesn't look by itself.
            We recommend turning it on, because security fixes arrive this way.`
          }</p>
          <p class="muted">Your site asks npm, where ContentFlurry is published, for the newest version number.
            Nothing about you or your visitors is sent, but npm sees your server's address. Nothing is installed until you say so.</p>
          <div class="actions">
            <form method="post" action="/admin/updates/check" class="inline">${hidden(c)}<button class="${now.wanted ? "" : "primary"}" name="on" value="${now.wanted ? "0" : "1"}">${now.wanted ? "Turn off" : "Turn on"}</button></form>
            <form method="post" action="/admin/updates/now" class="inline" data-busy="Asking npm…">${hidden(c)}<button>Check now</button></form>
          </div>
        </section>`,
    });
  });
  app.post("/admin/updates/install", (c) => {
    const updater = options.updates?.updater;
    if (!options.updates || !updater) return c.notFound();
    const version = String(formData(c).version ?? "");
    if (!updater.status().doing) {
      broker.updates.start(me(), version, options.updates.version);
      updater.start(me(), version);
    }
    return c.redirect("/admin/updates", 303);
  });
  app.post("/admin/updates/check", async (c) => {
    if (!options.updates) return c.notFound();
    const body = formData(c);
    const on = body.on === "1";
    broker.updates.update(me(), { wanted: on });
    if (on) await options.updates.check();
    return c.redirect(
      body.from === "home" && !newRelease() ? "/admin?done=updated" : "/admin/updates",
      303,
    );
  });
  app.post("/admin/updates/now", async (c) => {
    if (!options.updates) return c.notFound();
    broker.updates.get(me());
    await options.updates.check();
    return c.redirect("/admin/updates", 303);
  });
}
