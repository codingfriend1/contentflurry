// The plugin SDK runs inside the plugin sandbox (QuickJS in WebAssembly), where the only thing it can
// import is `f`.
import type { Field, Holds, TypeDef } from "@contentflurry/schema";

import type { Content, ContentOf, Item } from "@contentflurry/schema/content";
import type { GroupsApi, People } from "@contentflurry/schema/people";

export type { Field, FieldDef, TypeDef } from "@contentflurry/schema";
export type { Content, ContentOf, Fields, FindOptions, Item } from "@contentflurry/schema/content";
export { f } from "@contentflurry/schema/f";

/**
 * What a handler is about, with its fields on it: `doc.title`. Without permission to read that kind of
 * content, and for what isn't on the site any more, there's only its `id`, `type`, `url` and `status`.
 */
// biome-ignore lint/suspicious/noExplicitAny: it has fields of any kind
export type Doc = Item<any>;

/** An image, as `media.get` gives it. */
export interface MediaData {
  id: string;
  url: string;
  alt: string;
  width: number | null;
  height: number | null;
  mime: string;
  /** Smaller copies and the original for `<img srcset>`, or "" when there are none. */
  srcset: string;
}

/**
 * What every handler gets, in one object: take what you need, such as `({ doc, content, options })`.
 * Every call is checked against the permissions the owner approved, and throws when something's wrong.
 */
export interface PluginContext<S = Record<string, SettingValue>, T extends string = never> {
  /**
   * What it's about: the item whose page a piece or a form is on, what an event happened to, or what's
   * about to be published. Null when it's about nothing in particular, such as in a schedule.
   */
  doc: Doc | null;
  /**
   * The site's content, by the name of each kind: `await content.posts.find({ limit: 5 })`. A verb on
   * a kind acts on one item, and the same verb after `find` on every match. Your plugin's own types need
   * no permission. A page or a check can only read.
   */
  // biome-ignore lint/suspicious/noExplicitAny: its fields are described where the type is
  content: Content & { [type in T]: ContentOf<any> };
  media: {
    /** An image by its id, such as `media.get(doc.cover)`, or null. Needs `media:read`. */
    get(id: unknown): MediaData | null;
    /**
     * Save an image from one of your `services` to the media library, such as a video's picture, so
     * pages show your own copy: `await media.create({ from: "pictures", path: "/vi/abc/hq.jpg", alt: "…" })`.
     * Needs `media:write`. The same picture saved again is the same image. Send `If-None-Match` with
     * the last answer's `etag` header, and an unchanged picture answers 304 with no image.
     */
    create(
      image: FetchOptions & { from: string; path: string; filename?: string; alt?: string },
    ): Promise<SavedImage>;
  };
  /** What the owner chose in the plugin's settings, or your defaults. */
  options: Readonly<S>;
  settings: {
    /** The same as `options`. */
    plugin: Readonly<S>;
    /** The site's own, such as `settings.site.title`. */
    // biome-ignore lint/suspicious/noExplicitAny: each field has a type of its own
    site: Readonly<{ title?: string; tagline?: string; logo?: string; [field: string]: any }>;
  };
  /** Whoever is using the site right now. */
  user: {
    /**
     * Whether they're signed in as a member. Null on a site without members, and in events, hooks and
     * schedules, which nobody is waiting for.
     */
    isSignedIn: boolean | null;
    /**
     * The member who sent this form, or null, such as to file an order under their account or find
     * their earlier ones by email. Only for a plugin with a `personal` type, in routes.
     */
    me: { kind: "member"; id: string; email: string } | null;
    /**
     * What you kept for them, such as `user.get("cart")`, or null. It's null in a page everyone gets:
     * use a piece that `answers` to show it.
     */
    // biome-ignore lint/suspicious/noExplicitAny: the plugin knows what it kept
    get(name: string): any;
    /**
     * Keep something for whoever pressed something, such as their cart, or forget it with null. It has
     * to be in your `remembers`, works in routes, and goes the number of days you said after it last
     * changed. Up to 10,000 characters as JSON. Keep ids and amounts, never who they are.
     */
    set(name: string, value: unknown): void;
    /**
     * Put whoever sent this form in one of your groups, such as `await user.joinGroup("supporters",
     * { until: "2027-12-19" })`. False when they aren't signed in. In routes. You aren't told who it was.
     */
    joinGroup(name: string, options?: { until?: string | null }): Promise<boolean>;
    leaveGroup(name: string): Promise<boolean>;
    /**
     * Send an email that puts them on the list for new posts once they confirm. Without an address, it
     * goes to the member who's signed in. Needs `people:create:subscribers`.
     */
    subscribe(email?: string): Promise<void>;
    /**
     * Email the member who sent the form, such as a receipt, without learning who they are. Works as
     * `email` does, and is false too when nobody is signed in.
     */
    email(message: { subject: string; text: string }): Promise<boolean>;
  };
  /**
   * Your own groups of members, such as `await groups.get("supporters").addMembers([{ email, until }])`.
   * Name the ones you always have in `groups` in the definition. Making others, such as one for each
   * course, needs `groups:create`. Not in a piece of a page, and a check can only read.
   */
  groups: GroupsApi;
  /**
   * People by kind, such as `await people.members.find({ query: { email } })`. `members`, `staff` and
   * `subscribers` need a permission for what you do, such as `people:read:members`. The kinds in your
   * own `people` don't: `await people.customers.create({ email })`. Not in a piece of a page, and a
   * check can only read.
   */
  people: People;
  events: {
    /**
     * Tell other plugins something, such as `await events.send("order-paid", { email })`. It has to be
     * in your `sends`. Nobody has to be listening, and you don't find out who is.
     */
    send(event: string, data?: Record<string, unknown>): Promise<void>;
  };
  /** What was sent to a route or a hook, or asked of an admin page. Elsewhere it's empty. */
  req: PluginRequest;
  /** What happened, or which schedule this is. Only in events, schedules and `prepare`. */
  event: PluginEvent;
  /** The place a piece is drawn for. Only in pieces. */
  widget: {
    /** Such as `footer`. `content` is in the text, where someone put it on purpose. */
    area: string;
  };
  /** The address of the page it's for, such as `/contact`. Null on an error page, and where there's none. */
  path: string | null;
  /** The text of the page, in pieces, without headings and links. Only for the handler that finds `notes`. */
  texts: string[];
  /** What was missing, in your own words. Only in `prepare`. */
  missing: string[];
  votes: {
    /**
     * What visitors chose on a page, such as `votes.get("heart", doc.id)`. `mine` is what the visitor
     * who's asking chose, once they've pressed something. It's null in a page everyone gets.
     */
    get(name: string, id: string): Votes;
    /**
     * Choose for the visitor who pressed something, or take it back with null. It works in routes, on a
     * page that's live. A second choice replaces the first.
     */
    set(name: string, id: string, value: string | null): Votes;
    /** The pages everyone can open with the most of these, the most first. It needs no permission. */
    top(
      name: string,
      options?: { limit?: number },
    ): (Omit<Votes, "mine"> & { id: string; title: string; url: string | null })[];
  };
  /** The plugin's own numbers, such as how many of each thing are in stock. One never set is 0. */
  counts: {
    get(name: string, key: string): number;
    /** Several at once, by their keys. */
    get(name: string, keys: string[]): Record<string, number>;
    /** Returns what it became. Like `add`, not while a page or a check waits. */
    set(name: string, key: string, value: number): number;
    /**
     * Change some of them, all or nothing, such as taking one of each thing in a cart out of stock with
     * `counts.add(cart.map((id) => ({ name: "stock", key: id, by: -1, min: 0 })))`. Returns what each
     * became, or null when one would go past its `min` or `max`, and then nothing changed. Two people
     * can't both get the last one.
     */
    add(changes: CountChange[]): number[] | null;
  };
  services: {
    /**
     * Contact an outside service from your `services`, such as `await services.fetch("mailer",
     * "/v1/people", { method: "POST", body: { email } })`. The owner's key is added for you. It works in
     * routes, events and schedules, never while a page is drawn. It throws when there's no answer.
     */
    fetch(service: string, path: string, options?: FetchOptions): Promise<ServiceAnswer>;
    /** Whether the owner has filled in what a service needs. For one that's `optional`. Not in a piece of a page. */
    connected(service: string): boolean;
  };
  stats: {
    /**
     * How often pages were read, grouped one way, such as `stats.views({ from, to, by: "day" })`. Needs
     * `readers:read`. Nothing in it is about one person. It works on admin pages, in routes, events and
     * schedules, but not in a piece of a page, which would be out of date after every reader.
     */
    views(question: StatsQuestion): StatsRow[];
  };
  /**
   * Email someone who gave you their address, or that a service sent you, such as a receipt. Say why
   * in your `emails`, which the owner approves, and the email says so at the end. Plain text. Returns
   * whether it's on its way: not when email is off, or after 100 in an hour, or 5 to one address.
   * Not while a page or a check waits.
   */
  email(message: { to: string; subject: string; text: string }): Promise<boolean>;
  /** The time the call started (ISO 8601). Plugins have no clock of their own. */
  now: string;
  /** The day it is by the site's clock, such as `2026-12-01`. `now` can be a day ahead or behind. */
  today: string;
  /**
   * The site's address without a slash at the end, such as `https://example.com`, to make a full link
   * from an item's `url`. Null while the owner hasn't set one.
   */
  siteUrl: string | null;
  /** An amount from a money field for people to read: `money(1250, "USD")` → `$12.50`. */
  money(amount: number, currency: string): string;
  log(message: string): void;
}

/** What was sent. Core checks that a form came from this site, and limits how often. */
export interface PluginRequest {
  /** Form fields, as strings: `const { email } = req.form()`. */
  // biome-ignore lint/suspicious/noExplicitAny: every field is a string, or missing
  form(): Record<string, any>;
  /** What's after `?` in an admin page's address, such as `req.query("days")`. Whoever opens it types it, so check it. */
  query(name: string): string | undefined;
  /** A header of a message from a service. Never its cookies. */
  header(name: string): string | undefined;
  /** Exactly what a service sent. */
  text(): string;
  /** The same read as JSON, or null when it isn't. */
  // biome-ignore lint/suspicious/noExplicitAny: the plugin knows what its service sends
  json(): any;
  /**
   * Whether the site checked the service's signature. When it's false, anyone could have sent it, so
   * ask the service with `services.fetch` whether it's so before you rely on it.
   */
  signed: boolean;
}

/** Something that happened, or is due. */
export interface PluginEvent {
  /** The same each time this is tried again after a failure, so you can tell it's a repeat. */
  id: string;
  /** Such as `content.published` or `shop:order-paid`, or the name of the schedule. */
  name: string;
  /** When it happened or was due, or when the site was back on if it was off then (ISO 8601). */
  at: string;
  /** What another plugin sent with its event. It may come from a visitor, so check it. */
  // biome-ignore lint/suspicious/noExplicitAny: the other plugin says what's in it
  data: Record<string, any>;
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
   * liked most, in themes and plugins: `content.posts.find({ sort: { likes: -1 } })`.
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
  /** The image in the media library: put its `id` in a `media` field. Null when nothing was saved. */
  image: MediaData | null;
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
  /** The handler, which reads the message with `req`. */
  run: string;
  /** Which of your `services` sends it. With `signs`, only what it signed arrives. */
  from: string;
}

export type Handler<S = Record<string, SettingValue>, T extends string = never> = (
  ctx: PluginContext<S, T>,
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

export interface PluginManifest<S extends Settings = Settings, T extends string = string> {
  /** Lowercase letters, digits and dashes, e.g. `contact`. */
  name: string;
  version: string;
  /** One plain sentence, shown to the owner before they approve the plugin. */
  description: string;
  /** What the plugin may do, e.g. `content:read:posts` or `people:email:owner`. Own types need none. */
  permissions?: string[];
  /**
   * Content types the plugin owns, named after it: `book` and `book_chapter` for a plugin called `book`.
   * With a `route`, such as `/books/:slug`, each item has a page that anyone can read, and people and
   * agents work with it like any content. Without one it's private, for what visitors send.
   */
  types?: Record<T, TypeDef>;
  /** What the owner can change in the admin, made with `setting`. Handlers read it as `options`. */
  settings?: S;
  /**
   * Place in the theme → handler returning a fragment (`el(...)` nodes), e.g. `{ footer: "signupForm" }`.
   * Themes share `top`, `article.start`, `article.end` and `footer`. It's where the piece starts: the
   * owner can move it, so it should look right anywhere, or say where it fits with `places`.
   */
  fragments?: Record<string, string | PluginPiece>;
  /**
   * Words in the text of a page that open a note, such as what a term means. `run` gets the page's
   * `texts` and returns `FoundNotes`. `prepare` gets what `run` said was `missing`, ten at a time, and
   * can contact a service. Store what you find, and the page is drawn again with it. Your plugin needs to be allowed to read that content.
   */
  notes?: { run: string; prepare?: string };
  /** Route name → handler, served at `POST /_p/<plugin>/<route>`. Handlers read the form with `req.form()`. */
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
   * Links
   * that start with `?` go to the same page, where `req.query` reads them. Handlers return what to show, with `chart` for charts.
   */
  admin?: Record<string, AdminPage>;
  /**
   * What the plugin checks before it's published → handler, e.g. `{ "publish:posts": "needsCover" }`.
   * `doc`
   * is as it would be, and `published` when an earlier version is live. Handlers return what's wrong, as text or a list, or nothing when it's fine.
   * It's a warning: only the site's own rules stop publishing. A check can read, but not change or send.
   */
  before?: Partial<Record<`publish:${string}`, string>>;
  /**
   * What on the site the plugin reacts to → handler, e.g. `{ "content.published:posts": "announce" }`.
   * Use `:*` for every kind of content. `doc` is what it happened to. The owner approves each one.
   */
  on?: Partial<Record<EventName, string>>;
  /**
   * What the plugin tells other plugins with `events.send`. They hear it as `<your plugin>:<event>`.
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
   * Why you email people who give you their address, for `email`, e.g. `{ what: "receipts for
   * what they bought" }`. The owner approves it, and each email ends with it.
   */
  emails?: { what: string };
  /**
   * Kinds of people you keep by their address, e.g. `{ customers: { label: "Customers", one:
   * "Customer" } }`. Each is forgotten `days` after you last `create`d them, or 730 without it. The
   * owner approves it, and it's in their data when they ask for it.
   */
  people?: Record<string, { label: string; one: string; days?: number }>;
  /**
   * Groups you put members in, which open pages the owner keeps for them, e.g. `{ supporters: { label:
   * "Supporters", what: "people who give each month", join: "/give" } }`. `join` is where a member
   * who isn't in it yet is sent. The owner approves each.
   */
  groups?: Record<string, { label: string; what: string; join?: string }>;
  /** Outside services → what `services.fetch` can reach, e.g. `{ mailer: { host: "api.example.com", why: "…", key: {} } }`. */
  services?: Record<string, Service>;
  /** Handlers that run by themselves, e.g. `{ digest: { every: "day", at: "08:00", run: "sendDigest" } }`. */
  schedules?: Record<string, Schedule>;
  /**
   * Rules for publishing your plugin would like, e.g. `{ rating: { type: "review", must: [{ field:
   * "rating", op: "between", value: [1, 5] }] } }`. The owner can change each one, and turns it on.
   */
  suggests?: Record<string, SuggestedRule>;
  handlers: Record<string, Handler<SettingValues<S>, T>>;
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

/** A page a plugin adds to the admin. */
export interface AdminPage {
  /** Its heading and its name in the menu, such as `Stats`. */
  title: string;
  /** The handler that draws it. */
  run: string;
  /** A sentence under the heading. */
  lede?: string;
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

/** A change to one of a plugin's numbers, for `counts.add`. */
export interface CountChange {
  /** Which count, such as `stock`: lowercase letters, digits and dashes. */
  name: string;
  /** Which one of it, such as a product's id. Keys are for things, never people. */
  key: string;
  /** Add this whole number, or take it away when it's below 0. */
  by: number;
  /** The least it may become, such as 0 for stock. */
  min?: number;
  /** The most it may become, such as how many fit in a class. */
  max?: number;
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

export function definePlugin<S extends Settings = Record<never, never>, T extends string = never>(
  manifest: PluginManifest<S, T>,
): PluginManifest<S, T> {
  return manifest;
}

export const type = {
  collection: (def: Omit<TypeDef, "kind">): TypeDef => ({ kind: "collection", ...def }),
};
