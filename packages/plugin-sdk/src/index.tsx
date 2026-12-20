// The plugin SDK runs inside the plugin sandbox (QuickJS in WebAssembly), where the only things it can
// import are `f` and what JSX becomes.
import type { ContentType, Field, Holds } from "@contentflurry/schema";

import type { Content, ContentOf, Item, Test } from "@contentflurry/schema/content";
import type { InsightsApi } from "@contentflurry/schema/insights";
import type { GroupsApi, People } from "@contentflurry/schema/people";
import type { ComponentChildren, VNode } from "preact";
import { jsx } from "preact/jsx-runtime";

export type { ContentType, Field, FieldDef } from "@contentflurry/schema";
export type { Content, ContentOf, Fields, FindOptions, Item } from "@contentflurry/schema/content";
export { f, settings } from "@contentflurry/schema/f";
export type {
  Days,
  GroupBy,
  GroupOptions,
  Insights,
  InsightsOfDays,
  InsightsRow,
} from "@contentflurry/schema/insights";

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

/** A plugin's own content: `T` is the plugin and the name it gives it, such as `opening_hours.day`. */
type OwnContent<T extends string> = {
  [P in T extends `${infer Plugin}.${string}` ? Plugin : never]: {
    // biome-ignore lint/suspicious/noExplicitAny: its fields are described where the kind is
    [K in T extends `${P}.${infer Name}` ? Name : never]: ContentOf<any>;
  };
};
type InCode<Name extends string> = Name extends `${infer A}-${infer B}`
  ? `${A}_${InCode<B>}`
  : Name;

/**
 * What every handler gets, in one object: take what you need, such as `({ doc, content, options })`.
 * Every call is checked against the permissions the owner approved, and throws when something's wrong.
 */
export interface PluginContext<
  S = Record<string, SettingValue>,
  T extends string = never,
  V extends string = string,
> {
  /**
   * What it's about: the item whose page a widget or a form is on, what an event happened to, or what's
   * about to be published. Null when it's about nothing in particular, such as in a schedule.
   */
  doc: Doc | null;
  /**
   * The site's content, by the name of each kind: `await content.posts.find({ limit: 5 })`, and what
   * a plugin brings is by its plugin, also your own: `content.plugins.shop.order`. A verb on
   * a kind acts on one item, and the same verb after `find` on every match. Your plugin's own needs
   * no permission. A page or a check can only read.
   */
  content: Content & { plugins: OwnContent<T> };
  media: {
    /** An image by its id, such as `media.get(doc.cover)`, or null. */
    get(id: unknown): MediaData | null;
    /**
     * Save an image from one of your `services` to the media library, such as a video's picture, so
     * pages show your own copy: `await media.create({ from: "pictures", path: "/vi/abc/hq.jpg", alt: "…" })`.
     * The same picture saved again is the same image. Send `If-None-Match` with
     * the last answer's `etag` header, and an unchanged picture answers 304 with no image.
     */
    create(
      image: ServiceOptions & { from: V; path: string; filename?: string; alt?: string },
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
     * Whether they're signed in as a member. Null on a site without members, and in events, webhooks and
     * schedules, which nobody is waiting for.
     */
    isSignedIn: boolean | null;
    /**
     * The member who sent this form, or null, such as to file an order under their account or find
     * their earlier ones by email. Only for a plugin with fields that `eraseOnRequest`, in actions.
     */
    me: { kind: "member"; id: string; email: string } | null;
    /**
     * What you kept for them, such as `user.get("cart")`, or null. It's null in a page everyone gets:
     * use a widget that `answers` to show it.
     */
    // biome-ignore lint/suspicious/noExplicitAny: the plugin knows what it kept
    get(name: string): any;
    /**
     * Keep something for whoever pressed something, such as their cart, or forget it with null. It has
     * to be in your `remembers`, works in actions, and goes the number of days you said after it last
     * changed. Up to 10,000 characters as JSON. Keep ids and amounts, never who they are.
     */
    set(name: string, value: unknown): void;
    /**
     * Give an item one of your `votes`: `await user.vote(doc.id)`, or `user.vote(doc.id, "hearts")` when
     * you have several. Each browser counts once. In actions, like `unvote`, `poll` and `unpoll`, and false
     * when the item isn't live.
     */
    vote(id: string, name?: string): Promise<boolean>;
    unvote(id: string, name?: string): Promise<boolean>;
    /**
     * Whether they gave it. False in a page everyone gets: a widget that `answers` draws itself again for
     * whoever pressed something.
     */
    voted(id: string, name?: string): Promise<boolean>;
    /** Answer one of your `polls`. Answering again changes it. `name` is for when you have several. */
    poll(id: string, choice: string, name?: string): Promise<boolean>;
    unpoll(id: string, name?: string): Promise<boolean>;
    /** What they answered, or null, and always null in a page everyone gets. */
    polled(id: string, name?: string): Promise<string | null>;
    /**
     * Put whoever sent this form in one of your groups, such as `await user.joinGroup("supporters",
     * { until: "2027-12-19" })`. False when they aren't signed in. In actions. You aren't told who it was.
     */
    joinGroup(name: string, options?: { until?: string | null }): Promise<boolean>;
    leaveGroup(name: string): Promise<boolean>;
    /**
     * Send an email that puts them on the list for new posts once they confirm. Without an address, it
     * goes to the member who's signed in.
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
   * Name the ones you always have in `groups` in the definition, and make others, such as one for each
   * course. Not in a widget, and a check can only read.
   */
  groups: GroupsApi;
  /**
   * People by kind, such as `await people.members.find({ query: { email } })`. The kinds
   * in your own `people` are there too: `await people.customers.create({ email })`. Not in a widget,
   * and a check can only read.
   */
  people: People;
  /** The address of each of your `actions`, for a form: `<form action={actions.send} method="post">`. */
  actions: Readonly<Record<string, string>>;
  events: {
    /**
     * Tell other plugins something, such as `await events.send("order-paid", { email })`. It has to be
     * in your `sends`. Nobody has to be listening, and you don't find out who is.
     */
    send(event: string, data?: Record<string, unknown>): Promise<void>;
  };
  /** What was sent to an action or a webhook, or asked of an admin page. Elsewhere it's empty. */
  req: PluginRequest;
  /** What happened, or which schedule this is. Only in events, schedules and `prepare`. */
  event: PluginEvent;
  /** The widget being drawn, with what the owner chose in its `options`. Only in `widgets`. */
  widget: {
    /** Where it is, such as `footer`. `content` is in the text, where someone put it on purpose. */
    area: string;
  };
  /** The address of the page it's for, such as `/contact`. Null on an error page, and where there's none. */
  path: string | null;
  /** The text of the page, in parts, without headings and links. Only for `notes`. */
  texts: string[];
  /** What was missing, in your own words. Only in `prepare`. */
  missing: string[];
  /**
   * What's counted about the site's items: `(await insights.get(doc.id)).votes.hearts`. Your own votes,
   * polls and tallies need nothing. Views, reads and what other plugins count are there when the owner
   * allowed that. In a widget those are as of the last ten minutes.
   */
  insights: InsightsApi;
  /**
   * The plugin's own numbers, such as how many of each thing are in stock: `counts.stock.get(id)`. One
   * never set is 0, and none goes below 0.
   */
  counts: {
    /**
     * Change several, all or nothing, such as taking everything in a cart out of stock with
     * `counts.add(cart.map((id) => ({ name: "stock", id, by: -1 })))`. Returns what each became, or null
     * when one would go below 0 or past its `max`, and then nothing changed. Two people can't both get
     * the last one.
     */
    add(changes: CountChange[]): number[] | null;
  } & { [name: string]: Count };
  /**
   * Small things you keep for yourself between calls, such as `storage.set("last-sync", now)`: up to 200
   * keys of 100,000 characters as JSON. Never keep anything about a person here: use a type with fields that `eraseOnRequest`,
   * so it goes when they're erased.
   */
  storage: {
    // biome-ignore lint/suspicious/noExplicitAny: the plugin knows what it kept
    get(key: string): any;
    /** Keep it, or forget it with null. Not while a page or a check waits. */
    set(key: string, value: unknown): void;
  };
  /**
   * The outside services in your `services`, each by its name: `await services.mailer.post("/v1/people",
   * { body: { email } })`. The owner's key is added for you. It works in actions, webhooks, events and
   * schedules, never while a page is drawn. It throws when there's no answer.
   */
  services: { readonly [name in V]: ServiceCalls };
  /**
   * Email someone who gave you their address, or that a service sent you, such as a receipt. Say why
   * in your `emails`, which the owner approves, and the email says so at the end. Plain text. Returns
   * whether it's on its way: not when email is off, or after 100 in an hour, or 5 to one address.
   * Not while a page or a check waits.
   */
  email(message: { to: string; subject: string; text: string }): Promise<boolean>;
  /** The language of `doc`, such as `en`, or the site's own when it's about nothing in particular. */
  locale: string;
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
   * ask the service itself whether it's so before you rely on it.
   */
  signed: boolean;
}

/** Something that happened, or is due. */
export interface PluginEvent {
  /** The same each time this is tried again after a failure, so you can tell it's a repeat. */
  id: string;
  /** Such as `posts.published` or `shop:order-paid`, or the name of the schedule. */
  name: string;
  /** When it happened or was due, or when the site was back on if it was off then (ISO 8601). */
  at: string;
  /** What another plugin sent with its event. It may come from a visitor, so check it. */
  // biome-ignore lint/suspicious/noExplicitAny: the other plugin says what's in it
  data: Record<string, any>;
}

/** What to send a service along with the path. */
export interface ServiceOptions {
  headers?: Record<string, string>;
}

export interface ServiceMessage extends ServiceOptions {
  /** Text, or anything else to send as JSON. */
  body?: unknown;
  /** Send these as form fields instead, as some services want. */
  form?: Record<string, string | number | boolean>;
}

/** What you can ask a service. Each takes a path that starts with `/`. */
export interface ServiceCalls {
  get(path: string, options?: ServiceOptions): Promise<ServiceAnswer>;
  post(path: string, message?: ServiceMessage): Promise<ServiceAnswer>;
  put(path: string, message?: ServiceMessage): Promise<ServiceAnswer>;
  patch(path: string, message?: ServiceMessage): Promise<ServiceAnswer>;
  delete(path: string, message?: ServiceMessage): Promise<ServiceAnswer>;
  /** Whether the owner has filled in what it needs. For one that's `optional`. Not in a widget. */
  readonly connected: boolean;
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
   * Its own pages an action may send visitors to with `{ redirect: "https://…" }`, such as
   * `["checkout.stripe.com"]`. The owner approves them.
   */
  redirects?: string[];
  /**
   * The service signs what it sends to your `webhooks`, with a secret the owner types in. The site checks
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

export type Handler<
  S = Record<string, SettingValue>,
  T extends string = never,
  R = unknown,
  V extends string = string,
> = (ctx: PluginContext<S, T, V>) => R | Promise<R>;

export type SettingValue = string | number | boolean | string[];

/** Something a plugin shows on pages. The owner chooses where, and can move or hide it. */
export interface Widget<
  S = Record<string, SettingValue>,
  T extends string = never,
  O = unknown,
  V extends string = string,
> {
  /** What the owner calls it, for a plugin with more than one, e.g. `Signup form`. */
  label?: string;
  /**
   * The areas it fits in, e.g. `["article.end", "article.start"]`. It starts in the first. Themes share
   * `top`, `article.start`, `article.end` and `footer`, and `content` is in the text of a page, where
   * whoever writes it puts the widget. End with `"*"` when it looks right anywhere else too. Without
   * any, it fits anywhere and shows once the owner places it.
   */
  areas?: string[];
  /** Show it in place of what the theme puts there itself, such as the theme's own list of posts. */
  instead?: boolean;
  /**
   * Draw it again once it's this many seconds old (1 to 86400), while the page around it stays
   * cached. For what changes by itself, such as "Open now". Everyone sees the same one, and each
   * drawing costs a little, so choose the longest that's still right. Not together with `instead`.
   */
  fresh?: number;
  /**
   * Its forms change the widget itself, not the page. After one is sent, the widget is drawn again for
   * that visitor, or shows what the action returns. The rest of the time it's `fresh`, every 60
   * seconds unless you say otherwise. Not together with `instead`.
   */
  answers?: boolean;
  /**
   * What the owner chooses for each place it shows in, with the same fields as `settings`, e.g. `{
   * showImages: f.boolean({ label: "Show pictures", default: true }) }`. `render` reads it as
   * `widget.showImages`. With options, the owner can show it more than once, so give nothing in it an `id`.
   */
  options?: O & Settings;
  /** What it shows, as JSX, or nothing. The site turns it into safe HTML. */
  render(
    ctx: PluginContext<S, T, V> & { widget: Readonly<SettingValues<O>> },
  ): ComponentChildren | Promise<ComponentChildren>;
}

/** Where an outside service tells the plugin something, such as that a payment went through. */
export interface Webhook<
  S = Record<string, SettingValue>,
  T extends string = never,
  V extends string = string,
> {
  /** Which of your `services` sends it. With `signs`, only what it signed arrives. */
  from: NoInfer<V>;
  /** Reads the message with `req`. */
  run: Handler<S, T, WebhookResponse, V>;
}

/** What the owner can change, each with a `label`: `f.text`, `number`, `int`, `boolean`, `choice` or `media`. */
type Settings = Record<string, Field<SettingValue>>;
export type SettingValues<S> = { [K in keyof S]: Holds<S[K]> };

/** A handler in the definition below. */
type Does<S extends Settings, T extends string, V extends string, R = unknown> = Handler<
  SettingValues<S>,
  T,
  R,
  V
>;

/** What a plugin may do, as a role says it, such as `{ can: ["see"], tables: ["posts"] }`. */
export interface PluginPermission {
  /** `see`, `create`, `write` and `delete` are for content, and `email` and `ban` for people. */
  can: ("see" | "create" | "write" | "delete" | "email" | "ban")[];
  /**
   * Kinds of content, or `all` of them. `posts.categories` is whatever the categories of posts link to.
   * And `images`, `readers`, `groups`, `owner`, `staff`, `members` and `subscribers`.
   */
  tables: string[];
  /** Default all of them but the sensitive ones, which have to be named. `published` is publishing. */
  fields?: string[];
  /** `own` is only what your plugin made. */
  whose?: "any" | "own";
  /**
   * Only items that have this, such as `{ featured: true }` or `{ categories: { slug: "news" } }`.
   * Left out, seeing is about what's `{ published: true }`, and `true` is drafts too.
   */
  if?: true | { [field: string]: string | number | boolean | Test | { slug: string } };
}

export interface PluginDefinition<
  S extends Settings = Settings,
  T extends string = string,
  W = Record<string, unknown>,
  V extends string = string,
> {
  /** Lowercase letters, digits and dashes, e.g. `contact`. */
  name: string;
  version: string;
  /** One plain sentence, shown to the owner before they approve the plugin. */
  description: string;
  /**
   * Leave it out: ContentFlurry works out what your plugin needs from its code, and the owner approves
   * that. Only write what the code can't show, such as a content type that a setting picks. As a function
   * it gets `options`, for a condition the owner chooses: `{ categories: { slug: options.category } }`.
   */
  permissions?: PluginPermission[] | ((given: { options: SettingValues<S> }) => PluginPermission[]);
  /**
   * The content the plugin brings, described as in `contentflurry.config.ts`. `order` in a plugin called
   * `shop` is `content.plugins.shop.order` in code, for everyone. What the site has already doesn't go here.
   * With a `url`, such as `/books/:slug`, each item has a page that anyone can read, and people and
   * agents work with it like any content. Without one it's private, for what visitors send.
   */
  content?: Record<string, Omit<ContentType, "single">>;
  /** What the owner can change in the admin. Handlers read it as `options`. */
  settings?: S;
  /** What it shows on pages, e.g. `{ signup: { areas: ["footer", "*"], render: ({ options }) => <form>…</form> } }`. */
  widgets?: { [K in keyof W]: Widget<SettingValues<S>, T, W[K], V> };
  /**
   * What its forms do, e.g. `{ send: async ({ req, content }) => … }`. A form sends to one with
   * `<form action={actions.send} method="post">`, and the action reads it with `req.form()`.
   */
  actions?: Record<string, Does<S, T, V, ActionResponse>>;
  /**
   * Words in the text of a page that open a note, such as what a term means. `find` gets the page's
   * `texts` and returns `FoundNotes`. `prepare` gets what `find` said was `missing`, ten at a time, and
   * can contact a service. Store what you find, and the page is drawn again with it. Your plugin needs
   * to be allowed to read that content.
   */
  notes?: { find: Does<S, T, V>; prepare?: Does<S, T, V> };
  /**
   * Where services send messages, served at `POST /_hook/<plugin>/<name>`, such as
   * `{ paid: { from: "stripe", run: async ({ req }) => … } }`. The owner pastes that address into the
   * service. It may send the same message twice, so note what you've handled, such as by its id.
   */
  webhooks?: Record<string, Webhook<SettingValues<S>, T, V>>;
  /**
   * Pages it adds to the admin, such as `{ stats: { title: "Stats", render: async ({ content }) => … } }`,
   * up to 5. Each is at `/admin/plugins/<plugin>/pages/<name>`, for people whose role lets them see
   * plugins. Links that start with `?` go to the same page, where `req.query` reads them. `Chart` and
   * `Layout` draw in the admin's own look.
   */
  admin?: Record<string, AdminPage<SettingValues<S>, T, V>>;
  /**
   * What the plugin checks before something is published, e.g. `{ "publish:posts": ({ doc }) => … }`,
   * or `publish:*` for all of it. `doc` is as it would be, and `published` when an earlier version is
   * live. Return what's wrong, as text or a list, or nothing when it's fine. It's a warning: only the
   * site's own rules stop publishing. A check can read, but not change or send.
   */
  before?: Partial<Record<`publish:${string}`, Does<S, T, V>>>;
  /**
   * What the plugin reacts to, e.g. `{ "posts.published": async ({ doc }) => … }`. Use `*.published`
   * for every kind of content. `doc` is what it happened to, and `event` says what did. Another plugin's
   * have its name in front, such as `shop:order-paid`. The owner approves each one.
   */
  events?: Partial<Record<EventName, Does<S, T, V>>>;
  /**
   * What the plugin tells other plugins with `events.send`. They hear it as `<your plugin>:<event>`.
   * The owner reads `when` and the words for each piece of data, and approves them.
   */
  sends?: Record<string, SentEvent>;
  /**
   * Tallies you keep for each item, e.g. `{ shares: {} }`, with `insights.add(doc.id, "shares")`. The
   * owner approves each by its `label`, or its name without one.
   */
  insights?: Record<string, { label?: string }>;
  /** What visitors can give an item once each, e.g. `{ hearts: {} }`, with `user.vote(doc.id)`. */
  votes?: Record<string, { label?: string }>;
  /**
   * Questions visitors answer about an item, e.g. `{ helped: { choices: ["clear", "more"] } }`, with
   * `user.poll(doc.id, "clear")`. Only a choice can be stored. `likes` names those that say someone likes
   * the item, such as four and five stars. They count in `insights.likes`, as votes do.
   */
  polls?: Record<string, { label?: string; choices: string[]; likes?: string[] }>;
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
  /** Outside services → what each is, e.g. `{ mailer: { host: "api.example.com", why: "…", key: {} } }`. Handlers call it with `services.mailer`. */
  services?: Record<V, Service>;
  /** What runs by itself, e.g. `{ digest: { every: "day", at: "08:00", run: async ({ content }) => … } }`. */
  schedules?: Record<string, Schedule & { run: Does<S, T, V> }>;
  /**
   * Rules for publishing your plugin would like, e.g. `{ rating: { type: "review", must: [{ field:
   * "rating", op: "between", value: [1, 5] }] } }`. The owner can change each one, and turns it on.
   */
  suggests?: Record<string, SuggestedRule>;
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

type ContentEvent = "published" | "updated" | "unpublished" | "trashed";
/** The site's own, such as `posts.published`, or another plugin's, such as `shop:order-paid`. */
export type EventName = `${string}.${ContentEvent}` | "media.added" | `${string}:${string}`;

export interface SentEvent {
  /** Finishes the sentence "Tell your other plugins when …", e.g. `an order is paid`. */
  when: string;
  /** Each piece of data, in words for the owner, e.g. `{ email: "the buyer's email address" }`. */
  data?: Record<string, string>;
}

/** When something runs. Times are 24-hour, by the clock of the site's own time zone. */
export type Schedule =
  | { every: "hour" }
  | { every: "day"; at: string }
  | {
      every: "week";
      on: "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday";
      at: string;
    };

/** A page a plugin adds to the admin. */
export interface AdminPage<
  S = Record<string, SettingValue>,
  T extends string = never,
  V extends string = string,
> {
  /** Its heading and its name in the menu, such as `Stats`. */
  title: string;
  /** A sentence under the heading. */
  lede?: string;
  render: Handler<S, T, ComponentChildren, V>;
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

/** One kind of number a plugin keeps, by the id of what it's about, such as a product. Never a person. */
export interface Count {
  get(id: string): number;
  get(ids: string[]): Record<string, number>;
  /** Returns what it became. Like `add`, not while a page or a check waits. */
  set(id: string, value: number): number;
  /**
   * Add to it, or take away with a number below 0. Returns what it became, or null when that's below 0 or
   * past `max`, such as how many fit in a class. Then nothing changed.
   */
  add(id: string, by?: number, options?: { max?: number }): number | null;
}

/** One of the changes in `counts.add`. */
export interface CountChange {
  /** Which number, such as `stock`: lowercase letters, digits and dashes. */
  name: string;
  id: string;
  /** Add this whole number, or take it away when it's below 0. */
  by: number;
  max?: number;
}

/** What a webhook returns: nothing for 200, or the status to answer with. */
// biome-ignore lint/suspicious/noConfusingVoidType: a handler may have no `return`
export type WebhookResponse = { status: number } | void;

/**
 * What an action returns: a message to show, a site path to go to, or what a widget that `answers`
 * shows now. Such a widget draws itself again when the action returns nothing.
 */
export type ActionResponse =
  | { message: string; back?: string }
  /** A path on your site, or `https://` a page in one of your services' `redirects`. */
  | { redirect: string }
  | { show: ComponentChildren }
  // biome-ignore lint/suspicious/noConfusingVoidType: a handler may have no `return`
  | void;

/** An element the site draws itself, with what it needs to know. */
const drawnBySite = (tag: string, props: object): VNode => jsx(tag, props as never);

/** A picture from the media library, by its id: `<Picture media={post.cover} />`. Nothing when there's none. */
export const Picture = (props: {
  media: unknown;
  /** Instead of its own description. Use `""` when it's only decoration. */
  alt?: string;
  class?: string;
}): VNode => drawnBySite("img", props);

/**
 * A part of a widget that reacts to the visitor, such as a quiz: the Preact component that
 * `interactive/<part>.tsx` exports by default. It runs in the visitor's browser, in a frame with the
 * theme's styles but cut off from the page, cookies and every website. What it needs to know goes in
 * `props`, which has to survive JSON. What's inside shows to visitors without JavaScript.
 */
export const Interactive = (props: {
  part: string;
  /** What it is, for people using a screen reader, such as "Quiz about soil". */
  title: string;
  props?: Record<string, unknown>;
  /** About how tall it is, so the page doesn't jump before it has measured itself. Default 240. */
  height?: number;
  children?: ComponentChildren;
}): VNode => drawnBySite("interactive", props);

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
 * ```tsx
 * <Chart.Stat label="Visits" value={1240} previous={1100} trend={[40, 52, 38]} />
 * <Chart.Line label="Visits a day" x={days} series={[{ name: "Visits", values }]} />
 * <Chart.Bars label="Where they came from" bars={[{ name: "Search", value: 610 }]} />
 * ```
 */
export const Chart = {
  /** Values over time, up to 6 series of up to 1000 points each. */
  Line: (props: ChartLine): VNode => drawnBySite("chart", { kind: "line", ...props }),
  /** Amounts side by side, the largest as the longest bar, up to 50. */
  Bars: (props: ChartBars): VNode => drawnBySite("chart", { kind: "bars", ...props }),
  /** One number, with the change since `previous` and a small line of `trend`. */
  Stat: (props: ChartStat): VNode => drawnBySite("chart", { kind: "stat", ...props }),
  /** Several `Chart.Stat`s in a row that wraps on small screens. */
  Stats: ({ children }: { children: ComponentChildren }): VNode => (
    <div class="cf-stats">{children}</div>
  ),
  /** Parts of one whole as one bar, each with its share, up to 6. */
  Split: (props: ChartSplit): VNode => drawnBySite("chart", { kind: "split", ...props }),
  /** A short bar for a number in a table, as long as `value` is of `max`, then `shown` or the number. */
  Meter: (props: ChartMeter): VNode => drawnBySite("chart", { kind: "meter", ...props }),
};

/** 12345 as "12,345". The sandbox's own toLocaleString doesn't group digits. */
export const grouped = (n: number): string =>
  String(n).replace(/^(-?\d+)/, (d) => d.replace(/\B(?=(\d{3})+$)/g, ","));

type Column = string | { label: string; numbers?: boolean };

/**
 * How an admin page is laid out, with the admin's own look.
 *
 * ```tsx
 * <Layout.Choices label="Range of days" choices={[{ label: "7 days", href: "?days=7", current: true }]} />
 * <Layout.Columns>
 *   <Layout.Card title="Sources"><Chart.Bars … /></Layout.Card>
 *   <Layout.Card title="Pages"><Layout.Table columns={["Page", { label: "Views", numbers: true }]} rows={[["Home", 120]]} /></Layout.Card>
 * </Layout.Columns>
 * ```
 */
export const Layout = {
  /** A card with a title, and a link at its top for more, such as "All articles". */
  Card: ({
    title,
    more,
    children,
  }: {
    title: string;
    more?: { label: string; href: string };
    children?: ComponentChildren;
  }): VNode => (
    <section class="cf-card">
      <div class="cf-card-head">
        <h2>{title}</h2>
        {more && <a href={more.href}>{more.label}</a>}
      </div>
      {children}
    </section>
  ),
  /** Cards side by side on wide screens, one under another on narrow ones. */
  Columns: ({ children }: { children: ComponentChildren }): VNode => (
    <div class="cf-columns">{children}</div>
  ),
  /** Links to the same page, one of them the one showing, such as a range of days. */
  Choices: ({
    label,
    choices,
  }: {
    label: string;
    choices: { label: string; href: string; current?: boolean }[];
  }): VNode => (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for a form, and these are links
    <div class="cf-choices" role="group" aria-label={label}>
      {choices.map((c) =>
        c.current ? (
          <span key={c.href} class="cf-choice" aria-current="true">
            {c.label}
          </span>
        ) : (
          <a key={c.href} class="cf-choice" href={c.href}>
            {c.label}
          </a>
        ),
      )}
    </div>
  ),
  /** A table whose number columns line up on the right. Numbers are shown as 12,345. */
  Table: ({ columns, rows }: { columns: Column[]; rows: ComponentChildren[][] }): VNode => {
    const cls = (i: number) => {
      const c = columns[i];
      return typeof c === "object" && c.numbers ? { class: "cf-num" } : {};
    };
    return (
      <table class="cf-table">
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i} scope="col" {...cls(i)}>
                {typeof c === "string" ? c : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, at) => (
            <tr key={at}>
              {row.map((c, i) => (
                <td key={i} {...cls(i)}>
                  {typeof c === "number" ? grouped(c) : c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  },
};

export function definePlugin<
  N extends string,
  S extends Settings = Record<never, never>,
  K extends string = never,
  W = Record<never, never>,
  V extends string = never,
>(
  definition: { name: N; content?: Record<K, Omit<ContentType, "single">> } & PluginDefinition<
    S,
    `${InCode<N>}.${K}`,
    W,
    V
  >,
): PluginDefinition<S, `${InCode<N>}.${K}`, W, V> {
  return definition;
}
