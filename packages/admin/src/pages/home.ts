import { isOwner, type Principal, siteTheme } from "@contentflurry/core";
import type { AdminFindOptions } from "@contentflurry/schema/admin";
import type { Hono } from "hono";
import { html } from "hono/html";
import { localTime, shortDate, when } from "../dates.ts";
import { type Html, icon, typeWords } from "../html.ts";
import { andList } from "../role-words.ts";
import { size } from "../size.ts";
import type { Admin } from "../tools.ts";

/** The first page, with what needs doing, and the overview of each area. */
export function homeRoutes(app: Hono, admin: Admin): void {
  const {
    me,
    options,
    broker,
    content,
    now,
    manages,
    areas,
    page,
    missingServices,
    newRelease,
    hidden,
    homeless,
    missingPlaces,
    button,
    seesMembers,
    workTypes,
  } = admin;
  const { singular } = typeWords(broker);

  // A plain summary of how the site is doing, for the Site health area.
  const health = () => {
    const p = me();
    const backups = backupsOf(p);
    const last = backups[0];
    const plugins = options.plugins?.find() ?? [];
    const count = (st: string) => plugins.filter((x) => x.state.status === st).length;
    const rows: [string, string][] = [
      [
        "Last backup",
        last
          ? `${when(last.createdAt)} (${backups.length} kept, ${size(broker.backups.space(me()))} in all)`
          : "None yet",
      ],
      [
        "Plugins",
        plugins.length
          ? `${count("active")} on, ${count("pending")} waiting for approval, ${count("disabled")} off`
          : "None installed",
      ],
      ["Scheduled to publish", String(broker.upcoming(p, 100).length)],
      [
        "Versions kept",
        `The last ${broker.versionLimit} of each page or post, plus the live one and the draft`,
      ],
      ["Waiting for review", String(broker.needsReview(p, 1).total)],
      ...((): [string, string][] => {
        if (!broker.errors.mayOpen(p)) return [];
        const since = new Date(now() - 86_400_000).toISOString();
        const recent = (broker.errors.find(p) ?? []).filter((e) => e.last >= since).length;
        return [["Errors in the last 24 hours", recent ? String(recent) : "None"]];
      })(),
      ["Node.js", process.version],
    ];
    return html`<section class="card"><h2>At a glance</h2><dl class="facts">${rows.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl></section>`;
  };

  // What a changed content type left without a place. Nothing is lost, so it says how to get it back.
  const misfits = () => {
    if (!manages()) return "";
    const list = broker.misfits(me());
    if (!list.length) return "";
    const items = (n: number) => (n === 1 ? "1 item has" : `${n} items have`);
    return html`<section class="card"><h2>Saved content without a place</h2>
      <p class="muted">A content type changed in your
        site's settings file, <code>contentflurry.config.ts</code>. What's below is still saved, but it doesn't show.
        Change the file as it says, then restart your site. If you took something out on purpose, there's nothing to do.</p>
      <ul>${list.map(
        ({
          type,
          field,
          problem,
          items: n,
          example,
        }) => html`<li><strong>${broker.kinds.called(type).one}${field ? html`: <code>${field}</code>` : ""}</strong><br />
          ${
            problem === "no type"
              ? html`${n === 1 ? "1 item is" : `${n} items are`} of a type the site
                doesn't have. To get ${n === 1 ? "it" : "them"} back, add the type <code>${type}</code> again, or turn on the plugin it belongs to.`
              : problem === "no field"
                ? html`${items(n)} something in this field, which the type doesn't have.
                  If it has a new name, add <code>renamedFrom: "${field ?? ""}"</code> to the new field. <a href="/admin/edit/${example}">Look at one</a>`
                : html`${items(n)} something here that doesn't fit this kind of field.
                  Put the field back the way it was, or <a href="/admin/edit/${example}">open one</a> and fill it in again.`
          }</li>`,
      )}</ul></section>`;
  };

  app.get("/admin/area/:area", (c) => {
    const area = areas().find((a) => a.href === `/admin/area/${c.req.param("area")}`);
    if (!area) return c.notFound();
    return page(c, {
      title: area.label,
      body: html`${area.blurb ? html`<p class="muted">${area.blurb}</p>` : ""}
        ${area.label === "Site health" ? html`${health()}${misfits()}` : ""}
        <ul class="tiles">
          ${area.pages.map(
            (p) =>
              html`<li class="card"><a href="${p.href}"><strong>${p.label}</strong></a>${p.blurb ? html`<p class="muted">${p.blurb}</p>` : ""}</li>`,
          )}
        </ul>`,
    });
  });

  // Sites set up without a backup folder (such as tests) simply have no backups to report.
  const backupsOf = (p: Principal) => {
    try {
      return broker.backups.find(p);
    } catch {
      return [];
    }
  };

  // A long log takes a moment to check, so Home does it every 10 minutes at most.
  let checked = { at: 0, broken: false };
  const logChanged = (p: Principal) => {
    if (checked.broken || now() - checked.at > 600_000)
      checked = { at: now(), broken: Boolean(broker.activity.check(p).broken) };
    return checked.broken;
  };

  // Home: what needs attention, each with what to do about it, or "All good".
  app.get("/admin", async (c) => {
    const p = me();
    const review = broker.needsReview(p, 10);
    const soon = broker.upcoming(p, 5);
    // What's broken comes first, and what can wait comes last, so a long list is never in the way.
    const wrong: Html[] = [];
    const todo: Html[] = [];
    const later: Html[] = [];
    if (!broker.passkeys.find(p).length)
      todo.push(
        html`<li>
          <div><strong>You have no passkey yet.</strong> <span class="muted">Without one you need a new sign-in link each time.</span></div>
          <a class="button" href="/admin/account">Add a passkey</a></li>`,
      );
    if (isOwner(p) && !(await content.site.get({ query: {} })))
      todo.unshift(
        html`<li>
          <div><strong>Finish setting up your site.</strong> <span class="muted">Bring in a WordPress site, or name a new one.</span></div>
          <a class="button primary" href="/admin/welcome?step=2">Carry on</a></li>`,
      );
    if (broker.may(p, "see", "activity") && logChanged(p))
      wrong.unshift(
        html`<li>
          <div><strong>Something changed your activity log.</strong> <span class="muted">Only your site should.
          See what it may mean and what to do.</span></div>
          <a class="button" href="/admin/activity#changed">Look into it</a></li>`,
      );
    if (manages()) {
      for (const err of options.pluginErrors?.() ?? [])
        wrong.push(
          html`<li>
            <div><strong>A plugin couldn't load.</strong> <span class="muted">${err}</span></div>
            <a class="button" href="/admin/plugins">Open plugins</a></li>`,
        );
      for (const s of options.plugins?.find() ?? []) {
        const ready = options.pluginShelf?.update(p, s.plugin.info.name);
        if (ready)
          later.push(
            html`<li>
              <div><strong>${ready.label}${ready.to ? ` ${ready.to}` : ""} is ready.</strong> <span class="muted">There's a newer version of this plugin.</span></div>
              <a class="button" href="/admin/plugins/update/${s.plugin.info.name}">See the update</a></li>`,
          );
        const [missing] = s.state.status === "active" ? missingServices(s.plugin.info.name) : [];
        if (missing && !s.unapproved.length)
          todo.push(
            html`<li>
              <div><strong>${s.plugin.info.name} needs ${missing}.</strong> <span class="muted">Until you add it, part of it doesn't work.</span></div>
              <a class="button" href="/admin/plugins/${s.plugin.info.name}/settings#services">Add it</a></li>`,
          );
        if (s.state.status === "disabled" && s.state.lastError)
          wrong.push(
            html`<li>
              <div><strong>${s.plugin.info.name} turned itself off</strong> after failing several times. <span class="muted">${s.state.lastError}</span></div>
              <a class="button" href="/admin/plugins">Check and turn it back on</a></li>`,
          );
        else if (s.state.status === "pending" || s.unapproved.length)
          todo.push(
            html`<li>
              <div><strong>${s.plugin.info.name} is waiting for your approval.</strong> <span class="muted">It does nothing until you
              approve what it asks for.</span></div>
              <a class="button" href="/admin/plugins">Review</a></li>`,
          );
      }
      for (const x of broker.publishing.troubles(p))
        wrong.push(
          html`<li>
            <div><strong>“${x.title}” ${x.live ? "went live on schedule with a warning" : "didn't go live on schedule"}.</strong> <span class="muted">${x.why}</span></div>
            <a class="button" href="/admin/edit/${x.id}">Open it</a></li>`,
        );
      const ideas = broker.rules.mayChange(p)
        ? broker.rules.find(p).filter((r) => r.level === "waiting").length
        : 0;
      if (ideas)
        later.push(
          html`<li>
            <div><strong>${ideas === 1 ? "A rule for publishing is" : `${ideas} rules for publishing are`} suggested.</strong> <span class="muted">Nothing changes until you turn ${ideas === 1 ? "it" : "them"} on.</span></div>
            <a class="button" href="/admin/rules">Decide</a></li>`,
        );
      for (const x of broker.pluginJobs.problems(p))
        wrong.push(
          html`<li>
            <div><strong>The ${x.plugin} plugin couldn't finish ${x.count === 1 ? "something" : `${x.count} things`}.</strong> <span class="muted">${x.problem}</span></div>
            <a class="button" href="/admin/plugins#plugin-${x.plugin}">Check it</a></li>`,
        );
      const release = newRelease();
      if (release)
        (release.security ? wrong : later).push(
          html`<li>
            <div><strong>ContentFlurry ${release.version} is ready.</strong> <span class="muted">${release.security ? "It fixes a security problem, so update soon." : "See what's new and how to update."}</span></div>
            <a class="button ${release.security ? "primary" : ""}" href="/admin/updates">See the update</a></li>`,
        );
      else if (options.updates && broker.updates.get(p).wanted === null)
        later.push(
          html`<li>
            <div><strong>Want to hear about new versions?</strong> <span class="muted">They bring security fixes.
            Once a day your site would ask npm for the newest version number, and send nothing about you or your visitors.</span></div>
            <form method="post" action="/admin/updates/check" class="inline actions">${hidden(c)}<input type="hidden" name="from" value="home" /><button class="primary" name="on" value="1">Yes, tell me</button><button name="on" value="0">No</button></form>
            </li>`,
        );
      const lost = homeless();
      if (lost.length)
        todo.push(
          html`<li>
            <div><strong>${andList(lost.map((x) => x.label))} ${lost.length === 1 ? "isn't" : "aren't"} showing.</strong> <span class="muted">${missingPlaces(lost)}</span></div>
            <a class="button" href="/admin/places">Choose a place</a></li>`,
        );
      const newer = options.themes?.update(p, siteTheme);
      if (newer)
        later.push(
          html`<li>
            <div><strong>${newer.label}${newer.to ? ` ${newer.to}` : ""} is ready.</strong> <span class="muted">There's a newer version of your theme.
            Look at it before you use it.</span></div>
            <a class="button" href="/admin/theme/update">See the update</a></li>`,
        );
      for (const w of broker.webhooks.find(p))
        if (w.stopped && w.stopped !== "paused")
          wrong.push(
            html`<li>
              <div><strong>The webhook ${w.name} has stopped.</strong> <span class="muted">${w.stopped === "maker" ? "Whoever set it up can't manage the site now." : "Its tool didn't answer."}</span></div>
              <a class="button" href="/admin/webhooks/${w.id}">Check it</a></li>`,
          );
      const mail = broker.mail.get(p);
      if (mail?.problem)
        wrong.push(
          html`<li>
            <div><strong>Email isn't going out.</strong> <span class="muted">${mail.problem}.</span></div>
            <a class="button" href="/admin/email">Check it</a></li>`,
        );
      const cdn = options.cdn ? broker.cdn.get(p) : null;
      if (cdn?.problem)
        wrong.push(
          html`<li>
            <div><strong>Cloudflare may show old pages.</strong> <span class="muted">${cdn.problem}.</span></div>
            <a class="button" href="/admin/cdn">Check it</a></li>`,
        );
      const away = options.offsite ? broker.offsite.get(p) : null;
      if (away?.problem || (away && !away.on))
        (away.on ? wrong : todo).push(
          away.on
            ? html`<li>
              <div><strong>Backups aren't reaching your storage.</strong> <span class="muted">${away.problem}.</span></div>
              <a class="button" href="/admin/backups">Check it</a></li>`
            : html`<li>
              <div><strong>Finish setting up backups off your server.</strong> <span class="muted">Nothing is sent until you've
              saved your recovery key.</span></div>
              <a class="button" href="/admin/backups">Finish</a></li>`,
        );
      const last = backupsOf(p)[0];
      const days = last
        ? (now() - Date.parse(last.createdAt)) / 86_400_000
        : Number.POSITIVE_INFINITY;
      if (days > 2 && options.backups !== false)
        wrong.push(
          html`<li>
            <div><strong>${last ? `The last backup is ${Math.floor(days)} days old.` : "There's no backup yet."}</strong> <span class="muted">Backups run daily while the site is running.</span></div>${button(c, "/admin/backups/now", "Back up now", "primary")}</li>`,
        );
    }
    const talking = options.sendMail ? broker.comments.waitingFor(p) : 0;
    if (talking)
      todo.push(
        html`<li>
          <div><strong>${talking === 1 ? "A comment is" : `${talking} comments are`} waiting.</strong> <span class="muted">Nobody sees ${talking === 1 ? "it" : "them"} until you approve ${talking === 1 ? "it" : "them"}.</span></div>
          <a class="button" href="/admin/comments">Read ${talking === 1 ? "it" : "them"}</a></li>`,
      );
    const helping = seesMembers() ? broker.members.waitingForHelp() : 0;
    if (helping)
      todo.push(
        html`<li>
          <div><strong>${helping === 1 ? "A member needs" : `${helping} members need`} help signing in.</strong> <span class="muted">They lost their passkey.</span></div>
          <a class="button" href="/admin/members?show=help">See who</a></li>`,
      );
    const noAlt = broker.may(p, "write", "images")
      ? broker.images.count(p, { query: { missingAlt: true } })
      : 0;
    if (noAlt)
      later.push(
        html`<li>
          <div><strong>${noAlt} image${noAlt === 1 ? " has" : "s have"} no description.</strong> <span class="muted">Descriptions help people who use screen readers, and search engines.</span></div>
          <a class="button" href="/admin/media?missing=alt">Add descriptions</a></li>`,
      );

    // Summary cards: a quick count of what's on the site, each a link to the list behind it.
    const count = async (type: string, only: AdminFindOptions = {}) => {
      try {
        return await content
          .of(type)
          .find({ ...only, drafts: true })
          .count();
      } catch {
        return null;
      }
    };
    const stat = (href: string, label: string, value: number | string, note: string, kind = "") =>
      html`<a class="stat ${kind}" href="${href}"><span class="stat-label">${label}</span><strong>${value}</strong><span class="muted">${note}</span></a>`;
    const stats: Html[] = [];
    for (const [type, name] of [
      ["posts", "Posts"],
      ["pages", "Pages"],
    ] as const) {
      const all = await count(type);
      if (all === null) continue;
      const drafts = (await count(type, { state: "draft" })) ?? 0;
      stats.push(
        stat(
          `/admin/content/${type}`,
          name,
          all,
          drafts ? `${drafts} draft${drafts === 1 ? "" : "s"}` : "No drafts",
        ),
      );
    }
    // Someone whose roles are about other things, such as members, has no drafts to look over.
    const writes = workTypes().length > 0;
    if (writes)
      stats.push(
        stat(
          "#review",
          "To review",
          review.total,
          review.total ? "Drafts to look over" : "Nothing waiting",
        ),
        stat(
          "#coming-up",
          "Scheduled",
          soon.length,
          soon[0] ? `Next ${localTime(soon[0].at)}` : "Nothing scheduled",
        ),
      );
    if (manages() && options.backups !== false) {
      const last = backupsOf(p)[0];
      stats.push(
        stat(
          "/admin/backups",
          "Last backup",
          last ? shortDate(last.createdAt) : "None",
          !last
            ? "None yet: make one now"
            : options.offsite && !broker.offsite.get(p)?.on
              ? "Daily, only on this server"
              : "Daily while running",
          "wide",
        ),
      );
    }

    return page(c, {
      title: "Home",
      heading: "Your site",
      actions:
        count("posts") !== null && broker.mayCreate(p, "posts")
          ? html`<a class="button primary" href="/admin/new/posts">${icon("Add")}New post</a>`
          : "",
      body: html`${stats.length ? html`<div class="stats">${stats}</div>` : ""}
        <section class="card">
          <h2>Needs your attention</h2>
          ${
            wrong.length || todo.length || later.length
              ? [
                  ["Something's wrong", wrong],
                  ["Waiting for you", todo],
                  ["When you have time", later],
                ].map(([heading, list]) =>
                  list?.length
                    ? html`<h3 class="attention-head">${heading}</h3><ul class="list attention">${list}</ul>`
                    : "",
                )
              : html`<p><strong>All good.</strong> <span class="muted">Nothing needs you right now.</span></p>`
          }
        </section>
        ${
          writes
            ? html`<section class="card" id="review">
          <h2>Waiting for review (${review.total})</h2>
          ${
            review.total
              ? html`<ul class="list">${review.docs.map(
                  ({ doc, by }) =>
                    html`<li><div><a href="/admin/edit/${doc.id}"><strong>${String(doc.data.title ?? doc.slug ?? "Untitled")}</strong></a>
                      <div class="muted">${singular(doc.type)} by ${by}, ${when(doc.updatedAt)}</div></div>
                      <a class="button" href="/admin/edit/${doc.id}">Review</a></li>`,
                )}</ul>
                ${review.total > review.docs.length ? html`<p class="muted">And ${review.total - review.docs.length} more.</p>` : ""}`
              : html`<p class="muted">Nothing waiting. Drafts from Claude, plugins or writers show up here until someone publishes them.</p>`
          }
        </section>`
            : ""
        }
        ${
          soon.length
            ? html`<section class="card" id="coming-up"><h2>Coming up</h2><ul class="list">${soon.map(
                ({ doc, at }) =>
                  html`<li><a href="/admin/edit/${doc.id}">${String(doc.data.title ?? doc.slug ?? "Untitled")}</a> <span class="muted">publishes ${localTime(at)}</span></li>`,
              )}</ul></section>`
            : ""
        }`,
    });
  });
}
