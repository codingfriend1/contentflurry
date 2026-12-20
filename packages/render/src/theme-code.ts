/**
 * What every piece of theme code gets, and how it's drawn. A component can be `async`: until its answer
 * is there it draws nothing, and then everything is drawn again, with what each component gave kept. So
 * each runs once, and a page where nothing waits is drawn once.
 */
const start = `
import { Fragment, h, options as preact } from "preact";
import { renderToString } from "preact-render-to-string";
import { contentFor, itemsFor } from "@contentflurry/schema/content";
import { insightsFor } from "@contentflurry/schema/insights";
const input = JSON.parse(globalThis.__cf_input);
globalThis.__cf_dates = input.dates;
// What's live can't change during one drawing, and themes ask for the same things often, such as each
// post's picture. Each read still gets its own copy, so a theme that changes one changes nothing else.
const answers = new Map();
const call = (name, args) => {
  const asked = JSON.stringify(args ?? null);
  const key = name + asked;
  const text = answers.get(key) ?? globalThis.__cf_call(name, asked);
  // A list is seldom asked for twice, and can be long.
  if (args?.verb !== "find") answers.set(key, text);
  const r = JSON.parse(text);
  if ("error" in r) throw new Error(r.error);
  return r.value;
};
const read = (type, verb, ask) => call("content", { type, verb, ask });
const item = itemsFor(read);
const content = contentFor(read);
const options = Object.freeze(input.options ?? {});
const ctx = Object.freeze({
  content, options,
  settings: Object.freeze({ site: Object.freeze(input.site), theme: options }),
  media: Object.freeze({ get: (id) => (id ? call("media", { id: String(id) }) : null) }),
  user: Object.freeze({ isSignedIn: input.signedIn }),
  insights: Object.freeze({ get: insightsFor((_, { id }) => call("insights", { id })).get }),
  path: input.path, locale: input.locale, now: input.now, today: input.today,
  search: input.search && { ...input.search, results: item(input.search.results) },
  static: input.static === true, view: input.view, more: Object.freeze(input.more),
});
// For what the SDK draws itself, such as <Comments>.
globalThis.__cf_page = { ctx, call };
const asyncs = new WeakMap();
const given = new WeakMap();
let waiting = [];
const waits = (type) => {
  if (asyncs.has(type)) return asyncs.get(type);
  const drawn = function (props, context) {
    let kept = given.get(props);
    if (!kept) {
      const value = type.call(this, props, context);
      kept = { value };
      given.set(props, kept);
      if (typeof value?.then === "function") {
        kept.value = null;
        waiting.push(value.then((v) => { kept.value = v; }, (error) => { kept.failed = { error }; }));
      }
    }
    if (kept.failed) throw kept.failed.error;
    return kept.value;
  };
  asyncs.set(type, drawn);
  asyncs.set(drawn, drawn);
  return drawn;
};
const before = preact.vnode;
preact.vnode = (node) => {
  const { type } = node;
  if (typeof type === "function" && type !== Fragment && !type.prototype?.render) node.type = waits(type);
  before?.(node);
};
const draw = async (node) => {
  for (;;) {
    waiting = [];
    const html = renderToString(node);
    if (!waiting.length) return html;
    await Promise.all(waiting);
  }
};
`;

/** Draws a whole page. */
export const pageEntry = `${start}
import theme from "theme:index.tsx";
const layout = theme.layouts[input.layout] ?? (input.doc ? (input.like.map((name) => theme.layouts[name]).find(Boolean) ?? theme.layouts.default) : undefined);
const doc = layout && input.doc ? item(input.doc) : null;
if (doc && input.list) {
  const { type, ...which } = input.list;
  const { related } = doc;
  doc.related = (to, options) => (to === "items" ? content[type].find({ ...which, ...options }).then((all) => all) : related(to, options));
}
const body = await (layout ?? theme.layouts.notFound)({ ...ctx, doc });
const title = theme.title ? await theme.title({ ...ctx, doc }) : String(input.site.title ?? "");
globalThis.__cf_result = JSON.stringify({
  found: Boolean(layout),
  html: "<!doctype html>" + (await draw(h(theme.Document, { ...ctx, doc, title }, body))),
});
`;

/** Draws one part of the theme by itself, such as a fresh part or an email. `module` is a name of ours, checked against the theme's files. */
export const partEntry = (module: string) => `${start}
import Part from ${JSON.stringify(module)};
const posts = input.posts ? { posts: item(input.posts) } : {};
globalThis.__cf_result = await draw(h(Part, { ...input.props, ...posts, ...ctx }));
`;
