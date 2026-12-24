import {
  covers,
  type Data,
  isContentFlurryError,
  typeName as label,
  trashDays,
} from "@contentflurry/core";
import { type ContentType, linksTo } from "@contentflurry/schema";
import type { AdminFindOptions, AdminItem } from "@contentflurry/schema/admin";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import { localTime, shortDate, when } from "../../dates.ts";
import type { AdminEnv } from "../../env.ts";
import { loadMore } from "../../frame.ts";
import { type Html, icon, statusLabel, typeWords } from "../../html.ts";
import { readFields, readPostOrder } from "../../read-form.ts";
import { formData, json, shownOf } from "../../session.ts";

type State = NonNullable<AdminFindOptions["state"]>;
const statuses = [
  ["", "All"],
  ["draft", "Drafts"],
  ["scheduled", "Scheduled"],
  ["changes", "Live, with changes"],
  ["live", "Live"],
  ["unpublished", "Unpublished"],
] as const;
const sorts = [
  ["updated", "Recently changed"],
  ["created", "Newest"],
  ["title", "Title A–Z"],
] as const;
const textOf = (v: unknown) =>
  v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);

/** A list's search and filters, as its address has them. Only known settings are kept. */
const listQuery = (query: string, also: string[] = []) => {
  const view = new URLSearchParams(query);
  for (const key of [...view.keys()])
    if (
      !["q", "author", "status", "sort", "dir", ...also].includes(key) &&
      !/^(in|is|from|to)_\w+$/.test(key)
    )
      view.delete(key);
  return view;
};

/**
 * What the "Filter and sort" panel offers for a field, worked out from its kind, so nothing about
 * lists is written in a type (D-253). Text is found with the search, and data such as JSON is left out.
 */
type PanelField =
  | { field: string; label: string; test: "is"; options: readonly { id: string; name: string }[] }
  | { field: string; label: string; test: "between"; input: "number" | "date" };
const sortable: readonly string[] = ["text", "slug", "number", "datetime", "boolean", "choice"];

// Bulk actions ask once, naming how many and which, then run each as its own audited change.
const organizeNote =
  "Live items change on the site straight away, unless they have unpublished changes or you can't publish them. Those are saved as drafts.";
const authorNote = "Live items show the new name straight away.";
const bulkVerbs = { publish: "Publish", unpublish: "Unpublish", trash: "Move to trash" } as const;

/** Lists of content: searching, sorting, saved views, and doing one thing to many items. */
export const contentPages = new Hono<AdminEnv>();

// What people sent through a plugin's form, such as messages. It's read and cleared out here, never
// edited or published, so it's a list of its own with everything in view.
const collectedFields = (c: Context<AdminEnv>, type: string) => {
  const { broker, me } = c.var;
  const def = broker.types[type];
  const title = def?.titleField ?? "title";
  const fields = Object.keys(def?.fields ?? {}).filter((f) => broker.sees(me, type, f));
  return {
    title,
    rest: fields.filter((f) => f !== title),
    name: (f: string) => def?.fields[f]?.label ?? label(f),
  };
};

contentPages.get("/collected/:type", (c) => {
  const { broker, me, csv } = c.var;
  const type = c.req.param("type").replace(/\.csv$/, "");
  if (!broker.isCollected(type)) return c.notFound();
  const { title, rest, name } = collectedFields(c, type);
  const fields = [title, ...rest];
  return csv(c, type.replaceAll("_", "-"), [
    ["received", ...fields.map(name)],
    ...broker
      .exportCollected(me, type)
      .map((d) => [d.createdAt, ...fields.map((f) => textOf(d.data[f]))]),
  ]);
});

const collected = async (c: Context<AdminEnv>, type: string) => {
  const { broker, content, page, hidden } = c.var;
  const q = c.req.query("q") ?? "";
  const step = 50;
  const shown = shownOf(c, step, 1000);
  const listed = { search: q, drafts: true };
  const total = await content.of(type).find(listed).count();
  const items = await content.of(type).find({ ...listed, limit: shown });
  const { title, rest, name } = collectedFields(c, type);
  const many = typeWords(broker).plural(type).toLowerCase();
  const view = new URLSearchParams(q ? { q } : {}).toString();
  return page(c, {
    title: typeWords(broker).plural(type),
    lede: html`${total === 1 ? `1 ${typeWords(broker).singular(type)}` : `${total} ${many}`}${q ? ` for “${q}”` : ""}. Only people who manage the site can see ${total === 1 ? "it" : "them"}.`,
    actions: total
      ? html`<a class="button" href="/admin/collected/${type}.csv" download>Download CSV</a>`
      : "",
    body: html`${
      total || q
        ? html`<form method="get" class="toolbar" role="search" aria-label="Find ${many}">
                <label class="search">${icon("Search")}<span class="visually-hidden">Search by ${name(title).toLowerCase()}</span><input type="search" name="q" value="${q}" placeholder="Search by ${name(title).toLowerCase()}" /></label>
                <button>Search</button>${q ? html`<a class="clear" href="/admin/content/${type}">Clear</a>` : ""}</form>`
        : ""
    }
        ${
          items.length
            ? html`<form method="post" action="/admin/bulk/${type}" class="card flush">${hidden(c)}<input type="hidden" name="view" value="${view}" />
                <ul class="collected">${items.map((d) => {
                  const head = textOf(d[title]) || "(empty)";
                  const extra = rest.filter((f) => textOf(d[f]));
                  return html`<li><label class="pick"><input type="checkbox" name="ids" value="${d.id}" aria-label="Select ${head}, ${when(d.saved.createdAt)}" /></label>
                    <div class="grow">
                      <p class="collected-head"><strong>${/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(head) ? html`<a href="mailto:${encodeURIComponent(head).replace("%40", "@")}">${head}</a>` : head}</strong> <span class="muted">${when(d.saved.createdAt)}</span></p>
                    ${extra.length ? html`<dl>${extra.map((f) => html`<dt>${name(f)}</dt><dd>${textOf(d[f])}</dd>`)}</dl>` : ""}</div></li>`;
                })}</ul>
                <div class="collected-foot"><button name="action" value="trash">Move selected to trash</button></div>
              </form>
              ${items.length < total ? html`<p><a class="button" href="/admin/content/${type}?${new URLSearchParams({ ...(q ? { q } : {}), shown: String(shown + step) }).toString()}">Load more</a></p>` : ""}`
            : html`<section class="card empty">
              <p><strong>${q ? "Nothing matches." : `No ${many} yet.`}</strong></p>
              <p class="muted">${q ? "Try another search, or clear it to see all." : "They show up here as soon as someone fills in the form on your site."}</p>
              </section>`
        }`,
  });
};

// Searches and filters people kept for this list, and a way to keep the one that's open.
const views = (c: Context<AdminEnv>, type: string, query: string) => {
  const { broker, me, hidden } = c.var;
  const all = broker.savedViews.find(me, type);
  const open = all.find((v) => v.query === query);
  if (!all.length && !query) return "";
  return html`<div class="views">
    ${all.length ? html`<nav aria-label="Saved views">${all.map((v) => html`<a data-swap class="view" href="/admin/content/${type}?${v.query}" ${v === open ? html`aria-current="true"` : ""}>${v.name}${v.shared ? html`<span class="visually-hidden"> (shared)</span>` : ""}</a>`)}</nav>` : ""}
    ${
      open
        ? open.mine
          ? html`<form method="post" action="/admin/views/remove/${type}" class="inline">${hidden(c)}<input type="hidden" name="id" value="${open.id}" /><input type="hidden" name="query" value="${query}" />
              <button class="quiet small" ${open.shared ? html`data-confirm="Remove this view for everyone?"` : ""}>Remove this view</button></form>`
          : ""
        : query
          ? html`<details class="view-save">
            <summary>Save this view</summary>
            <form method="post" action="/admin/views/${type}">${hidden(c)}<input type="hidden" name="query" value="${query}" />
              <label>Name <input name="name" maxlength="60" required placeholder="Such as My drafts" autocomplete="off" /></label>
              <label class="toggle"><input type="checkbox" name="shared" value="1" /> For everyone who works here</label>
              <button class="primary">Save view</button></form></details>`
          : ""
    }
  </div>`;
};
contentPages.post("/views/:type", (c) => {
  const { broker, me } = c.var;
  const type = c.req.param("type");
  const { name, query, shared } = formData(c);
  const view = listQuery(String(query ?? ""));
  broker.savedViews.save(me, type, {
    name: String(name ?? ""),
    query: view.toString(),
    shared: shared === "1",
  });
  view.set("done", "viewSaved");
  return c.redirect(`/admin/content/${type}?${view}`, 303);
});
contentPages.post("/views/remove/:type", (c) => {
  const { broker, me } = c.var;
  const { id, query } = formData(c);
  const view = listQuery(String(query ?? ""));
  broker.savedViews.remove(me, String(id ?? ""));
  view.set("done", "viewRemoved");
  return c.redirect(`/admin/content/${c.req.param("type")}?${view}`, 303);
});

// One order for all of a type, kept with the site's settings in `orders`, so it's saved, published
// and undone with them (D-197). Themes ask for it with `sort: { order: 1 }`.
const arrangingAll = async (c: Context<AdminEnv>, type: string): Promise<AdminItem | null> => {
  const { broker, content, contentTypes, me } = c.var;
  if (!contentTypes().some(([t]) => t === type) || !broker.types.branding?.fields.orders)
    return null;
  try {
    const site = await content.branding.get({ query: {}, drafts: true });
    return site &&
      covers(broker.fieldAccess(me, { id: site.id }).edit, "orders") &&
      broker.may(me, "publish", { id: site.id })
      ? site
      : null;
  } catch (err) {
    if (isContentFlurryError(err)) return null; // Someone who can't change the settings.
    throw err;
  }
};
const ordersOf = (site: AdminItem) =>
  site.orders && typeof site.orders === "object" && !Array.isArray(site.orders)
    ? (site.orders as Record<string, unknown>)
    : {};

contentPages.get("/content/:type/order", async (c) => {
  const { broker, page, hidden, typeOrderInput } = c.var;
  const type = c.req.param("type");
  const site = await arrangingAll(c, type);
  if (!site) return c.notFound();
  const many = typeWords(broker).plural(type).toLowerCase();
  return page(c, {
    title: `Order of all ${many}`,
    back: [typeWords(broker).plural(type), `/admin/content/${type}`],
    lede: `Put your ${many} in the order your site lists them. It's live when you save.`,
    body: html`<form method="post" action="/admin/content/${type}/order" class="card">
      ${hidden(c)}<input type="hidden" name="_version" value="${site.saved.version}" />
      ${typeOrderInput(type, ordersOf(site)[type])}
      <div class="actions"><button class="primary">Save</button></div>
    </form>`,
  });
});

contentPages.post("/content/:type/order", async (c) => {
  const { broker, content } = c.var;
  const type = c.req.param("type");
  const site = await arrangingAll(c, type);
  if (!site) return c.notFound();
  const body = formData(c);
  const order = readPostOrder(body);
  // Every other type keeps its order. One that's gone keeps it too, should it come back.
  const { [type]: _, ...others } = ordersOf(site);
  await content.branding.update(
    site.id,
    { orders: order ? { ...others, [type]: order } : Object.keys(others).length ? others : null },
    {
      version: String(body._version),
      message: `Put the ${typeWords(broker).plural(type).toLowerCase()} in order`,
    },
  );
  await content.branding.publish(site.id);
  return c.redirect(`/admin/content/${type}/order?done=updated`, 303);
});

contentPages.get("/content/:type", async (c) => {
  const { broker, content, me, page, hidden, who } = c.var;
  const type = c.req.param("type");
  if (broker.isCollected(type)) return collected(c, type);
  const fieldLabel = (name: string) => broker.types[type]?.fields[name]?.label ?? label(name);
  const q = c.req.query("q") ?? "";
  const status = statuses.find(([v]) => v === c.req.query("status"))?.[0] ?? "";
  // "Load more" shows the next 50 under the ones already shown; it's a plain link, so it works without scripts.
  const step = 50;
  const shown = shownOf(c, step, 1000);
  // One filter for each field that links to several things: categories and tags on posts, and
  // the same for types a site adds. In the address as in_<field>, so it can't clash.
  const filters = Object.entries(broker.types[type]?.fields ?? {}).flatMap(([field, f]) => {
    if (f.kind !== "reference" || !f.many || !broker.sees(me, type, field)) return [];
    try {
      const options = broker.choices(me, f.to).sort((a, b) => a.name.localeCompare(b.name));
      const asked = c.req.query(`in_${field}`) ?? "";
      const value = asked === "none" || options.some((o) => o.id === asked) ? asked : "";
      return options.length ? [{ field, to: f.to, options, value }] : [];
    } catch {
      return []; // A role that can't see them doesn't get the filter.
    }
  });
  const linked = Object.fromEntries(filters.filter((f) => f.value).map((f) => [f.field, f.value]));
  // Shown where more than one person has made something.
  const authors = (() => {
    try {
      const all = broker.authors(me, type).map((a) => ({ id: a.id, name: who(a.id) }));
      return all.length > 1 ? all : [];
    } catch {
      return []; // The list itself says what's wrong.
    }
  })();
  const author = authors.find((a) => a.id === c.req.query("author"))?.id ?? "";
  // Every other field someone can see can narrow the list or order it, in the panel.
  const seen = Object.entries(broker.types[type]?.fields ?? {}).filter(([field]) =>
    broker.sees(me, type, field),
  );
  const panel: PanelField[] = seen.flatMap(([field, f]): PanelField[] => {
    const named = { field, label: fieldLabel(field) };
    if (f.kind === "boolean")
      return [
        {
          ...named,
          test: "is",
          options: [
            { id: "yes", name: "Yes" },
            { id: "no", name: "No" },
          ],
        },
      ];
    if (f.kind === "choice" && !f.many)
      return [
        {
          ...named,
          test: "is",
          options: Object.entries(f.choices).map(([id, name]) => ({ id, name })),
        },
      ];
    if (f.kind === "reference" && !f.many && typeof f.to === "string") {
      try {
        const options = broker.choices(me, f.to).sort((a, b) => a.name.localeCompare(b.name));
        return options.length ? [{ ...named, test: "is", options }] : [];
      } catch {
        return [];
      }
    }
    if (f.kind === "number") return [{ ...named, test: "between", input: "number" }];
    if (f.kind === "datetime") return [{ ...named, test: "between", input: "date" }];
    return [];
  });
  const asked = Object.fromEntries(
    panel.flatMap((p) =>
      p.test === "is"
        ? [[`is_${p.field}`, c.req.query(`is_${p.field}`) ?? ""]]
        : [
            [`from_${p.field}`, c.req.query(`from_${p.field}`) ?? ""],
            [`to_${p.field}`, c.req.query(`to_${p.field}`) ?? ""],
          ],
    ),
  ) as Record<string, string>;
  const narrowed = Object.fromEntries(
    panel.flatMap((p): [string, string | boolean | Record<string, string | number>][] => {
      if (p.test === "is") {
        const v = asked[`is_${p.field}`];
        if (!v || !p.options.some((o) => o.id === v)) return [];
        return [[p.field, v === "yes" ? true : v === "no" ? false : v]];
      }
      // Something that isn't a number or a day is left out, not an error.
      const read = (v: string | undefined, end = 0): string | number | undefined => {
        if (!v) return undefined;
        const n = p.input === "number" ? Number(v) : Date.parse(v);
        if (!Number.isFinite(n)) return undefined;
        return p.input === "number" ? n : new Date(n + end).toISOString();
      };
      const from = read(asked[`from_${p.field}`]);
      // A day's "to" takes in all of that day.
      const to = read(asked[`to_${p.field}`], p.input === "date" ? 86_399_999 : 0);
      const test: Record<string, string | number> = {
        ...(from === undefined ? {} : { $gte: from }),
        ...(to === undefined ? {} : { $lte: to }),
      };
      return Object.keys(test).length ? [[p.field, test]] : [];
    }),
  );
  for (const key of Object.keys(asked))
    if (!narrowed[key.replace(/^(is|from|to)_/, "")]) asked[key] = "";
  const fieldSorts = seen
    .filter(
      ([field, f]) =>
        sortable.includes(f.kind) &&
        !("many" in f && f.many) &&
        field !== broker.types[type]?.titleField,
    )
    .map(([field]) => [`f:${field}`, fieldLabel(field)] as const);
  const sortField = fieldSorts.find(([v]) => v === c.req.query("sort"))?.[0];
  const sort = sortField ?? sorts.find(([v]) => v === c.req.query("sort"))?.[0] ?? "updated";
  const dir = c.req.query("dir") === "asc" ? "asc" : c.req.query("dir") === "desc" ? "desc" : "";
  const link = (changes: Record<string, string | number>) => {
    const params = new URLSearchParams({
      q,
      author,
      ...Object.fromEntries(Object.entries(linked).map(([k, v]) => [`in_${k}`, v])),
      ...asked,
      status,
      sort,
      dir,
      shown: String(shown),
      ...Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, String(v)])),
    });
    for (const [k, v] of [...params])
      if (!v || (k === "sort" && v === "updated") || (k === "shown" && v === String(step)))
        params.delete(k);
    const query = params.toString();
    return `/admin/content/${type}${query ? `?${query}` : ""}`;
  };
  const query = {
    ...Object.fromEntries(
      Object.entries(linked).map(([k, v]) => [k, v === "none" ? { $exists: false } : v]),
    ),
    ...narrowed,
  };
  const listed = (state: State | "") =>
    ({
      search: q,
      query,
      drafts: true,
      ...(author ? { author } : {}),
      ...(state ? { state } : {}),
    }) satisfies AdminFindOptions;
  const docs = await content.of(type).find({
    ...listed(status),
    sort: sortField
      ? { [sortField.slice(2)]: dir === "desc" ? -1 : 1 }
      : sort === "title"
        ? { [broker.types[type]?.titleField ?? "title"]: dir === "desc" ? -1 : 1 }
        : { [sort === "created" ? "createdAt" : "updatedAt"]: dir === "asc" ? 1 : -1 },
    limit: shown,
  });
  // Counts for the status chips; each is one quick count query.
  const counts: Partial<Record<State | "", number>> = {};
  for (const [state] of statuses)
    counts[state] = await content.of(type).find(listed(state)).count();
  const total = counts[status] ?? 0;
  // Looking at one category or tag, its posts can be put in order.
  const arrange = type === "posts" ? filters.find((f) => f.value && f.value !== "none") : undefined;
  const mayArrange =
    arrange &&
    typeof arrange.to === "string" &&
    broker.types[arrange.to]?.fields.postOrder &&
    covers(broker.fieldAccess(me, { id: arrange.value }).edit, "postOrder");
  const mayArrangeAll =
    !filters.some((f) => f.value) && !q && !author && (await arrangingAll(c, type));
  const narrowedBy = Object.keys(narrowed).length;
  const filtered = Boolean(q || status || author || Object.keys(linked).length || narrowedBy);
  // One can be changed right here in the list.
  const editing = docs.find((d) => d.id === c.req.query("edit") && quickFields(c, d));
  // What each item is filed under, so a bulk change can be seen: a column for each filter.
  const idsOf = (d: AdminItem, field: string) =>
    (Array.isArray(d[field]) ? d[field] : []) as string[];
  const columns = filters.map((f) => ({
    field: f.field,
    names: new Map(
      broker
        .choices(me, f.to, [...new Set(docs.flatMap((d) => idsOf(d, f.field)))])
        .map((o) => [o.id, o.name]),
    ),
  }));
  const filedUnder = (d: AdminItem) =>
    columns.map(({ field, names }) => {
      const found = idsOf(d, field).flatMap((id) => {
        const name = names.get(id);
        return name ? [{ id, name }] : [];
      });
      // A draft this person can't see.
      const missing = idsOf(d, field).length - found.length;
      return html`<td class="filed${found.length || missing ? "" : " none"}" data-label="${fieldLabel(field)}">${
        found.length || missing
          ? html`${found.map(
              (o, i) =>
                html`${i ? ", " : ""}<a data-swap href="${link({ [`in_${field}`]: o.id, shown: step })}">${o.name}</a>`,
            )}${missing ? html`<span class="muted">${found.length ? ", " : ""}${missing} not available</span>` : ""}`
          : html`<span class="muted" aria-hidden="true">–</span><span class="visually-hidden">None</span>`
      }</td>`;
    });
  return page(c, {
    title: typeWords(broker).plural(type),
    lede: html`${counts[""] === 1 ? `1 ${typeWords(broker).singular(type).toLowerCase()}` : `${counts[""]} ${typeWords(broker).plural(type).toLowerCase()}`}${counts.draft ? ` · ${counts.draft} draft${counts.draft === 1 ? "" : "s"}` : ""}${counts.scheduled ? ` · ${counts.scheduled} scheduled` : ""}`,
    actions: broker.mayCreate(me, type)
      ? html`<a class="button primary" href="/admin/new/${type}">${icon("Add")}New ${typeWords(broker).singular(type).toLowerCase()}</a>`
      : "",
    body: html`<form method="get" class="toolbar" role="search" data-instant aria-label="Find ${typeWords(broker).plural(type).toLowerCase()}">
          <label class="search">${icon("Search")}<span class="visually-hidden">Search</span><input type="search" name="q" value="${q}" placeholder="Search ${typeWords(broker).plural(type).toLowerCase()}" /></label>
          <input type="hidden" name="status" value="${status}" />
          ${filters.map(
            (
              f,
            ) => html`<label class="sort"><span class="visually-hidden">${fieldLabel(f.field)}</span><select name="in_${f.field}">
              <option value="">All ${fieldLabel(f.field).toLowerCase()}</option>
              ${f.options.map((o) => html`<option value="${o.id}" ${o.id === f.value ? "selected" : ""}>${o.name}</option>`)}
              <option value="none" ${f.value === "none" ? "selected" : ""}>No ${fieldLabel(f.field).toLowerCase()}</option>
            </select></label>`,
          )}
          ${
            authors.length
              ? html`<label class="sort"><span class="visually-hidden">Author</span><select name="author">
                  <option value="">All authors</option>
                  ${authors.map((a) => html`<option value="${a.id}" ${a.id === author ? "selected" : ""}>${a.name}</option>`)}
                </select></label>`
              : ""
          }
          <label class="sort"><span class="visually-hidden">Sort</span><select name="sort">${sorts.map(([v, l]) => html`<option value="${v}" ${v === sort ? "selected" : ""}>${l}</option>`)}${
            fieldSorts.length
              ? html`<optgroup label="By field">${fieldSorts.map(([v, l]) => html`<option value="${v}" ${v === sort ? "selected" : ""}>${l}</option>`)}</optgroup>`
              : ""
          }</select></label>
          ${
            panel.length || fieldSorts.length
              ? html`<details class="panel-filters" ${narrowedBy || dir ? "open" : ""}>
                  <summary class="button">${icon("Filter")}Filter and sort${narrowedBy ? html` <b>${narrowedBy}</b>` : ""}</summary>
                  <div class="panel-grid">
                    ${panel.map((p) =>
                      p.test === "is"
                        ? html`<label>${p.label}<select name="is_${p.field}"><option value="">Any</option>${p.options.map((o) => html`<option value="${o.id}" ${o.id === asked[`is_${p.field}`] ? "selected" : ""}>${o.name}</option>`)}</select></label>`
                        : html`<fieldset><legend>${p.label}</legend><label>From <input type="${p.input}" name="from_${p.field}" value="${asked[`from_${p.field}`] ?? ""}" /></label><label>To <input type="${p.input}" name="to_${p.field}" value="${asked[`to_${p.field}`] ?? ""}" /></label></fieldset>`,
                    )}
                    <label>Order<select name="dir"><option value="">Usual</option><option value="asc" ${dir === "asc" ? "selected" : ""}>A to Z, oldest or smallest first</option><option value="desc" ${dir === "desc" ? "selected" : ""}>Z to A, newest or largest first</option></select></label>
                  </div>
                </details>`
              : ""
          }
          <button class="apply">Apply</button>
          ${filtered || sort !== "updated" || dir ? html`<a class="clear" href="/admin/content/${type}">Clear</a>` : ""}
        </form>
        <div data-results>
        ${mayArrange ? html`<p><a class="button small" href="/admin/edit/${arrange.value}#order">Put these in order</a></p>` : ""}
        ${mayArrangeAll ? html`<p><a class="button small" href="/admin/content/${type}/order">Put all ${typeWords(broker).plural(type).toLowerCase()} in order</a></p>` : ""}
        ${views(c, type, link({ shown: step }).split("?")[1] ?? "")}
        <nav class="chips" aria-label="Show">
          ${statuses
            .filter(([v]) => !v || counts[v] || v === status)
            .map(
              ([v, l]) =>
                html`<a data-swap href="${link({ status: v, shown: step })}" ${v === status ? html`aria-current="true"` : ""}>${l} <b>${counts[v]}</b></a>`,
            )}
        </nav>
        ${
          docs.length
            ? html`<form method="post" action="${editing ? `/admin/quick/${editing.id}` : `/admin/bulk/${type}`}" class="card flush">
                ${hidden(c)}<input type="hidden" name="view" value="${link({}).split("?")[1] ?? ""}" />
                <table class="table selectable ${columns.length ? "has-filed" : ""}">
                  <thead>
                    <tr>
                    <th class="pick"><label><input type="checkbox" data-select-all ${editing ? "disabled" : ""} /> <span>Select all ${docs.length} shown</span></label></th>
                    <th>Title</th>
                    <th>Status</th>
                    <th>Author</th>${columns.map((f) => html`<th>${fieldLabel(f.field)}</th>`)}<th>Updated</th>
                    </tr>
                    </thead>
                  <tbody>${docs.map((d, i) =>
                    d === editing
                      ? quickRow(c, d, 5 + columns.length, link({}))
                      : row(c, d, i + 1, filedUnder(d), editing ? null : link({ edit: d.id })),
                  )}</tbody>
                </table>
                ${
                  editing
                    ? ""
                    : html`<div class="bulk">
                  <span class="bulk-count" aria-hidden="true"></span>
                  <label>With selected <select name="action">
                    <option value="publish">Publish</option>
                    <option value="unpublish">Unpublish</option>
                    ${organizers(c, type).map(
                      (o) => html`<option value="add:${o.field}">Add ${o.one}</option>
                        <option value="remove:${o.field}">Remove ${o.one}</option>`,
                    )}
                    ${givenTo(c, type).length ? html`<option value="give:author">Change the author</option>` : ""}
                    <option value="trash">Move to trash</option>
                  </select></label>
                  ${
                    givenTo(c, type).length
                      ? html`<label class="bulk-target" data-field="author">New author <select name="to_author" aria-label="New author">
                      <option value="">Choose someone</option>
                      ${givenTo(c, type).map((x) => html`<option value="${x.id}">${x.name}</option>`)}
                    </select></label>`
                      : ""
                  }
                  ${organizers(c, type).map(
                    (
                      o,
                    ) => html`<label class="bulk-target" data-field="${o.field}">${label(o.one)} <select name="to_${o.field}" aria-label="${label(o.one)}">
                      <option value="">Choose a ${o.one}</option>
                      ${o.options.map((x) => html`<option value="${x.id}">${x.name}</option>`)}
                    </select></label>`,
                  )}
                  <button class="primary" data-confirm="Apply this to the selected items?" data-bulk>Apply</button>
                  <span class="muted" role="status">${total === 1 ? "1 item" : `${total} items`}${docs.length < total ? `, showing ${docs.length}` : ""}</span>
                </div>`
                }
              </form>`
            : html`<section class="card empty">
              <p><strong>${filtered ? "Nothing matches." : `No ${typeWords(broker).plural(type).toLowerCase()} yet.`}</strong></p>
              <p class="muted">${
                filtered
                  ? "Try another search or show all."
                  : html`Write one yourself, or ask Claude to
              draft one for you.`
              }</p>${filtered ? html`<a class="button" href="/admin/content/${type}">Show all</a>` : broker.mayCreate(me, type) ? html`<a class="button primary" href="/admin/new/${type}">New ${typeWords(broker).singular(type).toLowerCase()}</a>` : ""}</section>`
        }
        ${
          shown < 1000
            ? loadMore(
                `${link({ shown: shown + step })}#n${docs.length + 1}`,
                step,
                total - docs.length,
              )
            : ""
        }
        </div>`,
  });
});

// The fields that group items, such as categories and tags, with what can be picked for each.
const organizers = (c: Context<AdminEnv>, type: string) => {
  const { broker, me } = c.var;
  if (!broker.may(me, "write", type)) return [];
  const { edit } = broker.fieldAccess(me, type);
  return Object.entries(broker.types[type]?.fields ?? {}).flatMap(([field, f]) => {
    if (f.kind !== "reference" || !f.many || !covers(edit, field)) return [];
    const options = broker.choices(me, f.to).sort((a, b) => a.name.localeCompare(b.name));
    const one = typeWords(broker).singular(linksTo(f)[0] ?? "");
    return options.length ? [{ field, one, options }] : [];
  });
};
// Who items can be given to: everyone here, for who manages people.
const givenTo = (c: Context<AdminEnv>, type: string) => {
  const { broker, me } = c.var;
  return broker.may(me, "write", "people") && broker.may(me, "write", type)
    ? broker.staff.find(me)
    : [];
};

/** Whether a change made in the list goes live at once: when it's live, with nothing waiting. */
const goesLive = (c: Context<AdminEnv>, d: AdminItem) => {
  const { broker, me } = c.var;
  return d.saved.live && !d.saved.changed && broker.may(me, "publish", { id: d.id });
};
// An item that's live stays live with the change. One with unpublished changes keeps them, so they
// don't go live by surprise. Says whether the change still has to be published.
const changeInList = async (
  c: Context<AdminEnv>,
  d: AdminItem,
  data: Data,
  message: string,
  version = d.saved.version,
) => {
  const { broker, content, me } = c.var;
  const live = goesLive(c, d);
  if (live) broker.confirmBefore(me, [["publish", d.type]], "change live items");
  await content.of(d.type).update(d.id, data, { version, message });
  if (live) await content.of(d.type).publish(d.id);
  return d.saved.live && !live;
};
// Adds or removes one category, tag or the like.
const organize = async (
  c: Context<AdminEnv>,
  d: AdminItem,
  field: string,
  add: boolean,
  target: string,
) => {
  const had = (Array.isArray(d[field]) ? d[field] : []) as unknown[];
  if (had.includes(target) === add) return false;
  const next = add ? [...had, target] : had.filter((x) => x !== target);
  return changeInList(c, d, { [field]: next }, "Organized in bulk");
};

/**
 * What can be changed without opening an item: its title, what it's filed under, and choices. Null
 * when this person can't change any of it.
 */
const quickFields = (c: Context<AdminEnv>, d: AdminItem): ContentType | null => {
  const { broker, me } = c.var;
  const def = broker.types[d.type];
  if (!def || !broker.may(me, "write", { id: d.id })) return null;
  const { edit } = broker.fieldAccess(me, { id: d.id });
  const fields = Object.entries(def.fields).filter(
    ([name, f]) =>
      covers(edit, name) &&
      !f.group &&
      (name === (def.titleField ?? "title") || ["reference", "choice", "boolean"].includes(f.kind)),
  );
  return fields.length ? { ...def, fields: Object.fromEntries(fields) } : null;
};
const quickRow = (c: Context<AdminEnv>, d: AdminItem, columns: number, back: string): Html => {
  const { fieldInput } = c.var;
  const live = goesLive(c, d);
  return html`<tr class="quick"><td colspan="${columns}">
    <div class="quick-fields">${Object.entries(quickFields(c, d)?.fields ?? {}).map(([name, f]) => fieldInput(name, f, d[name]))}</div>
    <input type="hidden" name="_version" value="${d.saved.version}" />
    <div class="actions">
      <button class="primary">${live ? "Save and publish" : "Save"}</button>
      <a class="button" data-swap href="${back}">Cancel</a>
      <span class="muted">${live ? "This is live, so it changes on your site straight away." : d.saved.live ? "This has changes that aren't live yet. What you save here waits with them." : ""}</span>
    </div></td></tr>`;
};
contentPages.post("/quick/:id", async (c) => {
  const { broker, content, notFor } = c.var;
  const body = formData(c);
  const id = c.req.param("id");
  const d = await content.of(broker.typeOf(id)).get(id, { drafts: true });
  if (!d) return c.notFound();
  const def = quickFields(c, d);
  if (!def) return notFor(c, "change this here", `content:write:${d.type}`);
  const view = listQuery(typeof body.view === "string" ? body.view : "", ["shown"]);
  const data = readFields(def, body);
  const said = (v: unknown) => (v === false || (Array.isArray(v) && !v.length) ? "" : textOf(v));
  const same = Object.entries(data).every(([k, v]) => said(v) === said(d[k]));
  const live = goesLive(c, d);
  const waiting =
    !same && (await changeInList(c, d, data, "Edited in the list", String(body._version)));
  view.set("done", waiting ? "quickWaiting" : live && !same ? "published" : "updated");
  return c.redirect(`/admin/content/${d.type}?${view}`, 303);
});
contentPages.post("/bulk/:type", async (c) => {
  const { broker, content, me, fail, page, hidden } = c.var;
  const type = c.req.param("type");
  const body = formData(c);
  const chosen = String(body.action ?? "");
  const action = chosen as keyof typeof bulkVerbs;
  // "add:categories" with to_categories=<id>, for a field and item this person can pick.
  const [way, field = ""] = chosen.split(":");
  const organizer =
    way === "add" || way === "remove"
      ? organizers(c, type).find((o) => o.field === field)
      : undefined;
  const target = organizer?.options.find((o) => o.id === body[`to_${field}`]);
  const author =
    chosen === "give:author" ? givenTo(c, type).find((x) => x.id === body.to_author) : undefined;
  const ids = [body.ids ?? []].flat().map(String).slice(0, 1000);
  // Back to the same search, filter and length of list. Only known settings are passed on.
  const view = listQuery(typeof body.view === "string" ? body.view : "", ["shown"]);
  const list = (done = "") => {
    const params = new URLSearchParams(view);
    if (done) params.set("done", done);
    return `/admin/content/${type}${params.size ? `?${params}` : ""}`;
  };
  if ((!Object.hasOwn(bulkVerbs, action) && !target && !author) || !ids.length)
    return c.redirect(list());
  // Those they can't see, or that are gone by now, are left out.
  const found = await content
    .of(type)
    .find({ query: { id: { $in: ids } }, drafts: true, limit: 1000 });
  const docs = ids.flatMap((id) => found.find((d) => d.id === id) ?? []);
  if (!docs.length) return c.redirect(list());
  if (body.confirm !== "yes") {
    const what =
      docs.length === 1
        ? `1 ${typeWords(broker).singular(type).toLowerCase()}`
        : `${docs.length} ${typeWords(broker).plural(type).toLowerCase()}`;
    const ask = target
      ? `${way === "add" ? "Add" : "Remove"} ${target.name} ${way === "add" ? "to" : "from"} ${what}`
      : author
        ? `Make ${author.name} the author of ${what}`
        : `${bulkVerbs[action]} ${what}`;
    return page(c, {
      title: "Confirm",
      heading: html`${ask}?`,
      body: html`<section class="card stack">
          <ul>${docs.map((d) => html`<li>${typeWords(broker).titleOf(d)}</li>`)}</ul>
          ${action === "trash" ? html`<p class="muted">You can bring them back from the trash for ${trashDays} days.</p>` : ""}
          ${target ? html`<p class="muted">${organizeNote}</p>` : ""}
          ${author ? html`<p class="muted">${authorNote}</p>` : ""}
          <form method="post" action="/admin/bulk/${type}" class="inline">
            ${hidden(c)}<input type="hidden" name="action" value="${chosen}" />${target ? html`<input type="hidden" name="to_${field}" value="${target.id}" />` : ""}${author ? html`<input type="hidden" name="to_author" value="${author.id}" />` : ""}<input type="hidden" name="confirm" value="yes" /><input type="hidden" name="view" value="${view.toString()}" />
            ${docs.map((d) => html`<input type="hidden" name="ids" value="${d.id}" />`)}
            <button class="primary">${ask}</button>
          </form>
          <p><a href="${list()}">Cancel</a></p>
        </section>`,
    });
  }
  const failed: string[] = [];
  let waiting = false;
  for (const d of docs) {
    try {
      if (author) broker.setAuthor(me, d.id, author.id);
      else if (target) waiting = (await organize(c, d, field, way === "add", target.id)) || waiting;
      else if (action === "publish") {
        if (d.saved.changed) await content.of(type).publish(d.id);
      } else if (action === "unpublish") {
        if (d.saved.live) await content.of(type).unpublish(d.id);
      } else await content.of(type).remove(d.id);
    } catch (err) {
      // It's asked before the first one changes, and sending the form again skips any already done.
      if (isContentFlurryError(err, "CF-AUTH008")) return fail(c, err);
      failed.push(
        `${typeWords(broker).titleOf(d)}: ${isContentFlurryError(err) ? err.message : "failed"}`,
      );
    }
  }
  if (!failed.length)
    return c.redirect(list(action === "trash" ? "trashed" : waiting ? "bulkWaiting" : "bulk"));
  return page(c, {
    title: "Some changes failed",
    status: 400,
    body: html`<section class="card"><p>The others were done. These weren't:</p><ul>${failed.map((f) => html`<li>${f}</li>`)}</ul>
      <p><a href="${list()}">Back to ${typeWords(broker).plural(type).toLowerCase()}</a></p></section>`,
  });
});

// The command palette's search: actions you can take and documents whose title matches.
contentPages.get("/find.json", async (c) => {
  const { broker, content, me, contentTypes, options } = c.var;
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  const actions = contentTypes()
    .filter(([t]) => broker.mayCreate(me, t))
    .map(([t]) => ({
      label: `New ${typeWords(broker).singular(t)}`,
      url: `/admin/new/${t}`,
      group: "Create",
    }));
  if (broker.may(me, "write", "design") && options.site)
    actions.push({ label: "Customize theme", url: "/admin/singleton/design", group: "Create" });
  // Menus are few, so they're always listed and matched as you type, like screens.
  if (broker.may(me, "read", "menus")) {
    actions.push({ label: "Menus", url: "/admin/content/menus", group: "Menus" });
    try {
      for (const menu of await content.menus.find({ drafts: true, limit: 20 }))
        actions.push({
          label: typeWords(broker).titleOf(menu),
          url: `/admin/edit/${menu.id}`,
          group: "Menus",
        });
    } catch {
      // Left out if this person can't browse menus.
    }
    if (broker.may(me, "write", "menus"))
      actions.push({ label: "New menu", url: "/admin/new/menus", group: "Menus" });
  }
  const docs: { label: string; hint: string; url: string; group: string }[] = [];
  if (q)
    for (const [t] of contentTypes()) {
      if (!broker.may(me, "see", t)) continue;
      try {
        const sort = { updatedAt: -1 } as const;
        for (const doc of await content.of(t).find({ search: q, drafts: true, sort, limit: 5 })) {
          docs.push({
            label: typeWords(broker).titleOf(doc),
            hint: broker.kinds.called(t).one,
            url: `/admin/edit/${doc.id}`,
            group: "Content",
          });
        }
      } catch {
        // A type this person can't browse is left out.
      }
      if (docs.length >= 12) break;
    }
  // Then live pages with the words in their text. Near misses would crowd out screens and actions.
  if (q.length > 2 && docs.length < 12)
    for (const { doc, close } of broker.search.find(me, q, { limit: 12 })) {
      const url = `/admin/edit/${doc.id}`;
      if (close || docs.length >= 12) break;
      if (docs.some((d) => d.url === url) || !broker.may(me, "see", doc.type)) continue;
      docs.push({
        label: typeWords(broker).titleOf({ ...doc.data, type: doc.type, slug: doc.slug }),
        hint: `${broker.kinds.called(doc.type).one}, in the text`,
        url,
        group: "Content",
      });
    }
  return json(c, { actions, docs });
});

function row(
  c: Context<AdminEnv>,
  d: AdminItem,
  n?: number,
  filed: Html[] = [],
  quick: string | null = null,
): Html {
  const { who } = c.var;
  const title = String(d.title ?? d.name ?? "(untitled)");
  const by = who(d.saved.createdBy);
  return html`<tr ${n ? html`id="n${n}"` : ""}>
    <td class="pick"><input type="checkbox" name="ids" value="${d.id}" aria-label="Select ${title}" ${quick === null ? "disabled" : ""} /></td>
    <td class="title"><a href="/admin/edit/${d.id}">${title}</a>${d.slug ? html`<span class="muted">${d.slug}</span>` : ""}${quick && quickFields(c, d) ? html`<a class="quick-link" data-swap href="${quick}">Quick edit<span class="visually-hidden">: ${title}</span></a>` : ""}</td>
    <td>${d.saved.scheduled ? html`<span class="badge scheduled">Scheduled</span>` : html`<span class="badge ${d.status}">${statusLabel(d.status)}</span>`}${d.saved.audience === "everyone" ? "" : html` <span class="badge">${d.saved.audience === "members" ? "Members" : "Team"}</span>`}</td>
    <td class="${by === "Claude" ? "by-claude" : "muted"}">${by}</td>
    ${filed}
    <td class="muted nowrap"><time datetime="${d.saved.updatedAt}" title="${localTime(d.saved.updatedAt)}">${shortDate(d.saved.updatedAt)}</time></td>
  </tr>`;
}
