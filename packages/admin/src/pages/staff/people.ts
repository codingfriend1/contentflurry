import {
  ContentFlurryError,
  type EraseChoice,
  isOwner,
  typeName as label,
} from "@contentflurry/core";
import { isMailAddress } from "@contentflurry/mail";
import { fromZoned } from "@contentflurry/time-zones";
import { type Context, Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { html } from "hono/html";
import { clockZone, localDay, shortDate } from "../../dates.ts";
import type { AdminEnv } from "../../env.ts";
import { initials } from "../../html.ts";
import { sessionCookie } from "../../login-link.ts";
import { codeName, freeName, teamId } from "../../names.ts";
import { addressOf, andList, countOf, listOf } from "../../role-words.ts";
import { formData } from "../../session.ts";

const accessFrom = (body: Record<string, unknown>) => ({
  roles: listOf(body.role),
  teams: listOf(body.team),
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

/** People and teams: inviting, changing, pausing and removing them, and their data. */
export const peoplePages = new Hono<AdminEnv>();

peoplePages.post("/staff/preview", (c) => {
  const { broker, me, accessTable } = c.var;
  const body = formData(c);
  const summary = broker.access.summary(me, {
    roles: listOf(body.role),
    teams: listOf(body.team),
  });
  return c.html(html`<div data-access-preview>${accessTable(summary)}</div>`, 200, {
    "Cache-Control": "no-store",
  });
});

// Only the owner can give out the manager role, alone or through a team.
const givableRoles = (c: Context<AdminEnv>) => {
  const { broker, me } = c.var;
  return broker.roles
    .find(me)
    .filter((r) => r.id !== "owner" && (r.id !== "manager" || isOwner(me)));
};
const roleChecks = (c: Context<AdminEnv>, allRoles: readonly string[]) => {
  const { roleHelpOf } = c.var;
  return html`<fieldset class="checks described choices"><legend>Roles</legend>
    ${givableRoles(c).map(
      (r) =>
        html`<label class="check"><input type="checkbox" name="role" value="${r.id}" ${allRoles.includes(r.id) ? "checked" : ""} /> <span><strong>${r.name}</strong> <span class="muted">${roleHelpOf(r)}</span></span></label>`,
    )}
    <p class="muted">Someone with several roles can do everything any of them allows. <a href="/admin/roles">Compare the roles, or make your own</a></p>
  </fieldset>`;
};
const accessFields = (
  c: Context<AdminEnv>,
  now: { roles: readonly string[]; teams: readonly string[] },
) => {
  const { broker, me, roleName } = c.var;
  const teams = broker.teams.find(me).filter((g) => isOwner(me) || !g.roles.includes("manager"));
  return html`${roleChecks(c, now.roles)}
    ${
      teams.length
        ? html`<fieldset class="checks described choices"><legend>Teams</legend>
            ${teams.map((g) => html`<label class="check"><input type="checkbox" name="team" value="${g.id}" ${now.teams.includes(g.id) ? "checked" : ""} /> <span><strong>${g.name}</strong> <span class="muted">${g.description ? `${g.description}. ` : ""}${g.roles.length ? `Gives: ${g.roles.map(roleName).join(", ")}` : "Gives no roles"}</span></span></label>`)}
          </fieldset>`
        : ""
    }`;
};

peoplePages.get("/staff/:id/access", (c) => {
  const { broker, me, page, hidden, accessPreview } = c.var;
  const person = broker.staff.find(me).find((p) => p.id === c.req.param("id"));
  if (!person) return c.notFound();
  return page(c, {
    title: "Change access",
    heading: html`Change what ${person.name} can do`,
    back: [person.name, `/admin/staff/${person.id}`],
    body: html`<form method="post" action="/admin/staff/${person.id}/role" class="access-form with-preview" data-access-form><div class="card">
          ${hidden(c)}
          ${accessFields(c, { roles: person.roles, teams: person.teams.map((g) => g.id) })}
          ${endField(person.endsAt)}
</div>
${accessPreview(`What ${person.name} will be able to do`, { roles: person.roles, teams: person.teams.map((g) => g.id) })}
<div class="actions"><button class="primary">Save</button><a class="button quiet" href="/admin/staff/${person.id}">Cancel</a></div>
</form>`,
  });
});

peoplePages.get("/teams", (c) => {
  const { broker, me, roleName, page, hidden, accessPreview, button } = c.var;
  const teams = broker.teams.find(me);
  const editing = teams.find((g) => codeName(g) === c.req.query("edit"));
  const owner = isOwner(me);
  // A team of managers, like a manager, is only the owner's to change.
  const open = (g: (typeof teams)[number]) => owner || !g.roles.includes("manager");
  const inIt = new Set(editing?.members.map((m) => m.id));
  const people = broker.staff
    .find(me)
    .filter(
      (p) =>
        !p.allRoles.includes("owner") &&
        (owner || !p.allRoles.includes("manager") || p.id === me.id),
    );
  const shown = new Set(people.map((p) => p.id));
  const form = !editing || open(editing);
  const about = editing ? broker.roles.naming(me, editing) : [];
  const closes = about.length
    ? ` ${andList(about.map((r) => r.name))} ${about.length === 1 ? "loses its permission" : "lose their permissions"} for what this ${editing?.kind} made.`
    : "";
  const making = c.req.query("new") !== undefined;
  return page(c, {
    title: "Teams",
    ...(making || editing
      ? {
          heading: editing ? editing.name : "Make a team",
          back: ["Teams", "/admin/teams"],
          actions: editing
            ? html`<a class="button" href="${addressOf(`team:${editing.id}`)}">Check access</a>`
            : "",
        }
      : {
          lede: "Give people who do the same work the same roles. A role can also be about what one team or region made.",
          actions: html`<a class="button primary" href="/admin/teams?new">Make a team</a>`,
        }),
    body:
      making || editing
        ? html`${
            form
              ? html`<form method="post" action="/admin/teams/save" class="role-form access-form with-preview" id="team-form" data-access-form>
                <div class="card">
                  ${hidden(c)}
                  ${editing ? html`<input type="hidden" name="name" value="${codeName(editing)}" />` : ""}
                  ${[...inIt].filter((m) => !shown.has(m)).map((m) => html`<input type="hidden" name="member" value="${m}" />`)}
                  <div class="filters">
                    <label>Name <input name="label" required maxlength="60" value="${editing?.name ?? ""}" placeholder="News team" /></label>
                    <label>Kind <input name="kind" required maxlength="30" value="${editing?.kind ?? "team"}" list="team-kinds" /></label>
                    <datalist id="team-kinds">${[...new Set(["team", "region", ...teams.map((g) => g.kind)])].map((kind) => html`<option value="${kind}"></option>`)}</datalist>
                    <label class="grow">What it's for <input name="what" maxlength="200" value="${editing?.description ?? ""}" placeholder="Writes and checks the news" /></label>
                  </div>
                  <fieldset class="checks people-checks"><legend>Who's in it</legend>
                    ${people.length ? people.map((p) => html`<label class="check"><input type="checkbox" name="member" value="${p.id}" ${inIt.has(p.id) ? "checked" : ""} /> ${p.name}</label>`) : html`<p class="muted">Nobody to add yet. <a href="/admin/staff/invite">Invite someone</a></p>`}
                  </fieldset>
                  ${roleChecks(c, editing?.roles ?? [])}
                  <p class="muted">People keep their own roles too, and can be in several teams. A team without roles is fine:
                    it can stand for a region or a department that roles are about.</p>
</div>
${accessPreview("What everyone in it can do", { roles: editing?.roles ?? [] })}
<div class="actions"><button class="primary">${editing ? "Save changes" : "Make team"}</button><a class="button quiet" href="/admin/teams">Cancel</a></div>
</form>
                ${
                  editing
                    ? html`<section class="card">
                  <h2>Delete this team</h2>
                  <p class="muted">The people in it lose the roles it gives
                  them, and keep their own.${closes}</p>${button(c, `/admin/teams/delete?name=${encodeURIComponent(codeName(editing))}`, "Delete team", "danger", `Delete the team ${editing.name}? The people in it lose the roles it gives them.${closes}`)}</section>`
                    : ""
                }`
              : html`<section class="card"><p>Only the owner can change a team of managers.</p></section>`
          }`
        : html`${
            teams.length
              ? html`<section class="card"><ul class="rows">${teams.map(
                  (g) => html`<li><a href="/admin/teams?edit=${encodeURIComponent(codeName(g))}">
                    <span class="grow"><span><strong>${g.name}</strong> <span class="muted">${g.kind}</span> ${g.roles.map((r) => html`<span class="badge">${roleName(r)}</span> `)}</span>
                      <span class="muted">${g.members.length ? g.members.map((m) => m.name).join(", ") : "Nobody yet"}</span></span></a></li>`,
                )}</ul></section>`
              : html`<section class="card empty">
                <p><strong>No teams yet.</strong></p>
                <p class="muted">With only a few people, giving each one a role is simpler. Teams help once several people do the same work.</p>
                </section>`
          }`,
  });
});
peoplePages.post("/teams/save", async (c) => {
  const { broker, me } = c.var;
  const body = formData(c);
  const name = String(body.label ?? "");
  const said = {
    name,
    ...(body.kind ? { kind: String(body.kind) } : {}),
    description: String(body.what ?? ""),
    roles: listOf(body.role),
    members: listOf(body.member),
  };
  if (body.name) broker.teams.update(me, teamId(String(body.name)), said);
  else {
    const taken = new Set(broker.teams.find(me).map(codeName));
    broker.teams.create(me, { ...said, named: freeName(name, "team", (one) => taken.has(one)) });
  }
  return c.redirect("/admin/teams?done=updated");
});
peoplePages.post("/teams/delete", async (c) => {
  const { broker, me } = c.var;
  broker.teams.remove(me, teamId(c.req.query("name") ?? ""));
  return c.redirect("/admin/teams?done=removed");
});

peoplePages.get("/review", (c) => {
  const { broker, me, describeRole, page, hidden, now, options, who } = c.var;
  const { people, quietDays, last } = broker.staff.review(me);
  const soon = new Date(now() + 30 * 86_400_000).toISOString();
  const closed = people.filter((p) => p.stopped);
  const open = people.filter((p) => !p.stopped);
  const look = open.filter((p) => p.quiet || (p.endsAt && p.endsAt < soon) || !p.allRoles.length);
  const rest = open.filter((p) => !look.includes(p));
  const claude = broker.principal({
    id: options.agentId,
    kind: "agent",
    name: "Claude (desktop app)",
  });
  const line = (p: (typeof people)[number]) => html`<li>
      <div><strong><a href="/admin/staff/${p.id}">${p.name}</a></strong>${p.id === me.id ? " (you)" : ""} ${badgesOf(c, p)}
        <div class="muted">${p.lastActiveAt ? `Last active ${shortDate(p.lastActiveAt).replace("Today", "today")}` : `No sign of them in the last ${broker.keepActivityDays} days`}${p.quiet ? ". Do they still need this?" : ""}</div>
          </div>
      ${
        p.id === me.id ||
        p.allRoles.includes("owner") ||
        (p.allRoles.includes("manager") && !isOwner(me))
          ? ""
          : html`<div class="row-actions"><a class="button" href="/admin/staff/${p.id}/access">Change access</a></div>`
      }
    </li>`;
  const list = (title: string, help: string, who: typeof people) =>
    who.length
      ? html`<section class="card"><h2>${title}</h2><p class="muted">${help}</p><ul class="list people">${who.map(line)}</ul></section>`
      : "";
  return page(c, {
    title: "Access review",
    heading: "Who still needs access?",
    lede: "Go through this every few months. People change jobs, and an account nobody uses is one nobody notices being misused.",
    body: html`<p>${last ? html`Last reviewed <strong>${shortDate(last.at)}</strong> by ${who(last.by)}.` : `Not reviewed in the last ${broker.keepActivityDays} days.`}</p>
        ${list("Worth a look", `Not active for ${quietDays} days, ending within 30 days, or without a role.`, look)}
        ${list("Everyone else with access", "Is each role still the right one?", rest)}
        ${list("Can't get in now", "Paused, or past their last day. Remove anyone who isn't coming back on the Staff page.", closed)}
        <section class="card"><h2>Claude</h2>
          <p>${claude.paused ? "Paused." : describeRole(claude.permissions ?? [])} <a href="/admin/claude">Change what Claude can do</a></p></section>
        <form method="post" action="/admin/review">${hidden(c)}<button class="primary">I've checked everyone</button>
          <p class="muted">This notes today's date in the activity log.</p></form>`,
  });
});
peoplePages.post("/review", (c) => {
  const { broker, me } = c.var;
  broker.staff.reviewed(me);
  return c.redirect("/admin/review", 303);
});
const mailTo = (c: Context<AdminEnv>, body: Record<string, unknown>) => {
  const { mailOn } = c.var;
  const to = typeof body.email === "string" && mailOn() ? body.email.trim() : "";
  if (to && !isMailAddress(to)) throw new ContentFlurryError("CF-MAIL003", {});
  return to;
};
const mailLink = async (c: Context<AdminEnv>, to: string, token: string, existing: boolean) => {
  const { me, options, siteName, originOf } = c.var;
  if (!to || !options.sendMail) return undefined;
  const site = siteName(c);
  const problem = await options.sendMail({
    to,
    subject: existing ? `Sign in to ${site}` : `You're invited to work on ${site}`,
    paragraphs: [
      existing
        ? `${me.name} made you a new link to sign in to ${site}. Once you're in, add a passkey so you won't need a link next time.`
        : `${me.name} invited you to work on ${site}. The link shows what you'll be able to do before you join.`,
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
const freshLink = (c: Context<AdminEnv>, token: string, name: string, mailed?: Mailed) => {
  const { originOf } = c.var;
  return mailed && mailed.problem === null
    ? html`<section class="card fresh-link" role="status"><h2>We emailed the link to ${mailed.to}</h2>
    <p>If it doesn't arrive in a few minutes, ask them to look in their spam folder, or send it yourself:</p>
    <p class="copy-row"><input readonly class="mono" value="${originOf(c)}/admin/invite/${token}" aria-label="Copy this link to send it yourself" /><button type="button" data-copy hidden>Copy link</button></p>
    <p class="muted">The link isn't shown again. It works once, within 7 days. We didn't keep the address.</p></section>`
    : html`<section class="card fresh-link">${mailed ? html`<p class="warning" role="alert"><strong>The email didn't go out.</strong> ${mailed.problem}. The link below still works.</p>` : ""}<h2>Send this link to ${name}</h2>
    <p class="copy-row"><input readonly class="mono" value="${originOf(c)}/admin/invite/${token}" aria-label="Copy this link and send it" /><button type="button" class="primary" data-copy hidden>Copy link</button></p>
    <p class="muted">Copy this link now: it isn't shown again. It works once, within 7 days. Send it by a private message, not in public.</p></section>`;
};
const badgesOf = (
  c: Context<AdminEnv>,
  p: ReturnType<AdminEnv["Variables"]["broker"]["staff"]["find"]>[number],
) => {
  const { roleName } = c.var;
  return html`${p.roles.map((r) => html`<span class="badge">${roleName(r)}</span> `)}${p.teams.map((g) => html`<span class="badge">In ${g.name}</span> `)}${p.allRoles.length ? "" : html`<span class="badge low">No role</span> `}${accessState(p)}`;
};
const lastSeen = (c: Context<AdminEnv>, at: string | null) => {
  const { broker } = c.var;
  return at
    ? `Active ${shortDate(at).replace("Today", "today")}`
    : `Not seen in the last ${broker.keepActivityDays} days`;
};

peoplePages.get("/staff", (c) => {
  const { broker, me, page, button, options, roleName } = c.var;
  // Claude is on the staff too, with roles like a person, and a page of its own.
  const helper = broker.principal({ id: options.agentId, kind: "agent", name: "Claude" });
  const claudeRow = html`<li><a href="/admin/claude"><span class="avatar" aria-hidden="true">AI</span>
      <span class="grow"><strong>Claude</strong><span>${helper.paused ? html`<span class="badge low">Paused</span>` : ""}${(helper.roles ?? []).map((r) => html`<span class="badge">${roleName(r)}</span>`)}</span></span>
      <span class="muted seen">AI helper</span></a></li>`;
  const all = broker.staff.review(me).people;
  const former = broker.staff.former(me);
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  const people = all.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
  const quiet = all.filter((p) => p.quiet && !p.stopped).length;
  const rows = (list: typeof all) =>
    html`<ul class="rows people-rows">${list.map(
      (
        p,
      ) => html`<li><a href="/admin/staff/${p.id}"><span class="avatar" aria-hidden="true">${initials(p.name)}</span>
          <span class="grow"><strong>${p.name}${p.id === me.id ? " (you)" : ""}</strong><span>${badgesOf(c, p)}</span></span>
          <span class="muted seen">${lastSeen(c, p.lastActiveAt)}</span></a></li>`,
    )}</ul>`;
  const open = people.filter((p) => !p.stopped);
  const closed = people.filter((p) => p.stopped);
  return page(c, {
    title: "Staff",
    lede: "Choose someone to see or change what they can do.",
    actions: html`<a class="button primary" href="/admin/staff/invite">Invite someone</a>`,
    body: html`${quiet ? html`<p class="notice">${quiet === 1 ? "1 person hasn't" : `${quiet} people haven't`} been active for a while. <a href="/admin/review">Check who still needs access</a></p>` : ""}
        ${
          all.length > 8
            ? html`<form method="get" action="/admin/staff" class="toolbar" data-instant><label class="search"><svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" name="q" value="${q}" placeholder="Find someone" aria-label="Find someone" /></label><button data-autosubmit-button>Search</button></form>`
            : ""
        }
        <div data-results>
          ${open.length ? html`<section class="card">${rows(open)}</section>` : html`<p class="muted">Nobody here matches “${q}”.</p>`}
          ${q ? "" : html`<section class="card"><ul class="rows people-rows">${claudeRow}</ul></section>`}
          ${closed.length ? html`<section class="card"><h2>Can't get in now</h2>${rows(closed)}</section>` : ""}
        </div>
        ${
          former.length
            ? html`<details class="card removed">
              <summary><strong>Removed</strong> <span class="muted">${countOf(former.length, "person", "people")}</span></summary>
              <p class="muted">They can't sign in, but their name is still on their work and in the activity log until you erase it.</p>
              <ul class="list people">${former.map(
                (
                  p,
                ) => html`<li><div><strong>${p.name}</strong><div class="muted">Removed ${shortDate(p.removedAt).replace("Today", "today")}</div></div>
                  <div class="row-actions">${button(c, `/admin/staff/${p.id}/data`, "Download their data")}
                    <a class="button" href="/admin/staff/${p.id}/erase">Erase their data</a></div></li>`,
              )}</ul>
            </details>`
            : ""
        }`,
  });
});

peoplePages.get("/staff/invite", (c) => {
  const { page, hidden, accessPreview, mailOn } = c.var;
  const start = { roles: ["editor"], teams: [] };
  return page(c, {
    title: "Invite someone",
    back: ["Staff", "/admin/staff"],
    lede: mailOn()
      ? "We can email them a link, or you can send it yourself."
      : "You get a link to send them. Nothing is emailed.",
    body: html`<form method="post" action="/admin/staff/invite" class="access-form with-preview" data-access-form><div class="card">
          ${hidden(c)}
          <label>Who is it for? <input name="name" required maxlength="100" placeholder="A username, name or email" /></label>
          ${
            mailOn()
              ? html`<label class="spaced">Email the link to <input name="email" type="email" maxlength="254" autocomplete="off" placeholder="Leave empty to send it yourself" aria-describedby="invite-email" /></label>
                <p class="muted" id="invite-email">Used for this one message and not kept.</p>`
              : ""
          }
          ${accessFields(c, start)}
          ${endField(null)}
</div>
${accessPreview("What they'll be able to do", start)}
<div class="actions"><button class="primary">${mailOn() ? "Invite" : "Make invite link"}</button><a class="button quiet" href="/admin/staff">Cancel</a></div>
</form>`,
  });
});

peoplePages.get("/staff/:id", (c) => personPage(c, c.req.param("id")));
// Everything about one person: what they can do, how they sign in, and stopping them.
function personPage(c: Context<AdminEnv>, id: string, fresh?: string, mailed?: Mailed) {
  const { accessTable, broker, button, hidden, mailOn, me, page, roleName } = c.var;
  const person = broker.staff.review(me).people.find((p) => p.id === id);
  if (!person) return c.notFound();
  const self = id === me.id;
  const owner = isOwner(me);
  const locked =
    !self && (person.allRoles.includes("owner") || (person.allRoles.includes("manager") && !owner));
  const fixed = self || locked || person.allRoles.includes("owner");
  const keys = broker.passkeys.find(me, id).length;
  const teamRoles = broker.teams.find(me).filter((g) => person.teams.some((x) => x.id === g.id));
  // Where their access comes from, once there's more than one place.
  const sources = [
    ...person.roles.map((r) => roleName(r)),
    ...teamRoles.map((g) => `the team ${g.name}, which gives ${andList(g.roles.map(roleName))}`),
  ];
  const devices = [...Map.groupBy(person.sessions, (s) => s.device || "A browser")];
  return page(c, {
    title: person.name,
    heading: `${person.name}${self ? " (you)" : ""}`,
    back: ["Staff", "/admin/staff"],
    avatar: initials(person.name),
    lede: html`${badgesOf(c, person)} ${lastSeen(c, person.lastActiveAt)}`,
    body: html`${fresh ? freshLink(c, fresh, person.name, mailed) : ""}
      ${
        person.stopped
          ? html`<p class="warning" role="status"><strong>${person.stopped === "paused" ? "Paused." : "Their access has ended."}</strong> They can't sign in. ${person.stopped === "paused" ? "Let them back in below, and they get this access again." : "Choose a later last day to let them back in."}</p>`
          : ""
      }
      <section class="card">
        <div class="card-head"><h2>What they can do</h2>
          <div class="row-actions">${self ? "" : html`<a class="button" href="${addressOf(`person:${id}`)}">Check one item</a>`}
            ${fixed ? "" : html`<a class="button primary" href="/admin/staff/${id}/access">Change access</a>`}</div></div>
        ${accessTable(broker.access.summary(me, { roles: person.roles, teams: person.teams.map((g) => g.id) }))}
        ${sources.length > 1 ? html`<p class="muted">Added together from ${andList(sources)}.</p>` : ""}
        ${locked ? html`<p class="muted">${person.allRoles.includes("owner") ? "The owner's access can't be changed." : "Only the owner can change a manager."}</p>` : ""}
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
                ${self ? "" : button(c, `/admin/staff/${id}/link`, "New sign-in link")}
                ${person.sessions.length ? button(c, `/admin/staff/${id}/signout`, "Sign out everywhere") : ""}</div>
              ${
                self || !mailOn()
                  ? ""
                  : html`<form method="post" action="/admin/staff/${id}/link" class="mail-link">${hidden(c)}<label>Or email them a new link <input name="email" type="email" required maxlength="254" autocomplete="off" placeholder="Their email address" value="${isMailAddress(person.name) ? person.name : ""}" /></label><button>Email it</button></form>`
              }
              ${
                self
                  ? ""
                  : html`<p class="muted">If they lost their passkey, make sure it's really them
                before you send a new link${mailOn() ? ", and that the address is theirs. It isn't kept" : ""}.</p>`
              }`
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
                    ? html`<li>
                      <div><strong>Let them back in</strong><span class="muted">They get the same access as
                      before and sign in again.</span></div>${button(c, `/admin/staff/${id}/unpause`, "Let them back in")}</li>`
                    : html`<li>
                      <div><strong>Pause</strong><span class="muted">Signs them out now and keeps them out until you let them back in.
                      Their roles and work stay.</span></div>${button(c, `/admin/staff/${id}/pause`, "Pause", "", "Pause this person? They're signed out now and can't sign in until you let them back in. Their roles and work stay.")}</li>`
              }
              <li>
                <div><strong>${self ? "Download your data" : "Download their data"}</strong><span class="muted">A file with everything
                this site keeps about ${self ? "you" : "them"}.</span></div>${button(c, `/admin/staff/${id}/data`, "Download")}</li>
              ${
                fixed
                  ? ""
                  : html`<li>
                <div><strong>Remove</strong><span class="muted">They can't sign in again.
                What they wrote stays.</span></div>${button(c, `/admin/staff/${id}/remove`, "Remove", "danger", "Remove this person? They're signed out and can't sign in again. What they wrote stays.")}</li>`
              }
            </ul></section>`
      }`,
  });
}

peoplePages.post("/staff/invite", async (c) => {
  const { broker, me, page } = c.var;
  const body = formData(c);
  const to = mailTo(c, body);
  const token = broker.invites.create(me, {
    name: typeof body.name === "string" ? body.name : "",
    ...accessFrom(body),
  });
  const name = typeof body.name === "string" ? body.name.trim() : "them";
  const mailed = await mailLink(c, to, token, false);
  return page(c, {
    title: "Invite ready",
    heading: mailed && !mailed.problem ? "Invite sent" : "Invite ready",
    back: ["Staff", "/admin/staff"],
    body: html`${freshLink(c, token, name, mailed)}
        <p class="muted">${name} appears under Staff once they open it.</p>
        <div class="row-actions"><a class="button" href="/admin/staff/invite">Invite someone else</a><a class="button quiet" href="/admin/staff">Done</a></div>`,
  });
});

// Downloads are POSTs, so another site can't start one with a link.
const sendData = (c: Context<AdminEnv>, id: string) => {
  const { broker, me } = c.var;
  const data = broker.staff.export(me, id);
  return c.body(`${JSON.stringify(data, null, 2)}\n`, 200, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Disposition": `attachment; filename="personal-data-${data.exportedAt.slice(0, 10)}.json"`,
    "Cache-Control": "no-store",
  });
};
peoplePages.post("/account/data", (c) => {
  const { me } = c.var;
  return sendData(c, me.id);
});
peoplePages.post("/staff/:id/data", (c) => sendData(c, c.req.param("id")));

peoplePages.get("/staff/:id/erase", (c) => {
  const { broker, me, page, hidden } = c.var;
  const id = c.req.param("id");
  const person = broker.staff.former(me).find((p) => p.id === id);
  if (!person) return c.notFound();
  const work = broker.staff.work(me, id);
  const state = (d: (typeof work.documents)[number]) =>
    d.trashed ? "In the trash" : d.live ? "Live" : "Draft";
  return page(c, {
    title: "Erase a person",
    heading: html`Erase ${person.name}`,
    back: ["Staff", "/admin/staff"],
    body: html`<form method="post" action="/admin/staff/${id}/erase" class="card">
          ${hidden(c)}
          <p>Their name, passkeys, sign-ins and addresses are deleted. The activity log keeps what happened, under a name like “Former member 1”.</p>
          <fieldset class="checks">
            <legend>What happens to their work?</legend>
            <label class="check"><input type="radio" name="choice" value="asked" required /> They asked for it to be deleted,
              and it's theirs to remove</label>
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
          <p class="muted"><strong>Not covered:</strong> their name where someone typed it into a page, such as a byline, and
            backups made before today. Edit those pages yourself. Old automatic backups are removed over about five weeks; delete ones you made by hand.
            Restoring an older backup erases them again.</p>
          <label class="check"><input type="checkbox" name="confirm" value="yes" required /> I understand this can't be undone</label>
          <p><button class="danger">Erase for good</button></p>
        </form>`,
  });
});

peoplePages.post("/staff/:id/erase", (c) => {
  const { broker, me } = c.var;
  const body = formData(c);
  const id = c.req.param("id");
  if (body.confirm !== "yes") return c.redirect(`/admin/staff/${id}/erase`, 303);
  broker.staff.erase(me, id, {
    choice: String(body.choice) as EraseChoice,
    deleteDocuments: [body.delete ?? []].flat().map(String),
  });
  return c.redirect("/admin/staff?done=person-erased", 303);
});

peoplePages.post("/staff/:id/:action", async (c) => {
  const { broker, me } = c.var;
  const id = c.req.param("id");
  const body = formData(c);
  switch (c.req.param("action")) {
    case "role":
      broker.staff.update(me, id, accessFrom(body));
      break;
    case "link": {
      const person = broker.staff.find(me).find((p) => p.id === id);
      const to = mailTo(c, body);
      const token = broker.invites.create(me, { name: person?.name ?? "", principalId: id });
      return personPage(c, id, token, await mailLink(c, to, token, true));
    }
    case "signout":
      broker.sessions.endAll(me, id);
      if (id === me.id) deleteCookie(c, sessionCookie, { path: "/" });
      break;
    case "pause":
      broker.staff.pause(me, id);
      break;
    case "unpause":
      broker.staff.resume(me, id);
      break;
    case "remove":
      broker.staff.remove(me, id);
      break;
    default:
      return c.notFound();
  }
  const action = c.req.param("action");
  if (action === "remove") return c.redirect("/admin/staff?done=removed", 303);
  const done = { role: "role", pause: "paused", unpause: "unpaused", signout: "signedout" }[action];
  return c.redirect(`/admin/staff/${id}${done ? `?done=${done}` : ""}`, 303);
});
