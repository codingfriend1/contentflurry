import type { Group } from "@contentflurry/core";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import { shortDate } from "../../dates.ts";
import type { AdminEnv } from "../../env.ts";
import type { Html } from "../../html.ts";
import { freeName } from "../../names.ts";
import { formData } from "../../session.ts";
import { endOf } from "./members.ts";

const mostShown = 200;
const size = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
/** The plugin a group belongs to, or "" for one made here. */
const pluginOf = (name: string) => (name.includes(":") ? (name.split(":")[0] ?? "") : "");
const addressOf = (name: string) => `/admin/groups?edit=${encodeURIComponent(name)}`;

/** Groups of members, which open pages kept for them (D-212). Plugins have some, and the owner can make others. */
export const groupPages = new Hono<AdminEnv>();
const back = ["Groups", "/admin/groups"] as const;

const form = (c: Context<AdminEnv>, group?: Group): Html => {
  const { hidden } = c.var;
  return html`
  <form method="post" action="/admin/groups/save" class="hook-form"><div class="card">${hidden(c)}
    ${group ? html`<input type="hidden" name="name" value="${group.name}" />` : ""}
    <label>Name <input name="label" required maxlength="40" value="${group?.label ?? ""}" placeholder="Supporters" /></label>
    <label>Who's in it <input name="what" maxlength="120" value="${group?.what ?? ""}" placeholder="People who give each month" /></label>
    <label>Where to join <input name="join" maxlength="200" pattern="/(?!/)\\S*" title="A page on this site, such as /give" value="${group?.join ?? ""}" placeholder="/give" /></label>
    <p class="muted">A member who isn't in the group gets a link to this page when they open one that's kept for it.
      Leave it empty if people can't join by themselves.</p>
      </div>
    <div class="actions"><button class="primary">${group ? "Save changes" : "Make group"}</button><a class="button quiet" href="/admin/groups">Cancel</a></div>
      </form>`;
};

const peopleCard = (c: Context<AdminEnv>, group: Group): Html => {
  const { broker, me, hidden } = c.var;
  const { groups } = broker;
  const people = groups.findMembers(me, group.name, { limit: mostShown });
  const total = groups.sizes(me).get(group.name) ?? 0;
  const to = (what: string) => `/admin/groups/${what}?name=${encodeURIComponent(group.name)}`;
  return html`<section class="card"><h2>Who's in it</h2>
    ${
      people.length
        ? html`<ul class="choices-list">${people.map(
            (p) => html`<li>
              <div><strong>${p.id ? html`<a href="/admin/members/${p.id}">${p.email}</a>` : p.email}</strong><span class="muted">${p.id ? "" : "Hasn't joined the site yet. "}${p.until ? `Until ${shortDate(p.until).replace("Today", "today")}` : "No end"}</span></div>
              <form method="post" action="${to("leave")}" class="inline">${hidden(c)}<input type="hidden" name="email" value="${p.email}" /><button class="danger" data-confirm="Take ${p.email} out of ${group.label}? Pages kept for it close for them at once.">Take out</button></form>
                </li>`,
          )}</ul>
          ${total > people.length ? html`<p class="muted">The newest ${people.length} of ${total}. Open someone under <a href="/admin/members">Members</a> to see their groups.</p>` : ""}`
        : html`<p class="muted">Nobody yet.</p>`
    }
    <form method="post" action="${to("join")}" class="join-form">${hidden(c)}
      <div class="filters"><label class="grow">Email address <input type="email" name="email" required maxlength="254" autocomplete="off" /></label>
        <label>Until, if it ends <input type="date" name="until" /></label>
        <button type="submit">Put in group</button></div>
      <p class="muted">We don't email them. Someone without an account is in the group once they join with this address.</p></form></section>`;
};

const onePage = (c: Context<AdminEnv>, group: Group) => {
  const { broker, me, page, button } = c.var;
  const { groups } = broker;
  const plugin = pluginOf(group.name);
  const pages = groups.pagesFor(group.name);
  const isMade = groups.isMade(group.name);
  const kept = pages
    ? `${pages === 1 ? "1 page is" : `${pages} pages are`} kept for it.`
    : "No page is kept for it yet. Choose it under “Who can open it” while you edit one.";
  return page(c, {
    title: "Groups",
    heading: group.label,
    back,
    lede: `${plugin ? `From the plugin ${plugin}. ` : ""}${kept}`,
    body: html`${
      isMade
        ? form(c, group)
        : html`<section class="card">
          <p>${group.what[0]?.toUpperCase()}${group.what.slice(1)}.${group.join ? html` They join at <a href="${group.join}">${group.join}</a>.` : ""}</p>
          </section>`
    }
    ${broker.may(me, "see", "members") ? peopleCard(c, group) : ""}
    ${
      isMade
        ? html`<section class="card"><h2>Delete this group</h2>${
            pages
              ? html`<p class="muted">You can delete it once no page is kept for it.
                Choose someone else who can open ${pages === 1 ? "that page" : "those pages"} first.</p>`
              : html`<p class="muted">The people in it keep their accounts.</p>${button(c, `/admin/groups/delete?name=${encodeURIComponent(group.name)}`, "Delete group", "danger", `Delete the group ${group.label}?`)}`
          }</section>`
        : ""
    }`,
  });
};

groupPages.get("/", (c) => {
  const { broker, me, page } = c.var;
  const { groups } = broker;
  const sizes = groups.sizes(me); // Refuses anyone who can't see groups.
  const edit = c.req.query("edit");
  const group = edit === undefined ? null : groups.get(edit);
  if (edit !== undefined && !group) return c.notFound();
  if (group) return onePage(c, group);
  if (c.req.query("new") !== undefined)
    return page(c, { title: "Groups", heading: "Make a group", back, body: form(c) });
  const all = groups.find();
  return page(c, {
    title: "Groups",
    lede: "Keep some pages for some members, such as supporters or the people on a course.",
    actions: html`<a class="button primary" href="/admin/groups?new">Make a group</a>`,
    body: all.length
      ? html`<section class="card"><ul class="rows">${all.map(
          (g) => html`<li><a href="${addressOf(g.name)}">
            <span class="grow"><span><strong>${g.label}</strong> ${pluginOf(g.name) ? html`<span class="badge">${pluginOf(g.name)}</span>` : ""}</span>
              <span class="muted">${g.what}</span></span>
            <span class="muted">${size(sizes.get(g.name) ?? 0)}</span></a></li>`,
        )}</ul></section>`
      : html`<section class="card empty">
        <p><strong>No groups yet.</strong></p>
        <p class="muted">Make one and put members in it, or add a plugin that does, such as when someone pays.</p>
        </section>`,
  });
});

groupPages.post("/save", (c) => {
  const { broker, me } = c.var;
  const { groups } = broker;
  const body = formData(c);
  const label = String(body.label ?? "");
  const words = { label, what: String(body.what ?? ""), join: String(body.join ?? "") };
  if (body.name) groups.update(me, String(body.name), words);
  else
    groups.create(
      me,
      freeName(label, "group", (name) => groups.get(name)),
      words,
    );
  return c.redirect("/admin/groups?done=updated", 303);
});

groupPages.post("/delete", (c) => {
  const { broker, me } = c.var;
  broker.groups.remove(me, c.req.query("name") ?? "");
  return c.redirect("/admin/groups?done=removed", 303);
});

groupPages.post("/:what{join|leave}", (c) => {
  const { broker, me } = c.var;
  const name = c.req.query("name") ?? "";
  const { email, until } = formData(c);
  const person = { email: String(email ?? "") };
  if (c.req.param("what") === "leave") broker.groups.removeMembers(me, name, [person]);
  else broker.groups.addMembers(me, name, [{ ...person, until: endOf(until) }]);
  return c.redirect(`${addressOf(name)}&done=updated`, 303);
});
