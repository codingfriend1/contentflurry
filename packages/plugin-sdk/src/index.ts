// The plugin SDK runs inside the plugin sandbox (QuickJS in WebAssembly), so it imports nothing at
// runtime: field builders here make the same plain objects as @contentflurry/schema.
import type { FieldDef, TypeDef } from "@contentflurry/schema";

export type { FieldDef, TypeDef };

/** Published (or, with permission, draft) content as a plugin sees it. */
export interface PluginDoc {
  id: string;
  type: string;
  slug: string | null;
  url: string | null;
  status: string;
  data: Record<string, unknown>;
}

/**
 * What items have to have: a value in an indexed field, the id of an item they link to, or what that
 * item has to have, such as `{ categories: { slug: "dinner" } }`.
 */
export interface QueryWhere {
  [field: string]: string | number | boolean | QueryWhere;
}

export interface QueryOptions {
  where?: QueryWhere;
  orderBy?: [string, "asc" | "desc"];
  limit?: number;
  drafts?: boolean;
  /** Only these fields in `data`. Faster when you read many items and need just a title. */
  fields?: string[];
}

/** What a handler can do. Every call is checked against the permissions the owner approved. */
export interface PluginContext<S = Record<string, SettingValue>> {
  /** The time the call started (ISO 8601). Plugins have no clock of their own. */
  now: string;
  /**
   * The site's address without a slash at the end, such as `https://example.com`, to make a full link
   * from an item's `url`. Null while the owner hasn't set one.
   */
  siteUrl: string | null;
  /** What the owner chose in the plugin's settings, or your defaults. */
  settings: Readonly<S>;
  query(type: string, options?: QueryOptions): PluginDoc[];
  /**
   * Null when there's no such item. It throws for a kind your plugin has no permission to read, so on
   * a page look at `page.type` first.
   */
  get(id: string): PluginDoc | null;
  bySlug(type: string, slug: string): PluginDoc | null;
  /**
   * The items a field links to, such as `ctx.linked(doc, "categories")`, without those that aren't
   * live. With `fields` in your query, name this field there too.
   */
  linked(doc: PluginDoc, field: string): PluginDoc[];
  /** Create a draft; returns it. Your plugin's own types need no permission. */
  create(type: string, data: Record<string, unknown>): PluginDoc;
  publish(id: string): PluginDoc;
  /** Needs `email:send`. Goes to the site owner only. */
  emailOwner(subject: string, text: string): void;
  /**
   * Tell other plugins something, such as `ctx.send("order-paid", { email })`. It has to be in your
   * `sends`. Nobody has to be listening, and you don't find out who is.
   */
  send(event: string, data?: Record<string, unknown>): void;
  /**
   * Contact an outside service from your `services`, such as `await ctx.fetch("mailer", "/v1/people",
   * { method: "POST", body: { email } })`. The owner's key is added for you. It works in routes, events
   * and schedules, never while a page is drawn. It throws when there's no answer.
   */
  fetch(service: string, path: string, options?: FetchOptions): Promise<ServiceAnswer>;
  log(message: string): void;
}

export interface FetchOptions {
  /** Default `GET`. */
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  /** Text, or anything else to send as JSON. */
  body?: unknown;
  /** Send these as form fields instead, as some services want. */
  form?: Record<string, string | number | boolean>;
}

export interface ServiceAnswer {
  status: number;
  /** Whether the status is 200 to 299. Redirects aren't followed. */
  ok: boolean;
  /** Names are in lowercase. */
  headers: Record<string, string>;
  text(): string;
  // biome-ignore lint/suspicious/noExplicitAny: the plugin knows what its service answers
  json(): any;
}

/** An outside service the plugin contacts. The owner approves the address. */
export interface Service {
  /** The exact address, such as `api.example.com`. Leave it out for the owner to fill in. */
  host?: string;
  /** Finishes "This is to …", e.g. `add people who sign up to your mailing list`. */
  why: string;
  /** For the owner, e.g. where to find the address. */
  help?: string;
  /** The service needs a key. The owner types it in, and your plugin never sees it. */
  key?: {
    /** What the service calls it. Default `API key`. */
    label?: string;
    /** The page where the owner finds it. */
    url?: string;
    /** Default `Authorization`. */
    header?: string;
    /** What goes before the key. Default `Bearer ` in `Authorization`, and nothing in others. */
    prefix?: string;
  };
}

export type Handler<S = Record<string, SettingValue>> = (
  // biome-ignore lint/suspicious/noExplicitAny: a handler names the kind of input it gets
  input: any,
  ctx: PluginContext<S>,
) => unknown;

export type SettingValue = string | number | boolean | string[];

interface SettingText {
  /** What the owner sees beside it. */
  label: string;
  /** A short explanation under it. */
  help?: string;
}

/** A setting, made with `setting.text(...)` and the others. */
export interface Setting<V extends SettingValue = SettingValue> extends SettingText {
  type: "text" | "number" | "boolean" | "choice" | "multiselect";
  default: V;
}

/**
 * Settings the owner changes in the admin. Each needs a default, so a plugin works before anyone
 * has changed anything.
 */
export const setting = {
  text: (
    o: SettingText & {
      default?: string;
      /** Default 200, at most 2000. */
      maxLength?: number;
      multiline?: boolean;
      placeholder?: string;
      /** The owner can't leave it empty. */
      required?: boolean;
    },
  ): Setting<string> => ({ type: "text", default: "", ...o }),
  number: (
    o: SettingText & { default: number; min?: number; max?: number; step?: number },
  ): Setting<number> => ({ type: "number", ...o }),
  /** A switch. */
  boolean: (o: SettingText & { default: boolean }): Setting<boolean> => ({ type: "boolean", ...o }),
  /** One of a few: `choices` is each value with the words the owner sees. */
  choice: <C extends string>(
    o: SettingText & { choices: Record<C, string>; default: NoInfer<C> },
  ): Setting<C> => ({ type: "choice", ...o }),
  /** Any number of them. */
  choices: <C extends string>(
    o: SettingText & { choices: Record<C, string>; default?: NoInfer<C>[] },
  ): Setting<C[]> => ({ type: "multiselect", default: [], ...o }),
};

/** More about a piece a plugin shows, when its handler's name isn't enough. */
export interface PluginPiece {
  /** The handler that draws it. */
  run: string;
  /** What the owner calls it, for a plugin with more than one, e.g. `Signup form`. */
  label?: string;
  /** The only places it makes sense in, e.g. `["article.start", "article.end"]`. Leave it out for any.
   * `content` is in the text of a page, where whoever writes it puts the piece. */
  places?: string[];
  /** Show it in place of what the theme puts there itself, such as the theme's own list of posts. */
  instead?: boolean;
  /**
   * Draw it again once it's this many seconds old (1 to 86400), while the page around it stays
   * cached. For what changes by itself, such as "Open now". Everyone sees the same one, and each
   * drawing costs a little, so choose the longest that's still right. Not together with `instead`.
   */
  fresh?: number;
}

type Settings = Record<string, Setting>;
export type SettingValues<S extends Settings> = { [K in keyof S]: S[K]["default"] };

export interface PluginManifest<S extends Settings = Settings> {
  /** Lowercase letters, digits and dashes, e.g. `newsletter`. */
  name: string;
  version: string;
  /** One plain sentence, shown to the owner before they approve the plugin. */
  description: string;
  /** What the plugin may do, e.g. `content:read:post` or `email:send`. Own types need none. */
  permissions?: string[];
  /**
   * Content types the plugin owns, named after it: `book` and `book_chapter` for a plugin called `book`.
   * With a `route`, such as `/books/:slug`, each item has a page that anyone can read, and people and
   * agents work with it like any content. Without one it's private, for what visitors send.
   */
  types?: Record<string, TypeDef>;
  /** What the owner can change in the admin, made with `setting`. Handlers read it as `ctx.settings`. */
  settings?: S;
  /**
   * Place in the theme → handler returning a fragment (`el(...)` nodes), e.g. `{ footer: "signupForm" }`.
   * Themes share `top`, `article.start`, `article.end` and `footer`. It's where the piece starts: the
   * owner can move it, so it should look right anywhere, or say where it fits with `places`.
   * Handlers get `FragmentRequest`.
   */
  fragments?: Record<string, string | PluginPiece>;
  /** Route name → handler, served at `POST /_p/<plugin>/<route>`. Handlers get `RouteRequest`. */
  routes?: Record<string, string>;
  /**
   * What the plugin checks before it's published → handler, e.g. `{ "publish:post": "needsCover" }`.
   * Handlers get `PublishCheck` and return what's wrong, as text or a list, or nothing when it's fine.
   * It's a warning: only the site's own rules stop publishing. A check can read, but not change or send.
   */
  before?: Partial<Record<`publish:${string}`, string>>;
  /**
   * What on the site the plugin reacts to → handler, e.g. `{ "content.published:post": "announce" }`.
   * Use `:*` for every kind of content. Handlers get `SiteEvent`. The owner approves each one.
   */
  on?: Partial<Record<EventName, string>>;
  /**
   * What the plugin tells other plugins with `ctx.send`. They hear it as `<your plugin>:<event>`.
   * The owner reads `when` and the words for each piece of data, and approves them.
   */
  sends?: Record<string, SentEvent>;
  /** Outside services → what `ctx.fetch` can reach, e.g. `{ mailer: { host: "api.example.com", why: "…", key: {} } }`. */
  services?: Record<string, Service>;
  /** Handlers that run by themselves, e.g. `{ digest: { every: "day", at: "08:00", run: "sendDigest" } }`. They get `ScheduledRun`. */
  schedules?: Record<string, Schedule>;
  /**
   * Rules for publishing your plugin would like, e.g. `{ rating: { type: "review", must: [{ field:
   * "rating", op: "between", value: [1, 5] }] } }`. The owner can change each one, and turns it on.
   */
  suggests?: Record<string, SuggestedRule>;
  handlers: Record<string, Handler<SettingValues<S>>>;
}

/** When everything in `when` is so, everything in `must` has to be, before it can be published. */
export interface SuggestedRule {
  type: string;
  when?: RuleCondition[];
  must: RuleCondition[];
  /** One of `must` is enough. */
  any?: boolean;
}

/**
 * Leave out `value` for the owner to fill in. `field` can be one of an item this one points to, such
 * as `author.bio`. `than` is another field of the same item. In `looks`, `#` is a digit, `@` a letter
 * and `*` anything.
 */
export type RuleCondition = { field: string } & (
  | { op: "filled" | "empty" }
  | { op: "is"; value?: string | number | boolean }
  | { op: "oneOf"; value?: (string | number)[] }
  | { op: "more" | "less" | "shorter" | "longer" | "atLeast" | "atMost"; value?: number }
  | { op: "contains" | "lacks" | "starts" | "ends" | "looks"; value?: string }
  | { op: "is" | "more" | "less" | "before" | "after"; than: string }
  | { op: "before" | "after"; value?: string }
  | { op: "between"; value?: [number, number] | [string, string] }
);

type ContentEvent =
  "content.published" | "content.updated" | "content.unpublished" | "content.trashed";
/** The site's own, or another plugin's, such as `shop:order-paid`. */
export type EventName = `${ContentEvent}:${string}` | "media.added" | `${string}:${string}`;

export interface SentEvent {
  /** Finishes the sentence "Tell your other plugins when …", e.g. `an order is paid`. */
  when: string;
  /** Each piece of data, in words for the owner, e.g. `{ email: "the buyer's email address" }`. */
  data?: Record<string, string>;
}

/** What a handler receives for an event from another plugin. */
export interface PluginEvent<D = Record<string, unknown>> {
  /** The same each time this event is tried again after a failure. */
  id: string;
  /** Such as `shop:order-paid`. */
  event: string;
  at: string;
  /** What the other plugin sent. It may come from a visitor, so check it. */
  data: D;
}

/** When a handler runs. Times are 24-hour, by the clock of the site's own time zone. */
export type Schedule = { run: string } & (
  | { every: "hour" }
  | { every: "day"; at: string }
  | {
      every: "week";
      on: "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday";
      at: string;
    }
);

/** What a handler in `before` receives: something that's about to be published. */
export interface PublishCheck<D = Record<string, unknown>> {
  id: string;
  type: string;
  /** Where it will be, or null while it's still being written. */
  path: string | null;
  /** Whether an earlier version is on the site now. */
  live: boolean;
  /** Its fields, such as `title` and `cover`. */
  data: D;
}

/** What a handler in `on` receives, soon after it happened. */
export interface SiteEvent {
  /** The same each time this event is tried again after a failure, so you can tell it's a repeat. */
  id: string;
  /** Such as `content.published`. */
  event: string;
  /** When it happened (ISO 8601). */
  at: string;
  /**
   * Which item it was about. To see what it says, use `ctx.get(data.id)` and ask for
   * `content:read:<type>`. Images have only an id.
   */
  data: { id: string; type?: string; locale?: string; path?: string };
}

/** What a scheduled handler receives. */
export interface ScheduledRun {
  /** The same each time this run is tried again after a failure. */
  id: string;
  /** Its name in `schedules`. */
  schedule: string;
  /** When it was due, or when the site was back on if it was off then (ISO 8601). */
  at: string;
}

/** What a fragment handler receives. */
export interface FragmentRequest {
  /** The place it's drawn for. `content` is in the text, where someone put it on purpose. */
  slot: string;
  /** The address of the page it's for, such as `/contact`. Null on an error page. */
  path: string | null;
  /** The item whose page it is, such as a post. `ctx.get(page.id)` has the rest. */
  page: { id: string; type: string } | null;
}

/** What a route handler receives. Core checks the request came from this site and limits its rate. */
export interface RouteRequest {
  route: string;
  /** Form fields, as strings. */
  form: Record<string, string>;
}

/** What a route handler returns: a message to show, or a site path to go to. */
export type RouteResponse = { message: string; back?: string } | { redirect: string };

/** A piece of page a plugin adds to a theme slot. Core turns it into safe HTML. */
export type FragmentNode =
  | string
  | { tag: string; attrs?: Record<string, string | number | boolean>; children?: FragmentNode[] };

export function el(
  tag: string,
  attrs: Record<string, string | number | boolean> | null,
  // `show && el(...)` adds nothing when `show` is false or empty.
  ...children: (FragmentNode | false | null | undefined)[]
): FragmentNode {
  return {
    tag,
    ...(attrs ? { attrs } : {}),
    children: children.filter((c) => c !== false && c !== null && c !== undefined),
  };
}

export function definePlugin<S extends Settings = Record<never, never>>(
  manifest: PluginManifest<S>,
): PluginManifest<S> {
  return manifest;
}

type Common = Omit<Extract<FieldDef, { kind: "text" }>, "kind" | "multiline" | "maxLength">;

export const f = {
  text: (o: Omit<Extract<FieldDef, { kind: "text" }>, "kind"> = {}): FieldDef => ({
    kind: "text",
    ...o,
  }),
  email: (o: Common = {}): FieldDef => ({ kind: "text", maxLength: 254, ...o }),
  boolean: (o: Common = {}): FieldDef => ({ kind: "boolean", ...o }),
  datetime: (o: Common = {}): FieldDef => ({ kind: "datetime", ...o }),
  int: (o: Omit<Extract<FieldDef, { kind: "number" }>, "kind"> = {}): FieldDef => ({
    kind: "number",
    int: true,
    ...o,
  }),
  number: (o: Omit<Extract<FieldDef, { kind: "number" }>, "kind"> = {}): FieldDef => ({
    kind: "number",
    ...o,
  }),
  /** Formatted text, written in the visual editor. */
  richText: (o: Common = {}): FieldDef => ({ kind: "richText", ...o }),
  /** The last part of the address. A type with a `route` needs one that's `unique` and `required`. */
  slug: (o: Omit<Extract<FieldDef, { kind: "slug" }>, "kind"> = {}): FieldDef => ({
    kind: "slug",
    indexed: true,
    ...o,
  }),
  /** An image of the site. */
  media: (o: Omit<Extract<FieldDef, { kind: "media" }>, "kind"> = {}): FieldDef => ({
    kind: "media",
    ...o,
  }),
  /** Another item, by its type. */
  reference: (
    to: string,
    o: Omit<Extract<FieldDef, { kind: "reference" }>, "kind" | "to"> = {},
  ): FieldDef => ({ kind: "reference", to, ...o }),
  enum: (values: readonly string[], o: Common = {}): FieldDef => ({ kind: "enum", values, ...o }),
  json: (o: Common = {}): FieldDef => ({ kind: "json", ...o }),
};

export const type = {
  collection: (def: Omit<TypeDef, "kind">): TypeDef => ({ kind: "collection", ...def }),
};
