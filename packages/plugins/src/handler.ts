import type { SettingValue, VoterKey } from "@contentflurry/core";

/** Who a page is drawn for, as far as anyone is told. Null on a site without members. */
export type Visitor = "guest" | "member" | null;

/** One visitor's number, from their own browser. `voted` is set once something is stored with it. */
export interface Voter {
  key: VoterKey;
  voted?: boolean;
}

/** What a handler is told, beside what it can do. Each is for some kinds of handler only. */
export interface Given {
  /** What it's about. The plugin gets all of it when it may read it, and otherwise only this. */
  doc?: About | null;
  /** The address of the page it's for. Null on an error page. */
  path?: string | null;
  /** The widget being drawn. */
  widget?: Record<string, SettingValue> & { area: string };
  visitor?: Visitor;
  /** What was sent to a route or a hook, or what's after `?` in an admin page's address. */
  req?: {
    form?: Record<string, string>;
    query?: Record<string, string>;
    headers?: Record<string, string>;
    body?: string;
    signed?: boolean;
  };
  event?: { id: string; name: string; at: string; data: Record<string, unknown> };
  texts?: readonly string[];
  missing?: unknown;
}

/** Which item something is about. One that isn't on the site any more has another `status`. */
export interface About {
  id: string;
  type: string;
  status?: string;
}

/** A place on a page, and whose eyes it's for. */
export type Where = Pick<Given, "doc" | "path" | "visitor">;

// `handler` is where it is in the definition, such as `actions/send` or `events/posts.published`.
export const callEntry = (start: string) => `
import plugin from "plugin:${start}";
import { draw } from "preact/jsx-runtime";
import { contentFor, itemsFor } from "@contentflurry/schema/content";
import { insightsFor } from "@contentflurry/schema/insights";
import { groupsFor, peopleFor } from "@contentflurry/schema/people";
const { handler, doc = null, signedIn, settings, req = {}, ...about } = JSON.parse(globalThis.__cf_input);
const call = (name, args) => {
  const r = JSON.parse(globalThis.__cf_call(name, JSON.stringify(args ?? null)));
  if ("error" in r) throw new Error(r.error);
  return r.value;
};
const later = async (name, what, args) => {
  if (!globalThis.__cf_ask)
    throw new Error(what + " doesn't work here: a page or a check never waits for another service. Use it in a form, an event or a schedule, and store what you need.");
  const r = JSON.parse(await globalThis.__cf_ask(name, JSON.stringify(args)));
  if ("error" in r) throw new Error(r.error);
  const { status } = r.value;
  return { ...r.value, ok: status >= 200 && status < 300 };
};
const read = (type, verb, ask) => call("content", { type, verb, ask });
const options = Object.freeze(settings);
const at = handler.indexOf("/");
const found = plugin[handler.slice(0, at)][handler.slice(at + 1)];
const run = typeof found === "function" ? found : (found.render ?? found.run);
const value = await run(Object.freeze({
  path: null,
  widget: null,
  event: null,
  texts: [],
  missing: [],
  ...about,
  doc: itemsFor(read)(doc),
  content: contentFor(read),
  groups: groupsFor((verb, ask) => call("groups", { verb, ask })),
  people: peopleFor((kind, verb, ask) => call("people", { kind, verb, ask })),
  media: Object.freeze({
    get: (id) => (id ? call("media", { id }) : null),
    create: ({ from, path, ...options }) =>
      later("saveImage", "media.create", { service: from, path, options }),
  }),
  options,
  settings: Object.freeze({ plugin: options, get site() { return call("site"); } }),
  user: Object.freeze({
    isSignedIn: signedIn ?? null,
    get me() { return call("member"); },
    get: (name) => call("recall", { name }),
    set: (name, value) => call("remember", { name, value }),
    joinGroup: async (name, { until } = {}) => call("joinGroup", { verb: "addMembers", name, until }),
    vote: async (id, name) => call("vote", { verb: "vote", id, name }),
    unvote: async (id, name) => call("vote", { verb: "unvote", id, name }),
    voted: async (id, name) => call("vote", { verb: "voted", id, name }),
    poll: async (id, choice, name) => call("vote", { verb: "poll", id, choice, name }),
    unpoll: async (id, name) => call("vote", { verb: "unpoll", id, name }),
    polled: async (id, name) => call("vote", { verb: "polled", id, name }),
    email: async (message) => call("emailUser", message),
    subscribe: async (email) => call("subscribe", { email }),
    leaveGroup: async (name) => call("joinGroup", { verb: "removeMembers", name }),
  }),
  actions: Object.freeze(
    Object.fromEntries(
      Object.keys(plugin.actions ?? {}).map((name) => [name, "/_p/" + plugin.name + "/" + name]),
    ),
  ),
  events: Object.freeze({ send: async (event, data) => call("send", { event, data }) }),
  req: Object.freeze({
    form: () => req.form ?? {},
    query: (name) => req.query?.[name],
    header: (name) => req.headers?.[String(name).toLowerCase()],
    text: () => req.body ?? "",
    json: () => { try { return JSON.parse(req.body); } catch { return null; } },
    signed: req.signed === true,
  }),
  insights: Object.freeze(insightsFor((verb, ask) => call("insights", { verb, ask }))),
  counts: new Proxy({}, {
    get: (_, name) =>
      name === "add"
        ? (changes) => call("adjust", { changes })
        : {
            get: (id) => {
              const all = call("counts", { name, ids: [id].flat() });
              return Array.isArray(id) ? all : all[id];
            },
            set: (id, to) => call("adjust", { changes: [{ name, id, to }] })[0],
            add: (id, by = 1, { max } = {}) => call("adjust", { changes: [{ name, id, by, max }] })?.[0] ?? null,
          },
  }),
  storage: Object.freeze({
    get: (key) => call("stored", { key }),
    set: (key, value) => call("store", { key, value }),
  }),
  services: new Proxy({}, {
    get: (_, service) =>
      Object.freeze({
        get connected() { return call("connected", { service }); },
        ...Object.fromEntries(
          ["get", "post", "put", "patch", "delete"].map((method) => [
            method,
            async (path, options) => {
              const asked = { service, path, options: { ...options, method } };
              const { body, ...answer } = await later("fetch", "services." + String(service), asked);
              return { ...answer, text: () => body, json: () => JSON.parse(body) };
            },
          ]),
        ),
      }),
  }),
  email: async (message) => call("email", message),
  money: (amount, currency) => call("money", { amount, currency }),
  log: (message) => call("log", { message: String(message) }),
}));
const shown =
  value && typeof value === "object" && "show" in value
    ? { ...value, show: await draw(value.show) }
    : await draw(value);
globalThis.__cf_result = JSON.stringify({ value: shown === undefined ? null : shown });
`;
