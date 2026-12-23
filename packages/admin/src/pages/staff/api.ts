import { ContentFlurryError } from "@contentflurry/core";
import { codeParts } from "@contentflurry/schema/code";
import { type Context, Hono } from "hono";
import { html } from "hono/html";
import {
  type ApiDescription,
  type ApiInput,
  curlOf,
  type Endpoint,
  endpointsOf,
  exampleBody,
  holds,
} from "../../api-words.ts";
import type { AdminEnv } from "../../env.ts";
import { typeWords } from "../../html.ts";
import { formData } from "../../session.ts";

/** Longer answers are cut, so a page with them still opens quickly. */
const mostShown = 60_000;

const code = (text: string, language: string) =>
  html`<pre tabindex="0"><code>${codeParts(text, language).map(([kind, part]) =>
    kind === "text" ? part : html`<span class="code-${kind}">${part}</span>`,
  )}</code></pre>`;

/** A description, with what's between backticks as code. */
const said = (text = "") =>
  text.split("`").map((part, i) => (i % 2 ? html`<code>${part}</code>` : part));

/** What an endpoint does to the site, on its button. Reading says nothing more. */
const button = ({ method, operationId }: Endpoint): string => {
  if (method === "GET") return "Run";
  if (operationId.startsWith("create_")) return "Run and make a draft";
  if (operationId.startsWith("publish_")) return "Run and publish";
  if (operationId === "add_image") return "Run and add the image";
  return operationId === "update_image" ? "Run and change the image" : "Run and change the draft";
};
/** Asked first, when visitors would see it at once. */
const asksFirst = ({ operationId }: Endpoint): string =>
  operationId.startsWith("publish_")
    ? "Publish this on your site? Visitors see it straight away."
    : operationId === "update_image"
      ? "Change this image? Pages that show it change straight away."
      : "";

interface Ran {
  operation: string;
  typed: Record<string, unknown>;
  request: string;
  status: number;
  text: string;
  ms: number;
}

/**
 * The web API, explained and ready to try. It's made from what the API says about itself to the person
 * signed in, so it has only what their role allows. What they run goes through the API as them.
 */
export const apiPage = new Hono<AdminEnv>();
// Sites without the web API have none of these pages.
apiPage.use(async (c, next) => (c.var.options.api ? next() : c.notFound()));
const apiOf = (c: Context<AdminEnv>) => {
  const { api } = c.var.options;
  if (!api) throw new Error("This site has no web API.");
  return api;
};

const nameOf = (c: Context<AdminEnv>, group: string) => {
  const { broker } = c.var;
  return Object.hasOwn(broker.types, group) ? typeWords(broker).plural(group) : group;
};
const describe = (c: Context<AdminEnv>) => {
  const { me, options, originOf } = c.var;
  return (
    options.api?.describe(me, originOf(c)) ??
    (() => {
      throw new Error("No web API");
    })()
  );
};
const groupsOf = (description: ApiDescription) =>
  // What's about the site as a whole is looked for least.
  new Map(
    [...Map.groupBy(endpointsOf(description), (e) => e.tags[0] ?? "Site")].sort(
      ([a], [b]) => Number(a === "Site") - Number(b === "Site"),
    ),
  );

const input = (e: Endpoint, p: ApiInput, typed: Record<string, unknown>) => {
  const id = `${e.operationId}-${p.name}`;
  const name = `${p.in}:${p.name}`;
  const was = typeof typed[name] === "string" ? (typed[name] as string) : "";
  const type = p.schema?.type;
  return html`<div><label for="${id}"><code>${p.name}</code>${p.required ? " (needed)" : ""}</label>${
    type === "boolean"
      ? html`<select id="${id}" name="${name}">${["", "true", "false"].map((v) => html`<option value="${v}" ${v === was ? "selected" : ""}>${v || "Not set"}</option>`)}</select>`
      : html`<input id="${id}" name="${name}" value="${was}" ${p.required ? "required" : ""} autocomplete="off" ${p.schema?.default === undefined ? "" : html`placeholder="${String(p.schema.default)}"`} />`
  }<p class="muted">${said(about(p))}</p></div>`;
};

const about = (p: ApiInput): string => {
  if (p.in === "path") return "The `id` from an answer.";
  return p.in === "header"
    ? "The `version` from an answer, so you can't overwrite a newer change."
    : (p.description ?? "");
};

const answered = (ran: Ran) => html`<section class="api-answer" id="answer" aria-label="The answer">
  <p role="status"><span class="badge ${ran.status < 400 ? "published" : "low"}">${ran.status}</span> <code>${ran.request}</code> <span class="muted">${ran.ms} ms</span></p>
  ${code(ran.text.slice(0, mostShown), "json")}
  ${ran.text.length > mostShown ? html`<p class="muted">The rest isn't shown. Use a smaller <code>limit</code> to see it all.</p>` : ""}
</section>`;

const endpoint = (c: Context<AdminEnv>, api: ApiDescription, e: Endpoint, ran?: Ran) => {
  const { hidden } = c.var;
  const mine = ran?.operation === e.operationId ? ran : undefined;
  const typed = mine?.typed ?? {};
  const confirm = asksFirst(e);
  const file = e.sends?.startsWith("image/");
  const [needed = [], more = []] = [true, false].map((first) =>
    (e.parameters ?? []).filter((p) => first === Boolean(p.required || p.name === "drafts")),
  );
  return html`<details class="card api-endpoint" id="${e.operationId}" ${mine || c.req.query("open") === e.operationId ? "open" : ""}>
    <summary><span class="api-method ${e.method.toLowerCase()}">${e.method}</span> <code>${e.path}</code> <span class="muted">${e.summary}</span></summary>
    ${e.description ? html`<p>${said(e.description)}</p>` : ""}
    <form method="post" action="/admin/api/run#answer" ${file ? html`enctype="multipart/form-data"` : ""} ${confirm ? html`data-confirm="${confirm}"` : ""}>
      ${hidden(c)}<input type="hidden" name="operation" value="${e.operationId}" />
      ${needed.length ? html`<div class="api-inputs">${needed.map((p) => input(e, p, typed))}</div>` : ""}
      ${
        more.length
          ? html`<details class="api-more" ${more.some((p) => typed[`${p.in}:${p.name}`]) ? "open" : ""}>
        <summary>${more.length === 1 ? "One more choice" : `${more.length} more choices`}</summary>
        <div class="api-inputs">${more.map((p) => input(e, p, typed))}</div>
        </details>`
          : ""
      }
      ${
        e.sends === "application/json"
          ? html`<label for="${e.operationId}-body">What to send</label><textarea id="${e.operationId}-body" class="mono" name="body" rows="6" spellcheck="false" autocomplete="off">${typeof typed.body === "string" ? typed.body : exampleBody(api, e)}</textarea>`
          : ""
      }
      ${file ? html`<label for="${e.operationId}-file">Image</label><input id="${e.operationId}-file" type="file" name="file" accept="image/*" required />` : ""}
      <div class="actions"><button class="primary">${button(e)}</button></div>
    </form>
    ${mine ? answered(mine) : ""}
    <details class="api-code"><summary>From your own code</summary>${code(curlOf(api, e), "bash")}</details>
  </details>`;
};

const fieldsTable = (api: ApiDescription, name: string) => {
  const fields = Object.entries(api.components.schemas[name]?.properties ?? {});
  return fields.length
    ? html`<div class="api-fields">
      <table class="table">
      <thead>
      <tr>
      <th>Field</th>
      <th>Holds</th>
      <th>About it</th>
      </tr>
      </thead>
      <tbody>${fields.map(
        ([field, s]) => html`<tr>
      <td><code>${field}</code></td>
      <td>${holds(s)}</td>
      <td>${said(s.description)}</td>
      </tr>`,
      )}</tbody>
      </table>
      </div>`
    : "";
};

const groupPage = (c: Context<AdminEnv>, group: string, ran?: Ran) => {
  const { broker, page } = c.var;
  const api = describe(c);
  const groups = groupsOf(api);
  const endpoints = groups.get(group);
  if (!endpoints) throw new ContentFlurryError("CF-DOC001", { what: "part of the API", id: group });
  const isType = Object.hasOwn(broker.types, group);
  return page(c, {
    title: `${nameOf(c, group)} · API`,
    heading: nameOf(c, group),
    back: ["API", "/admin/api"],
    lede: html`Open one, fill it in and press Run. It runs on your real site, as you.`,
    body: html`<nav class="api-groups" aria-label="Parts of the API">${[...groups.keys()].map((g) => html`<a href="/admin/api/${encodeURIComponent(g)}" ${g === group ? html`aria-current="page"` : ""}>${nameOf(c, g)}</a>`)}</nav>
      ${endpoints.map((e) => endpoint(c, api, e, ran))}
      ${
        isType
          ? html`<h2>The fields</h2>
        <p class="muted">What's in <code>fields</code>, in answers and in what you send.</p>${fieldsTable(api, `${group}.fields`)}`
          : group === "Images"
            ? html`<h2>What an image has</h2>${fieldsTable(api, "Image")}`
            : ""
      }`,
  });
};

apiPage.get("/", (c) => {
  const { manages, page } = c.var;
  const api = describe(c);
  return page(c, {
    title: "API",
    lede: "Everything another app can read and change here, with your own content and fields. It shows what your role allows, and only people signed in to the admin can open it.",
    body: html`<section class="card"><h2>Use it from an app</h2>
        <p>An app sends a key with each request. ${
          manages()
            ? html`<a href="/admin/keys">Make a key</a>, and choose what it may
          do.`
            : "Someone who manages the site can make one. It may do less than you can, or more."
        }</p>
        ${code(`curl -H "Authorization: Bearer YOUR_KEY" \\\n  "${api.servers[0]?.url}/me"`, "bash")}
        <p class="muted"><a href="/api/v1/openapi.json" target="_blank">The same in OpenAPI</a>, for tools that read it. <a href="https://contentflurry.com/docs/web-api">Read the guide</a></p>
          </section>
      ${[...groupsOf(api)].map(
        ([group, endpoints]) =>
          html`<section class="card"><h2><a href="/admin/api/${encodeURIComponent(group)}">${nameOf(c, group)}</a></h2>
        <ul class="api-list">${endpoints.map((e) => html`<li><a href="/admin/api/${encodeURIComponent(group)}?open=${e.operationId}#${e.operationId}"><span class="api-method ${e.method.toLowerCase()}">${e.method}</span> <code>${e.path}</code></a> <span class="muted">${e.summary}</span></li>`)}</ul>
          </section>`,
      )}`,
  });
});

apiPage.get("/:group", (c) => groupPage(c, c.req.param("group")));

apiPage.post("/run", async (c) => {
  const { me, originOf } = c.var;
  const typed = formData(c);
  const text = (name: string) => (typeof typed[name] === "string" ? (typed[name] as string) : "");
  // Only what the description has for this person can be run, and never an address from the form.
  const e = endpointsOf(describe(c)).find((e) => e.operationId === text("operation"));
  if (!e)
    throw new ContentFlurryError("CF-DOC001", {
      what: "request",
      id: text("operation").slice(0, 60),
    });
  const headers = new Headers();
  const query = new URLSearchParams();
  let path = e.path;
  for (const { name, in: where } of e.parameters ?? []) {
    const value = text(`${where}:${name}`).trim();
    if (where === "path") path = path.replace(`{${name}}`, encodeURIComponent(value || "none"));
    else if (value && where === "query") query.set(name, value);
    // As it's written in an answer, or with the quotes the header has.
    else if (value) headers.set(name, `"${value.replace(/[^\w-]/g, "")}"`);
  }
  let body: string | File | undefined;
  if (e.sends === "application/json") {
    body = text("body");
    headers.set("Content-Type", "application/json");
  } else if (e.sends && typed.file instanceof File) {
    body = typed.file;
    if (!query.has("filename")) query.set("filename", typed.file.name);
  }
  const address = `${path}${query.size ? `?${query}` : ""}`;
  const started = performance.now();
  const res = await apiOf(c).run(
    me,
    new Request(`${originOf(c)}${address}`, {
      method: e.method,
      headers,
      ...(body === undefined ? {} : { body }),
    }),
  );
  const type = res.headers.get("content-type") ?? "";
  const answer = /json/.test(type)
    ? JSON.stringify(await res.json(), null, 2)
    : `"A file of the type ${type}, ${(await res.arrayBuffer()).byteLength} bytes"`;
  return groupPage(c, e.tags[0] ?? "Site", {
    operation: e.operationId,
    typed,
    request: `${e.method} /api/v1${address}`,
    status: res.status,
    text: answer,
    ms: Math.round(performance.now() - started),
  });
});
