import {
  type AccessCheck,
  keyIdPrefix,
  typeName as label,
  typeNames as plural,
  type Role,
} from "@contentflurry/core";
import type { Hono } from "hono";
import { html } from "hono/html";
import type { Admin } from "../tools.ts";

const accessWords: Record<AccessCheck["can"][number]["verb"], string> = {
  read: "See the live version",
  readDrafts: "See drafts and history",
  write: "Edit",
  publish: "Publish and unpublish",
  delete: "Move to trash",
  share: "Share with other people",
};

/** Checking who can do what with one item, and why. */
export function accessRoutes(app: Hono, admin: Admin): void {
  const { describeRule, broker, me, contentTypes, roleName, page, fieldName, fail } = admin;

  const accessReason = (a: AccessCheck, check: AccessCheck["can"][number]): string => {
    const items = plural(a.item.type).toLowerCase();
    const agent = a.who.kind === "agent";
    if (a.who.key) {
      if (check.allowed) return "This key's roles allow it, and so do its maker's.";
      if (check.verb === "delete") return "Keys can never delete anything.";
      if (check.verb === "share") return "Only people can share.";
      if (check.limit === "paused") return "This key has ended.";
      if (check.limit === "person") return "The person who made it can't do this either.";
      if (check.limit) return "It's outside the roles chosen for this key.";
      if (check.asks) return "This asks for a passkey, so only a person can do it.";
      return check.verb === "publish"
        ? "This key wasn't allowed to publish."
        : `This key can't do this with ${items}.`;
    }
    if (agent) {
      if (check.allowed) return "Nothing on the Claude page stops this.";
      if (check.verb === "delete") return "Claude can never delete anything.";
      if (check.verb === "share") return "Only people can share.";
      if (check.limit === "paused") return "Claude is paused.";
      if (check.limit) return "It's outside the roles Claude is limited to.";
      if (check.asks) return "This asks for a passkey, so only a person can do it.";
      return `Claude can't do this with ${items} unless you allow it on the Claude page.`;
    }
    // Someone with several roles is told about all of them together.
    const several = a.who.roles.length > 1;
    const [their, allows, covers, doesnt] = several
      ? ["Their roles", "allow", "cover", "don't"]
      : ["Their role", "allows", "covers", "doesn't"];
    if (a.who.stopped)
      return a.who.stopped === "paused" ? "Their access is paused." : "Their access has ended.";
    if (!a.who.roles.length) return "They don't have a role.";
    if (check.othersWaiting)
      return `${their} ${allows} it, but changes to fields ${several ? "they don't" : "it doesn't"} open are waiting too.`;
    const some = check.rules.filter((r) => r.applies);
    if (check.allowed && some.length) return some.map((r) => describeRule(r.rule)).join(" ");
    if (!check.allowed && check.rules.length)
      return `${their} ${covers} only some: ${check.rules.map((r) => describeRule(r.rule)).join(" ")}`;
    if (check.reach === "all") return `${their} ${allows} it for all ${items}.`;
    if (check.allowed) return a.mine ? "They made this." : "It's shared with them.";
    if (check.reach === "none") return `${their} ${doesnt} allow it for ${items}.`;
    if (check.verb === "share") return "Only for ones they made.";
    return check.reach === "own"
      ? "Only for ones they made."
      : "Only for ones they made, or that are shared with them.";
  };

  app.get("/admin/access", (c) => {
    try {
      const people = broker.accessSubjects(me());
      const groups = broker.groups(me());
      const who = c.req.query("who") ?? "";
      const itemId = c.req.query("item") ?? "";
      const q = (c.req.query("q") ?? "").trim().slice(0, 100);
      const roles = [
        ...(["admin", "editor", "author", "contributor", "viewer"] as Role[]),
        ...broker.customRoles(me()).map((r) => r.id),
      ];
      const item = itemId ? broker.get(me(), itemId, { draft: true }) : null;
      const nameOf = (doc: { type: string; slug: string | null; data: Record<string, unknown> }) =>
        String(
          doc.data[broker.types[doc.type]?.title ?? "title"] ?? doc.data.name ?? doc.slug ?? "",
        ) || "Untitled";
      const found = item
        ? []
        : contentTypes()
            .flatMap(
              ([t]) => broker.browse(me(), t, { ...(q ? { search: q } : {}), pageSize: 8 }).docs,
            )
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, 8);
      const [kind, ...rest] = who.split(":");
      const id = rest.join(":");
      const result =
        item && id && (kind === "person" || kind === "role" || kind === "group")
          ? broker.checkAccess(
              me(),
              kind === "person" ? { id } : kind === "group" ? { group: id } : { role: id as Role },
              item.id,
            )
          : null;
      const address = (query: Record<string, string>) =>
        `/admin/access?${new URLSearchParams(Object.entries(query).filter(([, v]) => v))}`;
      const checks = result?.can.filter((x) => x.verb !== "read" || result.item.live) ?? [];
      const name = !result
        ? ""
        : result.who.name ||
          (result.who.group
            ? `Someone in the group ${result.who.group}`
            : `Someone with the role ${roleName(result.who.roles[0] ?? "viewer")}`);
      return page(
        c,
        "Check access",
        html`<div class="page-head"><div><h1>Check access</h1>
            <p class="lede">Pick a person, group or role, and an item, to see what they can do with it and why. Checking changes nothing.</p></div></div>
          <section class="card access-pick">
            <form method="get" action="/admin/access">
              <input type="hidden" name="item" value="${itemId}" /><input type="hidden" name="q" value="${q}" />
              <label>Who <select name="who" data-autosubmit>
                <option value="">Choose a person, group or role</option>
                <optgroup label="People">${people.map((p) => html`<option value="person:${p.id}" ${who === `person:${p.id}` ? "selected" : ""}>${p.kind === "agent" ? (p.id.startsWith(keyIdPrefix) ? `${p.name} (outside tool)` : "Claude") : p.name}${p.roles.length ? ` (${p.roles.map(roleName).join(", ")})` : ""}</option>`)}</optgroup>
                ${groups.length ? html`<optgroup label="Anyone in the group">${groups.map((g) => html`<option value="group:${g.id}" ${who === `group:${g.id}` ? "selected" : ""}>${g.name}</option>`)}</optgroup>` : ""}
                <optgroup label="Anyone with the role">${roles.map((r) => html`<option value="role:${r}" ${who === `role:${r}` ? "selected" : ""}>${roleName(r)}</option>`)}</optgroup>
              </select></label>
              <button data-autosubmit-button>Check</button>
            </form>
            ${
              item
                ? html`<div class="access-item"><span class="label">Item</span>
                    <p><a href="/admin/edit/${item.id}">${nameOf(item)}</a> <span class="muted">${label(item.type)}</span> <a class="button small" href="${address({ who })}">Choose another</a></p></div>`
                : html`<form method="get" action="/admin/access">
                    <input type="hidden" name="who" value="${who}" />
                    <label>Item <input type="search" name="q" value="${q}" placeholder="Search by title" /></label>
                    <button>Search</button>
                  </form>
                  <div><p class="muted">${q ? (found.length ? "Choose one:" : `Nothing matches “${q}”.`) : "Changed lately:"}</p>
                    <ul class="access-found">${found.map((d) => html`<li><a href="${address({ who, item: d.id })}">${nameOf(d)}</a> <span class="muted">${label(d.type)}</span></li>`)}</ul></div>`
            }
          </section>
          ${
            result
              ? html`<section class="card">
                  <h2>${name} and “${result.item.name}”</h2>
                  <p class="muted">${
                    result.mine
                      ? "They made this item."
                      : result.who.kind === "agent"
                        ? ""
                        : result.shared
                          ? "This item is shared with them."
                          : result.who.name
                            ? "Someone else made this item, and it isn't shared with them."
                            : "This is for an item they didn't make and that isn't shared with them."
                  }</p>
                  <ul class="access-list">${checks.map(
                    (x) =>
                      html`<li><span class="badge ${x.allowed ? "published" : "low"}">${x.allowed ? "Yes" : "No"}</span><strong>${accessWords[x.verb]}</strong><span class="muted">${accessReason(result, x)}${x.from ? ` From: ${x.from.map(roleName).join(", ")}.` : ""}${x.asks && x.allowed ? " Asks for their passkey first." : ""}</span></li>`,
                  )}</ul>
                  <p class="muted">${result.item.live ? "" : "It isn't live yet, so only people who can see drafts can open it."}</p>
                  <h3>Fields</h3>
                  ${
                    result.fields.every((x) => x.access === result.fields[0]?.access)
                      ? html`<p>${{ edit: "They can edit every field.", read: "They can read every field, and change none.", hidden: "They can't see any of them." }[result.fields[0]?.access ?? "hidden"]}</p>`
                      : html`<ul class="access-list">${result.fields.map((x) => html`<li><span class="badge ${{ edit: "published", read: "draft", hidden: "low" }[x.access]}">${{ edit: "Edit", read: "Read", hidden: "Hidden" }[x.access]}</span><strong>${fieldName(result.item.type, x.name)}</strong></li>`)}</ul>`
                  }
                </section>`
              : item || who
                ? html`<p class="muted">Now choose ${item ? "a person or role" : "an item"}.</p>`
                : ""
          }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
}
