import { formOf } from "@contentflurry/collections/forms";
import {
  type Audience,
  audiences,
  autosaveMessage,
  type ContentCheck,
  ContentFlurryError,
  checkContent,
  checkOf,
  covers,
  type Data,
  type Doc,
  gettingInTheWay,
  isContentFlurryError,
  typeName as label,
  mailingWaitMinutes,
  previewPath,
  themeSettingsFor,
  toProblem,
  type Unmet,
} from "@contentflurry/core";
import { type ContentType, type FieldDef, isCollection, startingData } from "@contentflurry/schema";
import { docToMarkdown } from "@contentflurry/text";
import { fromZoned } from "@contentflurry/time-zones";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import { clockZone, localTime, when } from "../../dates.ts";
import { diffText } from "../../diff.ts";
import type { AdminEnv } from "../../env.ts";
import { type Html, icon, statusLabel, typeWords } from "../../html.ts";
import { describePictures, readFields } from "../../read-form.ts";
import { formData, json, problem } from "../../session.ts";

// The side panel groups a post's settings by what they are for, so writing stays in the main
// column and the rest is found in one predictable place.
type SideGroup = "summary" | "organize" | "address";
const sideGroup = (name: string, f: FieldDef): SideGroup | null => {
  if (f.kind === "richText" || name === "title" || name === "name") return null;
  if (f.kind === "media" || /excerpt|summary|description|subtitle/i.test(name)) return "summary";
  if (f.kind === "slug" || f.kind === "datetime" || f.kind === "url" || /seo|canonical/i.test(name))
    return "address";
  return "organize";
};
const sideGroups: [SideGroup, string, boolean][] = [
  ["summary", "Summary", true],
  ["organize", "Organize", true],
  ["address", "Address and date", false],
];

/**
 * The parts of the form for an item of `type` (the collections library's `formOf`). A kind that's
 * never published has no Publishing section, so no publish buttons, schedule or history.
 */
const formFor = (broker: Broker, type: string, shown?: (field: string) => boolean) =>
  formOf(
    type,
    Object.fromEntries(
      Object.entries(broker.types).map(([name, def]) => [
        name,
        { ...def, drafts: broker.keepsVersions(name) },
      ]),
    ),
    shown,
  );

/** Writing: the page for one item, saving it, and everything that decides when and for whom it's live. */
export const editorPages = new Hono<AdminEnv>();
type Broker = AdminEnv["Variables"]["broker"];

const titled = (broker: Broker, { data, slug, type }: Doc): string =>
  typeWords(broker).titleOf({ ...data, slug, type });

/** A kind people edit here. A plugin fills what it manages itself, so that has no form. */
const typeToEdit = (broker: Broker, type: string): ContentType | undefined =>
  broker.managedBy(type) === "admin" ? broker.types[type] : undefined;

editorPages.get("/singleton/:type", async (c) => {
  const { content } = c.var;
  const type = c.req.param("type");
  const existing = await content.of(type).get({ query: {} }, { drafts: true });
  return c.redirect(existing ? `/admin/edit/${existing.id}` : `/admin/new/${type}`);
});

editorPages.get("/new/:type", (c) => {
  const { broker, me, notFor, page } = c.var;
  const type = c.req.param("type");
  const def = typeToEdit(broker, type);
  if (!def) return c.notFound();
  if (!broker.mayCreate(me, type))
    return notFor(
      c,
      `make a ${typeWords(broker).singular(type).toLowerCase()}`,
      `content:write:${type}`,
    );
  const visual = c.req.query("markdown") === undefined;
  return page(c, {
    title: `New ${typeWords(broker).singular(type)}`,
    heading: false,
    frames: type === "design",
    script: visual && "editor",
    body: editor(c, type, def, null, visual),
  });
});

// Two versions side by side: rich text with words added and removed marked, other fields as
// before and after. Defaults to the version before the current one against the current one.
editorPages.get("/versions/:id", async (c) => {
  const { broker, content, me, page, who, button } = c.var;
  const id = c.req.param("id");
  const type = broker.typeOf(id);
  const item = content.of(type);
  const now = await item.get(id, { drafts: true });
  if (!now) return c.notFound();
  const def = broker.types[type] as ContentType;
  const history = await item.versions(id);
  const current = history.find((v) => v.current) ?? history[0];
  const to = history.find((v) => v.id === c.req.query("to")) ?? current;
  const from =
    history.find((v) => v.id === c.req.query("from")) ??
    history[history.findIndex((v) => v.id === to?.id) + 1] ??
    to;
  if (!to || !from) return c.notFound();
  const before: Data = await item.version(id, from.id);
  const after: Data = await item.version(id, to.id);
  const name = (v: (typeof history)[number]) =>
    `${when(v.createdAt)}, ${who(v.createdBy)}${v.published ? " (live)" : ""}${v.current ? " (current)" : ""}`;
  const show = (value: unknown): string =>
    value === null || value === undefined || value === ""
      ? ""
      : typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : JSON.stringify(value);
  const changes = Object.entries(def.fields).flatMap(([field, f]) => {
    const words = (value: unknown) =>
      f.kind === "richText" ? docToMarkdown(value ?? null) : show(value);
    const a = words(before[field]);
    const b = words(after[field]);
    if (a === b) return [];
    const title = f.label ?? label(field);
    if (f.kind === "richText" || (f.kind === "text" && f.multiline)) {
      return [
        html`<section class="card diff"><h2>${title}</h2><div class="diff-text">${diffText(
          a,
          b,
        ).map((piece) =>
          piece.kind === "same"
            ? piece.text
            : piece.kind === "added"
              ? html`<ins>${piece.text}</ins>`
              : html`<del>${piece.text}</del>`,
        )}</div></section>`,
      ];
    }
    return [
      html`<section class="card diff">
        <h2>${title}</h2>
        <dl class="before-after">
        <dt>Before</dt>
        <dd>${a || html`<span class="muted">Empty</span>`}</dd>
        <dt>After</dt>
        <dd>${b || html`<span class="muted">Empty</span>`}</dd>
        </dl>
        </section>`,
    ];
  });
  const pick = (field: string, chosen: string) =>
    html`<select name="${field}" id="v-${field}">${history.map(
      (v) => html`<option value="${v.id}" ${v.id === chosen ? "selected" : ""}>${name(v)}</option>`,
    )}</select>`;
  return page(c, {
    title: `Compare versions · ${String(now.title ?? now.name ?? type)}`,
    heading: "Compare versions",
    back: ["Back to editing", `/admin/edit/${id}`],
    body: html`<form method="get" class="card compare-pick">
          <label for="v-from">Older</label>${pick("from", from.id)}
          <label for="v-to">Newer</label>${pick("to", to.id)}
          <button>Compare</button>
        </form>
        <p class="muted diff-key"><ins>Added</ins> <del>Removed</del></p>
        ${changes.length ? changes : html`<p class="card">These two versions are the same${broker.fieldAccess(me, { id }).read === "all" ? "" : " in the fields you can see"}.</p>`}
        ${to.current ? "" : html`<p>${button(c, `/admin/restore/${id}/${to.id}`, "Restore the newer one as a draft")}</p>`}`,
  });
});

// The draft preview at phone, tablet or full width. Radio buttons switch the frame's width, so
// no script is needed.
editorPages.get("/preview/:id", (c) => {
  const { broker, me, page, secret, now } = c.var;
  const doc = broker.get(me, c.req.param("id"), { drafts: true });
  if (!broker.previews.shows(me, doc.id))
    throw new ContentFlurryError("CF-AUTH007", {
      principal: me.name,
      action: `preview this ${doc.type}`,
      reason: "a preview shows fields that your role doesn't open",
    });
  const src = previewPath(secret, doc.id, me.id, now() + 86_400_000);
  const sizes = [
    ["phone", "Phone", "390px"],
    ["tablet", "Tablet", "820px"],
    ["full", "Full width", "100%"],
  ] as const;
  return page(c, {
    title: `Preview · ${String(doc.data.title ?? doc.data.name ?? doc.type)}`,
    heading: false,
    frames: true,
    body: html`<div class="device-preview">
        ${sizes.map(([id], i) => html`<input type="radio" name="device" id="device-${id}" ${i === 0 ? "checked" : ""} />`)}
        <div class="device-bar">
          <a href="/admin/edit/${doc.id}">← Back to editing</a>
          <div class="device-pick" role="group" aria-label="Screen size">
            ${sizes.map(([id, name]) => html`<label for="device-${id}">${name}</label>`)}
          </div>
          <a href="${src}" target="_blank" rel="noopener">Open in a new tab</a>
        </div>
        <div class="device-stage">
          <iframe src="${src}" title="Preview of the draft"></iframe>
        </div>
      </div>`,
  });
});

editorPages.get("/edit/:id", (c) => {
  const { broker, me, page } = c.var;
  const doc = broker.get(me, c.req.param("id"), { drafts: true });
  const def = typeToEdit(broker, doc.type);
  if (!def) return c.redirect(`/admin/content/${doc.type}`);
  const visual = c.req.query("markdown") === undefined;
  return page(c, {
    title: titled(broker, doc),
    heading: false,
    frames: doc.type === "design",
    script: visual && "editor",
    body: editor(c, doc.type, def, doc, visual),
  });
});

// The "Shared with" field. It isn't part of the content, so it never goes into versions, where
// restoring an old one would bring back access. Only what changed on this page is applied, so a
// page left open can't share again with someone who was taken off elsewhere.
const saveSharing = (c: Context<AdminEnv>, id: string, body: Record<string, unknown>) => {
  const { broker, me } = c.var;
  if (typeof body._share_was !== "string") return;
  const was = new Set(body._share_was.split(",").filter(Boolean));
  const now = new Set([body._share ?? []].flat().map(String).filter(Boolean));
  if (was.size === now.size && [...was].every((p) => now.has(p))) return;
  const current = (broker.sharing.find(me, { id }) ?? []).filter((p) => p.shared).map((p) => p.id);
  const kept = current.filter((p) => now.has(p) || !was.has(p));
  broker.sharing.set(me, id, [...kept, ...[...now].filter((p) => !was.has(p))]);
};

// Who can open a page that isn't live yet. Like sharing, only a change made on this page counts.
// A live page has its own button instead: saving a draft, or an autosave, never opens it to anyone.
const saveAudience = (c: Context<AdminEnv>, id: string, body: Record<string, unknown>) => {
  const { broker, me } = c.var;
  const audience = audiences.find((a) => a === body._audience);
  if (!audience) return;
  const group = audience === "members" ? groupFrom(c, body._group) : null;
  if (audience === body._audience_was && (group ?? "") === (body._group_was ?? "")) return;
  if (broker.get(me, id, { drafts: true }).publishedVersionId) return;
  broker.sharing.setAudience(me, id, audience, group);
};

// Who it's by. An autosave leaves it alone, since a live page shows the new name at once.
const saveAuthor = (c: Context<AdminEnv>, id: string, body: Record<string, unknown>) => {
  const { broker, me } = c.var;
  const author = body._author;
  if (typeof author !== "string" || !author || author === body._author_was) return;
  broker.sharing.setAuthor(me, id, author);
};

// The form leaves out fields someone's role doesn't let them change, so a missing one isn't
// read as emptied. The broker refuses any that are sent all the same.
const editable = (c: Context<AdminEnv>, type: string, id: string | undefined, data: Data): Data => {
  const { broker, me } = c.var;
  const { edit } = broker.fieldAccess(me, id ? { id } : type);
  return Object.fromEntries(Object.entries(data).filter(([name]) => covers(edit, name)));
};

editorPages.post("/save/:type", async (c) => {
  const { broker, content, currentThemeId, themeOptionsFrom, confirmFirst } = c.var;
  const type = c.req.param("type");
  const body = formData(c);
  const def = typeToEdit(broker, type);
  if (!def) return c.notFound();
  const id = typeof body._id === "string" && body._id ? body._id : undefined;
  const data = editable(c, type, id, describePictures(readFields(def, body), body));
  if (type === "design") {
    // Each theme keeps its own settings; this saves (or, with Reset, clears) the live theme's.
    const prev = id && (await content.design.get(id, { drafts: true }))?.themeSettings;
    const all = { ...(prev && typeof prev === "object" ? (prev as Data) : {}) };
    if (body._reset === "1") delete all[currentThemeId()];
    else all[currentThemeId()] = themeOptionsFrom(body);
    data.themeSettings = all;
  }
  // What's never published keeps no versions, so a save names none and has no message.
  const versioned = broker.keepsVersions(type);
  const doc = id
    ? await content
        .of(type)
        .update(
          id,
          data,
          versioned ? { version: String(body._version), message: "Edited in the admin" } : {},
        )
    : await content.of(type).create(data, versioned ? { message: "Created in the admin" } : {});
  saveSharing(c, doc.id, body);
  saveAudience(c, doc.id, body);
  saveAuthor(c, doc.id, body);
  if (body._then === "publish") {
    try {
      await content.of(type).publish(doc.id, { heed: true });
    } catch (err) {
      // The draft is saved, so only publishing is left to do.
      if (isContentFlurryError(err, "CF-AUTH008"))
        return confirmFirst(c, err, { action: `/admin/publish/${doc.id}` });
      throw err;
    }
  }
  return c.redirect(
    `/admin/edit/${doc.id}?done=${body._then === "publish" ? "published" : body._reset === "1" ? "reset" : versioned ? "saved" : "updated"}`,
  );
});

// The edit page's script saves a draft a few seconds after typing stops. Same checks as a
// normal save (session, form token, permissions, version); the broker merges autosaves into one
// version per writing session, which only it knows, so this is the one save that asks it directly.
editorPages.post("/autosave/:type", (c) => {
  const { broker, me } = c.var;
  const type = c.req.param("type");
  const body = formData(c);
  const def = typeToEdit(broker, type);
  if (!def) return c.notFound();
  try {
    const id = typeof body._id === "string" && body._id ? body._id : undefined;
    const data = editable(c, type, id, describePictures(readFields(def, body), body));
    const doc = id
      ? broker.updateDraft(me, id, data, {
          baseVersionId: String(body._version),
          autosave: true,
        })
      : broker.createDraft(me, type, data, { message: autosaveMessage });
    saveSharing(c, doc.id, body);
    saveAudience(c, doc.id, body);
    return json(c, {
      id: doc.id,
      versionId: doc.versionId,
      edit: `/admin/edit/${doc.id}`,
      status: doc.status,
      statusLabel: statusLabel(doc.status),
      checks: broker.keepsVersions(type) ? String(checksPanel(c, doc)) : "",
      slug: doc.data.slug ?? "",
    });
  } catch (err) {
    if (!isContentFlurryError(err)) throw err;
    return problem(c, toProblem(err));
  }
});

const action = (path: string, done: string, run: (id: string, c: Context<AdminEnv>) => unknown) =>
  editorPages.post(path, async (c) => {
    const id = c.req.param("id") as string;
    await run(id, c);
    return c.redirect(`/admin/edit/${id}?done=${done}`);
  });
action("/publish/:id", "published", (id, c) =>
  c.var.content.of(c.var.broker.typeOf(id)).publish(id, { heed: formData(c).anyway !== "1" }),
);
action("/unpublish/:id", "unpublished", (id, c) =>
  c.var.content.of(c.var.broker.typeOf(id)).unpublish(id),
);
for (const audience of audiences)
  action(`/audience/:id/${audience}`, `for-${audience}`, (id, c) =>
    c.var.broker.sharing.setAudience(
      c.var.me,
      id,
      audience,
      audience === "members" ? groupFrom(c, formData(c)._group) : null,
    ),
  );
/** A group of members, or null for every member. */
const groupFrom = (c: Context<AdminEnv>, value: unknown): string | null => {
  const { broker } = c.var;
  return (typeof value === "string" && broker.groups.get(value)?.name) || null;
};
// The time comes from a datetime-local field, which has no time zone: it's the time where the site is.
action("/schedule/:id", "scheduled", (id, c) => {
  const at = formData(c).publish_at;
  c.var.broker.schedule.publishAt(
    c.var.me,
    id,
    fromZoned(typeof at === "string" ? at : "", clockZone()),
  );
});
action("/unschedule/:id", "unscheduled", (id, c) => c.var.broker.schedule.cancel(c.var.me, id));
action("/discard/:id", "discarded", (id, c) =>
  c.var.content.of(c.var.broker.typeOf(id)).discard(id),
);
action("/restore/:id/:version", "restored", (id, c) =>
  c.var.content.of(c.var.broker.typeOf(id)).revert(id, c.req.param("version") as string),
);

function editor(
  c: Context<AdminEnv>,
  type: string,
  def: ContentType,
  doc: Doc | null,
  visual: boolean,
): Html {
  const {
    broker,
    button,
    currentThemeId,
    currentThemeName,
    declaredOptions,
    fieldInput,
    fieldShown,
    hidden,
    manages,
    me,
    menuInput,
    now,
    options,
    secret,
    settingsPicker,
    who,
  } = c.var;
  const { publishing } = formFor(broker, type);
  const history = doc && publishing ? broker.history.find(me, doc.id) : [];
  const schedule = doc && publishing ? broker.schedule.of(me, doc.id) : null;
  const live = publishing && doc?.publishedVersionId ? broker.get(me, doc.id) : null;
  const access = broker.fieldAccess(me, doc ? { id: doc.id } : type);
  const previewUrl =
    doc && publishing && broker.previews.shows(me, doc.id)
      ? previewPath(secret, doc.id, me.id, now() + 86_400_000)
      : null;
  // Writing fields stay in the main column; settings such as the address, dates, categories and
  // the cover go in a Details panel beside it. Design and menus keep their own single column.
  const settings = type === "design" ? declaredOptions() : {};
  // The order of all of each type is put on that type's page.
  const fields = Object.entries(def.fields).filter(
    ([n]) => covers(access.read, n) && !(type === "branding" && n === "orders"),
  );
  const render = ([name, field]: [string, FieldDef]) =>
    !covers(access.edit, name)
      ? fieldShown(name, field, doc?.data[name])
      : type === "design" && name === "themeSettings"
        ? settingsPicker(settings, themeSettingsFor(doc?.data, currentThemeId()))
        : type === "menus" && name === "items"
          ? menuInput(doc?.data[name])
          : fieldInput(name, field, (doc?.data ?? startingData(def))[name], {
              following: doc?.publishedVersionId ? "" : (def.titleField ?? "title"),
            });
  // The Write / Details / Status tabs are for things you write: a type with a body to fill in.
  // Settings, menus and the design form stay one plain form.
  const split = Object.values(def.fields).some((f) => f.kind === "richText");
  const groupOf = ([n, f]: [string, FieldDef]) => (split ? sideGroup(n, f) : null);
  const title =
    type === "design"
      ? `Customize ${currentThemeName}`
      : type === "branding"
        ? "Site settings"
        : doc
          ? titled(broker, doc)
          : `New ${typeWords(c.var.broker).singular(type).toLowerCase()}`;
  const back =
    type === "design"
      ? { href: "/admin/theme", label: "Theme" }
      : isCollection(def)
        ? { href: `/admin/content/${type}`, label: typeWords(c.var.broker).plural(type) }
        : null;
  if (split)
    return writer(c, type, def, doc, visual, {
      history,
      schedule,
      live,
      previewUrl,
      back,
      access,
      publishing,
    });
  return html`<div class="edit-head">
      <div>
        ${back ? html`<a class="back" href="${back.href}">← ${back.label}</a>` : ""}
        <h1>${title}</h1>
        ${
          doc
            ? html`<p class="meta">${!publishing ? "" : schedule ? html`<span class="badge scheduled">Scheduled</span>` : html`<span class="badge ${doc.status}">${statusLabel(doc.status)}</span>`}
              <span>Last saved ${when(doc.updatedAt)} by ${who(history.find((v) => v.current)?.createdBy ?? doc.createdBy)}</span></p>`
            : ""
        }
      </div>
      <div class="head-actions">
        ${doc && previewUrl ? html`<a class="button" href="/admin/preview/${doc.id}">Preview</a>` : ""}
        ${live?.slug && def.route ? html`<a class="button" href="${def.route.replace(":slug", live.slug)}" target="_blank" rel="noopener">View live</a>` : ""}
      </div>
    </div>
    <div class="${split ? "editor" : type === "design" && options.site ? "grid design-grid" : "grid"}">
      <form method="post" action="/admin/save/${type}" id="doc-form" class="${split ? "doc-form" : "card"}" ${type === "design" && options.site ? "data-live-preview" : ""}>
        ${hidden(c)}
        <input type="hidden" name="_id" value="${doc?.id ?? ""}" />
        <input type="hidden" name="_version" value="${doc?.versionId ?? ""}" />
        ${
          split
            ? html`<div class="card main-fields">${fields.filter((e) => !groupOf(e)).map(render)}</div>
              ${
                fields.some(groupOf)
                  ? html`<div class="side-fields">${sideGroups.map(([g, heading, open]) => {
                      const mine = fields.filter((e) => groupOf(e) === g);
                      return mine.length
                        ? html`<details class="card side-group" ${open ? "open" : ""}><summary>${heading}</summary>${mine.map(render)}</details>`
                        : "";
                    })}</div>`
                  : ""
              }`
            : html`${formFor(broker, type, (n) => fields.some(([m]) => m === n)).groups.map(
                ({ heading, fields: mine }) =>
                  html`${heading ? html`<h2 class="field-group">${heading}</h2>` : ""}${mine.map((n) => render([n, def.fields[n] as FieldDef]))}`,
              )}${shareField(c, type, doc)}${limitedNote(c, type, def, access)}`
        }
        <div class="actions ${split ? "card form-actions" : ""}" ${type === "design" && !Object.keys(settings).length ? "hidden" : ""}>
          ${type === "design" && options.site ? html`<button formaction="/admin/design/preview" formmethod="get" formtarget="design-preview" formnovalidate class="apply">Preview changes</button>` : ""}
          <button name="_then" value="save" ${publishing ? "" : html`class="primary"`}>${publishing ? "Save draft" : "Save"}</button>
          ${publishing && broker.may(me, "publish", doc ? { id: doc.id } : type) ? html`<button name="_then" value="publish" class="primary">Save and publish</button>` : ""}
          ${type === "design" ? html`<button name="_reset" value="1" formnovalidate class="quiet" data-confirm="Go back to this theme's default settings? You can still restore the old ones from the history." data-confirm-action="Reset to defaults">Reset to defaults</button>` : ""}
        </div>
      </form>
      ${type === "design" ? designPanel(c, doc) : ""}
      ${
        doc
          ? !publishing
            ? broker.may(me, "delete", doc)
              ? html`<aside class="card status-panel">${button(c, `/admin/trash/${doc.id}`, "Move to trash", "danger", "Move this to the trash? You can bring it back from Content, Trash for 30 days.")}</aside>`
              : ""
            : html`<aside class="card status-panel">
            <h2>Publishing</h2>
            <div class="stack">
              ${doc.draftVersionId && broker.may(me, "publish", doc) ? button(c, `/admin/publish/${doc.id}`, "Publish draft", "primary") : ""}
              ${
                schedule
                  ? html`<p>Publishes on its own at <strong>${localTime(schedule.publishAt)}</strong>, including your save from <strong>${localTime(history.find((v) => v.id === schedule.versionId)?.createdAt ?? schedule.publishAt)}</strong>. Saving again updates what goes live. If Claude changes it, the schedule is cancelled.</p>
                    ${broker.may(me, "publish", doc) ? button(c, `/admin/unschedule/${doc.id}`, "Cancel scheduled publish") : ""}`
                  : doc.draftVersionId && broker.may(me, "publish", doc)
                    ? html`<form method="post" action="/admin/schedule/${doc.id}" class="schedule">
                        ${hidden(c)}
                        <label>Publish later <input type="datetime-local" name="publish_at" required /></label>
                        <button>Schedule</button>
                      </form>`
                    : ""
              }
              ${doc.draftVersionId && doc.publishedVersionId ? button(c, `/admin/discard/${doc.id}`, "Discard changes", "", "Throw away the changes you haven't published? The live page stays as it is.") : ""}
              ${doc.publishedVersionId && broker.may(me, "publish", doc) ? button(c, `/admin/unpublish/${doc.id}`, "Unpublish") : ""}
              ${broker.may(me, "delete", doc) ? button(c, `/admin/trash/${doc.id}`, "Move to trash", "danger", "Move this to the trash? It comes off the site. You can bring it back from Content, Trash for 30 days.") : ""}
            </div>
            ${linkedHere(c, type, doc.id, (heading, body) => html`<h2>${heading}</h2>${body}`)}
            ${manages() ? html`<p><a href="/admin/access?item=${doc.id}">Check who can work on this</a></p>` : ""}
            <details class="history-group"><summary>History (${history.length})</summary>
            <ol class="history">
              ${history.map(
                (v) => html`<li>
                  <span>${v.message ?? "Saved"}${v.published ? html` <span class="badge published">live</span>` : ""}${v.current ? html` <span class="badge draft">current</span>` : ""}</span>
                  <span class="muted">${who(v.createdBy)} · ${when(v.createdAt)}</span>
                  ${v.current ? "" : html`<a class="button small" href="/admin/versions/${doc.id}?from=${v.id}">Compare with current</a>`}
                  ${v.current ? "" : button(c, `/admin/restore/${doc.id}/${v.id}`, "Restore as draft")}
                </li>`,
              )}
            </ol></details>
          </aside>`
          : ""
      }
    </div>`;
}

// The edit page has three tabs: Write (title, address and text), Details (summary, organizing)
// and Status, which the Publish button opens too. Radio buttons switch them, so no script is
// needed; one form holds all three, so one save keeps everything, and the Status tab's actions post
// that form to their own address.
function writer(
  c: Context<AdminEnv>,
  type: string,
  def: ContentType,
  doc: Doc | null,
  visual: boolean,
  ctx: {
    history: ReturnType<Broker["history"]["find"]>;
    schedule: ReturnType<Broker["schedule"]["of"]>;
    live: Doc | null;
    previewUrl: string | null;
    back: { href: string; label: string } | null;
    access: ReturnType<Broker["fieldAccess"]>;
    publishing: boolean;
  },
): Html {
  const { broker, fieldInput, fieldShown, hidden, manages, me, options, who } = c.var;
  const { history, schedule, live, previewUrl, back, access, publishing } = ctx;
  const people = [authorField(c, doc), shareField(c, type, doc)].filter(Boolean);
  const mayPublish = publishing && broker.may(me, "publish", doc ? { id: doc.id } : type);
  const fields = Object.entries(def.fields).filter(([n]) => covers(access.read, n));
  const value = (n: string) => (doc?.data ?? startingData(def))[n];
  const titleName =
    def.titleField ?? (def.fields.title ? "title" : def.fields.name ? "name" : null);
  const isSummary = (n: string, f: FieldDef) =>
    f.kind === "text" &&
    !f.group &&
    n !== titleName &&
    /excerpt|summary|description|subtitle/i.test(n);
  const inWriting = ([n, f]: [string, FieldDef]) =>
    n === titleName || f.kind === "richText" || isSummary(n, f);
  // The fields under a heading of their own, which get a section each.
  const own = formFor(broker, type, (n) =>
    fields.some(([m, f]) => m === n && f.kind !== "richText"),
  ).groups.filter(({ heading }) => heading);
  const rest = fields.filter((e) => !inWriting(e) && !e[1].group);
  const slugField = rest.find(([, f]) => f.kind === "slug");
  const urlFields = rest.filter(([, f]) => f.kind === "url");
  const dateFields = rest.filter(([, f]) => f.kind === "datetime");
  const mediaFields = rest.filter(([, f]) => f.kind === "media");
  // What it links to, such as its categories, beside what links to it (the form's links).
  const links = formFor(broker, type, (n) => rest.some(([m]) => m === n)).links;
  const linkFields = rest.filter(([n]) => links.includes(n));
  const otherFields = rest.filter(
    (e) =>
      e !== slugField &&
      !urlFields.includes(e) &&
      !dateFields.includes(e) &&
      !mediaFields.includes(e) &&
      !linkFields.includes(e),
  );
  const firstRich = fields.find(([, f]) => f.kind === "richText")?.[0];
  const field = ([n, f]: [string, FieldDef]) =>
    covers(access.edit, n)
      ? fieldInput(n, f, value(n), { visual, focus: n === firstRich })
      : fieldShown(n, f, value(n));
  const slug = typeof value("slug") === "string" ? String(value("slug")) : "";
  // Under the title, where it's seen while writing, and once more before publishing.
  const site = (options.publicUrl ?? "").replace(/^https?:\/\//, "");
  const path = def.route?.split(":slug")[0] ?? "";
  const before = path && `${site}${path}`;
  const addressLine = slugField
    ? html`<div class="address-line"><label for="f-slug">${def.route ? "Address" : (slugField[1].label ?? label("slug"))}</label>${
        covers(access.edit, "slug")
          ? html`<span class="address-box">${path ? html`<span id="f-slug-before">${path}</span>` : ""}<input id="f-slug" name="slug" ${path ? html`aria-describedby="f-slug-before"` : ""} value="${slug}" autocomplete="off" spellcheck="false" autocapitalize="none" ${live ? "" : html`data-follows="f-${titleName}"`} placeholder="made-from-the-title" /></span>`
          : html`<span class="address"><span class="muted">${path}</span><span id="f-slug">${slug}</span></span>`
      }${live?.slug && def.route ? html`<a href="${def.route.replace(":slug", live.slug)}" target="_blank" rel="noopener">View</a>` : ""}</div>`
    : "";
  const addressShown =
    slugField && def.route
      ? html`<p class="address"><span class="muted">${before}</span><strong data-slug>${slug || "made-from-the-title"}</strong></p>
        ${covers(access.edit, "slug") ? html`<label for="tab-write" class="button small" data-focus="f-slug">Change</label>` : ""}`
      : "";
  const act = (action: string, text: string, kind = "", confirm = "") =>
    html`<button formaction="${action}" formnovalidate class="${kind}" ${confirm ? html`data-confirm="${confirm}"` : ""}>${text}</button>`;
  const section = (heading: string, body: unknown) =>
    html`<section class="settings-section"><h3>${heading}</h3>${body}</section>`;
  const audience = def.route ? audienceChoice(c, doc, mayPublish, act) : "";
  const titleField = titleName ? def.fields[titleName] : undefined;
  const tab = (id: string, checked = false) =>
    html`<input type="radio" name="_tab" id="tab-${id}" class="tab-radio" ${checked ? "checked" : ""} />`;
  return html`<form method="post" action="/admin/save/${type}" id="doc-form" class="writer" novalidate>
    ${hidden(c)}
    <input type="hidden" name="_id" value="${doc?.id ?? ""}" />
    <input type="hidden" name="_version" value="${doc?.versionId ?? ""}" />
    ${tab("write", true)}${tab("details")}${tab("publish")}
    <div class="writer-bar"><div class="writer-bar-inner">
      ${back ? html`<a class="back" href="${back.href}">← ${back.label}</a>` : ""}
      <nav class="writer-tabs" aria-label="Edit sections">
        <label for="tab-write">Write</label>
        <label for="tab-details">Details</label>
        <label for="tab-publish">Status${schedule ? html` <span class="badge scheduled">Scheduled</span>` : doc && publishing ? html` <span class="badge ${doc.status}" data-doc-status>${statusLabel(doc.status)}</span>` : ""}</label>
      </nav>
      <span class="autosave-status muted" data-autosave="/admin/autosave/${type}" role="status" aria-live="polite"></span>
      <span class="writer-actions">
        ${doc && previewUrl ? html`<a class="button" href="/admin/preview/${doc.id}">Preview</a>` : ""}
        <button name="_then" value="save" ${publishing ? "" : html`class="primary"`}>${publishing ? "Save draft" : "Save"}</button>
        ${!mayPublish ? "" : live ? html`<button name="_then" value="publish" class="primary">Update</button>` : html`<label for="tab-publish" class="button primary to-publish">Publish</label>`}
      </span>
    </div></div>
    <div class="pane pane-write">
      ${
        titleName && titleField && !covers(access.edit, titleName)
          ? html`<h1 class="title-input">${String(value(titleName) ?? "")}</h1>`
          : titleName && titleField
            ? html`<label class="sr-only" for="f-${titleName}">${titleField.label ?? label(titleName)}</label><textarea id="f-${titleName}" name="${titleName}" class="title-input" rows="1" placeholder="Title" ${titleField.required ? "required" : ""}>${String(value(titleName) ?? "")}</textarea>`
            : ""
      }
      ${addressLine}
      ${fields.filter(([, f]) => f.kind === "richText").map(field)}
      ${limitedNote(c, type, def, access)}
    </div>
    <div class="pane pane-details">
      ${urlFields.length ? section("Web addresses", urlFields.map(field)) : ""}
      ${
        fields.some(([n, f]) => isSummary(n, f)) || mediaFields.length
          ? section(
              "Summary",
              html`${fields
                .filter(([n, f]) => isSummary(n, f))
                .map(([n, f]) =>
                  !covers(access.edit, n)
                    ? fieldShown(n, f, value(n))
                    : html`<div class="field"><label for="f-${n}">${f.label ?? label(n)}</label><textarea id="f-${n}" name="${n}" class="excerpt-input" rows="3" placeholder="A sentence or two shown in lists, previews and search results">${String(value(n) ?? "")}</textarea></div>`,
                )}${mediaFields.map(field)}`,
            )
          : ""
      }
      ${otherFields.length ? section("Organize", otherFields.map(field)) : ""}
      ${(() => {
        const linkedFrom = doc
          ? linkedHere(c, type, doc.id, (heading, body) => html`<h4>${heading}</h4>${body}`)
          : "";
        return linkFields.length || linkedFrom
          ? section("Links", html`${linkFields.map(field)}${linkedFrom}`)
          : "";
      })()}
      ${own.map(({ heading, fields: mine }) =>
        section(
          heading,
          mine.map((n) => field([n, def.fields[n] as FieldDef])),
        ),
      )}
      ${people.length ? section("People", people) : ""}
      ${manages() && broker.fields.takes(type) ? html`<p class="muted">Need another field? <a href="/admin/types">Add your own</a>.</p>` : ""}
    </div>
    <div class="pane pane-publish">
      ${addressShown ? section("Address", html`<div class="address-shown">${addressShown}</div>`) : ""}
      ${/* Chosen before publishing, so it comes before the button that does. */ audience && !doc?.publishedVersionId ? section("Who can open it", audience) : ""}
      ${
        !publishing
          ? ""
          : section(
              "Status",
              html`<p class="publish-state">${
                !doc
                  ? "Not on your site yet."
                  : schedule
                    ? html`Scheduled. Publishes on its own at <strong>${localTime(schedule.publishAt)}</strong>, including your save from <strong>${localTime(history.find((v) => v.id === schedule.versionId)?.createdAt ?? schedule.publishAt)}</strong>. Saving again updates what goes live. If Claude changes it, the schedule is cancelled.`
                    : doc.publishedVersionId
                      ? doc.draftVersionId
                        ? "Live, with saved changes that aren't live yet."
                        : "Live. Everything saved is on the site."
                      : "Draft. Not on your site yet."
              }${doc ? html` <span class="muted">Last saved ${when(doc.updatedAt)} by ${who(history.find((v) => v.current)?.createdBy ?? doc.createdBy)}.</span>` : ""}</p>
        ${mayPublish ? html`<button name="_then" value="publish" class="primary big">${doc?.publishedVersionId ? "Update the live page" : "Publish now"}</button>` : html`<p class="muted">Your role can't publish this. Save your draft, and someone who can publish will take it from there.</p>`}`,
            )
      }
      ${publishing ? section("Worth a look", html`<div data-checks>${checksPanel(c, doc)}</div>`) : ""}
      ${audience && doc?.publishedVersionId ? section("Who can open it", audience) : ""}
      ${doc && mayPublish && options.sendMail && broker.comments.isOn(type) ? section("Comments", commentChoice(c, doc, act)) : ""}
      ${doc && mayPublish && options.sendMail && broker.subscribers.hearAbout(type) ? section("Subscribers", subscriberChoice(c, doc, act)) : ""}
      ${dateFields.length ? section("Publish date", dateFields.map(field)) : ""}
      ${
        doc
          ? html`${
              mayPublish
                ? section(
                    "Publish later",
                    schedule
                      ? act(`/admin/unschedule/${doc.id}`, "Cancel scheduled publish")
                      : doc.draftVersionId
                        ? html`<div class="schedule-row"><label>Date and time <input type="datetime-local" name="publish_at" /></label>${act(`/admin/schedule/${doc.id}`, "Schedule")}</div>`
                        : html`<p class="muted">Save a change first, then you can schedule it.</p>`,
                  )
                : ""
            }
            ${section(
              "More",
              html`<div class="stack">
                ${manages() ? html`<a class="button" href="/admin/access?item=${doc.id}">Check who can work on this</a>` : ""}
                ${doc.draftVersionId && doc.publishedVersionId ? act(`/admin/discard/${doc.id}`, "Discard unpublished changes", "", "Throw away the changes you haven't published? The live page stays as it is.") : ""}
                ${doc.publishedVersionId && mayPublish ? act(`/admin/unpublish/${doc.id}`, "Unpublish") : ""}
                ${broker.may(me, "delete", { id: doc.id }) ? act(`/admin/trash/${doc.id}`, "Move to trash", "danger", "Move this to the trash? It comes off the site. You can bring it back from Content, Trash for 30 days.") : ""}
              </div>`,
            )}
            ${
              !publishing
                ? ""
                : section(
                    `History (${history.length})`,
                    html`<ol class="history">
                ${history.map(
                  (v) => html`<li>
                    <span>${v.message ?? "Saved"}${v.published ? html` <span class="badge published">live</span>` : ""}${v.current ? html` <span class="badge draft">current</span>` : ""}</span>
                    <span class="muted">${who(v.createdBy)} · ${when(v.createdAt)}</span>
                    ${v.current ? "" : html`<a class="button small" href="/admin/versions/${doc.id}?from=${v.id}">Compare with current</a>`}
                    ${v.current ? "" : act(`/admin/restore/${doc.id}/${v.id}`, "Restore as draft")}
                  </li>`,
                )}
              </ol>`,
                  )
            }`
          : ""
      }
    </div>
  </form>
  `;
}

// Advice before publishing. It never stops anyone. A picture can be described right here: the box
// is part of the page's form, so saving puts what's typed on the picture.
function checksPanel(c: Context<AdminEnv>, doc: Doc | null): Html {
  const { broker, manages, me, options, pluginLabel } = c.var;
  if (!doc) return html`<p class="muted">Save once, and anything worth fixing shows here.</p>`;
  const access = broker.fieldAccess(me, { id: doc.id });
  const checks = checkContent(broker, me, doc, options.publicUrl).filter(
    (k) => !("field" in k) || covers(access.read, k.field),
  );
  const go = (tab: string, text: string) =>
    html`<label for="tab-${tab}" class="button small">${text}</label>`;
  const item = (title: unknown, text: unknown, act: unknown = "") =>
    html`<li><div class="grow"><strong>${title}</strong><span class="muted">${text}</span></div>${act}</li>`;
  const show = (k: ContentCheck): Html => {
    switch (k.what) {
      case "picture": {
        const id = `alt-${k.field}-${k.src}`;
        return html`<li class="check-picture"><img src="${k.src}" alt="" loading="lazy" /><div class="grow">
          <strong>This picture has no description</strong>
          <span class="muted">People who can't see it, and search engines, get nothing. If it's only decoration, leave it.</span>
          ${covers(access.edit, k.field) ? html`<label for="${id}">What does it show?</label><input id="${id}" name="_alt:${k.field}:${k.src}" maxlength="500" autocomplete="off" />` : ""}</div>
            </li>`;
      }
      case "chosen-picture":
        return item(
          `The picture under ${broker.types[doc.type]?.fields[k.field]?.label ?? label(k.field)} has no description`,
          "People who can't see it, and search engines, get nothing.",
          html`<a class="button small" href="/admin/media/${k.media}" target="_blank">Describe it</a>`,
        );
      case "link":
        return item(
          html`“${k.text || k.href}” links to <span class="mono">${k.href}</span>`,
          k.leads === "draft"
            ? "That page isn't published yet, so visitors get “Page not found”. Publish it first."
            : "There's no such page on your site, so visitors get “Page not found”. Click the link in the text and choose Link to correct it.",
          go("write", "Go to the text"),
        );
      case "heading":
        return item(
          `The heading “${k.text || "(empty)"}” skips a level`,
          `It's level ${k.level}${k.after === 1 ? " and comes first" : ` right after level ${k.after}`}. People who use screen readers find their way by headings. Make it level ${k.after + 1}.`,
          go("write", "Go to the text"),
        );
      case "button":
        return item(
          k.text ? `The button “${k.text}” has no address` : "A button has no address",
          "Visitors don't see it until it goes somewhere. Click it in the text and fill in the address above.",
          go("write", "Go to the text"),
        );
      case "plugin":
        return item(
          `${pluginLabel(k.plugin)} isn't on`,
          "Visitors see nothing where you put it in the text. It shows there again when the plugin is on.",
          manages()
            ? html`<a class="button small" href="/admin/plugins" target="_blank">See the plugins</a>`
            : go("write", "Go to the text"),
        );
      case "long-title":
        return item(
          "The title is long",
          `It has ${k.length} letters, and search engines show about 60. You can give them a shorter one.`,
          go("details", "Add a search title"),
        );
      case "no-summary":
        return item(
          "There's no summary",
          "Lists and search results show the first lines of the text instead.",
          go("details", "Write one"),
        );
      case "no-cover":
        return item(
          "There's no cover picture",
          "When someone shares this page, the link shows without a picture.",
          go("details", "Choose one"),
        );
    }
  };
  const warnings = broker.publishing.warnings(me, doc.id);
  const unmet = broker.rules.unmet(me, doc.id);
  // The same thing isn't said twice when there's already a place to fix it here.
  const same = (k: ContentCheck, u: Unmet) =>
    u.check ? u.check === checkOf(k) : k.what === "no-cover" && u.field === k.field;
  const asked = (level: Unmet["level"]) => {
    const now = unmet.filter((u) => u.level === level);
    const known = checks.filter((k) => now.some((u) => same(k, u)));
    const others = now.filter((u) => !known.some((k) => same(k, u)));
    return { known, others };
  };
  const must = asked("stop");
  const should = asked("warn");
  const rest = checks.filter((k) => !must.known.includes(k) && !should.known.includes(k));
  const first = rest.filter(gettingInTheWay);
  const others = rest.filter((k) => !gettingInTheWay(k));
  const stuck = must.known.length + must.others.length > 0;
  const askedList = (title: string, why: string, { known, others }: typeof must) =>
    known.length + others.length
      ? html`<p><strong>${title}</strong></p><ul class="checks">${known.map(show)}${others.map((u) => item(u.fix, why))}</ul>`
      : "";
  return html`${askedList("Fix before publishing", "Your site asks for this before publishing.", must)}${askedList("Look at this first", "Your site warns about this. You can publish anyway.", should)}${
    first.length || warnings.length
      ? html`<ul class="checks">${first.map(show)}${warnings.flatMap((s) => s.reasons.map((r) => item(r, `The ${s.plugin} plugin suggests this.`)))}</ul>`
      : stuck || should.known.length + should.others.length
        ? ""
        : html`<p class="checks-fine">${icon("Check")} Nothing gets in your readers' way.</p>`
  }${
    others.length
      ? html`<details class="checks-more">
    <summary>${others.length === 1 ? "One more idea" : `${others.length} more ideas`}</summary>
    <ul class="checks">${others.map(show)}</ul>
    </details>`
      : ""
  }
  ${first.length || warnings.length || others.length || !stuck ? html`<p class="muted">${stuck ? "The rest are suggestions." : "These are suggestions. You can publish either way."}</p>` : ""}`;
}

// Whether subscribers hear about this page.
function subscriberChoice(
  c: Context<AdminEnv>,
  doc: Doc,
  act: (action: string, text: string, kind?: string, confirm?: string) => Html,
): Html {
  const { broker } = c.var;
  const { subscribers } = broker;
  const mailing = subscribers.mailing(doc.id);
  const daily = subscribers.settings()?.sendAt;
  const when = daily ? `the next time it's ${daily}` : `in ${mailingWaitMinutes} minutes`;
  const n = subscribers.count();
  const all =
    n === 1 ? "The one person on your list" : `The ${n.toLocaleString("en")} people on your list`;
  const at = `/admin/subscribers/about/${doc.id}`;
  const skip = act(`${at}/skip`, "Don't email subscribers");
  if (mailing?.status === "sent")
    return html`<p><strong>Sent</strong> to ${mailing.sent === 1 ? "1 person" : `${mailing.sent.toLocaleString("en")} people`}.</p>`;
  if (mailing?.status === "sending")
    return html`<p><strong>Sending now:</strong> ${mailing.sent} of ${mailing.total} so far.</p>`;
  if (mailing?.status === "waiting")
    return html`<p>${all} ${n === 1 ? "gets" : "get"} an email about this at <strong>${localTime(mailing.startsAt)}</strong>.</p>${skip}`;
  if (doc.publishedVersionId)
    return doc.audience === "everyone"
      ? html`<p>Subscribers haven't had
        an email about this.</p>${act(`${at}/send`, "Email subscribers", "", `Email subscribers about this page? It goes out ${when}, and you can stop it until then.`)}`
      : html`<p class="muted">Subscribers only hear about what everyone can open.</p>`;
  if (mailing)
    return html`<p>Subscribers <strong>won't</strong> get an email when this goes live.</p>${act(`${at}/send`, "Email them after all")}`;
  return html`<p>${n ? html`${all} ${n === 1 ? "gets" : "get"} an email ${daily ? html`at ${daily}, once this is live` : `${mailingWaitMinutes} minutes after this goes live`}, if everyone can open it.` : "Nobody is on your list yet. Whoever is when this goes live gets an email."}</p>${skip}`;
}

// Whether this page takes comments, and a way to the ones it has.
function commentChoice(
  c: Context<AdminEnv>,
  doc: Doc,
  act: (action: string, text: string, kind?: string, confirm?: string) => Html,
): Html {
  const { broker, me } = c.var;
  const closed = broker.comments.isClosed(doc.id);
  const { counts } = broker.comments.list(me, { on: doc.id, limit: 1 });
  const link = (show: string, text: string) =>
    html`<a href="/admin/comments?${new URLSearchParams({ show, on: doc.id })}">${text}</a>`;
  const n = (count: number) => `${count} comment${count === 1 ? "" : "s"}`;
  return html`<p>${closed ? html`<strong>Closed.</strong> Nobody can write a new one${counts.shown ? ", and those already here still show" : ""}.` : html`<strong>Open.</strong> Readers can write one once this is live.`}
      ${counts.shown ? html` ${link("shown", n(counts.shown))}.` : ""}${counts.waiting ? html` ${link("waiting", `${counts.waiting} waiting`)}.` : ""}</p>
    ${closed ? act(`/admin/comments-on/${doc.id}/open`, "Take comments again") : act(`/admin/comments-on/${doc.id}/close`, "Stop new comments")}`;
}

// Everyone, only members or only the team. Members are offered once the site has them.
function audienceChoice(
  c: Context<AdminEnv>,
  doc: Doc | null,
  mayPublish: boolean,
  act: (action: string, text: string, kind?: string, confirm?: string) => Html,
): Html {
  const { broker, manages } = c.var;
  const on = broker.members.settings() !== null;
  const now = doc?.audience ?? "everyone";
  const off =
    on || now !== "members"
      ? ""
      : html`<p class="notice">Members are turned off, so visitors can't
        open this page at all. ${manages() ? html`<a href="/admin/members">Turn members on</a>` : "Ask an admin to turn members on."}</p>`;
  const offered = audiences.filter((a) => a !== "members" || on || now === a);
  // Pages for members can be kept for a group, such as Supporters (D-212).
  const groups = on ? broker.groups.find() : [];
  const group = doc?.group ?? null;
  const groupLabel = groups.find((g) => g.name === group)?.label ?? group;
  const groupPick = (id: string) =>
    groups.length
      ? html`<label class="field" for="${id}">Which members
          <select id="${id}" name="_group">
            <option value="">Every member</option>
            ${groups.map((g) => html`<option value="${g.name}" ${g.name === group ? "selected" : ""}>${g.label} only</option>`)}
          </select></label>`
      : "";
  if (doc?.publishedVersionId) {
    const nowName =
      now === "members" && groupLabel ? `Only members in ${groupLabel}` : audienceWords[now].name;
    const changeGroup =
      mayPublish && groups.length && offered.includes("members")
        ? html`${groupPick("group-live")}${now === "members" ? act(`/admin/audience/${doc.id}/members`, "Change which members", "", `Change which members can open this page? ${mayHaveCopies}`) : ""}`
        : "";
    return html`${off}<p><strong>${nowName}.</strong> ${audienceWords[now].live}</p>${changeGroup}
      ${mayPublish ? offered.filter((a) => a !== now).map((a) => act(`/admin/audience/${doc.id}/${a}`, audienceWords[a].button, "", audienceWords[a].ask)) : ""}`;
  }
  return html`${off}<div role="radiogroup" aria-label="Who can open it">
      ${offered.map((a) => html`<label class="check"><input type="radio" name="_audience" value="${a}" ${now === a ? "checked" : ""} /> <span><strong>${audienceWords[a].name}</strong> <span class="muted">${audienceWords[a].before}</span></span></label>`)}
    </div>
    ${groupPick("group")}
    <input type="hidden" name="_audience_was" value="${now}" />
    <input type="hidden" name="_group_was" value="${group ?? ""}" />`;
}

// Who it's by, for who manages people. Someone who left is still named, until it's given to another.
function authorField(c: Context<AdminEnv>, doc: Doc | null): Html | "" {
  const { broker, me, who } = c.var;
  if (!broker.may(me, "write", "people")) return "";
  const now = doc?.createdBy ?? me.id;
  const people = broker.staff.find(me);
  const here = people.some((p) => p.id === now);
  return html`<div class="field"><label for="f-_author">Author</label>
    <select id="f-_author" name="_author">
      ${here ? "" : html`<option value="${now}" selected>${who(now)} (left)</option>`}
      ${people.map((p) => html`<option value="${p.id}" ${p.id === now ? "selected" : ""}>${p.name}${p.id === me.id ? " (you)" : ""}</option>`)}
    </select>
    <input type="hidden" name="_author_was" value="${now}" />
    <small class="muted">Visitors see their public name, or else their role. A role that only opens someone's own work follows the new author.</small></div>`;
}

// "Shared with": one or more people, on every content type. Left out for someone who can't share it.
function shareField(c: Context<AdminEnv>, type: string, doc: Doc | null): Html | "" {
  const { broker, manages, me } = c.var;
  const people = broker.sharing.find(me, doc ? { id: doc.id } : type);
  if (!people) return "";
  if (!people.length)
    return html`<div class="field"><span class="label">Shared with</span><small class="muted">Nobody to share with yet.
      People whose role opens what’s shared with them, such as
      writers, will show up here. ${manages() ? html`<a href="/admin/staff">Invite someone</a>` : ""}</small></div>`;
  const words: Record<string, string> = {
    see: "see",
    write: "edit",
    publish: "publish",
    delete: "delete",
  };
  const shared = people.filter((p) => p.shared);
  return html`<div class="field"><label for="f-_share">Shared with</label>
    <select id="f-_share" name="_share" data-picker multiple>${people.map(
      (p) =>
        html`<option value="${p.id}" ${p.shared ? "selected" : ""}>${p.name} (${p.can.length ? `can ${p.can.map((v) => words[v]).join(", ")}` : "can't open it now"})</option>`,
    )}</select>
    <input type="hidden" name="_share_was" value="${shared.map((p) => p.id).join(",")}" />
    <small class="muted">They can open this as soon as it's saved. What they can do comes from their role.</small></div>`;
}

function designPanel(c: Context<AdminEnv>, doc: Doc | null): Html {
  const { designPreviewSrc, options } = c.var;
  return options.site
    ? html`<section class="card design-preview">
        <h2>Preview</h2>
        <iframe name="design-preview" title="Preview of the home page" src="${designPreviewSrc(doc?.data)}"></iframe>
      </section>`
    : html``;
}

/**
 * What links to this item through a field of its own, such as the posts in a category: how many, and
 * the list of them. Only what the person may see is counted, and only kinds they can list.
 */
function linkedHere(
  c: Context<AdminEnv>,
  type: string,
  id: string,
  section: (heading: string, body: unknown) => Html,
): Html | "" {
  const { broker, me } = c.var;
  const words = typeWords(broker);
  const lines = formOf(type, broker.types).linkedFrom.flatMap(
    ({ collection: from, field, many, only }) => {
      // A list filters by a link to one item only when it's to one kind, so there's a list to open.
      if (!many && !only) return [];
      if (broker.isCollected(from) || !broker.sees(me, from, field)) return [];
      let count: number;
      try {
        count = broker.count(me, from, { query: { [field]: id }, drafts: true });
      } catch {
        return []; // Someone who can't list them isn't told how many there are.
      }
      if (!count) return [];
      const f = broker.types[from]?.fields[field];
      const kinds = (count === 1 ? words.singular(from) : words.plural(from)).toLowerCase();
      const through = (f?.label ?? label(field)).toLowerCase();
      return [
        html`<li><a href="/admin/content/${from}?${many ? "in" : "is"}_${field}=${encodeURIComponent(id)}">${count} ${kinds}</a> ${count === 1 ? "has" : "have"} it in ${through}.</li>`,
      ];
    },
  );
  return lines.length ? section("What links here", html`<ul>${lines}</ul>`) : "";
}

// Says why the page looks shorter than someone might expect.
function limitedNote(
  c: Context<AdminEnv>,
  type: string,
  def: ContentType,
  access: ReturnType<Broker["fieldAccess"]>,
): Html | "" {
  const names = Object.keys(def.fields);
  if (names.every((n) => covers(access.edit, n))) return "";
  const hidden = names.some((n) => !covers(access.read, n));
  return html`<p class="muted">Your role opens some of this ${typeWords(c.var.broker).singular(type).toLowerCase()}'s fields.${hidden ? " The others aren't shown." : ""}</p>`;
}

const leftOut = "It's left out of lists, search, the sitemap and the feed.";
const mayHaveCopies =
  "It changes at once. Search engines and people who already saw it may still have a copy.";

const audienceWords: Record<
  Audience,
  { name: string; before: string; live: string; button: string; ask: string }
> = {
  everyone: {
    name: "Everyone",
    before: "Anyone who visits the site.",
    live: "",
    button: "Let everyone open it",
    ask: "Let everyone open this page? What's live on it now can be seen by anyone at once, search engines included.",
  },
  members: {
    name: "Only members",
    before: "Visitors are asked to sign in first.",
    live: `Everyone else is asked to sign in. ${leftOut}`,
    button: "Let only members open it",
    ask: `Let only members open this page? ${mayHaveCopies}`,
  },
  team: {
    name: "Only my team",
    before: "People who help run the site. Everyone else sees “page not found”.",
    live: `Everyone else sees “page not found”. ${leftOut}`,
    button: "Let only my team open it",
    ask: `Let only your team open this page? ${mayHaveCopies}`,
  },
};
