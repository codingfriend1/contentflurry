import { type AccessCheck, isFixed, keyIdPrefix, typeName as label } from "@contentflurry/core";
import type { Hono } from "hono";
import { html } from "hono/html";
import type { Admin } from "../tools.ts";

const accessWords: Record<AccessCheck["can"][number]["verb"], string> = {
  read: "See the live version",
  see: "See drafts and history",
  write: "Edit",
  publish: "Publish and unpublish",
  delete: "Move to trash",
  share: "Share with other people",
};

/** Checking who can do what with one item, and why. */
export function accessRoutes(app: Hono, admin: Admin): void {
  const { describeSentence, savedRoles, broker, me, contentTypes, roleName, page, fieldName } =
    admin;

  const accessReason = (a: AccessCheck, check: AccessCheck["can"][number]): string => {
    const who = a.who.key ? "This key" : a.who.kind === "agent" ? "Claude" : "";
    if (a.who.stopped)
      return a.who.stopped === "paused" ? "Their access is paused." : "Their access has ended.";
    if (who && check.verb === "delete") return `${who} can never delete anything.`;
    if (who && check.verb === "share") return "Only people can share.";
    if (check.stoppedBy === "paused") return a.who.key ? "It has ended." : "Claude is paused.";
    if (check.stoppedBy === "person")
      return a.who.key
        ? "The person who made it can't do this either."
        : "You can't do this either.";
    if (who && check.asks) return "This asks for a passkey, so only a person can do it.";
    if (a.who.roles.some(isFixed)) return "Their role opens everything.";
    if (!a.who.roles.length) return `${who || "They"} ${who ? "doesn't" : "don't"} have a role.`;
    if (check.verb === "share")
      return check.allowed ? "They can change it." : "Only someone who can change it can share it.";
    const said = (applies: boolean) => [
      ...new Set(
        check.sentences
          .filter((x) => x.applies === applies)
          .map(
            (x) =>
              `${a.who.roles.length > 1 ? `${roleName(x.role)}: ` : ""}${describeSentence({ ...x.sentence, on: a.item.type })}`,
          ),
      ),
    ];
    if (check.othersWaiting)
      return "A role opens it, but changes to fields it doesn't open are waiting too.";
    if (check.allowed) return said(true).join(" ") || "Everyone can read what's live.";
    if (said(true).length && who) return `${who} isn't allowed to publish.`;
    return said(false).length
      ? `Only this is open: ${said(false).join(" ")}`
      : "No role opens this.";
  };

  app.get("/admin/access", (c) => {
    const people = broker.accessSubjects(me());
    const groups = broker.groups(me());
    const who = c.req.query("who") ?? "";
    const itemId = c.req.query("item") ?? "";
    const q = (c.req.query("q") ?? "").trim().slice(0, 100);
    const roles = ["manager", ...savedRoles().map((r) => r.id)];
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
            kind === "person" ? { id } : kind === "group" ? { group: id } : { role: id },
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
          : `Someone with the role ${roleName(result.who.roles[0] ?? "")}`);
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
                      html`<li><span class="badge ${x.allowed ? "published" : "low"}">${x.allowed ? "Yes" : "No"}</span><strong>${accessWords[x.verb]}</strong><span class="muted">${accessReason(result, x)}${x.asks && x.allowed ? " Asks for their passkey first." : ""}</span></li>`,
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
  });
}
