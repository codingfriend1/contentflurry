// The plugin SDK runs inside the plugin sandbox (QuickJS in WebAssembly), where the only thing it can
// import is `f`.
import type { Field, Holds, TypeDef } from "@contentflurry/schema";

import type { Content } from "@contentflurry/schema/content";

export type { Field, FieldDef, TypeDef } from "@contentflurry/schema";
export type { Content, ContentOf, FindOptions, Item } from "@contentflurry/schema/content";
export { f } from "@contentflurry/schema/f";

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
  /**
   * By an indexed field, such as `publishedAt`. Or by what they're filed under, in the order the owner
   * put them: `where: { categories: doc.id }, orderBy: ["categories", "asc"]`, and `"desc"` for the
   * reverse. What has no place in that order yet comes after it, oldest first.
   */
  orderBy?: [string, "asc" | "desc"];
  /** What's read most or liked most first, instead of by a field. Those with the same go newest first. */
  most?: "read" | "liked";
  limit?: number;
  drafts?: boolean;
  /** Only these fields in `data`. Faster when you read many items and need just a title. */
  fields?: string[];
}

/** What a handler can do. Every call is checked against the permissions the owner approved. */
export interface PluginContext<S = Record<string, SettingValue>> {
  /** The time the call started (ISO 8601). Plugins have no clock of their own. */
  now: string;
  /** The day it is by the site's clock, such as `2026-12-01`. `now` can be a day ahead or behind. */
  today: string;
  /**
   * The site's address without a slash at the end, such as `https://example.com`, to make a full link
   * from an item's `url`. Null while the owner hasn't set one.
   */
  siteUrl: string | null;
  /** What the owner chose in the plugin's settings, or your defaults. */
  settings: Readonly<S>;
  /**
   * The site's content, by the name of each kind: `await ctx.content.posts.find({ limit: 5 })`. A verb on
   * a kind acts on one item, and the same verb after `find` on every match.
   */
  content: Content;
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
  /**
   * Change some of its fields, as a draft to publish, such as a title that changed where it came from.
   * Your plugin's own types need no permission.
   */
  update(id: string, data: Record<string, unknown>): PluginDoc;
  /** Move it to the trash, where the owner can bring it back for 30 days. */
  trash(id: string): void;
  /** Needs `email:send`. Goes to the site owner only. */
  emailOwner(subject: string, text: string): void;
  /**
   * Email someone who gave you their address, or that a service sent you, such as a receipt. Say why
   * in your `emails`, which the owner approves, and the email says so at the end. Plain text. Returns
   * whether it's on its way: not when email is off, or after 100 in an hour, or 5 to one address.
   * Not while a page or a check waits.
   */
  email(to: string, subject: string, text: string): boolean;
  /**
   * Give whoever has this address one of your `levels`, such as `"supporter"`, until a time (an ISO
   * date), or for as long as you don't end it. Someone who hasn't joined has it once they do. Giving
   * it again changes when it ends. Not while a page or a check waits.
   */
  grantLevel(email: string, level: string, until?: string | null): void;
  /** Take one of your levels away, such as when a subscription is cancelled. */
  endLevel(email: string, level: string): void;
  /**
   * Tell other plugins something, such as `ctx.send("order-paid", { email })`. It has to be in your
   * `sends`. Nobody has to be listening, and you don't find out who is.
   */
  send(event: string, data?: Record<string, unknown>): void;
  /**
   * What visitors chose on a page, such as `ctx.votes("heart", page.id)`. `mine` is what the visitor
   * who's asking chose, once they've pressed something. It's null in a page everyone gets.
   */
  votes(name: string, id: string): Votes;
  /**
   * What the plugin kept for the visitor who's asking, such as `ctx.recall("cart")`, or null. It's
   * null in a page everyone gets: use a piece that `answers` to show it.
   */
  recall(name: string): unknown;
  /**
   * The member who's signed in and sent this form, or null, such as to file an order under their
   * account or find their earlier ones by email. Only for a plugin with a `personal` type, in routes.
   */
  member(): { id: string; email: string } | null;
  /** An amount from a money field for people to read: `ctx.money(1250, "USD")` → `$12.50`. */
  money(amount: number, currency: string): string;
  /**
   * Keep something for the visitor who pressed something, such as their cart, or forget it with
   * null. It has to be in your `remembers`, works in routes, and goes the number of days you said
   * after it last changed. Up to 10,000 characters as JSON. Keep ids and amounts, never who they are.
   */
  remember(name: string, value: unknown): void;
  /**
   * Choose for the visitor who pressed something, or take it back with `null`. It works in routes, on
   * a page that's live. A second choice replaces the first.
   */
  vote(name: string, id: string, value?: string | null): Votes;
  /** The pages everyone can open with the most of these, the most first. It needs no permission. */
  mostVoted(
    name: string,
    limit?: number,
  ): (Omit<Votes, "mine"> & { id: string; title: string; url: string | null })[];
  /**
   * Contact an outside service from your `services`, such as `await ctx.fetch("mailer", "/v1/people",
   * { method: "POST", body: { email } })`. The owner's key is added for you. It works in routes, events
   * and schedules, never while a page is drawn. It throws when there's no answer.
   */
  fetch(service: string, path: string, options?: FetchOptions): Promise<ServiceAnswer>;
  /**
   * Save an image from one of your `services` to the media library, such as a video's picture, so
   * pages show your own copy: `await ctx.saveImage("pictures", "/vi/abc/hq.jpg", { alt: "…" })`.
   * Needs `media:write`. The same picture saved again is the same image. Send `If-None-Match` with
   * the last answer's `etag` header, and an unchanged picture answers 304 with no image.
   */
  saveImage(
    service: string,
    path: string,
    options?: FetchOptions & { filename?: string; alt?: string },
  ): Promise<SavedImage>;
  /**
   * How often pages were read, grouped one way, such as `ctx.stats({ from, to, by: "day" })`. Needs
   * `readers:read`. Nothing in it is about one person. It works on admin pages, in routes, events and
   * schedules, but not in a piece of a page, which would be out of date after every reader.
   */
  stats(question: StatsQuestion): StatsRow[];
  /** The plugin's own numbers, such as `ctx.counts("stock", [product.id])`. One never set is 0. */
  counts(count: string, keys: string[]): Record<string, number>;
  /**
   * Change some of the plugin's numbers, all or nothing, such as taking one of each thing in a cart
   * out of stock with `ctx.adjust(cart.map((id) => ({ count: "stock", key: id, by: -1, min: 0 })))`.
   * Returns what each became, or null when one would go past its `min` or `max`, and then nothing
   * changed. Two people can't both get the last one. Not while a page or a check waits.
   */
  adjust(changes: CountChange[]): number[] | null;
  /**
   * Whether the owner has filled in what a service needs, such as `ctx.connected("google")`. For one
   * that's `optional`. It works where `stats` does.
   */
  connected(service: string): boolean;
  log(message: string): void;
}

/** A question about readers, once the owner counts them under **Readers**. */
export interface StatsQuestion {
  /** The first and last day, such as `2026-12-01`, at most 400 days apart. */
  from: string;
  to: string;
  /**
   * Leave it out for the totals in one row. `depth` groups how far down they got (`0-24` … `100`),
   * `time` how many minutes they stayed (`0-1`, `1-3`, `3-10`, `10+`), and `leftOut` what wasn't
   * counted (`robot`, or `many` from one place), in `views`.
   */
  by?:
    | "day"
    | "page"
    | "source"
    | "site"
    | "campaign"
    | "device"
    | "cameFrom"
    | "depth"
    | "time"
    | "leftOut";
  /** Only views of this item, by its id. */
  page?: string;
  /** Only views that came from this path of the site: what people read next. */
  cameFrom?: string;
  /** Only views that came this way. */
  source?: "direct" | "internal" | "search" | "social" | "ai" | "email" | "referral";
  /** The most rows. Default every one there is for `day`, `depth` and `time`, and 50 otherwise. */
  limit?: number;
}

/** One group of views. Days, `depth` and `time` come in order, the rest the most viewed first. */
export interface StatsRow {
  /** What it's about, such as `2026-12-01`, `search`, `Google`, `phone` or a path. */
  key: string;
  views: number;
  /** Views where they got most of the way down, in a time that fits how long the text is. */
  reads: number;
  /** Seconds they were really there, on average. */
  seconds: number;
  /** How far down, from 0 to 100, on average. */
  depth: number;
  /** With `by: "page"`: the title and address, and the id of an item that's open to everyone. */
  id?: string;
  title?: string;
  url?: string;
}

export interface Votes {
  total: number;
  /** How many chose each value, such as `{ yes: 12 }`. A value nobody chose isn't there. */
  by: Record<string, number>;
  mine: string | null;
}

/** Something visitors can choose on a page. Each browser counts once. */
export interface VoteKind {
  /** Finishes the sentence "Count …" for the owner, e.g. `hearts on your posts`. */
  what: string;
  /** What can be chosen, e.g. `["1", "2", "3", "4", "5"]`. Default `["yes"]`. Nothing else is stored. */
  values?: string[];
  /**
   * Which of `values` say that someone likes the page, such as `["yes"]`. They count for lists of what's
   * liked most, in themes and plugins: `query("posts", { most: "liked" })`.
   */
  likes?: string[];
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

export interface SavedImage {
  status: number;
  ok: boolean;
  /** Names are in lowercase. */
  headers: Record<string, string>;
  /** The image in the media library, to put in a `media` field. Null when nothing was saved. */
  image: { id: string } | null;
}

/** An outside service the plugin contacts. The owner approves the address. */
export interface Service {
  /** The exact address, such as `api.example.com`. Leave it out for the owner to fill in. */
  host?: string;
  /** Finishes "This is to …", e.g. `add people who sign up to your mailing list`. */
  why: string;
  /** For the owner, e.g. where to find the address. */
  help?: string;
  /** Your plugin is useful without it, so the site doesn't ask the owner to fill it in. */
  optional?: boolean;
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
    /**
     * For Google's APIs, whose `host` ends in `.googleapis.com`: the owner pastes a service account's
     * JSON key, and the site signs in with it for you, for the access in `scopes`, such as
     * `https://www.googleapis.com/auth/webmasters.readonly`.
     */
    account?: { scopes: string[] };
  };
  /**
   * Its own pages a route may send visitors to with `{ redirect: "https://…" }`, such as
   * `["checkout.stripe.com"]`. The owner approves them.
   */
  redirects?: string[];
  /**
   * The service signs what it sends to your `hooks`, with a secret the owner types in. The site checks
   * each message before your handler gets it, and your plugin never sees the secret. `stripe` checks
   * a `Stripe-Signature` header. `hmac` checks an HMAC-SHA256 of the body in `header`, such as
   * `X-Hub-Signature-256` with `prefix` `sha256=`.
   */
  signs?: {
    style: "stripe" | "hmac";
    /** What the service calls the secret. Default `Signing secret`. */
    label?: string;
    /** The page where the owner finds it. */
    url?: string;
    /** For `hmac`: the header with the signature. */
    header?: string;
    /** For `hmac`: what comes before the signature in the header, such as `sha256=`. */
    prefix?: string;
    /** For `hmac`: how the signature is written. Default `hex`. */
    encoding?: "hex" | "base64";
  };
}

/** Where an outside service tells the plugin something, such as that a payment went through. */
export interface Hook {
  /** The handler, which gets `HookRequest`. */
  run: string;
  /** Which of your `services` sends it. With `signs`, only what it signed arrives. */
  from: string;
}

export type Handler<S = Record<string, SettingValue>> = (
  // biome-ignore lint/suspicious/noExplicitAny: a handler names the kind of input it gets
  input: any,
  ctx: PluginContext<S>,
) => unknown;

export type SettingValue = string | number | boolean | string[];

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
  /**
   * Its forms change the piece itself, not the page. After one is sent, the piece is drawn again for
   * that visitor, or shows what the route returns. The rest of the time it's `fresh`, every 60
   * seconds unless you say otherwise. Not together with `instead`.
   */
  answers?: boolean;
}

/** What the owner can change, each with a `label`: `f.text`, `number`, `int`, `boolean`, `choice` or `media`. */
type Settings = Record<string, Field<SettingValue>>;
export type SettingValues<S extends Settings> = { [K in keyof S]: Holds<S[K]> };

export interface PluginManifest<S extends Settings = Settings> {
  /** Lowercase letters, digits and dashes, e.g. `contact`. */
  name: string;
  version: string;
  /** One plain sentence, shown to the owner before they approve the plugin. */
  description: string;
  /** What the plugin may do, e.g. `content:read:posts` or `email:send`. Own types need none. */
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
  /**
   * Words in the text of a page that open a note, such as what a term means. `run` gets
   * `NotesRequest` and returns `FoundNotes`. `prepare` gets what `run` said was missing, as
   * `MissingNotes`, and can contact a service. Your plugin needs to be allowed to read that content.
   */
  notes?: { run: string; prepare?: string };
  /** Route name → handler, served at `POST /_p/<plugin>/<route>`. Handlers get `RouteRequest`. */
  routes?: Record<string, string>;
  /**
   * Name → where a service sends messages, served at `POST /_hook/<plugin>/<name>`, such as
   * `{ paid: { run: "paid", from: "stripe" } }`. The owner pastes that address into the service.
   * A service may send the same message twice, so note what you've handled, such as by its id.
   */
  hooks?: Record<string, Hook>;
  /**
   * Pages it adds to the admin, such as `{ stats: { title: "Stats", run: "statsPage" } }`, up to 5.
   * Each is at `/admin/plugins/<plugin>/pages/<name>`, for people whose role lets them see plugins.
   * Handlers get `AdminPageRequest` and return what to show, with `chart` for charts.
   */
  admin?: Record<string, AdminPage>;
  /**
   * What the plugin checks before it's published → handler, e.g. `{ "publish:posts": "needsCover" }`.
   * Handlers get `PublishCheck` and return what's wrong, as text or a list, or nothing when it's fine.
   * It's a warning: only the site's own rules stop publishing. A check can read, but not change or send.
   */
  before?: Partial<Record<`publish:${string}`, string>>;
  /**
   * What on the site the plugin reacts to → handler, e.g. `{ "content.published:posts": "announce" }`.
   * Use `:*` for every kind of content. Handlers get `SiteEvent`. The owner approves each one.
   */
  on?: Partial<Record<EventName, string>>;
  /**
   * What the plugin tells other plugins with `ctx.send`. They hear it as `<your plugin>:<event>`.
   * The owner reads `when` and the words for each piece of data, and approves them.
   */
  sends?: Record<string, SentEvent>;
  /**
   * What visitors can choose on a page → in words for the owner, e.g. `{ heart: { what: "hearts on
   * your posts" } }`. The site counts each browser once and never knows whose it is.
   */
  votes?: Record<string, VoteKind>;
  /**
   * What you keep for each visitor who hasn't signed in → in words for the owner, and for how many
   * days after it last changed, at most 90, e.g. `{ cart: { what: "what's in their cart", days: 30 } }`.
   */
  remembers?: Record<string, { what: string; days: number }>;
  /**
   * Why you email people who give you their address, for `ctx.email`, e.g. `{ what: "receipts for
   * what they bought" }`. The owner approves it, and each email ends with it.
   */
  emails?: { what: string };
  /**
   * Levels you give members, which open pages the owner keeps for them, e.g. `{ supporter: { name:
   * "Supporter", what: "people who give each month", join: "/give" } }`. `join` is where a member
   * who doesn't have it yet is sent. The owner approves each.
   */
  levels?: Record<string, { name: string; what: string; join?: string }>;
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
  /** Comparisons, or ready-made checks such as `{ check: "pictures" }`: every one is described. */
  must: (RuleCondition | { check: "pictures" | "links" | "headings" | "title" | "summary" })[];
  /** One of `must` is enough. */
  any?: boolean;
}

/**
 * Leave out `value` for the owner to fill in. `field` can be one of an item this one points to, such
 * as `parent.excerpt`. `than` is another field of the same item. In `looks`, `#` is a digit, `@` a letter
 * and `*` anything.
 */
export type RuleCondition = { field: string } & (
  | { op: "filled" | "empty" }
  | { op: "is"; value?: string | number | boolean }
  | { op: "oneOf"; value?: (string | number)[] }
  | {
      op: "more" | "from" | "less" | "upTo" | "shorter" | "longer" | "atLeast" | "atMost";
      value?: number;
    }
  | { op: "contains" | "lacks" | "starts" | "ends" | "looks"; value?: string }
  | { op: "is" | "more" | "less" | "before" | "after"; than: string }
  | { op: "before" | "after" | "from" | "upTo"; value?: string }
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
  /** Whether it's for someone signed in as a member. Null on a site without members. */
  visitor: "guest" | "member" | null;
}

/** A page a plugin adds to the admin. */
export interface AdminPage {
  /** Its heading and its name in the menu, such as `Stats`. */
  title: string;
  /** The handler that draws it. */
  run: string;
  /** A sentence under the heading. */
  lede?: string;
}

/**
 * What an admin page's handler receives. Links that start with `?` go to the same page, so
 * `el("a", { href: "?days=7" }, "Last 7 days")` arrives here as `query.days`.
 */
export interface AdminPageRequest {
  /** Its name in `admin`. */
  page: string;
  /** What's after `?` in the page's address. It's typed by whoever opens it, so check it. */
  query: Record<string, string>;
}

/** What the handler that finds notes receives: the text of the page, in pieces, without headings and links. */
export interface NotesRequest {
  page: { id: string; type: string };
  texts: string[];
}

/** Words in the text that open a note. */
export interface Note {
  /** The words exactly as they are in the text. Every place they're in opens the note. */
  find: string;
  text: string;
  title?: string;
  /** Where to read more: a full link, or a path on this site. */
  link?: { href: string; text: string };
}

export interface FoundNotes {
  notes: Note[];
  /** What you don't have yet, in your own words. `prepare` gets these, ten at a time. */
  missing?: string[];
}

/** What `prepare` receives. Store what you find, and the page is drawn again with it. */
export interface MissingNotes {
  /** The same each time it's tried again after a failure. */
  id: string;
  at: string;
  missing: string[];
}

/** What a route handler receives. Core checks the request came from this site and limits its rate. */
export interface RouteRequest {
  route: string;
  /** Form fields, as strings. */
  form: Record<string, string>;
  /** The page the form was on, when it's in a piece that `answers`. The site worked it out itself. */
  page: { id: string; type: string } | null;
  /** Whether it's from someone signed in as a member. Null on a site without members. */
  visitor: "guest" | "member" | null;
}

/** A change to one of a plugin's numbers, for `ctx.adjust`. */
export interface CountChange {
  /** Which count, such as `stock`: lowercase letters, digits and dashes. */
  count: string;
  /** Which one of it, such as a product's id. Keys are for things, never people. */
  key: string;
  /** Add this whole number, or take it away when it's below 0. */
  by?: number;
  /** Or set it to this. */
  to?: number;
  /** The least it may become, such as 0 for stock. */
  min?: number;
  /** The most it may become, such as how many fit in a class. */
  max?: number;
}

/** A message from an outside service, for a handler in `hooks`. */
export interface HookRequest {
  hook: string;
  /** Exactly what was sent. */
  body: string;
  /** The body read as JSON, or null when it isn't. */
  json: unknown;
  /** Its headers, with lowercase names, without cookies. */
  headers: Record<string, string>;
  /**
   * Whether the site checked the service's signature. When it's false, anyone could have sent it, so
   * ask the service with `ctx.fetch` whether it's so before you rely on it.
   */
  signed: boolean;
}

/** What a hook handler returns: nothing for 200, or the status to answer with. */
// biome-ignore lint/suspicious/noConfusingVoidType: a handler may have no `return`
export type HookResponse = { status: number } | void;

/**
 * What a route handler returns: a message to show, a site path to go to, or what a piece that
 * `answers` shows now. Such a piece draws itself again when the route returns nothing.
 */
export type RouteResponse =
  | { message: string; back?: string }
  /** A path on your site, or `https://` a page in one of your services' `redirects`. */
  | { redirect: string }
  | { show: FragmentNode | FragmentNode[] }
  // biome-ignore lint/suspicious/noConfusingVoidType: a handler may have no `return`
  | void;

/** A piece of page a plugin adds to a theme slot. Core turns it into safe HTML. */
export type FragmentNode =
  string | { tag: string; attrs?: Record<string, unknown>; children?: FragmentNode[] };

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

/**
 * A part of a piece that reacts to the visitor, such as a quiz: the Preact component that
 * `interactive/<part>.tsx` exports by default. It runs in the visitor's browser, in a frame with the
 * theme's styles but cut off from the page, cookies and every website. What it needs to know goes in
 * `props`, which has to survive JSON. The rest shows to visitors without JavaScript.
 */
export function interactive(
  part: string,
  options: {
    /** What it is, for people using a screen reader, such as "Quiz about soil". */
    title: string;
    props?: Record<string, unknown>;
    /** About how tall it is, so the page doesn't jump before it has measured itself. Default 240. */
    height?: number;
  },
  ...children: FragmentNode[]
): FragmentNode {
  return { tag: "interactive", attrs: { part, ...options }, children };
}

type ChartLine = { label: string; x: string[]; series: { name: string; values: number[] }[] };
type ChartSplit = {
  label: string;
  parts: { name: string; value: number }[];
  /** Only the bar, small enough for a table: the label and shares are read out, not shown. */
  compact?: boolean;
};
type ChartMeter = { value: number; max: number; shown?: string };
type ChartBars = { label: string; bars: { name: string; value: number; note?: string }[] };
type ChartStat = {
  label: string;
  value: number | string;
  previous?: number;
  trend?: number[];
  /** A short line under the number, such as "46% of them". */
  note?: string;
};

/**
 * Charts for an admin page. Describe one with numbers, and the admin draws it, with its numbers as a
 * table for screen readers. On pages of the site they show nothing.
 *
 * ```ts
 * chart.stat({ label: "Visits", value: 1240, previous: 1100, trend: [40, 52, 38] });
 * chart.line({ label: "Visits a day", x: days, series: [{ name: "Visits", values }] });
 * chart.bars({ label: "Where they came from", bars: [{ name: "Search", value: 610 }] });
 * ```
 */
export const chart = {
  /** Values over time, up to 6 series of up to 1000 points each. */
  line: (options: ChartLine): FragmentNode => ({
    tag: "chart",
    attrs: { kind: "line", ...options },
  }),
  /** Amounts side by side, the largest as the longest bar, up to 50. */
  bars: (options: ChartBars): FragmentNode => ({
    tag: "chart",
    attrs: { kind: "bars", ...options },
  }),
  /** One number, with the change since `previous` and a small line of `trend`. */
  stat: (options: ChartStat): FragmentNode => ({
    tag: "chart",
    attrs: { kind: "stat", ...options },
  }),
  /** Several `stat`s in a row that wraps on small screens. */
  stats: (...stats: FragmentNode[]): FragmentNode => el("div", { class: "cf-stats" }, ...stats),
  /** Parts of one whole as one bar, each with its share, up to 6. */
  split: (options: ChartSplit): FragmentNode => ({
    tag: "chart",
    attrs: { kind: "split", ...options },
  }),
  /** A short bar for a number in a table, as long as `value` is of `max`, then `shown` or the number. */
  meter: (options: ChartMeter): FragmentNode => ({
    tag: "chart",
    attrs: { kind: "meter", ...options },
  }),
};

/** 12345 as "12,345". The sandbox's own toLocaleString doesn't group digits. */
export const grouped = (n: number): string =>
  String(n).replace(/^(-?\d+)/, (d) => d.replace(/\B(?=(\d{3})+$)/g, ","));

type Cell = string | number | FragmentNode;
type Column = string | { label: string; numbers?: boolean };

/**
 * How an admin page is laid out, with the admin's own look. Each is a node like `el` makes.
 *
 * ```ts
 * layout.choices("Range of days", [{ label: "7 days", href: "?days=7", current: true }]);
 * layout.columns(layout.card({ title: "Sources" }, chart.bars(…)), layout.card({ title: "Pages" }, …));
 * layout.table({ columns: ["Page", { label: "Views", numbers: true }], rows: [["Home", 120]] });
 * ```
 */
export const layout = {
  /** A card with a title, and a link at its top for more, such as "All articles". */
  card: (
    options: { title: string; more?: { label: string; href: string } },
    ...children: (FragmentNode | false | null | undefined)[]
  ): FragmentNode =>
    el(
      "section",
      { class: "cf-card" },
      el(
        "div",
        { class: "cf-card-head" },
        el("h2", null, options.title),
        options.more && el("a", { href: options.more.href }, options.more.label),
      ),
      ...children,
    ),
  /** Cards side by side on wide screens, one under another on narrow ones. */
  columns: (...children: (FragmentNode | false | null | undefined)[]): FragmentNode =>
    el("div", { class: "cf-columns" }, ...children),
  /** Links to the same page, one of them the one showing, such as a range of days. */
  choices: (
    label: string,
    choices: { label: string; href: string; current?: boolean }[],
  ): FragmentNode =>
    el(
      "div",
      { class: "cf-choices", role: "group", "aria-label": label },
      ...choices.map((c) =>
        c.current
          ? el("span", { class: "cf-choice", "aria-current": "true" }, c.label)
          : el("a", { class: "cf-choice", href: c.href }, c.label),
      ),
    ),
  /** A table whose number columns line up on the right. Numbers are shown as 12,345. */
  table: (options: { columns: Column[]; rows: Cell[][] }): FragmentNode => {
    const numbers = options.columns.map((c) => typeof c === "object" && Boolean(c.numbers));
    const cls = (i: number) => (numbers[i] ? { class: "cf-num" } : null);
    return el(
      "table",
      { class: "cf-table" },
      el(
        "thead",
        null,
        el(
          "tr",
          null,
          ...options.columns.map((c, i) =>
            el("th", { scope: "col", ...cls(i) }, typeof c === "string" ? c : c.label),
          ),
        ),
      ),
      el(
        "tbody",
        null,
        ...options.rows.map((r) =>
          el(
            "tr",
            null,
            ...r.map((c, i) => el("td", cls(i), typeof c === "number" ? grouped(c) : c)),
          ),
        ),
      ),
    );
  },
};

export function definePlugin<S extends Settings = Record<never, never>>(
  manifest: PluginManifest<S>,
): PluginManifest<S> {
  return manifest;
}

export const type = {
  collection: (def: Omit<TypeDef, "kind">): TypeDef => ({ kind: "collection", ...def }),
};
