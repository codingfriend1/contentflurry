import {
  type ContentFlurryError,
  codeMinutes,
  existing,
  helpWaitChoices,
  isContentFlurryError,
  type Member,
  type MemberSettings,
  removedCommentDays,
  unjoinedDays,
} from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { localTime, shortDate } from "../dates.ts";
import { loadMore } from "../frame.ts";
import type { Html } from "../html.ts";
import { formData, shownOf } from "../session.ts";
import type { Admin } from "../tools.ts";

/** "Today 4:45 PM" starts a line; in the middle of one it's "today". */
const inline = (text: string) => text.replace("Today", "today");
const onDay = (text: string) => (text.startsWith("Today") ? inline(text) : `on ${text}`);
/** The end of the day someone picked, or null. */
export const endOf = (day: unknown) => (typeof day === "string" && day ? `${day}T23:59:59Z` : null);
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const filters = [
  ["", "Everyone"],
  ["help", "Need help"],
  ["banned", "Banned"],
] as const;

/**
 * Members (D-087): who has an account on the public site, how they join, and getting someone
 * back in who lost their passkey. Every change here is checked again by the broker, and the member is
 * told about it by email.
 */
export function memberRoutes(app: Hono, admin: Admin): void {
  const { broker, people, me, now, page, hidden, button, fail, originOf } = admin;
  const members = broker.members;
  const runsSite = () => broker.may(me(), "write", "settings");
  const back = ["Members", "/admin/members"] as const;

  /** A form that can be wrong: say why above it, with what was typed still there. */
  const problem = (err: unknown): Html => {
    if (!isContentFlurryError(err, "CF-MEM009")) throw err;
    const said = (err as ContentFlurryError).message.replace(/^That can't be done: /, "");
    return html`<p class="warning" role="alert">${said[0]?.toUpperCase()}${said.slice(1)}</p>`;
  };

  // ---------- how members work ----------

  const settingsForm = (c: Context, s: MemberSettings | null, error?: Html) => html`${error ?? ""}
    <form method="post" action="/admin/members/settings" class="hook-form">${hidden(c)}
      <section class="card"><h2>Who can join</h2>
        <fieldset class="checks described"><legend class="visually-hidden">Who can join</legend>
          <label class="check"><input type="radio" name="join" value="anyone" ${s?.join === "anyone" ? "checked" : ""} required /> <span><strong>Anyone with an email address</strong> <span class="muted">They sign in, and that makes their account.</span></span></label>
          <label class="check"><input type="radio" name="join" value="added" ${!s || s.join === "added" ? "checked" : ""} /> <span><strong>Only people you add</strong> <span class="muted">You type in their address and they get an email. Anyone else is told, by email, to ask you.</span></span></label>
        </fieldset></section>
      <section class="card"><h2>When someone loses their passkey</h2>
        <p class="muted">Members can turn off signing in by email, so only a passkey lets them in. If they lose it, they ask you for help.
          The wait gives the real owner time to notice and stop a request that isn't theirs.</p>
        <label>Wait before you can let them back in <select name="wait">${helpWaitChoices.map((n) => html`<option value="${n}" ${n === (s?.waitDays ?? 3) ? "selected" : ""}>${days(n)}</option>`)}</select></label>
        <label>Where their replies go <input name="help" type="email" maxlength="254" autocomplete="off" placeholder="The address your site sends from" value="${s?.helpAddress ?? ""}" /></label>
        <p class="muted">Members can answer any email they get, such as to say they lost their passkey. Use a mailbox someone reads.</p></section>
      <div class="actions"><button class="primary">${s ? "Save" : "Turn on members"}</button>${s ? html`<a class="button quiet" href="/admin/members">Cancel</a>` : ""}</div>
        </form>`;

  const settingsPage = (c: Context, s: MemberSettings | null, error?: Html) => {
    const on = Boolean(members.settings());
    return page(c, {
      title: on ? "How members work" : "Members",
      ...(on
        ? { back }
        : { lede: "Give visitors an account on your site, so you can keep some pages for them." }),
      status: error ? 422 : 200,
      body: html`${
        on
          ? ""
          : html`<section class="card"><h2>How it works</h2>
              <p>Members sign in with an email that has a code and a link, or with a passkey. There are no passwords.
                Your site keeps their email address, and any comments they write, and nothing else about them.</p>
              <p>They look after their own account: they can change their address, add passkeys, download their data and delete it all.
                They can never open this admin.</p>
                </section>`
      }
        ${
          broker.mail.get(me())
            ? settingsForm(c, s, error)
            : html`<section class="card"><h2>Set up email first</h2><p>Members can sign in by email, so your site needs a mail account to send from.</p>
              <div class="actions"><a class="button primary" href="/admin/email">Set up email</a></div></section>`
        }
        ${
          on
            ? html`<section class="card">
              <h2>Turn members off</h2>
              <p class="muted">Everyone is signed out, nobody can sign in, and pages for members can't be opened.
              Accounts are kept, so you can turn it on again.</p>
              ${button(c, "/admin/members/off", "Turn members off", "danger", "Turn members off? Everyone is signed out and can't sign in until you turn it on again. Their accounts are kept.")}</section>`
            : ""
        }`,
    });
  };

  app.get("/admin/members/settings", (c) => {
    if (!runsSite()) return c.redirect("/admin/members", 303);
    return settingsPage(c, members.settings());
  });
  app.post("/admin/members/settings", (c) => {
    const body = formData(c);
    const s: MemberSettings = {
      join: body.join === "anyone" ? "anyone" : "added",
      helpAddress: String(body.help ?? ""),
      waitDays: Number(body.wait),
    };
    try {
      members.saveSettings(me(), s);
      return c.redirect("/admin/members?done=updated", 303);
    } catch (err) {
      try {
        return settingsPage(c, s, problem(err));
      } catch (other) {
        return fail(c, other);
      }
    }
  });
  app.post("/admin/members/off", (c) => {
    members.turnOff(me());
    return c.redirect("/admin/members", 303);
  });

  // ---------- everyone ----------

  const badges = (m: Member) =>
    html`${m.bannedAt ? html`<span class="badge low">Banned</span> ` : ""}${
      m.help
        ? html`<span class="badge waiting">${Date.parse(m.help.readyAt) <= now() ? "Help them now" : "Waiting for help"}</span> `
        : ""
    }${m.joinedAt ? "" : html`<span class="badge">Not signed in yet</span> `}`;
  const seen = (m: Member) =>
    m.lastSeenAt
      ? `Here ${inline(shortDate(m.lastSeenAt))}`
      : m.joinedAt
        ? "Not signed in now"
        : `Added ${inline(shortDate(m.addedAt))}`;

  app.get("/admin/members", (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 254);
    const show = filters.find(([v]) => v === c.req.query("show"))?.[0] ?? "";
    const step = 50;
    const shown = shownOf(c, step, 500);
    const { members: rows, total } = members.list(me(), { q, show: show || "all", limit: shown });
    const settings = members.settings();
    const counts = Object.fromEntries(
      filters.map(([v]) => [v, members.list(me(), { q, show: v || "all", limit: 1 }).total]),
    );
    if (!settings && !counts[""] && !q) {
      if (runsSite()) return settingsPage(c, null);
      return page(c, {
        title: "Members",
        body: html`<section class="card empty">
          <p><strong>Members are off.</strong></p>
          <p class="muted">The site's owner or a manager can turn them on here.</p>
          </section>`,
      });
    }
    const link = (changes: Record<string, string | number>) => {
      const all = { q, show, shown, ...changes };
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(all))
        if (v && !(k === "shown" && v === step)) params.set(k, String(v));
      return `/admin/members${params.size ? `?${params}` : ""}`;
    };
    return page(c, {
      title: "Members",
      lede: "People with an account on your public site. They can't open this admin.",
      actions: html`<div class="row-actions">${runsSite() ? html`<a class="button" href="/admin/members/settings">Settings</a>` : ""} ${settings ? html`<a class="button primary" href="/admin/members/add">Add a member</a>` : ""}</div>`,
      body: html`${
        settings
          ? ""
          : html`<p class="warning" role="status"><strong>Members are off.</strong> Nobody can sign in.
        Their accounts are kept until you delete them or turn members on again.</p>`
      }
          ${
            counts[""] || q
              ? html`<form method="get" action="/admin/members" class="toolbar" role="search" data-instant aria-label="Find members">
                <label class="search"><svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" name="q" value="${q}" maxlength="254" placeholder="Find an email address" aria-label="Find an email address" /></label>
                <input type="hidden" name="show" value="${show}" /><button data-autosubmit-button>Search</button></form>`
              : ""
          }
          <div data-results>
            ${
              counts.help || counts.banned || show
                ? html`<nav class="chips" aria-label="Show">${filters
                    .filter(([v]) => !v || counts[v] || v === show)
                    .map(
                      ([v, l]) =>
                        html`<a data-swap href="${link({ show: v, shown: step })}" ${v === show ? html`aria-current="true"` : ""}>${l} <b>${counts[v]}</b></a>`,
                    )}</nav>`
                : ""
            }
            ${
              rows.length
                ? html`<section class="card"><ul class="rows people-rows member-rows">${rows.map(
                    (
                      m,
                      i,
                    ) => html`<li id="n${i + 1}"><a href="/admin/members/${m.id}"><span class="avatar" aria-hidden="true">${m.email[0]?.toUpperCase()}</span>
                      <span class="grow"><strong>${m.email}</strong><span>${badges(m)}</span></span>
                      <span class="muted seen">${seen(m)}</span></a></li>`,
                  )}</ul></section>
                  <p class="muted" role="status">${total === 1 ? "1 member" : `${total} members`}${rows.length < total ? `, showing ${rows.length}` : ""}</p>`
                : html`<section class="card empty"><p><strong>${q || show ? "Nobody matches." : "No members yet."}</strong></p><p class="muted">${
                    q || show
                      ? "Try another address, or show everyone."
                      : settings?.join === "anyone"
                        ? html`They join by signing in at <a href="/account/sign-in">${originOf(c)}/account/sign-in</a>. Put that link in a menu.`
                        : "Add someone, and they get an email telling them how to sign in."
                  }</p></section>`
            }
            ${
              shown < 500
                ? loadMore(
                    `${link({ shown: shown + step })}#n${rows.length + 1}`,
                    step,
                    total - rows.length,
                  )
                : rows.length < total
                  ? html`<p class="muted">Search for an address to find the rest.</p>`
                  : ""
            }
          </div>`,
    });
  });

  // ---------- adding someone ----------

  const addPage = (c: Context, email = "", error?: Html) =>
    page(c, {
      title: "Add a member",
      back,
      lede: "We email them that they can sign in. Only add people who know about it.",
      status: error ? 422 : 200,
      body: html`${error ?? ""}
        <form method="post" action="/admin/members/add" class="hook-form"><div class="card">${hidden(c)}
          <label>Their email address <input name="email" type="email" required maxlength="254" autocomplete="off" value="${email}" /></label>
          <p class="muted">If they never sign in, their address is deleted after ${unjoinedDays} days.</p></div>
          <div class="actions"><button class="primary">Add them</button><a class="button quiet" href="/admin/members">Cancel</a></div></form>`,
    });
  app.get("/admin/members/add", (c) => {
    members.list(me(), { limit: 1 }); // Refuses anyone who can't manage members.
    return members.settings() ? addPage(c) : c.redirect("/admin/members", 303);
  });
  app.post("/admin/members/add", async (c) => {
    const email = String(formData(c).email ?? "").slice(0, 254);
    try {
      const { id } = await people.members.create({ email });
      return c.redirect(`/admin/members/${id}?done=memberadded`, 303);
    } catch (err) {
      try {
        return addPage(c, email, problem(err));
      } catch (other) {
        return fail(c, other);
      }
    }
  });

  // ---------- one member ----------

  const helpCard = (c: Context, m: Member) => {
    if (!m.help) return "";
    const ready = Date.parse(m.help.readyAt) <= now();
    return html`<section class="card"><h2>${ready ? "They need your help to sign in" : "Waiting to be let back in"}</h2>
      <p>${m.help.byMember ? "Someone with access to this mailbox" : "You or another manager"} said ${onDay(shortDate(m.help.askedAt))} that the passkey is lost. Signing in by email is off for this member, so nothing else lets them in.</p>
      ${
        ready
          ? html`<p><strong>Are you sure it's really them?</strong> Whoever reads their email could have asked.
            Write to them and ask something only they would know. If you aren't sure, refuse.</p>
            <p class="muted">Letting them in turns signing in by email back on and signs them out everywhere.
              If you know the old device was stolen, remove its passkey below too.</p>`
          : html`<p>You can decide from <strong>${localTime(m.help.readyAt)}</strong>. We've emailed them.
            If they sign in with their passkey before then, this ends by itself.</p>
            <p class="muted">Use the time to write to them and check that it's really them.</p>`
      }
      <div class="row-actions">${ready ? button(c, `/admin/members/${m.id}/accept`, "Let them sign in by email", "primary", "Let them sign in by email again? Anyone who can read this person's email will be able to sign in as them.") : ""}
        ${button(c, `/admin/members/${m.id}/refuse`, "Refuse", "", "Refuse this request? Signing in by email stays off, and we email them to say so.")}</div>
          </section>`;
  };

  const until = (end: string | null) =>
    end ? `Until ${inline(shortDate(end))}` : "Until someone takes them out";
  /** Who put them in a group, when it wasn't someone in the admin. */
  const from = (by: string) => (by.startsWith("plugin:") ? `, by the plugin ${by.slice(7)}` : "");

  const groupsCard = (c: Context, m: { id: string; email: string }): Html | "" => {
    const all = broker.groups.find();
    const isIn = broker.groups.of(m.email);
    if (!all.length && !isIn.length) return "";
    const labelOf = (name: string) => all.find((g) => g.name === name)?.label ?? name;
    const at = `/admin/members/${m.id}`;
    const left = all.filter((g) => !isIn.some((i) => i.group === g.name));
    return html`<section class="card"><h2>Groups</h2>
      ${
        isIn.length
          ? html`<ul class="choices-list">${isIn.map(
              (
                g,
              ) => html`<li><div><strong>${labelOf(g.group)}</strong><span class="muted">${until(g.until)}${from(g.by)}</span></div>
                <form method="post" action="${at}/leave" class="inline">${hidden(c)}<input type="hidden" name="group" value="${g.group}" /><button class="danger" data-confirm="Take them out of ${labelOf(g.group)}? Pages kept for it close for them at once.${g.by.startsWith("plugin:") ? " The plugin can put them in it again, such as at their next payment." : ""}">Take out</button></form>
                  </li>`,
            )}</ul>`
          : html`<p class="muted">They aren't in a group.</p>`
      }
      ${
        left.length
          ? html`<form method="post" action="${at}/join" class="join-form">${hidden(c)}
              <div class="filters"><label class="grow">Put them in <select name="group">${left.map((g) => html`<option value="${g.name}">${g.label}</option>`)}</select></label>
                <label>Until, if it ends <input type="date" name="until" /></label>
                <button type="submit">Put in group</button></div></form>`
          : ""
      }</section>`;
  };

  const memberAt = (id: string) => existing(members.get(me(), id), "member", id);

  app.get("/admin/members/:id", (c) => {
    const m = memberAt(c.req.param("id"));
    const at = `/admin/members/${m.id}`;
    const said = broker.comments.countBy(me(), m.id);
    const choice = (title: string, text: string, control: Html) =>
      html`<li><div><strong>${title}</strong><span class="muted">${text}</span></div>${control}</li>`;
    return page(c, {
      title: m.email,
      back,
      avatar: m.email[0]?.toUpperCase() ?? "",
      lede: html`${badges(m)} ${m.joinedAt ? `Joined ${inline(shortDate(m.joinedAt))}. ${seen(m)}` : seen(m)}`,
      body: html`${helpCard(c, m)}
          <section class="card"><h2>Signing in</h2>
            <p>${m.byEmail ? "By email" : "Signing in by email is off"}${m.keys.length ? (m.byEmail ? ", or with a passkey." : ". They use a passkey.") : m.byEmail ? "." : ", and they have no passkey, so they can't sign in."}</p>
            ${
              m.keys.length
                ? html`<ul class="choices-list">${m.keys.map((k) =>
                    choice(
                      k.name,
                      `Passkey added ${inline(shortDate(k.createdAt))}${k.lastUsedAt ? `, last used ${inline(shortDate(k.lastUsedAt))}` : ""}`,
                      html`<form method="post" action="${at}/passkey" class="inline">${hidden(c)}<input type="hidden" name="key" value="${k.id}" /><button class="danger" data-confirm="Remove this passkey? It stops working, and they're signed out everywhere.${!m.byEmail && m.keys.length === 1 ? " It's their only way in: they'll have to ask for help and wait." : ""}" aria-label="Remove ${k.name}">Remove</button></form>`,
                    ),
                  )}</ul>`
                : ""
            }
            ${
              m.devices.length
                ? html`<h3>Signed in on</h3>
              <ul class="devices">${m.devices.map((d) => html`<li>${d.device || "A browser"} <span class="muted">last active ${inline(shortDate(d.lastSeenAt))}</span></li>`)}</ul>`
                : ""
            }
          </section>
          ${groupsCard(c, m)}
          <section class="card"><h2>Manage this account</h2>
            <p class="muted">We email them about every change you make here.</p>
            <ul class="choices-list">
              ${!m.byEmail && !m.help && !m.bannedAt ? choice("They lost their passkey", `Use this if they wrote to you instead of using the button in the email. The same ${days(members.settings()?.waitDays ?? 3)} wait applies.`, button(c, `${at}/help`, "Start the wait", "", "Start the wait? We email them, so they can stop it if it isn't them.")) : ""}
              ${m.byEmail && !m.bannedAt && members.settings() ? choice("Email them a way in", `For someone who can't find where to sign in. The link in it works once, for ${codeMinutes} minutes.`, button(c, `${at}/signin`, "Send the email")) : ""}
              ${m.devices.length ? choice("Sign out everywhere", "They can sign in again as usual.", button(c, `${at}/signout`, "Sign out", "", "Sign this member out on every device?")) : ""}
              ${m.keys.length > 1 ? choice("Remove all passkeys", "Such as when several devices were stolen. Signs them out too.", button(c, `${at}/passkeys`, "Remove all", "danger", `Remove all their passkeys? They're signed out everywhere.${m.byEmail ? "" : " Signing in by email is off, so they'll have to ask for help and wait."}`)) : ""}
              ${said ? choice("Remove their comments", `Takes ${said === 1 ? "the one comment" : `all ${said} comments`} they wrote off the site. Each can be put back for ${removedCommentDays} days.`, button(c, `${at}/comments`, "Remove", "danger", `Remove ${said === 1 ? "their comment" : `all ${said} of their comments`} from your site?`)) : ""}
              ${choice("Download their data", "For when they ask for it and can't sign in themselves.", button(c, `${at}/data`, "Download"))}
              ${
                m.bannedAt
                  ? choice(
                      "Lift the ban",
                      `Banned ${inline(shortDate(m.bannedAt))}. They'll be able to sign in again.`,
                      button(c, `${at}/unban`, "Lift the ban"),
                    )
                  : choice(
                      "Ban",
                      "Signs them out and keeps this address out. Comments still waiting are removed, and those on the site stay.",
                      button(
                        c,
                        `${at}/ban`,
                        "Ban",
                        "danger",
                        "Ban this member? They're signed out and can't sign in or join again with this address.",
                      ),
                    )
              }
              ${choice("Delete the account", m.bannedAt ? "This also forgets the ban, so they could join again." : "Their address, passkeys, sign-ins and comments are gone for good.", button(c, `${at}/delete`, "Delete", "danger", `Delete this account for good? This can't be undone.${m.bannedAt ? " The ban is forgotten too, so the same address could join again." : ""}`))}
            </ul></section>`,
    });
  });

  app.post("/admin/members/:id/:action", async (c) => {
    const p = me();
    // Says so when there's nobody with this id.
    const { id } = memberAt(c.req.param("id"));
    const member = people.members.get(id);
    const done = (what: string) => c.redirect(`/admin/members/${id}?done=${what}`, 303);
    switch (c.req.param("action")) {
      case "help":
        members.startHelp(p, id);
        return done("helpstarted");
      case "accept":
        await member.enableEmailCodes();
        return done("helpaccepted");
      case "refuse":
        members.refuseHelp(p, id);
        return done("helprefused");
      case "passkey": {
        const key = String(formData(c).key ?? "");
        if (!key) return c.notFound();
        await (await member.passkeys()).find((k) => k.id === key)?.remove();
        return done("removed");
      }
      case "passkeys":
        await member.removePasskeys();
        return done("removed");
      case "join":
      case "leave": {
        const form = formData(c);
        const group = String(form.group ?? "");
        if (c.req.param("action") === "leave") await member.leaveGroups([group]);
        else await member.joinGroups([group], { until: endOf(form.until) });
        return done("updated");
      }
      case "signout":
        await member.signOut();
        return done("signedout");
      case "signin":
        await member.sendEmailCode();
        return done("signinsent");
      case "ban":
        await member.ban();
        return done("banned");
      case "unban":
        await member.unban();
        return done("unbanned");
      case "delete":
        await member.remove();
        return c.redirect("/admin/members?done=memberdeleted", 303);
      case "comments":
        broker.comments.removeAllBy(p, id);
        return done("comments-gone");
      case "data": {
        const data = members.exportFor(p, id);
        return c.body(`${JSON.stringify(data, null, 2)}\n`, 200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="member-data-${data.exportedAt.slice(0, 10)}.json"`,
          "Cache-Control": "no-store",
        });
      }
      default:
        return c.notFound();
    }
  });
}
