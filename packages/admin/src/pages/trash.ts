import { isContentFlurryError, typeNames as plural, trashDays } from "@contentflurry/core";
import type { Hono } from "hono";
import { html } from "hono/html";
import { localTime } from "../dates.ts";
import { singular } from "../html.ts";
import { formData } from "../session.ts";
import type { Admin } from "../tools.ts";

// Images share the trash with content. No content type can have this name.
export const imageKind = "~image";
const kindOf = (type: string) => (type === imageKind ? "image" : singular(type));
const kindsOf = (type: string) => (type === imageKind ? "Images" : plural(type));

/** What was deleted, for as long as it can come back. */
export function trashRoutes(app: Hono, admin: Admin): void {
  const { broker, me, page, hidden, fail } = admin;

  const inTrash = () =>
    [
      ...broker.trashed(me()),
      ...broker.trashedMedia(me()).map((m) => ({
        id: m.id,
        type: imageKind,
        title: m.filename,
        wasLive: false,
        deletedAt: m.deletedAt ?? "",
        goesAt: new Date(Date.parse(m.deletedAt ?? "") + trashDays * 86_400_000).toISOString(),
      })),
    ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  app.get("/admin/trash", (c) => {
    try {
      const all = inTrash();
      const pictures = new Map(broker.trashedMedia(me()).map((m) => [m.id, m]));
      const types = [...new Set(all.map((item) => item.type))].sort((a, b) =>
        kindsOf(a).localeCompare(kindsOf(b)),
      );
      const type = types.find((t) => t === c.req.query("type")) ?? "";
      const found = type ? all.filter((item) => item.type === type) : all;
      const step = 50;
      const shown = Math.max(Number.parseInt(c.req.query("shown") ?? "", 10) || step, step);
      const items = found.slice(0, shown);
      const left = (iso: string) => {
        const days = Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000);
        return days > 1 ? `${days} days left` : "Goes today";
      };
      return page(
        c,
        "Trash",
        html`<div class="page-head"><div><h1>Trash</h1>
            <p class="lede">What you delete stays here for ${trashDays} days, then it's deleted forever. Bringing a page or post back makes it a draft, so you choose when it goes live again. An image comes back to your library.</p></div></div>
          ${
            types.length > 1
              ? html`<nav class="chips" aria-label="Show"><a href="/admin/trash" ${type ? "" : html`aria-current="true"`}>All <b>${all.length}</b></a>${types.map(
                  (t) =>
                    html`<a href="/admin/trash?type=${t}" ${t === type ? html`aria-current="true"` : ""}>${kindsOf(t)} <b>${all.filter((item) => item.type === t).length}</b></a>`,
                )}</nav>`
              : ""
          }
          ${
            items.length
              ? html`<form method="post" action="/admin/trash" class="card flush">${hidden(c)}
                  <table class="table selectable trash-table">
                    <thead><tr><th class="pick"><label><input type="checkbox" data-select-all /> <span>Select all ${items.length} shown</span></label></th><th>Title</th><th>Kind</th><th>Deleted</th><th>Time left</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
                    <tbody>${items.map(
                      (item, i) => html`<tr id="n${i + 1}">
                        <td class="pick"><input type="checkbox" name="ids" value="${item.id}" aria-label="Select ${item.title || "(untitled)"}" /></td>
                        <td class="title">${pictures.has(item.id) ? html`<img class="trash-pic" src="${pictures.get(item.id)?.url}" alt="" loading="lazy" />` : ""}<strong>${item.title || "(untitled)"}</strong>${item.wasLive ? html` <span class="muted">Was live</span>` : ""}</td>
                        <td class="kind">${kindOf(item.type)}</td><td>${localTime(item.deletedAt)}</td><td>${left(item.goesAt)}</td>
                        <td class="trash-do"><button name="restore" value="${item.id}" aria-label="Restore ${item.title || "(untitled)"}">Restore</button>
                          <button class="danger" name="forever" value="${item.id}" aria-label="Delete forever: ${item.title || "(untitled)"}">Delete forever</button></td></tr>`,
                    )}</tbody>
                  </table>
                  <div class="bulk"><span>With selected</span>
                    <button name="restore" value="selected">Restore</button>
                    <button class="danger" name="forever" value="selected">Delete forever</button>
                    <span class="muted" role="status">${found.length === 1 ? "1 item" : `${found.length} items`}${items.length < found.length ? `, showing ${items.length}` : ""}</span></div></form>`
              : html`<section class="card empty"><p><strong>The trash is empty.</strong></p><p class="muted">When you delete a page, post or anything else, you can bring it back from here.</p></section>`
          }
          ${
            items.length < found.length
              ? html`<p class="pager"><a class="button" href="/admin/trash?${new URLSearchParams({ ...(type ? { type } : {}), shown: String(shown + step) }).toString()}#n${items.length + 1}">Load ${Math.min(step, found.length - items.length)} more</a></p>`
              : ""
          }`,
      );
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/trash", (c) => {
    const body = formData(c);
    const verb = body.restore ? "restore" : "forever";
    const one = String(body[verb] ?? "");
    const wanted = new Set(one === "selected" ? [body.ids ?? []].flat().map(String) : [one]);
    try {
      const items = inTrash().filter((item) => wanted.has(item.id));
      const [first] = items;
      if (!first) return c.redirect("/admin/trash", 303);
      const back = html`<p class="crumb"><a href="/admin/trash">← Trash</a></p>`;
      if (verb === "restore") {
        const notes: string[] = [];
        let done = 0;
        for (const item of items) {
          const name = item.title || "(untitled)";
          try {
            if (item.type === imageKind) {
              broker.untrashMedia(me(), item.id);
              done++;
              continue;
            }
            const { slug, moved } = broker.untrash(me(), item.id);
            done++;
            if (moved)
              notes.push(
                `${name}: its old address is in use, so it now has “${slug}”. You can change it.`,
              );
          } catch (err) {
            if (!isContentFlurryError(err)) throw err;
            notes.push(`${name} wasn't brought back. ${err.message} ${err.fix}`);
          }
        }
        if (!notes.length)
          return c.redirect(
            first.type === imageKind && items.length === 1
              ? `/admin/media/${first.id}?done=imageBack`
              : items.length === 1 && broker.may(me(), "write", { id: first.id })
                ? `/admin/edit/${first.id}?done=untrashed`
                : items.every((item) => item.type !== imageKind)
                  ? "/admin/trash?done=untrashed"
                  : "/admin/trash?done=imageBack",
            303,
          );
        return page(
          c,
          "Trash",
          html`${back}<h1>${done === 1 ? "1 item is back" : `${done} items are back`}</h1>
            <section class="card"><p>Good to know:</p><ul>${notes.map((n) => html`<li>${n}</li>`)}</ul></section>`,
        );
      }
      if (body.confirm !== "yes") {
        const what = items.length === 1 ? "this" : `these ${items.length} items`;
        return page(
          c,
          "Delete forever",
          html`${back}<h1>Delete ${what} forever?</h1>
            <section class="card"><ul>${items.map((item) => html`<li>${item.title || "(untitled)"} <span class="muted">${kindOf(item.type)}</span></li>`)}</ul>
              <p>Every version goes too, and this can't be undone.${items.some((item) => item.type === imageKind) ? " Earlier versions of pages that showed a deleted image have a gap there." : " Images stay in your library."} Backups made before now still have ${items.length === 1 ? "it" : "them"} until they're cleared out.</p>
              <form method="post" action="/admin/trash">${hidden(c)}<input type="hidden" name="confirm" value="yes" /><input type="hidden" name="forever" value="selected" />
                ${items.map((item) => html`<input type="hidden" name="ids" value="${item.id}" />`)}
                <div class="actions"><button class="danger">Delete forever</button><a class="button quiet" href="/admin/trash">Cancel</a></div></form></section>`,
        );
      }
      const ids = (images: boolean) =>
        items.filter((item) => (item.type === imageKind) === images).map((item) => item.id);
      broker.purgeMedia(me(), ids(true));
      broker.purge(me(), ids(false));
      return c.redirect("/admin/trash?done=purged", 303);
    } catch (err) {
      return fail(c, err);
    }
  });
  app.post("/admin/trash/:id", (c) => {
    try {
      const doc = broker.get(me(), c.req.param("id"), { draft: true });
      broker.trash(me(), doc.id);
      return c.redirect(`/admin/content/${doc.type}?done=trashed`);
    } catch (err) {
      return fail(c, err);
    }
  });
}
