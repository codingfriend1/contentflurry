import { isContentFlurryError, isPicture, trashDays } from "@contentflurry/core";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import { localTime } from "../../dates.ts";
import type { AdminEnv } from "../../env.ts";
import { loadMore } from "../../frame.ts";
import { typeWords } from "../../html.ts";
import { shownOf } from "../../session.ts";

// Images share the trash with content. No content type can have this name.
export const imageKind = "~image";

const kinds = (c: Context<AdminEnv>) => {
  const { plural, singular } = typeWords(c.var.broker);
  return {
    kindOf: (type: string) => (type === imageKind ? "file" : singular(type)),
    kindsOf: (type: string) => (type === imageKind ? "Media" : plural(type)),
  };
};

/** Pages and posts, and images, newest first. */
const inTrash = (c: Context<AdminEnv>) => {
  const { broker, me } = c.var;
  return [
    ...broker.trash.find(me),
    ...broker.images.trashed(me).map((m) => ({
      id: m.id,
      type: imageKind,
      title: m.filename,
      wasLive: false,
      deletedAt: m.deletedAt ?? "",
      goesAt: new Date(Date.parse(m.deletedAt ?? "") + trashDays * 86_400_000).toISOString(),
    })),
  ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
};

/** At /admin/trash: what was deleted, for as long as it can come back. */
export const trash = new Hono<AdminEnv>();

trash.get("/", (c) => {
  const { broker, me, page, hidden } = c.var;
  const { kindOf, kindsOf } = kinds(c);
  const all = inTrash(c);
  const pictures = new Map(
    broker.images.trashed(me).flatMap((m) => (isPicture(m) ? [[m.id, m] as const] : [])),
  );
  const types = [...new Set(all.map((item) => item.type))].sort((a, b) =>
    kindsOf(a).localeCompare(kindsOf(b)),
  );
  const type = types.find((t) => t === c.req.query("type")) ?? "";
  const found = type ? all.filter((item) => item.type === type) : all;
  const step = 50;
  const shown = shownOf(c, step);
  const items = found.slice(0, shown);
  const left = (iso: string) => {
    const days = Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000);
    return days > 1 ? `${days} days left` : "Goes today";
  };
  return page(c, {
    title: "Trash",
    lede: html`What you delete stays here for ${trashDays} days, then it's deleted forever.
        Bringing a page or post back makes it a draft, so you choose when it goes live again. An image or PDF comes back to your library.`,
    body: html`${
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
                    <thead>
                      <tr>
                      <th class="pick"><label><input type="checkbox" data-select-all /> <span>Select all ${items.length} shown</span></label></th>
                      <th>Title</th>
                      <th>Kind</th>
                      <th>Deleted</th>
                      <th>Time left</th>
                      <th><span class="visually-hidden">Actions</span></th>
                      </tr>
                      </thead>
                    <tbody>${items.map(
                      (item, i) => html`<tr id="n${i + 1}">
                        <td class="pick"><input type="checkbox" name="ids" value="${item.id}" aria-label="Select ${item.title || "(untitled)"}" /></td>
                        <td class="title">${pictures.has(item.id) ? html`<img class="trash-pic" src="${pictures.get(item.id)?.url}" alt="" loading="lazy" />` : ""}<strong>${item.title || "(untitled)"}</strong>${item.wasLive ? html` <span class="muted">Was live</span>` : ""}</td>
                        <td class="kind">${kindOf(item.type)}</td><td>${localTime(item.deletedAt)}</td><td>${left(item.goesAt)}</td>
                        <td class="trash-do"><button name="restore" value="${item.id}" aria-label="Restore ${item.title || "(untitled)"}">Restore</button>
                          <button class="danger" name="forever" value="${item.id}" aria-label="Delete forever: ${item.title || "(untitled)"}">Delete forever</button></td>
                            </tr>`,
                    )}</tbody>
                  </table>
                  <div class="bulk"><span>With selected</span>
                    <button name="restore" value="selected">Restore</button>
                    <button class="danger" name="forever" value="selected">Delete forever</button>
                    <span class="muted" role="status">${found.length === 1 ? "1 item" : `${found.length} items`}${items.length < found.length ? `, showing ${items.length}` : ""}</span></div>
                      </form>`
              : html`<section class="card empty">
                <p><strong>The trash is empty.</strong></p>
                <p class="muted">When you delete a page, post or anything else, you can bring it back from here.</p>
                </section>`
          }
          ${loadMore(
            `/admin/trash?${new URLSearchParams({ ...(type ? { type } : {}), shown: String(shown + step) })}#n${items.length + 1}`,
            step,
            found.length - items.length,
          )}`,
  });
});

trash.post("/", (c) => {
  const { broker, me, page, hidden, body } = c.var;
  const { kindOf } = kinds(c);
  const verb = body.restore ? "restore" : "forever";
  const one = String(body[verb] ?? "");
  const wanted = new Set(one === "selected" ? [body.ids ?? []].flat().map(String) : [one]);
  const items = inTrash(c).filter((item) => wanted.has(item.id));
  const [first] = items;
  if (!first) return c.redirect("/admin/trash", 303);
  const back = ["Trash", "/admin/trash"] as const;
  if (verb === "restore") {
    const notes: string[] = [];
    let done = 0;
    for (const item of items) {
      const name = item.title || "(untitled)";
      try {
        if (item.type === imageKind) {
          broker.images.untrash(me, item.id);
          done++;
          continue;
        }
        const { slug, moved } = broker.trash.takeOut(me, item.id);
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
          : items.length === 1 && broker.may(me, "write", { id: first.id })
            ? `/admin/edit/${first.id}?done=untrashed`
            : items.every((item) => item.type !== imageKind)
              ? "/admin/trash?done=untrashed"
              : "/admin/trash?done=imageBack",
        303,
      );
    return page(c, {
      title: "Trash",
      heading: done === 1 ? "1 item is back" : `${done} items are back`,
      back,
      body: html`<section class="card"><p>Good to know:</p><ul>${notes.map((n) => html`<li>${n}</li>`)}</ul></section>`,
    });
  }
  if (body.confirm !== "yes") {
    const what = items.length === 1 ? "this" : `these ${items.length} items`;
    return page(c, {
      title: "Delete forever",
      heading: `Delete ${what} forever?`,
      back,
      body: html`<section class="card">
          <ul>${items.map((item) => html`<li>${item.title || "(untitled)"} <span class="muted">${kindOf(item.type)}</span></li>`)}</ul>
              <p>Every version goes too, and
                this can't be undone.${items.some((item) => item.type === imageKind) ? " Earlier versions of pages that showed a deleted image have a gap there, and links to a deleted PDF stop working." : " Images and PDFs stay in your library."} Backups made before now still have ${items.length === 1 ? "it" : "them"} until they're cleared out.</p>
              <form method="post" action="/admin/trash">${hidden(c)}<input type="hidden" name="confirm" value="yes" /><input type="hidden" name="forever" value="selected" />
                ${items.map((item) => html`<input type="hidden" name="ids" value="${item.id}" />`)}
                <div class="actions"><button class="danger">Delete forever</button><a class="button quiet" href="/admin/trash">Cancel</a></div>
                  </form>
                  </section>`,
    });
  }
  const ids = (images: boolean) =>
    items.filter((item) => (item.type === imageKind) === images).map((item) => item.id);
  broker.images.purge(me, ids(true));
  broker.trash.purge(me, ids(false));
  return c.redirect("/admin/trash?done=purged", 303);
});

trash.post("/:id", async (c) => {
  const { broker, content } = c.var;
  const id = c.req.param("id");
  const { type } = await content.of(broker.typeOf(id)).remove(id);
  return c.redirect(`/admin/content/${type}?done=trashed`);
});
