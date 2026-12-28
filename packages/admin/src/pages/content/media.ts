import {
  ContentFlurryError,
  existing,
  type ImageSwap,
  isContentFlurryError,
  isPicture,
  type Media,
  makeMediaSizes,
  trashDays,
} from "@contentflurry/core";
import type { FieldDef } from "@contentflurry/schema";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import { clockZone, shortDate } from "../../dates.ts";
import type { AdminEnv } from "../../env.ts";
import { loadMore } from "../../frame.ts";
import { icon, typeWords } from "../../html.ts";
import { formData, json, shownOf } from "../../session.ts";
import { size } from "../../size.ts";
import { imageKind } from "./trash.ts";

const fileTypes = "image/png,image/jpeg,image/gif,image/webp,image/avif,application/pdf";

/** A PDF drawn as a sheet of paper, since it has no picture of itself. */
const sheet = (m: Media) =>
  html`<span class="sheet">${icon("PDF")}<strong>${m.alt.trim() || m.filename}</strong><span>PDF · ${size(m.size)}</span></span>`;

/** A picture or PDF on the wall. The browser picks a small copy, and its size keeps the place free. */
const tile = (m: Media, i: number, picks: boolean) =>
  html`<li id="m${i + 1}"><a class="tile" href="/admin/media/${m.id}" data-image="${JSON.stringify(imageJson(m))}">
    ${
      isPicture(m)
        ? html`<img src="${m.url}" ${m.srcset ? html`srcset="${m.srcset}" sizes="18rem"` : ""} ${m.width && m.height ? html`width="${m.width}" height="${m.height}"` : ""} alt="" loading="lazy" decoding="async" />
    <span class="tile-name">${m.alt.trim() || m.filename}</span>
    ${m.alt.trim() ? "" : html`<span class="tile-flag">No description</span>`}`
        : sheet(m)
    }
  </a>${picks ? html`<label class="tile-pick"><input type="checkbox" name="ids" value="${m.id}" /><span class="visually-hidden">Choose ${m.alt.trim() || m.filename}</span></label>` : ""}</li>`;

/** More than this, and they'd push the pictures off the screen. */
const tagsShown = 15;

/** Tags as they're typed, with commas between them. */
const tagsIn = (typed: unknown): string[] =>
  String(typed ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

/** What the page script needs to put a picture in a post. */
const imageJson = (m: Media) => ({
  id: m.id,
  url: m.url,
  alt: m.alt,
  caption: m.caption,
  filename: m.filename,
  mime: m.mime,
});

/** The library, with the same search and folder. Only known settings are passed on. */
const imagesAddress = (view: Record<string, string>) => {
  const query = new URLSearchParams(
    ["q", "kind", "missing", "unused", "folder", "loose", "tag", "shown", "done"].flatMap((key) =>
      view[key] ? [[key, view[key]]] : [],
    ),
  ).toString();
  return `/admin/media${query ? `?${query}` : ""}`;
};

/** Images and PDFs: adding, describing, sorting, replacing and deleting them. */
export const mediaPages = new Hono<AdminEnv>();

// The media library. Works as plain links and forms; the page script (client/library.ts) turns
// it into a photo wall with details beside it, uploads by dropping, and a chooser for the editor.
const mayAddImages = (c: Context<AdminEnv>) => {
  const { broker, me } = c.var;
  return broker.may(me, "write", "images");
};

const imageAt = (c: Context<AdminEnv>, id: string) => {
  const { broker, me } = c.var;
  return existing(broker.images.get(me, id), "image", id);
};

mediaPages.get("/", (c) => {
  const { me, broker, page, hidden } = c.var;
  const q = c.req.query("q") ?? "";
  const asked = c.req.query("kind");
  const kind = asked === "pdf" || asked === "image" ? asked : "";
  const missing = c.req.query("missing") === "alt";
  const unused = c.req.query("unused") === "1";
  const picks = mayAddImages(c);
  const folders = broker.images.folders(me);
  const named = folders.filter((f) => f.name);
  const folder = named.find((f) => f.name === c.req.query("folder"))?.name ?? "";
  const loose = !folder && c.req.query("loose") === "1";
  const tags = broker.images.tags(me);
  const tag = tags.find((t) => t.name === c.req.query("tag"))?.name ?? "";
  const step = 60;
  const shown = shownOf(c, step, 1000);
  const ask = {
    query: {
      ...(kind ? { kind } : {}),
      missingAlt: missing,
      unused,
      ...(folder || loose ? { folder } : {}),
      ...(tag ? { tag } : {}),
    },
    search: q,
  };
  const items = broker.images.find(me, { ...ask, limit: shown });
  const total = broker.images.count(me, ask);
  const all = broker.images.count(me);
  const noAlt = broker.images.count(me, { query: { missingAlt: true } });
  const pdfs = broker.images.count(me, { query: { kind: "pdf" } });
  const filtered = Boolean(q || kind || missing || unused);
  const address = (with_: Record<string, string>) =>
    imagesAddress({
      q,
      kind,
      missing: missing ? "alt" : "",
      unused: unused ? "1" : "",
      folder,
      loose: loose ? "1" : "",
      tag,
      ...with_,
    });
  const rename = (what: "folder" | "tag", name: string) =>
    html`<details class="folder-name"><summary>Rename this ${what}</summary>
      <form method="post" action="/admin/media/${what}" class="inline">${hidden(c)}<input type="hidden" name="from" value="${name}" />
        <label>New name <input name="to" value="${name}" maxlength="60" required /></label><button>Rename</button></form></details>`;
  const chip = (name: string, count: number, on: boolean, to: Record<string, string>) =>
    html`<a data-swap href="${address({ folder: "", loose: "", ...to })}" ${on ? html`aria-current="true"` : ""}>${name} <b>${count}</b></a>`;
  // The ones most used, by name. Choosing the one that's chosen takes it off.
  const common = [...tags].sort((a, b) => b.count - a.count).slice(0, tagsShown);
  const tagChips = tags
    .filter((t) => common.includes(t) || t.name === tag)
    .map(
      ({ name }) =>
        html`<a data-swap href="${address({ tag: name === tag ? "" : name })}" ${name === tag ? html`aria-current="true"` : ""}>${name}</a>`,
    );
  // Newest first, under the month they were added.
  const zone = clockZone();
  const monthOf = (m: Media) =>
    new Date(m.createdAt).toLocaleDateString("en", {
      month: "long",
      year: "numeric",
      timeZone: zone,
    });
  const months: { name: string; items: { m: Media; i: number }[] }[] = [];
  for (const [i, m] of items.entries()) {
    const name = monthOf(m);
    if (months.at(-1)?.name !== name) months.push({ name, items: [] });
    months.at(-1)?.items.push({ m, i });
  }
  return page(c, {
    title: "Media",
    actions: mayAddImages(c)
      ? html`<form method="post" action="/admin/media/upload" enctype="multipart/form-data" class="upload" data-upload>
          ${hidden(c)}${folder ? html`<input type="hidden" name="folder" value="${folder}" />` : ""}
          <label class="button primary upload-pick">${icon("Add")}<span>Add files</span><input type="file" name="files" accept="${fileTypes}" multiple required /></label>
          <button class="upload-send">Upload</button>
        </form>`
      : "",
    body: html`<div class="library" data-library>
      <div class="library-bar"><form method="get" action="/admin/media" class="toolbar" role="search" data-instant aria-label="Find files">
        <label class="search">${icon("Search")}<span class="visually-hidden">Search</span><input type="search" name="q" value="${q}" placeholder="Search by name, description or tag" /></label>
        ${pdfs || kind ? html`<label class="toggle"><input type="checkbox" name="kind" value="pdf" ${kind === "pdf" ? "checked" : ""} /> PDFs <span class="muted">${pdfs}</span></label>` : ""}
        <label class="toggle"><input type="checkbox" name="missing" value="alt" ${missing ? "checked" : ""} /> No description${noAlt ? html` <span class="muted">${noAlt}</span>` : ""}</label>
        <label class="toggle"><input type="checkbox" name="unused" value="1" ${unused ? "checked" : ""} /> Not on any page</label>
        <input type="hidden" name="folder" value="${folder}" /><input type="hidden" name="loose" value="${loose ? "1" : ""}" /><input type="hidden" name="tag" value="${tag}" />
        <button class="apply">Apply</button>
        ${filtered ? html`<a class="clear" href="/admin/media">Clear</a>` : ""}
      </form>
        <fieldset class="segmented tile-size" data-tile-size hidden><legend class="visually-hidden">Size of the pictures</legend>
          ${[
            ["small", "Small"],
            ["medium", "Medium"],
            ["large", "Large"],
          ].map(
            ([v, l]) =>
              html`<label><input type="radio" name="_size" value="${v}" ${v === "medium" ? "checked" : ""} /><span>${l}</span></label>`,
          )}
        </fieldset>
      </div>
      <ul class="uploads" data-uploads hidden></ul>
      <div class="library-main">
        <div data-results>
          ${
            named.length
              ? html`<nav class="chips folders" aria-label="Folders">${chip("All", all, !folder && !loose, {})}${named.map((f) => chip(f.name, f.count, f.name === folder, { folder: f.name }))}${chip("In no folder", folders.find((f) => !f.name)?.count ?? 0, loose, { loose: "1" })}</nav>`
              : ""
          }
          ${
            tagChips.length
              ? html`<nav class="chips folders" aria-label="Tags">${tagChips}</nav>${tags.length > tagChips.length ? html`<p class="muted">These are the ${tagChips.length} tags you use most. Search finds the other ${tags.length - tagChips.length} too.</p>` : ""}`
              : ""
          }
          ${picks && folder ? rename("folder", folder) : ""}${picks && tag ? rename("tag", tag) : ""}
          ${
            items.length
              ? html`<form method="post" action="/admin/media/bulk">${hidden(c)}<input type="hidden" name="view" value="${address({ shown: shown > step ? String(shown) : "" }).split("?")[1] ?? ""}" />
                ${
                  picks
                    ? html`<div class="pick-bar" role="group" aria-label="With the chosen files"><strong data-picked role="status">Chosen files</strong>
                        <label><span class="visually-hidden">Folder or tag</span><input name="to" list="image-names" maxlength="60" placeholder="Folder or tag, such as Food" autocomplete="off" required /></label><datalist id="image-names">${[...new Set([...named, ...tags].map((x) => x.name))].map((n) => html`<option value="${n}"></option>`)}</datalist>
                        <button name="action" value="move">Move to folder</button>
                        <button name="action" value="tag">Add tag</button>
                        ${folder ? html`<button name="action" value="out" formnovalidate>Take out of ${folder}</button>` : ""}
                        ${tag ? html`<button name="action" value="untag" formnovalidate>Take off ${tag}</button>` : ""}
                        <button name="action" value="delete" class="danger" formnovalidate>Delete</button>
                        <button type="button" class="quiet" data-pick-none hidden>Choose none</button></div>`
                    : ""
                }
                <p class="muted" role="status">${total === 1 ? "1 file" : `${total} files`}${items.length < total ? `, showing ${items.length}` : ""}</p>
                ${months.map(
                  (g) => html`<section class="month">
                  <h2>${g.name}</h2>
                  <ul class="wall">${g.items.map(({ m, i }) => tile(m, i, picks))}</ul>
                  </section>`,
                )}
                ${loadMore(`${address({ shown: String(shown + step) })}#m${items.length + 1}`, step, total - items.length)}</form>`
              : html`<div class="library-empty">${
                  all
                    ? missing && !q && !kind && !unused && !folder && !loose && !tag
                      ? html`<h2>Every image has a description</h2><p>That helps people who can't see them.</p>`
                      : kind && !q && !missing && !unused && !folder && !loose && !tag
                        ? html`<h2>${kind === "pdf" ? "No PDFs yet" : "No images yet"}</h2><p>${mayAddImages(c) ? "Drop one here to add it. Up to 25 MB." : "Nobody has added any yet."}</p>`
                        : html`<h2>Nothing matches</h2><p>Try fewer words, or <a href="/admin/media">see all ${all}</a>.</p>`
                    : html`<h2>Your pictures and PDFs go here</h2>
                      <p>${mayAddImages(c) ? "Drop some anywhere on this page, or choose Add files. Up to 25 MB each." : "Nobody has added any yet."}</p>`
                }</div>`
          }
        </div>
        <aside class="library-details" data-panel tabindex="-1" aria-label="Details" hidden></aside>
      </div>
    </div>`,
  });
});

mediaPages.post("/upload", (c) => {
  const { me, broker, page } = c.var;
  const files = [formData(c).files ?? []].flat().filter((f): f is File => typeof f !== "string");
  const asJson = c.req.header("accept") === "application/json";
  return (async () => {
    const added: (ReturnType<typeof imageJson> & { already: boolean })[] = [];
    const failed: { name: string; why: string }[] = [];
    const before = new Set<string>();
    const { folder } = formData(c);
    for (const file of files) {
      try {
        const started = new Date().toISOString();
        const m = broker.images.create(me, {
          bytes: new Uint8Array(await file.arrayBuffer()),
          filename: file.name,
          pdfs: true,
        });
        // The same picture twice is one image in the library, so say it was there.
        added.push({ ...imageJson(m), already: m.createdAt < started || before.has(m.id) });
        before.add(m.id);
        // One that was here already stays in the folder it's in.
        if (typeof folder === "string" && folder && !m.folder)
          broker.images.move(me, [m.id], folder);
        // Smaller copies for phones; an image that can't be resized still uploads.
        if (!m.widths.length) await makeMediaSizes(broker, m);
      } catch (err) {
        failed.push({
          name: file.name,
          why: isContentFlurryError(err) ? `${err.message} ${err.fix}` : "It couldn't be added.",
        });
      }
    }
    if (asJson) return json(c, { added, failed });
    if (!failed.length && added.length === 1)
      return c.redirect(`/admin/media/${added[0]?.id}?added=1`, 303);
    if (!failed.length)
      return c.redirect(
        imagesAddress(typeof folder === "string" ? { folder: folder.trim() } : {}),
        303,
      );
    return page(c, {
      title: "Some files weren't added",
      status: 400,
      body: html`<section class="card"><ul>${failed.map((f) => html`<li>${f.name}: ${f.why}</li>`)}</ul>
        <p>${added.length ? `${added.length} other ${added.length === 1 ? "file was" : "files were"} added. ` : ""}<a href="/admin/media">Back to your media</a></p>
          </section>`,
    });
  })();
});

mediaPages.post("/folder", (c) => {
  const { me, broker } = c.var;
  const { from, to } = formData(c);
  const folder = broker.images.renameFolder(me, String(from ?? ""), String(to ?? ""));
  return c.redirect(imagesAddress({ folder, done: "updated" }), 303);
});

mediaPages.post("/tag", (c) => {
  const { me, broker } = c.var;
  const { from, to } = formData(c);
  const tag = broker.images.renameTag(me, String(from ?? ""), String(to ?? ""));
  return c.redirect(imagesAddress({ tag, done: "updated" }), 303);
});

mediaPages.post("/bulk", (c) => {
  const { me, broker, page } = c.var;
  const body = formData(c);
  const ids = [body.ids ?? []].flat().map(String).slice(0, 1000);
  const view = Object.fromEntries(new URLSearchParams(String(body.view ?? "")));
  const back = (with_: Record<string, string> = {}) =>
    c.redirect(imagesAddress({ ...view, ...with_ }), 303);
  if (!ids.length) return back({ done: "pickSome" });
  if (body.action === "out" || body.action === "move") {
    const to = body.action === "move" ? String(body.to ?? "") : "";
    if (body.action === "move" && !to.trim()) throw new ContentFlurryError("CF-MED009");
    broker.images.move(me, ids, to);
    return back({ done: to ? "imagesMoved" : "imagesOut" });
  }
  if (body.action === "tag") {
    const add = tagsIn(body.to);
    if (!add.length) throw new ContentFlurryError("CF-MED010");
    broker.images.tag(me, ids, { add });
    return back({ done: "imagesTagged" });
  }
  if (body.action === "untag") {
    broker.images.tag(me, ids, { remove: [view.tag ?? ""] });
    return back({ done: "imagesUntagged" });
  }
  if (body.action !== "delete") return back();
  const left: { m: Media; why: string }[] = [];
  for (const id of ids) {
    const m = imageAt(c, id);
    // One that went there meanwhile is where it should be.
    if (m.deletedAt) continue;
    try {
      broker.images.trash(me, id);
    } catch (err) {
      if (!isContentFlurryError(err)) throw err;
      left.push({
        m,
        why:
          err.code === "CF-MED003"
            ? "It's still on a page. Open it to see where, or to take it out everywhere."
            : "You didn't add it, and your role can't delete other people's.",
      });
    }
  }
  if (!left.length) return back({ done: "imagesTrashed" });
  const gone = ids.length - left.length;
  const count = (n: number) => (n === 1 ? "1 file" : `${n} files`);
  return page(c, {
    title: "Some files stayed",
    heading: html`${count(left.length)} stayed`,
    body: html`<section class="card">
      <p>${gone ? `${count(gone)} moved to the trash, where you can bring ${gone === 1 ? "it" : "them"} back for ${trashDays} days.` : "Nothing was deleted."}</p>
        <ul>${left.map(({ m, why }) => html`<li><a href="/admin/media/${m.id}/change">${m.alt.trim() || m.filename}</a>: ${why}</li>`)}</ul>
        <p><a href="${imagesAddress(view)}">Back to your media</a></p></section>`,
  });
});

mediaPages.get("/:id", (c) => {
  const { me, broker, page, hidden } = c.var;
  const m = imageAt(c, c.req.param("id"));
  const used = broker.images.uses(me, m.id);
  const isPublic = broker.images.isPublic(m.id);
  const access = isPublic
    ? m.open
      ? "Public. Anyone with its address can open it."
      : "Public. A live page uses it."
    : broker.images.isForMembers(m.id)
      ? "For members. A page only they can open uses it."
      : "Private. Only people who work on the site can open it.";
  const edits = mayAddImages(c);
  const pdf = !isPicture(m);
  return page(c, {
    title: m.filename,
    heading: false,
    back: ["Media", "/admin/media"],
    body: html`${c.req.query("added") ? html`<p class="notice">Added. ${pdf ? "Give it a title below, then link to it from a page." : "Describe it below so readers who can't see it know what it shows."}</p>` : ""}
        <div class="image-page" data-details>
          <a class="image-stage" href="${m.url}" target="_blank" rel="noopener" aria-label="Open ${m.filename}${pdf ? "" : " in full size"}">${pdf ? sheet(m) : html`<img src="${m.url}" ${m.srcset ? html`srcset="${m.srcset}" sizes="(min-width: 62rem) 44rem, 100vw"` : ""} ${m.width && m.height ? html`width="${m.width}" height="${m.height}"` : ""} alt="${m.alt}" />`}</a>
          <div class="image-info">
            <h1>${m.filename}</h1>
            <p class="muted">${[m.width && m.height ? `${m.width} × ${m.height}` : "", size(m.size), (m.mime.split("/")[1] ?? "").toUpperCase(), `added ${shortDate(m.createdAt).replace(/^Today/, "today")}`].filter(Boolean).join(" · ")}</p>
            <form method="post" action="/admin/media/${m.id}" data-image-form>
              ${hidden(c)}
              ${
                pdf
                  ? html`<div class="field"><label for="alt">Title</label>
                <input id="alt" name="alt" value="${m.alt}" maxlength="500" ${edits ? "" : "readonly"} />
                <small class="muted">What a link to it says, unless you select your own words first. Without a title, that's the file's name.</small></div>`
                  : html`<div class="field"><label for="alt">Description</label>
                <textarea id="alt" name="alt" rows="3" maxlength="500" ${edits ? "" : "readonly"}>${m.alt}</textarea>
                <small class="muted">What it shows, in a sentence, for people who can't see it. Leave it empty only if it's decoration.</small></div>
              <div class="field"><label for="caption">Caption</label>
                <input id="caption" name="caption" value="${m.caption}" maxlength="1000" ${edits ? "" : "readonly"} />
                <small class="muted">Shown under it when it's added to a post. Posts that already have it keep their own words.</small></div>`
              }
              <div class="field"><label for="folder">Folder</label>
                <input id="folder" name="folder" value="${m.folder}" maxlength="60" list="folders" autocomplete="off" ${edits ? "" : "readonly"} />
                <datalist id="folders">${broker.images.folders(me).map((f) => (f.name ? html`<option value="${f.name}"></option>` : ""))}</datalist>
                <small class="muted">To find it again. Choose one you have, or type a new name. Visitors never see it.</small></div>
              <div class="field"><label for="tags">Tags</label>
                <input id="tags" name="tags" value="${m.tags.join(", ")}" autocomplete="off" ${edits ? "" : "readonly"} />
                <small class="muted">Also to find it again, with commas between them, such as Winter, Team. Visitors never see them.</small></div>
              ${
                edits && !pdf
                  ? html`<fieldset class="focus" data-focus><legend>What stays in view</legend>
                <small class="muted">Designs often crop pictures, such as
                  in a list of posts. <span data-focus-how hidden>Click the part that matters most, such as a face.</span></small>
                <div class="focus-pad" data-focus-pad hidden><img src="${m.url}" ${m.srcset ? html`srcset="${m.srcset}" sizes="23rem"` : ""} alt="" /><span class="focus-dot"></span></div>
                <label>Left to right <input type="range" name="focusX" min="0" max="100" step="10" value="${m.focus.x}" /></label>
                <label>Top to bottom <input type="range" name="focusY" min="0" max="100" step="10" value="${m.focus.y}" /></label>
                <div class="focus-crops" data-focus-crops hidden aria-hidden="true">${["Wide", "Square", "Tall"].map((shape) => html`<figure><img class="${shape.toLowerCase()}" src="${m.url}" ${m.srcset ? html`srcset="${m.srcset}" sizes="10rem"` : ""} alt="" /><figcaption>${shape}</figcaption></figure>`)}</div>
              </fieldset>`
                  : ""
              }
              ${
                broker.may(me, "publish", "images")
                  ? html`<div class="field"><label for="open">Who can open it</label>
                <select id="open" name="open">
                  <option value="0" ${m.open ? "" : "selected"}>Your team, until a live page uses it</option>
                  <option value="1" ${m.open ? "selected" : ""}>Anyone with its address</option>
                </select>
                <small class="muted">Now: ${access} Choose “Anyone” to link to it from an email or another site.</small></div>`
                  : html`<p class="muted">${access}</p>`
              }
              ${edits ? html`<div class="actions"><button class="primary">Save</button><button class="save-next" name="_next" value="1" data-save-next hidden>Save and next</button></div>` : ""}
            </form>
            ${
              m.deletedAt
                ? html`<p class="notice">This file is in the trash. <a href="/admin/trash?type=${imageKind}">Bring it back from there</a>.</p>`
                : edits
                  ? html`<p class="image-do"><a class="button" href="/admin/media/${m.id}/change">${broker.images.mayTrash(me, m.id) ? "Replace or delete" : "Replace"}</a></p>`
                  : ""
            }
            <h2>Used in</h2>
            ${
              used.length
                ? html`<ul>${used.map((u) => html`<li>${u.opens ? html`<a href="/admin/edit/${u.id}">${u.title}</a>` : u.title} <span class="muted">${typeWords(broker).singular(u.type).toLowerCase()}${u.live ? ", live" : ", draft"}</span></li>`)}</ul>`
                : html`<p class="muted">Nothing yet. In the editor, choose ${pdf ? "PDF to link to it" : "Image to add it to a post"}.</p>`
            }
            <h2>Address</h2>
            <div class="copy-row"><input readonly value="${m.url}" aria-label="Its address" /><button type="button" data-copy hidden>Copy</button></div>
          </div>
        </div>`,
  });
});

// Replacing and deleting share a page, since someone deleting a picture that's in use usually
// wants one or the other everywhere it shows.
mediaPages.get("/:id/change", (c) => {
  const { me, broker, page, hidden, mediaInput } = c.var;
  const m = imageAt(c, c.req.param("id"));
  if (m.deletedAt || !mayAddImages(c)) return c.redirect(`/admin/media/${m.id}`, 303);
  const used = broker.images.uses(me, m.id);
  const live = used.filter((u) => u.live).length;
  const places = used.length === 1 ? "1 place" : `${used.length} places`;
  const deletes = broker.images.mayTrash(me, m.id);
  const pdf = !isPicture(m);
  const linked = m.open
    ? html`<p class="muted">Anyone with its address can open this file, so an email or another site may link to it.</p>`
    : "";
  return page(c, {
    title: deletes ? "Replace or delete" : "Replace",
    heading: false,
    back: [m.filename, `/admin/media/${m.id}`],
    body: html`<div class="change-head">${pdf ? "" : html`<img src="${m.url}" alt="${m.alt}" />`}<div><h1>${deletes ? "Replace or delete" : "Replace"} ${m.filename}</h1>
          <p class="lede">${used.length ? `It's used in ${places}${!live ? ", none of them live" : live === used.length ? (live === 1 ? ", which is live" : ", all live") : `, ${live} of them live`}.` : "Nothing uses it."}</p>
            </div>
            </div>
        ${
          used.length
            ? html`<details class="card" ${used.length <= 8 ? "open" : ""}>
              <summary>Where it's used</summary>
              <ul>${used.map((u) => html`<li>${u.opens ? html`<a href="/admin/edit/${u.id}">${u.title}</a>` : u.title} <span class="muted">${typeWords(broker).singular(u.type)}, ${u.live ? "live" : "draft"}</span></li>`)}</ul>
              </details>
              <form method="post" action="/admin/media/${m.id}/replace" class="card">${hidden(c)}
                <h2>Replace it everywhere</h2>
                <p>Pick another ${pdf ? "PDF" : "image"}, or add a new one. It takes this one's place in ${places}.${live ? " Live pages change straight away." : ""}</p>
                ${mediaInput("to", "to", { kind: "media", label: pdf ? "New PDF" : "New image", accept: [pdf ? m.mime : "image/*"], required: true } as FieldDef & { kind: "media" }, null, "")}
                ${
                  m.open
                    ? html`${linked}<p class="muted">Those links keep showing this one, so it
                  stays in your library.</p>`
                    : deletes
                      ? html`<p class="muted">This one then goes to the trash for ${trashDays} days.</p>`
                      : ""
                }
                <div class="actions"><button class="primary">Replace everywhere</button></div></form>`
            : ""
        }
        ${
          deletes
            ? html`<form method="post" action="/admin/media/${m.id}/delete" class="card">${hidden(c)}
                <h2>${used.length ? "Remove it everywhere and delete it" : "Delete it"}</h2>
                <p>${used.length ? `It's taken out of ${places}, then goes to the trash.${live ? " Live pages change straight away." : ""}` : "It goes to the trash."} You can bring it back for ${trashDays} days.${used.length ? " To put it back on a page, open that page's history and restore the version from before." : ""}</p>
                ${linked}
                <input type="hidden" name="everywhere" value="${used.length ? "1" : ""}" />
                <div class="actions"><button class="danger" ${used.length ? html`data-confirm="Remove this ${pdf ? "PDF" : "image"} from ${places} and delete it?${live ? " Live pages change straight away." : ""}" data-danger` : ""}>${used.length ? "Remove everywhere and delete" : "Move to trash"}</button></div>
                  </form>`
            : ""
        }`,
  });
});

/** Where an image is still used, for someone to finish by hand. */
const stillUsed = (c: Context<AdminEnv>, m: Media, done: ImageSwap, what: string) => {
  const { page } = c.var;
  return page(c, {
    title: "Still used in some places",
    heading: html`Still used in ${done.left.length === 1 ? "1 place" : `${done.left.length} places`}`,
    back: [m.filename, `/admin/media/${m.id}`],
    body: html`<section class="card">
      <p>${done.changed ? `${what} in ${done.changed === 1 ? "1 place" : `${done.changed} places`}. ` : "Nothing was changed. "}These are left, so it's still in your library:</p>
        <ul>${done.left.map((l) => html`<li>${l.id ? html`<a href="/admin/edit/${l.id}">${l.title}</a>` : l.title}: ${l.why}</li>`)}</ul></section>`,
  });
};

mediaPages.post("/:id/replace", (c) => {
  const { me, broker } = c.var;
  const to = formData(c).to;
  const id = c.req.param("id");
  if (typeof to !== "string" || !to)
    return c.redirect(`/admin/media/${id}/change?done=pickImage`, 303);
  const m = imageAt(c, id);
  const done = broker.images.swap(me, id, to);
  if (done.left.length) return stillUsed(c, m, done, "Replaced");
  if (!m.open && broker.images.mayTrash(me, id)) broker.images.trash(me, id);
  return c.redirect(`/admin/media/${encodeURIComponent(to)}?done=imageReplaced`, 303);
});

mediaPages.post("/:id/delete", (c) => {
  const { me, broker } = c.var;
  const id = c.req.param("id");
  const m = imageAt(c, id);
  // Only what the page said: if it came into use meanwhile, the refusal says so.
  if (formData(c).everywhere === "1" && broker.images.mayTrash(me, id)) {
    const done = broker.images.swap(me, id, null);
    if (done.left.length) return stillUsed(c, m, done, "Removed");
  }
  broker.images.trash(me, id);
  return c.redirect("/admin/media?done=imageTrashed", 303);
});

mediaPages.post("/:id", (c) => {
  const { me, broker } = c.var;
  const body = formData(c);
  const m = broker.images.update(me, c.req.param("id"), {
    ...(typeof body.alt === "string" ? { alt: body.alt } : {}),
    ...(typeof body.caption === "string" ? { caption: body.caption } : {}),
    ...(body.focusX && body.focusY
      ? { focus: { x: Number(body.focusX), y: Number(body.focusY) } }
      : {}),
    ...(typeof body.open === "string" ? { open: body.open === "1" } : {}),
  });
  if (typeof body.folder === "string") broker.images.move(me, [m.id], body.folder);
  if (typeof body.tags === "string") {
    const now = tagsIn(body.tags);
    broker.images.tag(me, [m.id], { add: now, remove: m.tags.filter((t) => !now.includes(t)) });
  }
  if (c.req.header("accept") === "application/json") return json(c, imageJson(m));
  return c.redirect(`/admin/media/${m.id}?done=updated`, 303);
});
