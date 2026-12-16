import {
  ContentFlurryError,
  type EraseChoice,
  fromZoned,
  isMailAddress,
  typeName as label,
  typeNames as plural,
  type Role,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { html } from "hono/html";
import { clockZone, localDay, shortDate } from "../dates.ts";
import { initials } from "../html.ts";
import { sessionCookie } from "../login-link.ts";
import { addressOf, andList, countOf, listOf } from "../role-words.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

const accessFrom = (body: Record<string, unknown>) => ({
  roles: listOf(body.role) as Role[],
  groups: listOf(body.group),
  // The last day they can work, so it runs to the end of that day where the site is.
  ...(typeof body.ends === "string"
    ? { endsAt: body.ends ? fromZoned(`${body.ends}T23:59:59.999`, clockZone()) : null }
    : {}),
});
const endField = (ends: string | null) =>
  html`<label>Last day of access <input type="date" name="ends" value="${ends ? localDay(ends) : ""}" /></label>
    <p class="muted">For someone who's here for a while, such as a freelancer. Leave it empty for no end.</p>`;

const accessState = (p: { endsAt: string | null; stopped: "paused" | "ended" | null }) =>
  p.stopped === "paused"
    ? html`<span class="badge low">Paused</span>`
    : p.stopped === "ended"
      ? html`<span class="badge low">Access ended ${shortDate(p.endsAt ?? "")}</span>`
      : p.endsAt
        ? html`<span class="badge">Until ${shortDate(p.endsAt)}</span>`
        : "";

// The address is used for this one message and not kept.
interface Mailed {
  to: string;
  problem: string | null;
}

/** People and groups: inviting, changing, pausing and removing them, and their data. */
export function peopleRoutes(app: Hono, admin: Admin): void {
  const {
    broker,
    me,
    accessTable,
    fail,
    roleName,
    roleHelpOf,
    page,
    hidden,
    accessPreview,
    button,
    now,
    options,
    who,
    mailOn,
    siteName,
    originOf,
  } = admin;

  app.post("/admin/people/preview", (c) => {
    const body = formData(c);
    try {
      const summary = broker.accessSummary(me(), {
        roles: listOf(body.role) as Role[],
        groups: listOf(body.group),
      });
      return c.html(html`<div data-access-preview>${accessTable(summary)}</div>`, 200, {
        "Cache-Control": "no-store",
      });
    } catch (err) {
      return fail(c, err);
    }
  });

  // Only the owner can give out the admin role, alone or through a group.
  const givableRoles = () =>
    [
      ...(["admin", "editor", "author", "contributor", "viewer"] as Role[]),
      ...broker.customRoles(me()).map((r) => r.id),
    ].filter((r) => r !== "admin" || me().role === "owner");
  const roleChecks = (held: readonly Role[]) =>
    html`<fieldset class="checks described choices"><legend>Roles</legend>
      ${givableRoles().map(
        (r) =>
          html`<label class="check"><input type="checkbox" name="role" value="${r}" ${held.includes(r) ? "checked" : ""} /> <span><strong>${roleName(r)}</strong> <span class="muted">${roleHelpOf(r)}</span></span></label>`,
      )}
      <p class="muted">Someone with several roles can do everything any of them allows. <a href="/admin/roles">Compare the roles, or make your own</a></p>
    </fieldset>`;
  const accessFields = (now: { roles: readonly Role[]; groups: readonly string[] }) => {
    const groups = broker
      .groups(me())
      .filter((g) => me().role === "owner" || !g.roles.includes("admin"));
    return html`${roleChecks(now.roles)}
      ${
        groups.length
          ? html`<fieldset class="checks described choices"><legend>Groups</legend>
              ${groups.map((g) => html`<label class="check"><input type="checkbox" name="group" value="${g.id}" ${now.groups.includes(g.id) ? "checked" : ""} /> <span><strong>${g.name}</strong> <span class="muted">${g.description ? `${g.description}. ` : ""}Gives: ${g.roles.map(roleName).join(", ")}</span></span></label>`)}
            </fieldset>`
          : ""
      }`;
  };

  app.get("/admin/people/:id/access", (c) => {
    try {
      const person = broker.people(me()).find((p) => p.id === c.req.param("id"));
      if (!person) return c.notFound();
      return page(
        c,
        "Change access",
        html`<p class="crumb"><a href="/admin/people/${person.id}">← ${person.name}</a></p>
        <h1>Change what ${person.name} can do</h1>
        <form method="post" action="/admin/people/${person.id}/role" class="access-form with-preview" data-access-form><div class="card">
            ${hidden(c)}
            ${accessFields({ roles: person.roles, groups: person.groups.map((g) => g.id) })}
            ${endField(person.endsAt)}
</div>
${accessPreview(`What ${person.name} will be able to do`, { roles: person.roles, groups: person.groups.map((g) => g.id) })}
<div class="actions"><button class="primary">Save</button><a class="button quiet" href="/admin/people/${person.id}">Cancel</a></div>
</form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/groups", (c) => {
    try {
      const groups = broker.groups(me());
      const editing = groups.find((g) => g.id === c.req.query("edit"));
      const isOwner = me().role === "owner";
      // A group of admins, like an admin, is only the owner's to change.
      const open = (g: (typeof groups)[number]) => isOwner || !g.roles.includes("admin");
      const inIt = new Set(editing?.members.map((m) => m.id));
      const people = broker
        .people(me())
        .filter((p) => p.role !== "owner" && (isOwner || p.role !== "admin" || p.id === me().id));
      const shown = new Set(people.map((p) => p.id));
      const form = !editing || open(editing);
      const making = c.req.query("new") !== undefined;
      return page(
        c,
        "Groups",
        making || editing
          ? html`<p class="crumb"><a href="/admin/groups">← Groups</a></p>
            <div class="page-head"><div><h1>${editing ? editing.name : "Make a group"}</h1></div>
              ${editing ? html`<a class="button" href="${addressOf(`group:${editing.id}`)}">Check access</a>` : ""}</div>
            ${
              form
                ? html`<form method="post" action="/admin/groups/save" class="role-form access-form with-preview" id="group-form" data-access-form><div class="card">
                    ${hidden(c)}
                    ${editing ? html`<input type="hidden" name="id" value="${editing.id}" />` : ""}
                    ${[...inIt].filter((m) => !shown.has(m)).map((m) => html`<input type="hidden" name="member" value="${m}" />`)}
                    <div class="filters">
                      <label>Name <input name="name" required maxlength="60" value="${editing?.name ?? ""}" placeholder="News team" /></label>
                      <label class="grow">What it's for <input name="description" maxlength="200" value="${editing?.description ?? ""}" placeholder="Writes and checks the news" /></label>
                    </div>
                    <fieldset class="checks people-checks"><legend>Who's in it</legend>
                      ${people.length ? people.map((p) => html`<label class="check"><input type="checkbox" name="member" value="${p.id}" ${inIt.has(p.id) ? "checked" : ""} /> ${p.name}</label>`) : html`<p class="muted">Nobody to add yet. <a href="/admin/people/invite">Invite someone</a></p>`}
                    </fieldset>
                    ${roleChecks(editing?.roles ?? [])}
                    <p class="muted">People keep their own roles too, and can be in several groups.</p>
</div>
${accessPreview("What everyone in it can do", { roles: editing?.roles ?? [] })}
<div class="actions"><button class="primary">${editing ? "Save changes" : "Make group"}</button><a class="button quiet" href="/admin/groups">Cancel</a></div>
</form>
                  ${editing ? html`<section class="card"><h2>Delete this group</h2><p class="muted">The people in it lose the roles it gives them, and keep their own.</p>${button(c, `/admin/groups/delete?id=${encodeURIComponent(editing.id)}`, "Delete group", "danger", `Delete the group ${editing.name}? The people in it lose the roles it gives them.`)}</section>` : ""}`
                : html`<section class="card"><p>Only the owner can change a group of admins.</p></section>`
            }`
          : html`<div class="page-head"><div><h1>Groups</h1>
              <p class="lede">Give people who do the same work the same roles. Change the group, and everyone in it changes with it.</p></div>
              <a class="button primary" href="/admin/groups?new">Make a group</a></div>
            ${
              groups.length
                ? html`<section class="card"><ul class="rows">${groups.map(
                    (g) => html`<li><a href="/admin/groups?edit=${encodeURIComponent(g.id)}">
                      <span class="grow"><span><strong>${g.name}</strong> ${g.roles.map((r) => html`<span class="badge">${roleName(r)}</span> `)}</span>
                        <span class="muted">${g.members.length ? g.members.map((m) => m.name).join(", ") : "Nobody yet"}</span></span></a></li>`,
                  )}</ul></section>`
                : html`<section class="card empty"><p><strong>No groups yet.</strong></p><p class="muted">With only a few people, giving each one a role is simpler. Groups help once several people do the same work.</p></section>`
            }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/groups/save", (c) => {
    const body = formData(c);
    try {
      broker.saveGroup(me(), {
        ...(body.id ? { id: String(body.id) } : {}),
        name: String(body.name ?? ""),
        description: String(body.description ?? ""),
        roles: listOf(body.role) as Role[],
        members: listOf(body.member),
      });
      return c.redirect("/admin/groups?done=updated");
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/groups/delete", (c) => {
    try {
      broker.deleteGroup(me(), c.req.query("id") ?? "");
      return c.redirect("/admin/groups?done=removed");
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/review", (c) => {
    try {
      const { people, quietDays, last } = broker.accessReview(me());
      const soon = new Date(now() + 30 * 86_400_000).toISOString();
      const closed = people.filter((p) => p.stopped);
      const open = people.filter((p) => !p.stopped);
      const look = open.filter((p) => p.quiet || (p.endsAt && p.endsAt < soon) || !p.role);
      const rest = open.filter((p) => !look.includes(p));
      const claude = broker.principal({
        id: options.agentId,
        kind: "agent",
        name: "Claude (desktop app)",
      });
      const publishes = (claude.grants ?? [])
        .filter((g) => g.startsWith("content:publish:"))
        .map((g) => plural(g.slice("content:publish:".length)).toLowerCase());
      const line = (p: (typeof people)[number]) => html`<li>
        <div><strong><a href="/admin/people/${p.id}">${p.name}</a></strong>${p.id === me().id ? " (you)" : ""} ${badgesOf(p)}
          <div class="muted">${p.lastActiveAt ? `Last active ${shortDate(p.lastActiveAt).replace("Today", "today")}` : `No sign of them in the last ${broker.keepActivityDays} days`}${p.quiet ? ". Do they still need this?" : ""}</div></div>
        ${
          p.id === me().id || p.role === "owner" || (p.role === "admin" && me().role !== "owner")
            ? ""
            : html`<div class="row-actions"><a class="button" href="/admin/people/${p.id}/access">Change access</a></div>`
        }
      </li>`;
      const list = (title: string, help: string, who: typeof people) =>
        who.length
          ? html`<section class="card"><h2>${title}</h2><p class="muted">${help}</p><ul class="list people">${who.map(line)}</ul></section>`
          : "";
      return page(
        c,
        "Access review",
        html`<div class="page-head"><div><h1>Who still needs access?</h1>
            <p class="lede">Go through this every few months. People change jobs, and an account nobody uses is one nobody notices being misused.</p></div></div>
          <p>${last ? html`Last reviewed <strong>${shortDate(last.at)}</strong> by ${who(last.by)}.` : `Not reviewed in the last ${broker.keepActivityDays} days.`}</p>
          ${list("Worth a look", `Not active for ${quietDays} days, ending within 30 days, or without a role.`, look)}
          ${list("Everyone else with access", "Is each role still the right one?", rest)}
          ${list("Can't get in now", "Paused, or past their last day. Remove anyone who isn't coming back on the People page.", closed)}
          <section class="card"><h2>Claude</h2>
            <p>${claude.paused ? "Paused." : `${claude.limits?.length ? "Limited to the roles you chose" : "Can read your content and write drafts"}. ${publishes.length ? `Can publish ${publishes.join(", ")} without asking.` : "Can't publish."}`} <a href="/admin/claude">Change what Claude can do</a></p></section>
          <form method="post" action="/admin/review">${hidden(c)}<button class="primary">I've checked everyone</button>
            <p class="muted">This notes today's date in the activity log.</p></form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/review", (c) => {
    try {
      broker.recordAccessReview(me());
    } catch (err) {
      return fail(c, err);
    }
    return c.redirect("/admin/review", 303);
  });
  const mailTo = (body: Record<string, unknown>) => {
    const to = typeof body.email === "string" && mailOn() ? body.email.trim() : "";
    if (to && !isMailAddress(to)) throw new ContentFlurryError("CF-MAIL003", {});
    return to;
  };
  const mailLink = async (c: Context, to: string, token: string, existing: boolean) => {
    if (!to || !options.sendMail) return undefined;
    const site = siteName(c);
    const problem = await options.sendMail({
      to,
      subject: existing ? `Sign in to ${site}` : `You're invited to work on ${site}`,
      paragraphs: [
        existing
          ? `${me().name} made you a new link to sign in to ${site}. Once you're in, add a passkey so you won't need a link next time.`
          : `${me().name} invited you to work on ${site}. The link shows what you'll be able to do before you join.`,
        "It works once, within 7 days. Don't forward it: whoever opens it first gets in. If you weren't expecting this, you can ignore it.",
      ],
      link: {
        label: existing ? "Sign in" : "See the invite",
        url: `${originOf(c)}/admin/invite/${token}`,
      },
    });
    return { to, problem };
  };
  // A new link is shown in the response to the form, never in an address, so it isn't kept in the
  // browser's history.
  const freshLink = (c: Context, token: string, name: string, mailed?: Mailed) =>
    mailed && mailed.problem === null
      ? html`<section class="card fresh-link" role="status"><h2>We emailed the link to ${mailed.to}</h2>
      <p>If it doesn't arrive in a few minutes, ask them to look in their spam folder, or send it yourself:</p>
      <p class="copy-row"><input readonly class="mono" value="${originOf(c)}/admin/invite/${token}" aria-label="Copy this link to send it yourself" /><button type="button" data-copy hidden>Copy link</button></p>
      <p class="muted">The link isn't shown again. It works once, within 7 days. We didn't keep the address.</p></section>`
      : html`<section class="card fresh-link">${mailed ? html`<p class="warning" role="alert"><strong>The email didn't go out.</strong> ${mailed.problem}. The link below still works.</p>` : ""}<h2>Send this link to ${name}</h2>
      <p class="copy-row"><input readonly class="mono" value="${originOf(c)}/admin/invite/${token}" aria-label="Copy this link and send it" /><button type="button" class="primary" data-copy hidden>Copy link</button></p>
      <p class="muted">Copy this link now: it isn't shown again. It works once, within 7 days. Send it by a private message, not in public.</p></section>`;
  const badgesOf = (p: ReturnType<typeof broker.people>[number]) =>
    html`${p.roles.map((r) => html`<span class="badge">${roleName(r)}</span> `)}${p.groups.map((g) => html`<span class="badge">In ${g.name}</span> `)}${p.role ? "" : html`<span class="badge low">No role</span> `}${accessState(p)}`;
  const lastSeen = (at: string | null) =>
    at
      ? `Active ${shortDate(at).replace("Today", "today")}`
      : `Not seen in the last ${broker.keepActivityDays} days`;

  app.get("/admin/people", (c) => {
    try {
      const all = broker.accessReview(me()).people;
      const former = broker.formerPeople(me());
      const q = (c.req.query("q") ?? "").trim().slice(0, 100);
      const people = all.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
      const quiet = all.filter((p) => p.quiet && !p.stopped).length;
      const rows = (list: typeof all) =>
        html`<ul class="rows people-rows">${list.map(
          (
            p,
          ) => html`<li><a href="/admin/people/${p.id}"><span class="avatar" aria-hidden="true">${initials(p.name)}</span>
            <span class="grow"><strong>${p.name}${p.id === me().id ? " (you)" : ""}</strong><span>${badgesOf(p)}</span></span>
            <span class="muted seen">${lastSeen(p.lastActiveAt)}</span></a></li>`,
        )}</ul>`;
      const open = people.filter((p) => !p.stopped);
      const closed = people.filter((p) => p.stopped);
      return page(
        c,
        "People",
        html`<div class="page-head"><div><h1>People</h1>
            <p class="lede">Choose someone to see or change what they can do.</p></div>
            <a class="button primary" href="/admin/people/invite">Invite someone</a></div>
          ${quiet ? html`<p class="notice">${quiet === 1 ? "1 person hasn't" : `${quiet} people haven't`} been active for a while. <a href="/admin/review">Check who still needs access</a></p>` : ""}
          ${
            all.length > 8
              ? html`<form method="get" action="/admin/people" class="toolbar" data-instant><label class="search"><svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" name="q" value="${q}" placeholder="Find someone" aria-label="Find someone" /></label><button data-autosubmit-button>Search</button></form>`
              : ""
          }
          <div data-results>
            ${open.length ? html`<section class="card">${rows(open)}</section>` : html`<p class="muted">Nobody here matches “${q}”.</p>`}
            ${closed.length ? html`<section class="card"><h2>Can't get in now</h2>${rows(closed)}</section>` : ""}
          </div>
          ${
            former.length
              ? html`<details class="card removed"><summary><strong>Removed</strong> <span class="muted">${countOf(former.length, "person", "people")}</span></summary>
                <p class="muted">They can't sign in, but their name is still on their work and in the activity log until you erase it.</p>
                <ul class="list people">${former.map(
                  (
                    p,
                  ) => html`<li><div><strong>${p.name}</strong><div class="muted">Removed ${shortDate(p.removedAt).replace("Today", "today")}</div></div>
                    <div class="row-actions">${button(c, `/admin/people/${p.id}/data`, "Download their data")}
                      <a class="button" href="/admin/people/${p.id}/erase">Erase their data</a></div></li>`,
                )}</ul>
              </details>`
              : ""
          }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/people/invite", (c) => {
    try {
      const start = { roles: ["editor"] as Role[], groups: [] };
      return page(
        c,
        "Invite someone",
        html`<p class="crumb"><a href="/admin/people">← People</a></p>
        <div class="page-head"><div><h1>Invite someone</h1>
          <p class="lede">${mailOn() ? "We can email them a link, or you can send it yourself." : "You get a link to send them. Nothing is emailed."}</p></div></div>
        <form method="post" action="/admin/people/invite" class="access-form with-preview" data-access-form><div class="card">
            ${hidden(c)}
            <label>Who is it for? <input name="name" required maxlength="100" placeholder="A username, name or email" /></label>
            ${
              mailOn()
                ? html`<label class="spaced">Email the link to <input name="email" type="email" maxlength="254" autocomplete="off" placeholder="Leave empty to send it yourself" aria-describedby="invite-email" /></label><p class="muted" id="invite-email">Used for this one message and not kept.</p>`
                : ""
            }
            ${accessFields(start)}
            ${endField(null)}
</div>
${accessPreview("What they'll be able to do", start)}
<div class="actions"><button class="primary">${mailOn() ? "Invite" : "Make invite link"}</button><a class="button quiet" href="/admin/people">Cancel</a></div>
</form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.get("/admin/people/:id", (c) => personPage(c, c.req.param("id")));
  // Everything about one person: what they can do, how they sign in, and stopping them.
  function personPage(c: Context, id: string, fresh?: string, mailed?: Mailed) {
    try {
      const person = broker.accessReview(me()).people.find((p) => p.id === id);
      if (!person) return c.notFound();
      const self = id === me().id;
      const isOwner = me().role === "owner";
      const locked = !self && (person.role === "owner" || (person.role === "admin" && !isOwner));
      const fixed = self || locked || person.role === "owner";
      const keys = broker.passkeys(me(), id).length;
      const groupRoles = broker
        .groups(me())
        .filter((g) => person.groups.some((x) => x.id === g.id));
      // Where their access comes from, once there's more than one place.
      const sources = [
        ...person.roles.map((r) => roleName(r)),
        ...groupRoles.map(
          (g) => `the group ${g.name}, which gives ${andList(g.roles.map(roleName))}`,
        ),
      ];
      const devices = [...Map.groupBy(person.sessions, (s) => s.device || "A browser")];
      return page(
        c,
        person.name,
        html`<p class="crumb"><a href="/admin/people">← People</a></p>
        ${fresh ? freshLink(c, fresh, person.name, mailed) : ""}
        <div class="page-head person-head"><span class="avatar big" aria-hidden="true">${initials(person.name)}</span>
          <div class="grow"><h1>${person.name}${self ? " (you)" : ""}</h1>
            <p class="lede">${badgesOf(person)} ${lastSeen(person.lastActiveAt)}</p></div></div>
        ${
          person.stopped
            ? html`<p class="warning" role="status"><strong>${person.stopped === "paused" ? "Paused." : "Their access has ended."}</strong> They can't sign in. ${person.stopped === "paused" ? "Let them back in below, and they get this access again." : "Choose a later last day to let them back in."}</p>`
            : ""
        }
        <section class="card">
          <div class="card-head"><h2>What they can do</h2>
            <div class="row-actions">${self ? "" : html`<a class="button" href="${addressOf(`person:${id}`)}">Check one item</a>`}
              ${fixed ? "" : html`<a class="button primary" href="/admin/people/${id}/access">Change access</a>`}</div></div>
          ${accessTable(broker.accessSummary(me(), { roles: person.roles, groups: person.groups.map((g) => g.id) }))}
          ${sources.length > 1 ? html`<p class="muted">Added together from ${andList(sources)}.</p>` : ""}
          ${locked ? html`<p class="muted">${person.role === "owner" ? "The owner's access can't be changed." : "Only the owner can change an admin."}</p>` : ""}
        </section>
        <section class="card">
          <h2>Signing in</h2>
          ${
            devices.length
              ? html`<ul class="devices">${devices.map(([device, list]) => {
                  const latest = list.reduce((a, b) => (a.lastSeenAt > b.lastSeenAt ? a : b));
                  return html`<li>${device}${list.length > 1 ? ` (${list.length} sign-ins)` : ""} <span class="muted">last active ${shortDate(latest.lastSeenAt).replace("Today", "today")}</span></li>`;
                })}</ul>`
              : html`<p>Not signed in anywhere.</p>`
          }
          <p class="muted">${keys ? `They have ${countOf(keys, "passkey")}.` : "No passkey yet: they sign in with a link."} ${self ? html`<a href="/admin/account">Your account and passkeys</a>` : ""}</p>
          ${
            locked
              ? ""
              : html`<div class="row-actions">
                  ${self ? "" : button(c, `/admin/people/${id}/link`, "New sign-in link")}
                  ${person.sessions.length ? button(c, `/admin/people/${id}/signout`, "Sign out everywhere") : ""}</div>
                ${
                  self || !mailOn()
                    ? ""
                    : html`<form method="post" action="/admin/people/${id}/link" class="mail-link">${hidden(c)}<label>Or email them a new link <input name="email" type="email" required maxlength="254" autocomplete="off" placeholder="Their email address" value="${isMailAddress(person.name) ? person.name : ""}" /></label><button>Email it</button></form>`
                }
                ${self ? "" : html`<p class="muted">If they lost their passkey, make sure it's really them before you send a new link${mailOn() ? ", and that the address is theirs. It isn't kept" : ""}.</p>`}`
          }
        </section>
        ${
          locked
            ? ""
            : html`<section class="card">
              <h2>${fixed ? "Their data" : "Pause or remove"}</h2>
              <ul class="choices-list">
                ${
                  fixed
                    ? ""
                    : person.stopped === "paused"
                      ? html`<li><div><strong>Let them back in</strong><span class="muted">They get the same access as before and sign in again.</span></div>${button(c, `/admin/people/${id}/unpause`, "Let them back in")}</li>`
                      : html`<li><div><strong>Pause</strong><span class="muted">Signs them out now and keeps them out until you let them back in. Their roles and work stay.</span></div>${button(c, `/admin/people/${id}/pause`, "Pause", "", "Pause this person? They're signed out now and can't sign in until you let them back in. Their roles and work stay.")}</li>`
                }
                <li><div><strong>${self ? "Download your data" : "Download their data"}</strong><span class="muted">A file with everything this site keeps about ${self ? "you" : "them"}.</span></div>${button(c, `/admin/people/${id}/data`, "Download")}</li>
                ${fixed ? "" : html`<li><div><strong>Remove</strong><span class="muted">They can't sign in again. What they wrote stays.</span></div>${button(c, `/admin/people/${id}/remove`, "Remove", "danger", "Remove this person? They're signed out and can't sign in again. What they wrote stays.")}</li>`}
              </ul></section>`
        }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  }

  app.post("/admin/people/invite", async (c) => {
    const body = formData(c);
    try {
      const to = mailTo(body);
      const token = broker.createInvite(me(), {
        name: typeof body.name === "string" ? body.name : "",
        ...accessFrom(body),
      });
      const name = typeof body.name === "string" ? body.name.trim() : "them";
      const mailed = await mailLink(c, to, token, false);
      return page(
        c,
        "Invite ready",
        html`<p class="crumb"><a href="/admin/people">← People</a></p>
          <h1>${mailed && !mailed.problem ? "Invite sent" : "Invite ready"}</h1>
          ${freshLink(c, token, name, mailed)}
          <p class="muted">${name} appears under People once they open it.</p>
          <div class="row-actions"><a class="button" href="/admin/people/invite">Invite someone else</a><a class="button quiet" href="/admin/people">Done</a></div>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  // Downloads are POSTs, so another site can't start one with a link.
  const sendData = (c: Context, id: string) => {
    try {
      const data = broker.exportPerson(me(), id);
      return c.body(`${JSON.stringify(data, null, 2)}\n`, 200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="personal-data-${data.exportedAt.slice(0, 10)}.json"`,
        "Cache-Control": "no-store",
      });
    } catch (err) {
      return fail(c, err);
    }
  };
  app.post("/admin/account/data", (c) => sendData(c, me().id));
  app.post("/admin/people/:id/data", (c) => sendData(c, c.req.param("id")));

  app.get("/admin/people/:id/erase", (c) => {
    const id = c.req.param("id");
    try {
      const person = broker.formerPeople(me()).find((p) => p.id === id);
      if (!person) return c.notFound();
      const work = broker.personWork(me(), id);
      const state = (d: (typeof work.documents)[number]) =>
        d.trashed ? "In the trash" : d.live ? "Live" : "Draft";
      return page(
        c,
        "Erase a person",
        html`<p class="crumb"><a href="/admin/people">← People</a></p>
          <h1>Erase ${person.name}</h1>
          <form method="post" action="/admin/people/${id}/erase" class="card">
            ${hidden(c)}
            <p>Their name, passkeys, sign-ins and addresses are deleted. The activity log keeps what happened, under a name like “Former member 1”.</p>
            <fieldset class="checks">
              <legend>What happens to their work?</legend>
              <label class="check"><input type="radio" name="choice" value="asked" required /> They asked for it to be deleted, and it's theirs to remove</label>
              <label class="check"><input type="radio" name="choice" value="agreed" /> They're happy for it to stay</label>
              <label class="check"><input type="radio" name="choice" value="rights" /> It stays, because the site holds the rights to it</label>
            </fieldset>
            ${
              work.documents.length
                ? html`<fieldset class="checks erase-items">
                    <legend>Delete these</legend>
                    <p class="muted">Untick anything that isn't theirs to remove.</p>
                    ${work.documents.map((d) => html`<label class="check"><input type="checkbox" name="delete" value="${d.id}" checked /> <span>${d.title} <span class="muted">${label(d.type)}, ${state(d).toLowerCase()}</span></span></label>`)}
                  </fieldset>`
                : html`<p class="muted">They haven't written anything here.</p>`
            }
            ${work.images ? html`<p class="muted">They uploaded ${work.images} image${work.images === 1 ? "" : "s"}. With the first choice, the ones nothing else uses are deleted too.</p>` : ""}
            <p class="muted"><strong>Not covered:</strong> their name where someone typed it into a page, such as a byline or an author's page under Content, and backups made before today. Edit those pages yourself. Old automatic backups are removed over about five weeks; delete ones you made by hand. Restoring an older backup erases them again.</p>
            <label class="check"><input type="checkbox" name="confirm" value="yes" required /> I understand this can't be undone</label>
            <p><button class="danger">Erase for good</button></p>
          </form>`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/people/:id/erase", (c) => {
    const body = formData(c);
    const id = c.req.param("id");
    if (body.confirm !== "yes") return c.redirect(`/admin/people/${id}/erase`, 303);
    try {
      broker.erasePerson(me(), id, {
        choice: String(body.choice) as EraseChoice,
        deleteDocuments: [body.delete ?? []].flat().map(String),
      });
      return c.redirect("/admin/people?done=person-erased", 303);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/admin/people/:id/:action", async (c) => {
    const id = c.req.param("id");
    const body = formData(c);
    try {
      switch (c.req.param("action")) {
        case "role":
          broker.setAccess(me(), id, accessFrom(body));
          break;
        case "link": {
          const person = broker.people(me()).find((p) => p.id === id);
          const to = mailTo(body);
          const token = broker.createInvite(me(), { name: person?.name ?? "", principalId: id });
          return personPage(c, id, token, await mailLink(c, to, token, true));
        }
        case "signout":
          broker.signOutEverywhere(me(), id);
          if (id === me().id) deleteCookie(c, sessionCookie, { path: "/" });
          break;
        case "pause":
        case "unpause":
          broker.pausePerson(me(), id, c.req.param("action") === "pause");
          break;
        case "remove":
          broker.removePerson(me(), id);
          break;
        default:
          return c.notFound();
      }
      const action = c.req.param("action");
      if (action === "remove") return c.redirect("/admin/people?done=removed", 303);
      const done = { role: "role", pause: "paused", unpause: "unpaused", signout: "signedout" }[
        action
      ];
      return c.redirect(`/admin/people/${id}${done ? `?done=${done}` : ""}`, 303);
    } catch (err) {
      return fail(c, err);
    }
  });
}
