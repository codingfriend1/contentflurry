import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import {
  all,
  type Broker,
  ContentFlurryError,
  ContentService,
  checkSettings,
  type Doc,
  errorFields,
  existing,
  fieldNameProblem,
  type Group,
  GroupService,
  InsightsService,
  inTheText,
  isContentFlurryError,
  isRecord,
  kindNameProblem,
  type Logger,
  mostRememberedDays,
  type Need,
  needSchema,
  PeopleService,
  type PluginJob,
  type PluginSchedule,
  type PluginState,
  type Principal,
  type PublishItem,
  type PublishVerdict,
  placeId,
  placeLabel,
  pluralOf,
  prefixProblem,
  published,
  type Rule,
  type RuleCondition,
  ruleConditionSchema,
  type SettingField,
  type SettingValue,
  sensitiveProblem,
  settingField,
  settingName,
  settingValues,
  siteKinds,
  storageTag,
  type ThemePlace,
  typeName,
  type UserKind,
  type VoterKey,
  weekdays,
} from "@contentflurry/core";
import {
  compileModule,
  type FreshPart,
  freshAt,
  freshSeconds,
  type InteractiveFile,
  type InteractiveParts,
  interactiveFiles,
  type Note,
  readSources,
  runInSandbox,
  runInSandboxNow,
  SandboxError,
  type SandboxLimits,
  type SandboxRun,
  unfinished,
} from "@contentflurry/render";
import { currencyProblem, formatMoney, type TypeDef } from "@contentflurry/schema";
import { z } from "zod";
import { fragmentToHtml } from "./fragment.ts";
import {
  asksOf,
  describePermission,
  eventProblem,
  isAsk,
  isSupportedPermission,
  permissionsOf,
  type SentEvent,
  siteEvent,
} from "./permissions.ts";
import {
  type OutsideRequest,
  type PluginService,
  type RequestBudget,
  type ServiceStatus,
  Services,
  servicesSchema,
} from "./services.ts";
import { explain, explainSyntax } from "./where.ts";

const require = createRequire(import.meta.url);

/** A plugin turns itself off after this many failed calls in a row. */
export const maxFailures = 3;
/** Events a handler can send other plugins in one call. */
const maxSends = 20;
/** A check that only shows advice gets less time than one that decides. */
const aheadMs = 250;

/** Something a plugin shows on pages. One with `options` can show more than once, each its own way. */
export interface PluginWidget {
  /** The handler that draws it. */
  run: string;
  /** Where it starts, when the owner hasn't placed it. */
  start: string | null;
  /** What the owner chooses each time they place it. */
  options: Record<string, SettingField>;
  /** What the owner calls it, for a plugin with more than one. */
  label?: string | undefined;
  /** The only places it makes sense in, when it can't go just anywhere. */
  places?: string[] | undefined;
  /** It's shown in place of what the theme puts there itself. */
  instead: boolean;
  /** Drawn again once it's this many seconds old, while its page is kept. */
  fresh?: number | undefined;
  /** Its forms change the widget itself, for the visitor who sent one (D-167). */
  answers?: boolean | undefined;
}

/** A widget and where it shows now. */
export interface PlacedWidget {
  plugin: string;
  /** The widget's name, with a number after it for each time more that it shows, such as `recent.2`. */
  id: string;
  name: string;
  widget: PluginWidget;
  /** Null when the owner hid it, or hasn't placed it. */
  area: string | null;
  /** What the owner chose for it here. */
  options: Record<string, unknown>;
}

/** How the text names a widget: the plugin alone when that's enough, so it outlives a renamed widget. */
export const textWidgetName = (
  it: { plugin: string; name: string },
  all: readonly { plugin: string }[],
): string =>
  all.filter((x) => x.plugin === it.plugin).length > 1 ? `${it.plugin}/${it.name}` : it.plugin;

/** Whether the owner can place it again: only when the next one can be different. */
export const placesAgain = (widget: PluginWidget): boolean =>
  Object.keys(widget.options).length > 0;
/** Most times one widget shows in the theme's areas. */
const mostPlacements = 20;

export interface PluginInfo {
  name: string;
  version: string;
  description: string;
  /** What the owner approves: the permissions it lists, what it reacts to and how often it runs. */
  permissions: string[];
  types: Record<string, TypeDef>;
  settings: Record<string, SettingField>;
  /** What it shows on pages. Here and below, `run` is the group and name a handler has in the definition. */
  widgets: Record<string, PluginWidget>;
  /** Finds words in the text of a page that open a note, and gets what it needs for them. */
  notes?: { run: string; prepare?: string | undefined } | undefined;
  /** What its forms do → handler. */
  actions: Record<string, string>;
  /** Where outside services send it messages, by name: the handler and which service (D-206). */
  webhooks: Record<string, { run: string; from: string }>;
  /** Pages it adds to the admin, by the name in their address. */
  admin: Record<string, PluginAdminPage>;
  /** What it checks before it happens, such as `publish:posts` → handler. */
  before: Record<string, string>;
  /** Event, as `content.published:posts` → handler. */
  events: Record<string, string>;
  schedules: Record<string, PluginSchedule & { run: string }>;
  /** Rules for publishing it would like, for the owner to turn on. */
  suggests: Record<string, Rule>;
  /** What it tells other plugins. */
  sends: Record<string, SentEvent>;
  /** What visitors can choose on a page, each once. */
  insights: Record<string, { label: string }>;
  votes: Record<string, { label: string }>;
  polls: Record<string, { label: string; choices: string[]; likes: string[] }>;
  /** Why it emails people who give it their address. */
  emails?: { what: string } | undefined;
  /** Kinds of people it keeps by address, such as customers. */
  people: Record<string, { label: string; one: string; days: number }>;
  /** Groups it puts members in, such as Supporters, and where to join each. */
  groups: Record<string, { label: string; what: string; join?: string | undefined }>;
  /** What it keeps for each visitor who hasn't signed in, such as a cart. */
  remembers: Record<string, { what: string; days: number }>;
  /** Outside services it contacts. */
  services: Record<string, PluginService>;
  /** The names of its interactive parts. */
  parts: string[];
}

/** A page a plugin adds to the admin, such as one with charts. */
export interface PluginAdminPage {
  title: string;
  run: string;
  lede?: string | undefined;
}

export interface LoadedPlugin {
  dir: string;
  info: PluginInfo;
  modules: Record<string, string>;
  /** The source it was compiled from, so an agent can read it and propose changes. */
  sources: Record<string, string>;
  /** What visitors' browsers load for its interactive parts. */
  interactive: InteractiveParts;
  /** The proposed version it came from; absent for a plugin folder. */
  version?: string;
}

const name = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "use lowercase letters, digits and dashes");
const place = z
  .string()
  .regex(placeId, 'use the name of a place in a theme, like "footer" or "article.end"');
const clockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use a 24-hour time like 08:00 or 17:30");
const field = z.looseObject({ kind: z.string() }).superRefine((def, ctx) => {
  const problem = "currency" in def ? currencyProblem(def.currency) : null;
  if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["currency"] });
});
const condition = ruleConditionSchema as unknown as z.ZodType<RuleCondition>;
const need = needSchema as unknown as z.ZodType<Need>;
/** Functions can't leave the sandbox, so what comes out says only that there is one. */
const handler = z.literal(true, { error: "has to be a function" });
const handlerName = z
  .string()
  .regex(
    /^[a-z][a-zA-Z0-9-]{0,39}$/,
    "use letters, digits and dashes, starting with a small letter",
  );
const label = z.string().min(1).max(120);
/** What the site counts itself, beside a plugin's tallies. */
const ownWords = [
  "id",
  "views",
  "reads",
  "likes",
  "votes",
  "polls",
  "seconds",
  "depth",
  "day",
  "page",
  "title",
  "url",
];
/** Things a plugin counts, by name. Without a label, the owner reads the name. */
const named = <T extends z.ZodType<{ label?: string | undefined }>>(one: T) =>
  z
    .record(
      z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "use lowercase letters, digits and dashes"),
      one,
    )
    .default({})
    .transform(
      (all) =>
        Object.fromEntries(
          Object.entries(all).map(([name, it]) => [name, { label: typeName(name), ...it }]),
        ) as Record<string, z.output<T> & { label: string }>,
    );

const manifestSchema = z.strictObject({
  name,
  version: z.string().regex(/^\d+\.\d+\.\d+$/, "use a version like 1.0.0"),
  description: z.string().min(1).max(300),
  permissions: z.array(z.string()).default([]),
  types: z
    .record(
      z.string().refine((type) => !kindNameProblem(type), {
        error: (issue) => kindNameProblem(String(issue.input)) ?? "use another name",
      }),
      z
        .strictObject({
          kind: z.literal("collection"),
          fields: z.record(
            z.string().refine((name) => !fieldNameProblem(name), {
              error: (issue) => fieldNameProblem(String(issue.input)) ?? "use another name",
            }),
            field,
          ),
          title: z.string().optional(),
          /** Gives each item a page anyone can read, such as `/books/:slug`. Without it, the type is private. */
          route: z
            .string()
            .regex(/^\/[^:]+\/:slug$/, 'end it with "/:slug", like "/books/:slug"')
            .refine((r) => !prefixProblem(r.slice(1, -"/:slug".length)), {
              error: (issue) =>
                prefixProblem(String(issue.input).slice(1, -"/:slug".length)) ??
                "use another address",
            })
            .optional(),
          /** What's live is for anyone to read and for themes to show, without pages, such as videos from another site. */
          shown: z.boolean().optional(),
          /**
           * Each item is about one person, such as an order: the field with their email, the others about
           * them, those the law needs on the record, and how long the personal details are kept (D-211, D-213).
           */
          personal: z
            .strictObject({
              email: z.string(),
              days: z.number().int().min(1).max(3650),
              fields: z.array(z.string()).max(30).optional(),
              forTax: z.array(z.string()).max(30).optional(),
            })
            .optional(),
        })
        .refine(
          (t) =>
            !t.personal ||
            (t.fields[t.personal.email] as { kind?: string } | undefined)?.kind === "text",
          { path: ["personal", "email"], error: 'name one of its text fields, such as "email"' },
        )
        .superRefine((t, ctx) => {
          const message = sensitiveProblem(t as Pick<TypeDef, "fields" | "title">);
          if (message) ctx.addIssue({ code: "custom", message, path: ["fields"] });
        })
        .refine((t) => (t.personal?.fields ?? []).every((f) => Object.hasOwn(t.fields, f)), {
          path: ["personal", "fields"],
          error: "name only its own fields",
        })
        .refine(
          (t) =>
            (t.personal?.forTax ?? []).every(
              (f) => f === t.personal?.email || (t.personal?.fields ?? []).includes(f),
            ),
          {
            path: ["personal", "forTax"],
            error: "name only fields that are in `email` or `fields`",
          },
        ),
    )
    .default({}),
  /** What the owner can change in the admin; handlers read it as `options`. */
  settings: z
    .record(settingName, settingField)
    .refine((all) => Object.keys(all).length <= 30, "a plugin can have up to 30 settings")
    .default({}),
  /** Name → what it shows on pages, and where that fits. */
  widgets: z
    .record(
      handlerName,
      z
        .strictObject({
          render: handler,
          label: z.string().min(1).max(60).optional(),
          areas: z
            .array(z.union([place, z.literal("*")]))
            .max(20)
            .default(["*"]),
          instead: z.boolean().default(false),
          fresh: z.number().int().min(freshSeconds.least).max(freshSeconds.most).optional(),
          answers: z.boolean().optional(),
          options: z
            .record(settingName, settingField)
            .refine((all) => Object.keys(all).length <= 10, "a widget can have up to 10 options")
            .refine((all) => !Object.hasOwn(all, "area"), "`widget.area` says where the widget is")
            .default({}),
        })
        // Whether the theme's own version shows is decided once, when the page is drawn.
        .refine(
          (f) => !(f.instead && (f.fresh || f.answers)),
          "`instead` and `fresh` or `answers` don't go together",
        ),
    )
    .default({}),
  /** Finds words in the text of a page that open a note, and gets what it needs for them. */
  notes: z.strictObject({ find: handler, prepare: handler.optional() }).optional(),
  /** Name → what a form does, served at `POST /_p/<plugin>/<name>`. */
  actions: z.record(handlerName, handler).default({}),
  /** Why it emails people who give it their address, such as receipts (D-209). */
  emails: z.strictObject({ what: z.string().min(1).max(120) }).optional(),
  /** Kinds of people it keeps by address, such as a shop's customers (D-220). */
  people: z
    .record(
      z
        .string()
        .regex(/^[a-z][a-z0-9_-]{0,39}$/, "use lowercase letters, digits, - and _")
        .refine(
          (name) => !(siteKinds as readonly string[]).includes(name),
          "every site has members, staff and subscribers already, so use another name",
        ),
      z.strictObject({
        /** What several are called, such as "Customers". */
        label: z.string().min(1).max(40),
        /** And one: "Customer". */
        one: z.string().min(1).max(40),
        /** How long someone is kept after the plugin last had to do with them. */
        days: z.number().int().min(1).max(3650).default(730),
      }),
    )
    .default({}),
  /** Groups it puts members in, which open pages kept for them (D-212). */
  groups: z
    .record(
      z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/, "use lowercase letters, digits, - and _"),
      z.strictObject({
        /** What members see, such as "Supporters". */
        label: z.string().min(1).max(40),
        /** Who's in it, for the owner. */
        what: z.string().min(1).max(120),
        /** Where to join, such as the page with the plan. */
        join: z
          .string()
          .regex(/^\/(?!\/)[^\s\\]{0,199}$/, "use a path on this site, such as /give")
          .optional(),
      }),
    )
    .default({}),
  /** Name → where a service sends messages, at `POST /_hook/<plugin>/<name>` (D-206). */
  webhooks: z
    .record(handlerName, z.strictObject({ run: handler, from: z.string() }))
    .refine((all) => Object.keys(all).length <= 10, "a plugin can have 10 webhooks at most")
    .default({}),
  /** Name → a page in the admin, at `/admin/plugins/<plugin>/pages/<name>`. */
  admin: z
    .record(
      z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "use lowercase letters, digits and dashes"),
      z.strictObject({
        title: z.string().min(1).max(40),
        render: handler,
        lede: z.string().min(1).max(200).optional(),
      }),
    )
    .refine((all) => Object.keys(all).length <= 5, "a plugin can add 5 admin pages at most")
    .default({}),
  /** What it checks before it happens, such as `publish:posts`. */
  before: z
    .record(
      z
        .string()
        .regex(
          /^publish:([a-z][a-z0-9_]*|\*)$/,
          'use "publish:posts", or "publish:*" for all of it',
        ),
      handler,
    )
    .default({}),
  /** What it reacts to, such as `posts.published`. */
  events: z.record(z.string(), handler).default({}),
  /** Name → a rule for publishing. The broker checks it against the site's types (D-115). */
  suggests: z
    .record(
      z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "use lowercase letters, digits and dashes"),
      z.strictObject({
        type: z.string(),
        when: z.array(condition).max(10).default([]),
        must: z.array(need).min(1).max(10),
        any: z.boolean().optional(),
      }),
    )
    .refine((all) => Object.keys(all).length <= 20, "a plugin can suggest 20 rules at most")
    .default({}),
  /** Event for other plugins → when it's sent and what's in it. */
  sends: z
    .record(
      z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "use lowercase letters, digits and dashes"),
      z.strictObject({
        when: z.string().min(1).max(120),
        data: z
          .record(z.string().regex(/^[a-zA-Z]\w{0,39}$/), z.string().min(1).max(80))
          .default({}),
      }),
    )
    .default({}),
  /** What it adds up on each item, what visitors give once each, and what they answer (D-167, D-224). */
  insights: named(z.strictObject({ label: label.optional() })).refine(
    (all) => !Object.keys(all).some((name) => ownWords.includes(name)),
    `a tally can't be called ${ownWords.join(", ")}`,
  ),
  votes: named(z.strictObject({ label: label.optional() })),
  polls: named(
    z.strictObject({
      label: label.optional(),
      // Only these can be stored, so nothing a visitor types can end up among them.
      choices: z
        .array(z.string().regex(/^[\w-]{1,40}$/, "use letters, digits, dashes and underscores"))
        .min(2)
        .max(50),
      /** Which of them say that someone likes the page, for lists of what's liked most. */
      likes: z.array(z.string()).max(50).default([]),
    }),
  ),
  /** Name → what it keeps for each visitor, such as a cart, and for how long (D-208). */
  remembers: z
    .record(
      z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "use lowercase letters, digits and dashes"),
      z.strictObject({
        what: z.string().min(1).max(120),
        days: z.number().int().min(1).max(mostRememberedDays),
      }),
    )
    .default({}),
  /** Name → an outside service it contacts with `services.fetch`. */
  services: servicesSchema,
  /** Name → when to run which handler. */
  schedules: z
    .record(
      z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "use lowercase letters, digits and dashes"),
      z.discriminatedUnion("every", [
        z.strictObject({ every: z.literal("hour"), run: handler }),
        z.strictObject({ every: z.literal("day"), at: clockTime, run: handler }),
        z.strictObject({
          every: z.literal("week"),
          on: z.enum(weekdays),
          at: clockTime,
          run: handler,
        }),
      ]),
    )
    .default({}),
});

/** The file a plugin starts in. With JSX in it, it's a `.tsx`. */
const starts = ["plugin.ts", "plugin.tsx"];
/** Which of a plugin's files it starts in, if it has one. */
export const pluginStart = (files: Record<string, unknown>) => starts.find((file) => files[file]);
const startOf = (modules: Record<string, string>) =>
  starts.find((file) => `plugin:${file}` in modules) ?? "plugin.ts";

const describeEntry = (start: string) => `
import plugin from "plugin:${start}";
globalThis.__cf_result = JSON.stringify(plugin ?? {}, (_, it) => (typeof it === "function" ? true : it));
`;

// `handler` is where it is in the definition, such as `actions/send` or `events/posts.published`.
const callEntry = (start: string) => `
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
  services: Object.freeze({
    connected: (service) => call("connected", { service }),
    fetch: async (service, path, options) => {
      const { body, ...answer } = await later("fetch", "services.fetch", { service, path, options });
      return { ...answer, text: () => body, json: () => JSON.parse(body) };
    },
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
interface About {
  id: string;
  type: string;
  status?: string;
}

/** A place on a page, and whose eyes it's for. */
type Where = Pick<Given, "doc" | "path" | "visitor">;

function fail(dir: string, reason: string): never {
  throw new ContentFlurryError("CF-PLG001", { dir: basename(dir), reason });
}

/** Whether a path may be part of a plugin's source: code, no tests, nothing outside it. */
export function isPluginSource(path: string): boolean {
  return (
    /^(?:[\w-]+\/)*[\w.-]+\.[jt]sx?$/.test(path) &&
    !path.split("/").includes("..") &&
    !/\.test\./.test(path)
  );
}

/** A plugin folder's source files. */
export const readPluginSources = (dir: string) => readSources(dir, isPluginSource);

/** Read, compile and describe a plugin folder. Runs the plugin once, in the sandbox, to read its manifest. */
export async function loadPlugin(dir: string): Promise<LoadedPlugin> {
  let sources: Record<string, string> = {};
  try {
    sources = readPluginSources(dir);
  } catch (err) {
    fail(dir, (err as Error).message);
  }
  return loadPluginFiles(sources, dir);
}

/**
 * Compile plugin source and read its manifest in the sandbox. `label` names it in errors: the
 * folder, or the version an agent proposed.
 */
export async function loadPluginFiles(
  sources: Record<string, string>,
  label: string,
  version?: string,
): Promise<LoadedPlugin> {
  const dir = label;
  const modules: Record<string, string> = {};
  for (const [rel, text] of Object.entries(sources)) {
    if (!isPluginSource(rel)) continue;
    try {
      modules[`plugin:${rel}`] = compileModule(text, rel);
    } catch (err) {
      fail(dir, explainSyntax(err, rel, sources));
    }
  }
  const begins = starts.filter((file) => `plugin:${file}` in modules);
  if (!begins.length) fail(dir, "there is no plugin.ts or plugin.tsx");
  if (begins.length > 1) fail(dir, "it has both a plugin.ts and a plugin.tsx. Keep one of them");
  Object.assign(modules, sdkModules());
  let interactive: InteractiveParts;
  try {
    interactive = interactiveFiles("plugin", modules);
  } catch (err) {
    fail(dir, `interactive: ${(err as Error).message}`);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(
      await runInSandbox({
        entry: describeEntry(startOf(modules)),
        modules,
        host: noHost,
        input: null,
        kind: "plugin",
      }),
    );
  } catch (err) {
    fail(dir, explain(err, sources));
  }
  const parsed = manifestSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    // For a name that can't be used, what's wrong with it is one level down.
    const why = (issue?.code === "invalid_key" && issue.issues[0]?.message) || issue?.message;
    fail(dir, `${issue?.path.join(".") || "manifest"}: ${why ?? "is not valid"}`);
  }
  const badEvent = Object.keys(parsed.data.events).map(eventProblem).find(Boolean);
  if (badEvent) fail(dir, `events: ${badEvent}`);
  const info = infoOf(parsed.data, [...interactive.parts.keys()]);
  // The address is how a person's items are found, by the site and by the plugin.
  for (const t of Object.values(info.types))
    if (t.personal) Object.assign(t.fields[t.personal.email] ?? {}, { indexed: true });
  const unsupported = info.permissions.find((p) => !isSupportedPermission(p));
  if (unsupported)
    fail(
      dir,
      `the permission "${unsupported}" isn't available to plugins. Use one like "content:read:posts", "content:write:posts", "media:read" or "people:email:owner"`,
    );
  const both = Object.keys(info.votes).find((name) => Object.hasOwn(info.polls, name));
  if (both) fail(dir, `"${both}" is in both \`votes\` and \`polls\`. Give one another name`);
  const strange = Object.entries(info.webhooks).find(
    ([, h]) => !Object.hasOwn(info.services, h.from),
  );
  if (strange)
    fail(
      dir,
      `webhooks.${strange[0]}: "${strange[1].from}" isn't one of the plugin's \`services\``,
    );
  const prefix = `${info.name.replaceAll("-", "_")}_`;
  const several = pluralOf(prefix.slice(0, -1));
  const badType = Object.keys(info.types).find(
    (t) => !t.startsWith(prefix) && `${t}_` !== prefix && t !== several,
  );
  if (badType) fail(dir, `the type "${badType}" must start with "${prefix}", or be "${several}"`);
  const noSlug = Object.entries(info.types).find(
    ([, t]) =>
      t.route &&
      (t.fields.slug?.kind !== "slug" || !t.fields.slug.required || !t.fields.slug.unique),
  )?.[0];
  if (noSlug)
    fail(
      dir,
      `the type "${noSlug}" has a route, so it needs slug: f.slug({ from: "title", unique: true, required: true })`,
    );
  if (Object.keys(info.events).some((e) => e.startsWith(`${info.name}:`)))
    fail(dir, "events: a plugin isn't told about its own events");
  const own = Object.keys(parsed.data.events).find((e) =>
    Object.hasOwn(info.types, e.split(".")[0] ?? ""),
  );
  if (own)
    fail(
      dir,
      `events: "${own}" is about the plugin's own data, which isn't announced to any plugin`,
    );
  info.permissions.push(...asksOf(info));
  return {
    dir,
    info,
    modules,
    sources,
    interactive,
    ...(version ? { version } : {}),
  };
}

/** The definition as the site uses it: each handler by where it is, and events as the site calls them. */
function infoOf(
  {
    widgets,
    notes,
    actions,
    webhooks,
    admin,
    before,
    events,
    schedules,
    ...rest
  }: z.infer<typeof manifestSchema>,
  parts: string[],
): PluginInfo {
  const each = <T, R>(all: Record<string, T>, to: (it: T, name: string) => R): Record<string, R> =>
    Object.fromEntries(Object.entries(all).map(([name, it]) => [name, to(it, name)]));
  return {
    ...(rest as unknown as PluginInfo),
    parts,
    widgets: each(widgets, ({ render: _, areas, ...widget }, name) => ({
      ...widget,
      run: `widgets/${name}`,
      start: areas.find((area) => area !== "*") ?? null,
      places: areas.includes("*") ? undefined : areas,
    })),
    notes: notes && { run: "notes/find", prepare: notes.prepare && "notes/prepare" },
    actions: each(actions, (_, name) => `actions/${name}`),
    webhooks: each(webhooks, ({ from }, name) => ({ from, run: `webhooks/${name}` })),
    admin: each(admin, ({ render: _, ...page }, name) => ({ ...page, run: `admin/${name}` })),
    before: each(before, (_, name) => `before/${name}`),
    events: Object.fromEntries(
      Object.keys(events).map((name) => [siteEvent(name), `events/${name}`]),
    ),
    schedules: each(schedules, (schedule, name) => ({ ...schedule, run: `schedules/${name}` })),
  };
}

// What a plugin imports. Source in development; the desktop extension ships it already compiled to .js.
let sdk: Record<string, string> | undefined;
function sdkModules(): Record<string, string> {
  const read = (pkg: string, name: string) => {
    const root = join(dirname(require.resolve(`${pkg}/package.json`)), "src");
    const file =
      [`${name}.ts`, `${name}.tsx`].find((f) => existsSync(join(root, f))) ?? `${name}.js`;
    return compileModule(readFileSync(join(root, file), "utf8"), file);
  };
  sdk ??= {
    "@contentflurry/plugin-sdk": read("@contentflurry/plugin-sdk", "index"),
    "preact/jsx-runtime": read("@contentflurry/plugin-sdk", "jsx-runtime"),
    "@contentflurry/schema/f": read("@contentflurry/schema", "f"),
    "@contentflurry/schema/content": read("@contentflurry/schema", "content"),
    "@contentflurry/schema/insights": read("@contentflurry/schema", "insights"),
    "@contentflurry/schema/people": read("@contentflurry/schema", "people"),
  };
  return sdk;
}

/** What only a plugin that may make groups can do with them. */
const makesGroups = new Set(["create", "update", "remove"]);

const noHost = () => {
  throw new Error("Plugins can't call the site while they are being loaded.");
};

export interface PluginStatus {
  plugin: LoadedPlugin;
  state: PluginState;
  /** Permissions the plugin asks for that the owner hasn't approved (yet). */
  unapproved: string[];
  /** Plain-language list of what the plugin asks for. */
  asks: string[];
}

/** Email the plugins sent the owner. Kept in memory until the site has mail settings. */
export interface OwnerMessage {
  at: string;
  plugin: string;
  /** Someone who gave the plugin their address, or a kind of people. Left out for staff. */
  to?: string;
  subject: string;
  text: string;
}

/** What a plugin says about the text of a page. */
const foundNotes = z.object({
  notes: z
    .array(
      z.object({
        find: z.string().trim().min(2).max(200),
        text: z.string().min(1).max(5000),
        title: z.string().max(200).optional(),
        link: z
          .object({
            href: z
              .string()
              .max(2000)
              .regex(/^(https?:\/\/|\/(?!\/))/, "use a full link or a path"),
            text: z.string().min(1).max(100),
          })
          .optional(),
      }),
    )
    .max(500)
    .default([]),
  missing: z.array(z.string().min(1).max(200)).max(500).default([]),
});

/** Who a page is drawn for, as far as anyone is told. Null on a site without members. */
export type Visitor = "guest" | "member" | null;

/** One visitor's number, from their own browser. `voted` is set once something is stored with it. */
export interface Voter {
  key: VoterKey;
  voted?: boolean;
}

/** Says which widget a form is in, so it can be drawn again where it was. */
const cameFrom = (widget: string, path: string | null) =>
  `?${new URLSearchParams({ widget, ...(path === null ? {} : { path }) })}`;

/** What a widget is told about itself: its area, and the owner's choices for it there. */
export const widgetGiven = (
  widget: PluginWidget,
  area: string,
  chosen: Record<string, unknown> = {},
) => ({
  ...settingValues(widget.options, chosen),
  area,
});
/** The id of a widget in the text of a page, where nobody chose anything for it. */
const idInText = (name: string) => `${name}.${inTheText}`;

const systemPrincipal: Principal = {
  id: "system:plugin-host",
  kind: "system",
  name: "Plugin host",
  permissions: [
    { can: ["see"], tables: ["images"], fields: ["all"], whose: "any", if: true },
    { can: ["see"], tables: ["site"], fields: ["all"], whose: "any", if: { published: true } },
  ],
};

/**
 * Runs plugin handlers in the sandbox. Each call gets a fresh runtime, the plugin's own principal
 * (what the owner approved, plus its own types), and a time and memory budget. Failures are
 * counted; after `maxFailures` in a row the plugin is turned off and the site carries on without it.
 */
export class PluginHost {
  private readonly plugins: Map<string, LoadedPlugin>;
  private readonly siteUrl: string | null;
  readonly outbox: OwnerMessage[] = [];
  private readonly broker: Broker;
  private readonly log: Logger | undefined;
  private readonly limits: Partial<SandboxLimits>;
  private readonly clock: () => Date;
  private readonly keepOn: boolean;
  private readonly outside: Services | undefined;
  /** Of versions replaced lately, for pages that are still open. */
  private otherParts: InteractiveParts["files"][] = [];
  private readonly stopping = new AbortController();
  /** Called with what plugins send each other, for a plugin's own tests. */
  onSend?: (event: string, data: Record<string, unknown>) => void;
  /** Called when a plugin's email to someone is on its way, so it can go now. */
  onMail?: () => void;

  constructor(options: {
    broker: Broker;
    plugins: readonly LoadedPlugin[];
    log?: Logger;
    limits?: Partial<SandboxLimits>;
    clock?: () => Date;
    /** Don't turn a failing plugin off: its author is working on it. */
    keepOn?: boolean;
    /** How plugins reach other services, and what locks the owner's keys. Without it, they can't. */
    outside?: { secret: string; request: OutsideRequest } | undefined;
    /** The site's public address, if the owner set one. */
    siteUrl?: string | undefined;
  }) {
    this.siteUrl = options.siteUrl?.replace(/\/+$/, "") || null;
    this.broker = options.broker;
    this.plugins = new Map(options.plugins.map((p) => [p.info.name, p]));
    this.log = options.log;
    this.limits = { timeoutMs: 1000, memoryBytes: 32 * 1024 * 1024, ...options.limits };
    this.clock = options.clock ?? (() => new Date());
    this.keepOn = options.keepOn ?? false;
    this.outside =
      options.outside &&
      new Services(options.broker, options.outside.secret, options.outside.request);
    this.broker.publishing.setCheck((item, ahead) => this.checkPublish(item, ahead));
    this.broker.groups.declared = () => this.groups();
    this.broker.users.kinds = () => this.peopleKinds();
    this.broker.rules.setIdeas(() =>
      this.active().flatMap(({ info }) =>
        Object.entries(info.suggests).map(([name, rule]) => ({ plugin: info.name, name, rule })),
      ),
    );
    this.broker.insights.counted = () =>
      this.active().map(({ info }) => ({
        plugin: info.name,
        votes: Object.keys(info.votes),
        polls: Object.fromEntries(
          Object.entries(info.polls).map(([name, { likes }]) => [name, likes]),
        ),
        tallies: Object.keys(info.insights),
      }));
    this.broker.pluginJobs.listen((event, type) =>
      [...this.plugins.values()]
        .filter(({ info }) => handlerFor(info, event, type) && this.isActive(info.name))
        .map(({ info }) => info.name),
    );
  }

  status(name: string): PluginStatus {
    const plugin = this.plugins.get(name);
    if (!plugin) throw new ContentFlurryError("CF-PLG002", { name, reason: "it isn't installed" });
    const state = this.broker.plugins.state(name);
    // A token Google gave it outlives nothing: not turning it off, nor a new version or key.
    if (state.status !== "active") this.outside?.forget(name);
    return {
      plugin,
      state,
      unapproved: plugin.info.permissions.filter((p) => !state.approved.includes(p)),
      asks: plugin.info.permissions.map((p) => this.describe(p)),
    };
  }

  /** What the owner reads about something a plugin asks for, with what other plugins here say they send. */
  describe(permission: string): string {
    const words = describePermission(permission, (plugin, event) => {
      const sends = this.plugins.get(plugin)?.info.sends ?? {};
      return Object.hasOwn(sends, event) ? sends[event] : undefined;
    });
    const [, type = "", field = ""] = /^content:\w+:(\w+)\.(\w+)$/.exec(permission) ?? [];
    return this.broker.types[type]?.fields[field]?.sensitive
      ? `${words}. This field is sensitive`
      : words;
  }

  /** Swap in another version of a plugin, or add a new one. Its permissions are checked on each call. */
  replace(plugin: LoadedPlugin): void {
    const before = this.plugins.get(plugin.info.name)?.interactive.files;
    if (before?.size) this.otherParts = [before, ...this.otherParts].slice(0, 10);
    this.plugins.set(plugin.info.name, plugin);
    this.outside?.forget(plugin.info.name);
  }

  /** A file an interactive part needs, from a plugin that's on or was just updated. */
  interactiveFile(file: string): InteractiveFile | undefined {
    const now = this.active().map((plugin) => plugin.interactive.files);
    return [...now, ...this.otherParts].find((files) => files.has(file))?.get(file);
  }

  /** Take a plugin off the site. What it stored stays. */
  remove(name: string): void {
    this.plugins.delete(name);
    this.outside?.forget(name);
  }

  has(name: string): boolean {
    return this.plugins.has(name);
  }

  list(): PluginStatus[] {
    return [...this.plugins.keys()].map((n) => this.status(n));
  }

  /** The identity a plugin's calls run as: approved permissions plus its own types, nothing else. */
  principalOf(name: string): Principal {
    const { plugin, state } = this.status(name);
    const approved = plugin.info.permissions.filter((p) => state.approved.includes(p) && !isAsk(p));
    const people = approved.filter((p) => p.startsWith("people:"));
    return {
      id: `plugin:${name}`,
      kind: "plugin",
      name,
      people: people.map((p) => p.slice("people:".length)),
      permissions: [
        ...permissionsOf(
          approved.filter((p) => !people.includes(p)),
          this.broker.roles.types().filter((t) => !this.broker.isCollected(t)),
        ),
        {
          can: ["see", "create", "write", "delete"],
          tables: Object.keys(plugin.info.types),
          // What it stores is its own, so it sees all of that.
          fields: [
            all,
            published,
            ...Object.values(plugin.info.types).flatMap(({ fields }) =>
              Object.keys(fields).filter((name) => fields[name]?.sensitive),
            ),
          ],
          whose: "any",
          if: true,
        },
      ],
    };
  }

  /** A plugin's settings as it sees them: the owner's choices, and its defaults for the rest. */
  settings(name: string): ReturnType<typeof settingValues> {
    return settingValues(
      this.status(name).plugin.info.settings,
      this.broker.plugins.settings(name),
    );
  }

  /** Save what the owner sent. Returns what's wrong instead, and saves nothing, when something is. */
  saveSettings(p: Principal, name: string, sent: Record<string, unknown>): string[] {
    const { changed, problems } = checkSettings(this.status(name).plugin.info.settings, sent);
    if (!problems.length) this.broker.plugins.saveSettings(p, name, changed);
    return problems;
  }

  /** Whether plugins can contact other services on this site at all. */
  get reachesOut(): boolean {
    return this.outside !== undefined;
  }

  /** The services a plugin contacts, and what the owner still has to fill in. */
  services(p: Principal, name: string): ServiceStatus[] {
    const saved = this.broker.pluginServices.find(p, name);
    return Object.entries(this.status(name).plugin.info.services).map(([service, declared]) => {
      const mine = saved.find((s) => s.service === service);
      const host = declared.host ?? mine?.host ?? null;
      const hasKey = Boolean(mine?.hasKey && mine.host === host);
      const hasSigning = Boolean(mine?.hasSigning && mine.host === host);
      const { key, signs } = declared;
      return {
        service,
        why: declared.why,
        host,
        asksHost: declared.host === undefined,
        help: declared.help,
        optional: declared.optional ?? false,
        key: key
          ? { label: key.label, url: key.url, saved: hasKey, account: Boolean(key.account) }
          : null,
        signs: signs ? { label: signs.label, url: signs.url, saved: hasSigning } : null,
        ready: host !== null && (!key || hasKey) && (!signs || hasSigning),
      };
    });
  }

  /** Save what the owner filled in for a service. Returns what's wrong instead, when something is. */
  saveService(
    p: Principal,
    name: string,
    service: string,
    sent: { host?: string; key?: string; signing?: string },
  ): string[] {
    const { services } = this.status(name).plugin.info;
    const declared = Object.hasOwn(services, service) ? services[service] : undefined;
    if (!declared || !this.outside) return ["This plugin doesn't contact that service here."];
    this.outside.forget(name);
    return this.outside.save(p, name, service, declared, sent);
  }

  /** Give up on requests that are still going, before the database closes. */
  stop(): void {
    this.stopping.abort();
  }

  /**
   * Ask every plugin that may stop this from being published. It runs inside the broker's publish, so
   * nothing gets around it. While it checks, a plugin can read what it may read and nothing more.
   * Only clear reasons stop it: one that fails or takes too long doesn't (invariant 8). `ahead` is
   * for showing the reasons while someone is still writing.
   */
  checkPublish(item: PublishItem, ahead: boolean): PublishVerdict[] {
    return this.active().flatMap((plugin) => {
      const { name, before } = plugin.info;
      const handler = before[`publish:${item.type}`] ?? before["publish:*"];
      if (!handler) return [];
      try {
        const { id, type, path, live } = item;
        const reader = this.principalOf(name);
        const data = Object.fromEntries(
          Object.entries(item.data).filter(([field]) => this.broker.sees(reader, type, field)),
        );
        const doc = {
          ...data,
          id,
          type,
          slug: typeof data.slug === "string" ? data.slug : null,
          url: path,
          status: live ? "published" : "draft",
        };
        const out = runInSandboxNow({
          ...this.setup(plugin, handler, { doc }, (p, fn, args) => {
            if (fn === "content") {
              const own =
                isRecord(args) && isRecord(args.ask) && args.ask.id === id ? args.ask : null;
              return this.content(
                p,
                own
                  ? { type, verb: (args as { verb: unknown }).verb, ask: { ...own, drafts: false } }
                  : args,
                {
                  read: "A check before publishing",
                  // What it links to is what it's about to link to.
                  ...(own
                    ? {
                        preview: {
                          ...item,
                          data,
                          slug: doc.slug,
                          status: "published",
                        } as unknown as Doc,
                      }
                    : {}),
                },
              );
            }
            if (!["media", "site", "money", "log"].includes(fn))
              throw new SandboxError(
                "error",
                `A check before publishing can only read, so ${saidAs(fn)} doesn't work here.`,
              );
            return this.hostCall(p, fn, args);
          }),
          ...(ahead ? { limits: { ...this.limits, timeoutMs: aheadMs } } : {}),
        });
        return [
          { plugin: name, reasons: reasonsIn((JSON.parse(out) as { value: unknown }).value) },
        ];
      } catch (err) {
        const failed = explain(err, plugin.sources);
        if (!ahead)
          this.log?.warn("A plugin's check before publishing failed", {
            plugin: name,
            handler,
            ...errorFields(err),
            problem: failed,
          });
        return [{ plugin: name, reasons: [], failed }];
      }
    });
  }

  /** What every call to a plugin runs with. */
  private setup(
    plugin: LoadedPlugin,
    handler: string,
    { visitor = null, ...given }: Omit<Given, "doc"> & { doc?: object | null },
    host: (p: Principal, fn: string, args: unknown) => unknown,
  ): SandboxRun {
    const principal = this.principalOf(plugin.info.name);
    return {
      entry: callEntry(startOf(plugin.modules)),
      modules: plugin.modules,
      host: (fn, args) => {
        try {
          return host(principal, fn, args);
        } catch (err) {
          throw withPermission(err, fn, args);
        }
      },
      input: {
        ...given,
        handler,
        signedIn: visitor && visitor === "member",
        now: this.clock().toISOString(),
        today: this.broker.today(),
        locale: this.broker.localeOf((given.doc as About | null | undefined)?.id),
        siteUrl: this.siteUrl,
        settings: this.settings(plugin.info.name),
      },
      limits: this.limits,
      kind: "plugin",
    };
  }

  /** The plugins that would run now. */
  active(): LoadedPlugin[] {
    return [...this.plugins.values()].filter(({ info }) => this.isActive(info.name));
  }

  /**
   * Do something a plugin reacts to or has scheduled. Returns what went wrong, or null. Failing here
   * never turns the plugin off, since its forms and widgets may work fine: the job is tried
   * again, and the owner is told when it's given up on.
   */
  async runJob(job: PluginJob): Promise<string | null> {
    const info = this.plugins.get(job.plugin)?.info;
    const { id, at, name, data } = job;
    // Only the site's own events are about a kind of content.
    const type =
      job.kind === "event" && !name.includes(":") ? ((data.type as string) ?? null) : null;
    const event = { id, at, name: type ? `${type}.${name.split(".")[1]}` : name, data };
    const gone = { "content.unpublished": "draft", "content.trashed": "archived" }[name];
    const [handler, given]: [string | undefined, Given] =
      job.kind === "event"
        ? [
            info && handlerFor(info, name, type),
            {
              event,
              doc: type ? { id: String(data.id), type, ...(gone ? { status: gone } : {}) } : null,
              path: typeof data.path === "string" ? data.path : null,
            },
          ]
        : job.kind === "notes"
          ? [info?.notes?.prepare, { event: { ...event, data: {} }, missing: data.missing }]
          : [info?.schedules[name]?.run, { event: { ...event, data: {} } }];
    // The plugin changed since, and doesn't do this any more.
    if (!handler) return null;
    try {
      await this.call(job.plugin, handler, given, { job });
      return null;
    } catch (err) {
      const plugin = this.plugins.get(job.plugin);
      return plugin ? explain(err, plugin.sources) : null;
    }
  }

  /**
   * Fetch an image from one of the plugin's services and add it to the media library. The bytes never
   * reach the plugin's sandbox: it gets the image's id. The same picture saved again is the same image.
   */
  private async saveImage(
    name: string,
    plugin: LoadedPlugin,
    args: unknown,
    budget: RequestBudget,
    signal: AbortSignal,
    depth: number,
  ): Promise<{
    status: number;
    headers: Record<string, string>;
    image: { id: string; url: string } | null;
  }> {
    const principal = this.principalOf(name);
    if (!this.broker.may(principal, "create", "images"))
      throw new SandboxError(
        "error",
        'media.create needs "media:write" in its permissions, and the owner\'s approval.',
      );
    const a = isRecord(args) ? args : {};
    const { filename, alt, ...options } = isRecord(a.options) ? a.options : {};
    const answer = await (this.outside as Services).fetch(
      name,
      plugin.info.services,
      { ...a, options },
      budget,
      signal,
      true,
    );
    const { status, headers, bytes } = answer;
    if (status !== 200 || !bytes) return { status, headers, image: null };
    const named = typeof filename === "string" && filename.trim() ? filename : String(a.path);
    try {
      const media = this.broker.pluginJobs.causedBy(name, depth, () =>
        this.broker.images.create(principal, {
          bytes,
          filename: (named.split(/[?#]/)[0] ?? "").split("/").filter(Boolean).at(-1) ?? "image",
          ...(typeof alt === "string" ? { alt } : {}),
        }),
      );
      return { status, headers, image: this.picture(systemPrincipal, media.id) };
    } catch (err) {
      if (isContentFlurryError(err))
        throw new SandboxError("error", `media.create: ${err.message}`);
      throw err;
    }
  }

  /**
   * Run a handler. `visitor`: it got what a visitor typed, so failing on it says nothing about the
   * plugin. `still`: a page is waiting for it, so it can't contact other services. `tags` gets what
   * it read.
   */
  async call(
    name: string,
    handler: string,
    given: Given,
    {
      job,
      visitor = false,
      still = false,
      tags,
      voter,
      member,
    }: {
      job?: PluginJob;
      visitor?: boolean;
      still?: boolean;
      tags?: Set<string>;
      /** Whoever is asking, when it's for one visitor. The plugin is never told. */
      voter?: Voter | undefined;
      /** The member who's signed in and sent a form, for `user.me` (D-211). */
      member?: { id: string; email: string } | null | undefined;
    } = {},
  ): Promise<unknown> {
    const { plugin, state, unapproved } = this.status(name);
    if (state.status === "disabled") {
      throw new ContentFlurryError("CF-PLG002", {
        name,
        reason: state.lastError ?? "it was turned off",
      });
    }
    if (state.status === "pending" || unapproved.length) {
      throw new ContentFlurryError("CF-PLG002", { name, reason: "it's waiting for your approval" });
    }
    let sent = 0;
    const budget: RequestBudget = { requests: 0, waited: 0, failed: false };
    const { signal } = this.stopping;
    // While it waited, the site may have begun to stop, or the owner turned it off or changed it.
    const stillOn = () => {
      if (signal.aborted) throw new SandboxError("error", "The site is stopping.");
      if (budget.requests && (this.plugins.get(name) !== plugin || !this.isActive(name)))
        throw new SandboxError("error", "The plugin was turned off or changed meanwhile.");
    };
    try {
      const doc = this.about(this.principalOf(name), given, tags);
      const out = await runInSandbox({
        ...this.setup(plugin, handler, { ...given, doc }, (principal, fn, args) => {
          stillOn();
          if (fn === "adjust" && (still || tags))
            throw new SandboxError(
              "error",
              "Changing counts doesn't work while a page or a check waits. Use it in an action, a webhook, an event or a schedule.",
            );
          if (fn === "store" && (still || tags))
            throw new SandboxError(
              "error",
              "storage.set doesn't work while a page or a check waits. Use it in an action, a webhook, an event or a schedule.",
            );
          if (fn === "connected") {
            if (tags)
              throw new SandboxError(
                "error",
                "services.connected doesn't work in a widget, which isn't drawn again when the owner connects something. Use it on an admin page, or in an action, an event or a schedule.",
              );
            const service = String((args as { service?: unknown })?.service);
            const { services } = plugin.info;
            return (
              this.outside?.connected(
                name,
                service,
                Object.hasOwn(services, service) ? services[service] : undefined,
              ) ?? false
            );
          }
          return this.broker.pluginJobs.causedBy(name, job?.depth ?? 0, () => {
            if (fn === "content")
              return this.content(
                principal,
                args,
                still || tags
                  ? { read: "A page that's being drawn", ...(tags ? { tags } : {}) }
                  : {},
              );
            if (fn === "vote") return this.voting(principal, plugin.info, args, voter, still);
            if (fn === "insights") {
              const { verb, ask } = isRecord(args) ? args : {};
              if (verb === "add" && (still || tags))
                throw new SandboxError(
                  "error",
                  "insights.add and subtract don't work while a page or a check waits. Use them in an action, a webhook, an event or a schedule.",
                );
              return this.insights(principal, tags).call(String(verb), isRecord(ask) ? ask : {});
            }
            if (fn === "email") return this.emailSomeone(principal, plugin.info, args, still);
            if (fn === "emailUser") {
              if (!member && !still) return false;
              const to = member?.email;
              return this.emailSomeone(principal, plugin.info, { ...Object(args), to }, still);
            }
            if (fn === "groups")
              return this.grouping(principal, plugin.info, args, { still, widget: Boolean(tags) });
            if (fn === "people")
              return this.peopling(principal, plugin.info, args, { still, widget: Boolean(tags) });
            if (fn === "subscribe") {
              const { email } = isRecord(args) ? args : {};
              const ask = { email: email ?? member?.email };
              return this.peopling(
                principal,
                plugin.info,
                { kind: "subscribers", verb: "create", ask },
                { still, widget: Boolean(tags) },
              );
            }
            if (fn === "joinGroup")
              return this.joining(principal, plugin.info, args, member, still);
            if (fn === "member") {
              const { types, people, permissions } = plugin.info;
              if (
                !Object.values(types).some((t) => t.personal) &&
                !Object.keys(people).length &&
                !permissions.includes("people:read:members")
              )
                throw new SandboxError(
                  "error",
                  "user.me: only a plugin that keeps things about people knows who's signed in. It needs a type that's `personal`, a kind in `people`, or people:read:members.",
                );
              return still || !member ? null : { kind: "member", ...member };
            }
            if (fn === "recall" || fn === "remember")
              return this.remembering(principal, plugin.info, fn, args, voter, still);
            if (fn !== "send") return this.hostCall(principal, fn, args, tags);
            if (++sent > maxSends)
              throw new SandboxError("error", `One call can send ${maxSends} events at most.`);
            return this.send(principal, plugin.info, args);
          });
        }),
        ...(still
          ? {}
          : {
              later: async (fn: string, args: unknown) => {
                stillOn();
                if (!this.outside)
                  throw new SandboxError(
                    "error",
                    "Plugins can't contact other services on this site.",
                  );
                if (fn !== "saveImage")
                  return this.outside.fetch(name, plugin.info.services, args, budget, signal);
                return this.saveImage(name, plugin, args, budget, signal, job?.depth ?? 0);
              },
            }),
      });
      if (signal.aborted) throw new SandboxError("error", "The site is stopping.");
      if (!job) this.broker.plugins.worked(name);
      return (JSON.parse(out) as { value: unknown }).value;
    } catch (err) {
      if (signal.aborted) throw err;
      const message = explain(err, plugin.sources);
      // A service that's down isn't a reason to turn the plugin off.
      const failures =
        job || visitor || budget.failed ? 0 : this.broker.plugins.failed(name, message);
      this.log?.warn("Plugin call failed", {
        plugin: name,
        handler,
        ...(job ? { job: job.name } : { failures }),
        ...errorFields(err),
        problem: message,
      });
      if (failures >= maxFailures && !this.keepOn) {
        this.broker.plugins.turnOff(
          systemPrincipal,
          name,
          `it failed ${failures} times in a row (${message})`,
        );
        this.log?.error("Plugin turned off after repeated failures", { plugin: name });
      }
      throw err;
    }
  }

  /** Whether calls to the plugin would run now. */
  isActive(name: string): boolean {
    if (!this.plugins.has(name)) return false;
    const { state, unapproved } = this.status(name);
    return state.status === "active" && unapproved.length === 0;
  }

  /**
   * HTML for a theme slot from every active plugin that fills it, by name so the order never depends
   * on when each was added. `path` is the page's address, null on an error page. A failing plugin adds nothing, so
   * the page still renders (invariant 8). Tagged `plugin:<name>`, so approving or turning a plugin off
   * refreshes cached pages, and with everything the plugin read, so a change to that does too.
   */
  async renderSlot(
    slot: string,
    path: string | null = null,
    doc: About | null = null,
    /**
     * Widgets someone put in the text of this page, as `plugin/name`. They don't show a second time,
     * unless each can have options of its own.
     */
    inText: ReadonlySet<string> = new Set(),
    visitor: Visitor = null,
  ): Promise<{ html: string; tags: string[]; instead: boolean; fresh: FreshPart[] }> {
    // Pages drawn before a plugin is added or moved here carry no tag of its own, so that refreshes this.
    const tags = new Set(["plugins"]);
    let html = "";
    let instead = false;
    const fresh: FreshPart[] = [];
    for (const { plugin: name, id, name: own, widget, area, options } of this.placements()) {
      if (area !== slot) continue;
      tags.add(`plugin:${name}`);
      if (!this.isActive(name)) continue;
      if (inText.has(`${name}/${own}`) && !placesAgain(widget)) {
        if (widget.instead) instead = true;
        continue;
      }
      const given = { widget: widgetGiven(widget, slot, options), path, doc, visitor };
      if (widget.fresh || widget.answers) {
        html += freshAt(fresh.length);
        fresh.push(this.freshWidget(name, id, widget, given));
        continue;
      }
      try {
        const drawn = await this.fragment(name, widget.run, given, tags);
        html += drawn;
        if (drawn && widget.instead) instead = true;
      } catch {
        // Already logged and counted by `call`.
        tags.add(unfinished);
      }
    }
    return { html, tags: [...tags], instead, fresh };
  }

  /** A widget drawn again while its page is kept. What it reads needs no tags: any change redraws it. */
  private freshWidget(
    name: string,
    id: string,
    { run, fresh = freshSeconds.usual, answers = false }: PluginWidget,
    request: Given,
  ): FreshPart {
    const draw = async () => {
      if (!this.isActive(name)) return "";
      if (!answers) return this.fragment(name, run, request, new Set());
      const from = cameFrom(id, request.path ?? null);
      const html = await this.fragment(name, run, request, new Set(), { from });
      return (
        html &&
        `<div class="cf-answers" aria-live="polite" data-answers="/_p/${name}${from.replaceAll("&", "&amp;")}" data-problem="That didn't work. Check your connection and try again.">${html}</div>`
      );
    };
    // A failure is already logged and counted by `call`.
    return { seconds: fresh, draw: () => draw().catch(() => "") };
  }

  /**
   * What's inside a widget that answers, as one visitor sees it. Null when there's no such widget, or
   * its plugin is off. With `shown`, that's what it says this time, instead of drawing itself.
   */
  async answer(
    name: string,
    id: string,
    at: Where,
    voter?: Voter,
    shown?: unknown,
  ): Promise<string | null> {
    const inText = this.textWidgets().find((x) => x.plugin === name && idInText(x.name) === id);
    const placed = this.placements().find((x) => x.plugin === name && x.id === id);
    const widget = (inText ?? placed)?.widget;
    const area = inText ? inTheText : placed?.area;
    if (!widget?.answers || !area || !this.isActive(name)) return null;
    const from = cameFrom(id, at.path ?? null);
    return shown === undefined
      ? this.fragment(
          name,
          widget.run,
          { widget: widgetGiven(widget, area, placed?.options), ...at },
          new Set(),
          { from, voter },
        )
      : this.toHtml(name, shown, new Set(), from);
  }

  /**
   * The words in the text of a page that open a note (D-179). A plugin gets only text it may read
   * anyway, which for a preview (`drafts`) means drafts too. What it lacks for a note it gets later,
   * apart from the page, and then the page is drawn again. A plugin that fails leaves its notes out,
   * and the page is drawn again next time.
   */
  async notes(
    page: { id: string; type: string },
    texts: readonly string[],
    drafts = false,
  ): Promise<{ notes: Note[]; tags: string[] }> {
    const tags = new Set(["plugins"]);
    const notes: Note[] = [];
    for (const { info } of this.plugins.values()) {
      if (!info.notes) continue;
      tags.add(`plugin:${info.name}`);
      if (!texts.length || !this.isActive(info.name)) continue;
      const principal = this.principalOf(info.name);
      try {
        this.broker.get(principal, page.id, { drafts });
      } catch {
        continue;
      }
      try {
        const said = await this.call(
          info.name,
          info.notes.run,
          { doc: page, texts },
          { still: true, tags },
        );
        const found = foundNotes.safeParse(said ?? {});
        if (!found.success) {
          const [issue] = found.error.issues;
          this.log?.warn("A plugin's notes can't be shown", {
            plugin: info.name,
            problem: `${issue?.path.join(".")}: ${issue?.message}`,
          });
          continue;
        }
        notes.push(...found.data.notes);
        if (info.notes.prepare) this.broker.pluginJobs.prepareNotes(principal, found.data.missing);
      } catch {
        // Already logged and counted by `call`.
        tags.add(unfinished);
      }
    }
    return { notes, tags: [...tags] };
  }

  /** What can be put in the text of a page, whether its plugin is on or not. */
  textWidgets(): Pick<PlacedWidget, "plugin" | "name" | "widget">[] {
    return this.placements()
      .filter(({ id, name, widget }) => id === name && (widget.places?.includes(inTheText) ?? true))
      .map(({ plugin, name, widget }) => ({ plugin, name, widget }));
  }

  /**
   * HTML for a widget someone put in the text of a page (D-124). It shows there wherever the owner put
   * it otherwise, also when that's nowhere, with its usual options. Null when there's no such widget,
   * or its plugin is off.
   */
  async renderInText(
    plugin: string,
    name: string | null,
    path: string | null = null,
    doc: About | null = null,
    visitor: Visitor = null,
  ): Promise<{ html: string; tags: string[]; widget: string | null; fresh?: FreshPart }> {
    const tags = new Set(["plugins", `plugin:${plugin}`]);
    const nothing = () => ({ html: "", tags: [...tags], widget: null });
    const it = this.textWidgets().find(
      (x) => x.plugin === plugin && (name === null || x.name === name),
    );
    if (!it || !this.isActive(plugin)) return nothing();
    const given = { widget: widgetGiven(it.widget, inTheText), path, doc, visitor };
    const widget = `${plugin}/${it.name}`;
    if (it.widget.fresh || it.widget.answers)
      return {
        html: "",
        tags: [...tags],
        widget,
        fresh: this.freshWidget(plugin, idInText(it.name), it.widget, given),
      };
    try {
      const html = await this.fragment(plugin, it.widget.run, given, tags);
      return html ? { html, tags: [...tags], widget } : nothing();
    } catch {
      // Already logged and counted by `call`.
      return nothing();
    }
  }

  /** Every widget the plugins here show, in the order they show, with where the owner wants each. */
  placements(): PlacedWidget[] {
    const saved = this.broker.widgets.find();
    return [...this.plugins]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .flatMap(([plugin, { info }]) =>
        Object.entries(info.widgets).flatMap(([name, widget]) =>
          [
            name,
            // A new version may no longer have options, and then one is enough.
            ...(placesAgain(widget) ? saved : [])
              .filter((x) => x.plugin === plugin && x.widget === name && x.id !== name)
              .map((x) => x.id),
          ].map((id) => {
            const at = saved.findIndex((x) => x.plugin === plugin && x.id === id);
            const area = saved[at]?.area ?? widget.start;
            // Nor may it fit where the owner put the old one.
            const fits = !area || (widget.places?.includes(area) ?? true);
            return {
              plugin,
              id,
              name,
              widget,
              area: fits ? area || null : widget.start,
              options: saved[at]?.options ?? {},
              at: at < 0 ? saved.length : at,
            };
          }),
        ),
      )
      .sort((a, b) => a.at - b.at)
      .map(({ at: _, ...placed }) => placed);
  }

  private placement(which: Placed): PlacedWidget {
    const it = this.placements().find((x) => x.plugin === which.plugin && x.id === which.id);
    if (!it)
      throw new ContentFlurryError("CF-PLG002", {
        name: which.plugin,
        reason: "it isn't installed",
      });
    return it;
  }

  /**
   * Save the order of everything in one area, each with what the owner chose for it. Hidden ones have no
   * order, so then it's only the one that changed.
   */
  private arrange(
    p: Principal,
    area: string | null,
    all: readonly PlacedWidget[],
    changed: Placed,
    summary: string,
  ): void {
    const here = area === null ? all.filter((x) => same(x, changed)) : all;
    const put = here.map(({ plugin, id, name, options }, position) => ({
      plugin,
      id,
      widget: name,
      area: area ?? "",
      position,
      options,
    }));
    this.broker.widgets.place(p, { put }, summary);
  }

  /**
   * Move a widget to another area, hide it (null), or move it one step within the area it's in.
   * Steps go past only the widgets that are on, which are the ones the owner sees. One that shows more
   * than once isn't hidden but taken away, except the first.
   */
  moveWidget(
    p: Principal,
    which: Placed,
    to: { area: string | null } | "up" | "down",
    places: readonly ThemePlace[],
  ): void {
    const it = this.placement(which);
    const area = typeof to === "string" ? it.area : to.area;
    const fits = area === null || (it.widget.places?.includes(area) ?? true);
    if (!fits || (area && typeof to !== "string" && !places.some((x) => x.id === area)))
      throw new ContentFlurryError("CF-PLG016", {
        name: it.plugin,
        place: placeLabel(area ?? "", places),
      });
    if (area === null && it.id !== it.name) {
      const remove = { plugin: it.plugin, id: it.id };
      this.broker.widgets.place(p, { remove }, `Took away a widget of ${it.plugin}`);
      return;
    }
    const before = this.placements().filter((x) => x.area === area);
    const here = before.filter((x) => !same(x, it));
    let at = here.length;
    if (typeof to === "string") {
      const was = before.findIndex((x) => same(x, it));
      const step = to === "up" ? -1 : 1;
      at = was;
      while (at + step >= 0 && at + step <= here.length) {
        const passed = here[step < 0 ? at - 1 : at];
        at += step;
        if (passed && this.isActive(passed.plugin)) break;
      }
      if (at === was) return;
    } else if (area === it.area) return;
    here.splice(at, 0, it);
    this.arrange(
      p,
      area,
      here,
      it,
      area === null
        ? `Hid ${it.plugin} from pages`
        : `${typeof to === "string" ? `Moved ${it.plugin} ${to} in` : `Moved ${it.plugin} to`} “${placeLabel(area, places)}”`,
    );
  }

  /** Show a widget once more, right after this one and with the same options, to be changed. */
  placeAgain(p: Principal, which: Placed): Placed {
    const it = this.placement(which);
    const all = this.placements();
    const others = all.filter((x) => x.plugin === it.plugin && x.name === it.name);
    if (!placesAgain(it.widget) || others.length >= mostPlacements)
      throw new ContentFlurryError("CF-PLG021", {
        name: it.plugin,
        reason: placesAgain(it.widget)
          ? `it already shows ${mostPlacements} times`
          : "it has no options, so two would be the same",
      });
    const last = Math.max(...others.map((x) => Number(x.id.slice(it.name.length + 1)) || 1));
    const added = { ...it, id: `${it.name}.${last + 1}` };
    const here = all.filter((x) => x.area === it.area);
    here.splice(here.findIndex((x) => same(x, it)) + 1, 0, added);
    this.arrange(p, it.area, here, added, `Placed ${it.plugin} once more`);
    return { plugin: added.plugin, id: added.id };
  }

  /** Save the options of one widget. Returns what's wrong instead, and saves nothing, when something is. */
  saveWidgetOptions(p: Principal, which: Placed, sent: Record<string, unknown>): string[] {
    const it = this.placement(which);
    const { changed, problems } = checkSettings(it.widget.options, sent);
    if (!problems.length)
      this.arrange(
        p,
        it.area,
        this.placements()
          .filter((x) => x.area === it.area)
          .map((x) => (same(x, it) ? { ...x, options: changed } : x)),
        it,
        `Changed the options of a widget of ${it.plugin}`,
      );
    return problems;
  }

  /** What a plugin draws for a slot, as HTML. `tags` gets everything it depends on. */
  async fragment(
    name: string,
    handler: string,
    request: Given,
    tags: Set<string>,
    { from, voter }: { from?: string; voter?: Voter | undefined } = {},
  ): Promise<string> {
    const drawn = await this.call(name, handler, request, { still: true, tags, voter });
    return this.toHtml(name, drawn, tags, from);
  }

  private toHtml(
    name: string,
    nodes: unknown,
    tags: Set<string>,
    from?: string,
    adminPage?: string,
  ): string {
    const picture = (id: string) => {
      tags.add(`media:${id}`);
      return this.broker.images.get(systemPrincipal, id);
    };
    const { parts } = this.status(name).plugin.interactive;
    return fragmentToHtml(nodes, {
      plugin: name,
      picture,
      from,
      parts,
      ...(adminPage ? { adminPage } : {}),
    });
  }

  /**
   * HTML for one of a plugin's admin pages. `query` is the page address's own, which the plugin uses
   * for choices such as a range of dates. Who may open it is the broker's to say, before this runs.
   */
  async adminPage(
    name: string,
    page: string,
    query: Record<string, string>,
  ): Promise<{ title: string; lede?: string | undefined; html: string }> {
    const plugin = this.plugins.get(name);
    const it = plugin && Object.hasOwn(plugin.info.admin, page) ? plugin.info.admin[page] : null;
    if (!it)
      throw new ContentFlurryError("CF-PLG002", { name, reason: `it has no page "${page}"` });
    // `visitor`: what's typed in the address can't make it fail often enough to be turned off.
    const drawn = await this.call(name, it.run, { req: { query } }, { still: true, visitor: true });
    const html = this.toHtml(
      name,
      drawn,
      new Set(),
      undefined,
      `/admin/plugins/${name}/pages/${page}`,
    );
    return { title: it.title, lede: it.lede, html };
  }

  /** The handler for `POST /_hook/<plugin>/<hook>` and the service that sends it, or null. */
  hookOf(name: string, hook: string): { run: string; from: string; service: PluginService } | null {
    const plugin = this.plugins.get(name);
    const it =
      plugin && Object.hasOwn(plugin.info.webhooks, hook) ? plugin.info.webhooks[hook] : null;
    const service = it && plugin?.info.services[it.from];
    return it && service ? { ...it, service } : null;
  }

  /**
   * Whether a message to a plugin's hook was signed by its service (D-206): null when the service
   * doesn't sign, so the plugin has to ask it.
   */
  hookSigned(
    name: string,
    hook: string,
    body: string,
    header: (name: string) => string | undefined,
  ): boolean | null {
    const it = this.hookOf(name, hook);
    if (!it || !this.outside) return false;
    return this.outside.signed(name, it.from, it.service, body, header, Date.now());
  }

  /** Whether a route may send a visitor to this address: one of its services' `redirects` (D-209). */
  redirectsTo(name: string, to: unknown): to is string {
    if (typeof to !== "string" || !URL.canParse(to)) return false;
    const url = new URL(to);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    const plugin = this.plugins.get(name);
    return Object.values(plugin?.info.services ?? {}).some((s) =>
      (s.redirects ?? []).includes(url.hostname),
    );
  }

  /** The handler for `POST /_p/<plugin>/<action>`, or null when there's none. */
  actionHandler(name: string, action: string): string | null {
    const plugin = this.plugins.get(name);
    return plugin && Object.hasOwn(plugin.info.actions, action)
      ? (plugin.info.actions[action] ?? null)
      : null;
  }

  /** Voting and answering a poll for the one who's asking, and what they chose (D-167). */
  private voting(
    p: Principal,
    info: PluginInfo,
    args: unknown,
    voter: Voter | undefined,
    still: boolean,
  ): unknown {
    const { verb, id, choice, name: asked } = isRecord(args) ? args : {};
    const stop = (why: string): never => {
      throw new SandboxError("error", `user.${verb}: ${why}`);
    };
    const kind = /poll/.test(String(verb)) ? "polls" : "votes";
    const names = Object.keys(info[kind]);
    if (asked === undefined && names.length > 1)
      return stop(`say which, such as "${names[0]}", since the plugin has several \`${kind}\`.`);
    const name = String(asked ?? names[0]);
    if (!names.includes(name))
      return stop(
        names.length
          ? `"${name}" isn't in the plugin's \`${kind}\`.`
          : `the plugin has no \`${kind}\`.`,
      );
    if (typeof id !== "string") return stop("it needs the id of an item, such as `doc.id`.");
    // A page everyone gets is the same for everyone, so it never knows who's looking.
    const mine = () => (voter ? this.broker.votes.mine(p, name, id, voter.key) : null);
    if (verb === "voted") return mine() !== null;
    if (verb === "polled") return mine();
    if (still || !voter)
      return stop("it only works in an action, when a visitor presses something.");
    const choices = info.polls[name]?.choices ?? [];
    if (verb === "poll" && !choices.includes(String(choice)))
      return stop(`"${String(choice)}" isn't one of its \`choices\`.`);
    const value = verb === "vote" ? "yes" : verb === "poll" ? String(choice) : null;
    const done = this.broker.votes.cast(p, name, id, value, voter.key);
    if (done && value !== null) voter.voted = true;
    return done;
  }

  /** What's counted, for a plugin. With `tags`, for a page that's kept. */
  private insights(p: Principal, tags?: Set<string>): InsightsService {
    return new InsightsService(
      this.broker,
      p,
      tags ? { page: true, onRead: (tag) => tags.add(tag) } : {},
    );
  }

  /** Email someone who gave the plugin their address, such as a receipt (D-209). */
  private emailSomeone(p: Principal, info: PluginInfo, args: unknown, still: boolean): boolean {
    if (!info.emails)
      throw new SandboxError("error", "email: say why in the plugin's `emails` first.");
    if (still)
      throw new SandboxError(
        "error",
        "email doesn't work while a page or a check waits. Use it in an action, a webhook, an event or a schedule.",
      );
    const { to, subject, text } = (isRecord(args) ? args : {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const message = {
      at: this.clock().toISOString(),
      plugin: p.name,
      to: str(to),
      subject: str(subject).slice(0, 200),
      text: str(text).slice(0, 10_000),
    };
    const queued = this.broker.pluginMail.create(
      p,
      message.to,
      message.subject,
      message.text,
      info.emails.what,
    );
    this.outbox.unshift(message);
    this.outbox.length = Math.min(this.outbox.length, 100);
    if (queued) this.onMail?.();
    // Never the address or the subject.
    this.log?.info(queued ? "A plugin emailed someone" : "A plugin's email wasn't sent", {
      plugin: p.name,
    });
    return queued;
  }

  /** Groups of the plugin's own: those in its definition, and any it made (D-212). */
  private grouping(
    p: Principal,
    info: PluginInfo,
    args: unknown,
    { still, widget }: { still: boolean; widget: boolean },
  ): unknown {
    const { verb, ask } = (isRecord(args) ? args : {}) as { verb?: unknown; ask?: unknown };
    const does = String(verb);
    if (widget)
      throw new SandboxError(
        "error",
        "groups doesn't work in a widget, which isn't drawn again when someone joins. Use it in an action, an event or a schedule.",
      );
    const reads = GroupService.reads.has(does);
    if (still && !reads)
      throw new SandboxError(
        "error",
        `groups.${does} doesn't work while a page or a check waits. Use it in an action, a webhook, an event or a schedule.`,
      );
    if (makesGroups.has(does) && !info.permissions.includes("groups:create"))
      throw new SandboxError(
        "error",
        `groups.${does} needs "groups:create" in its permissions, and the owner's approval. Groups you always have go in \`groups\` in the definition.`,
      );
    try {
      return new GroupService(this.broker, p).call(does, isRecord(ask) ? ask : {}) ?? null;
    } catch (err) {
      if (isContentFlurryError(err)) throw new SandboxError("error", `groups: ${err.message}`);
      throw err;
    }
  }

  /** People by kind: the site's own with the owner's approval, and the kinds in the definition (D-220). */
  private peopling(
    p: Principal,
    info: PluginInfo,
    args: unknown,
    { still, widget }: { still: boolean; widget: boolean },
  ): unknown {
    const { kind, verb, ask } = isRecord(args) ? args : {};
    const what = `people.${kind}.${verb}`;
    if (widget)
      throw new SandboxError(
        "error",
        `${what} doesn't work in a widget, which isn't drawn again when they change. Use it in an action, an event or a schedule.`,
      );
    if (still && !PeopleService.reads.has(String(verb)))
      throw new SandboxError(
        "error",
        `${what} doesn't work while a page or a check waits. Use it in an action, a webhook, an event or a schedule.`,
      );
    try {
      const asked = isRecord(ask) ? ask : {};
      const why = info.emails?.what;
      const service = new PeopleService(this.broker, p, why ? { why } : {});
      const done = service.call(String(kind), String(verb), asked) ?? null;
      if (verb === "email") this.sentTo(p, String(kind), asked.message, Number(done));
      return done;
    } catch (err) {
      if (isContentFlurryError(err)) throw new SandboxError("error", `${what}: ${err.message}`);
      throw err;
    }
  }

  /** Note an email to people of a kind, for a plugin's tests and the log, and send what's waiting. */
  private sentTo(p: Principal, kind: string, message: unknown, people: number): void {
    const { subject = "", text = "" } = Object(message) as { subject?: string; text?: string };
    const to = kind === "staff" ? {} : { to: kind };
    this.outbox.unshift({ at: this.clock().toISOString(), plugin: p.name, ...to, subject, text });
    this.outbox.length = Math.min(this.outbox.length, 100);
    if (people) this.onMail?.();
    // Not the subject: a plugin may put someone's details in it.
    this.log?.info("A plugin emailed people", { plugin: p.name, kind, people });
  }

  /** Every kind of people in the plugins' definitions. */
  private peopleKinds(): UserKind[] {
    return [...this.plugins.values()].flatMap(({ info }) =>
      Object.entries(info.people).map(([name, kind]) => ({
        ...kind,
        name: `${info.name}:${name}`,
        about: Object.keys(info.types).filter((type) => info.types[type]?.personal),
      })),
    );
  }

  /** Put whoever sent the form in a group, or take them out. False when nobody is signed in. */
  private joining(
    p: Principal,
    info: PluginInfo,
    args: unknown,
    member: { email: string } | null | undefined,
    still: boolean,
  ): boolean {
    const { verb, name, until } = (isRecord(args) ? args : {}) as Record<string, unknown>;
    if (!member && !still) return false;
    const email = member?.email;
    this.grouping(
      p,
      info,
      { verb, ask: { name, people: [{ email, until }] } },
      { still, widget: false },
    );
    return true;
  }

  /** Every group in the plugins' definitions. */
  private groups(): Group[] {
    return [...this.plugins.values()].flatMap(({ info }) =>
      Object.entries(info.groups).map(([name, { label, what, join }]) => ({
        name: `${info.name}:${name}`,
        label,
        what,
        join: join ?? null,
      })),
    );
  }

  /** What's kept for the visitor who's asking, such as their cart (D-208). */
  private remembering(
    p: Principal,
    info: PluginInfo,
    fn: "recall" | "remember",
    args: unknown,
    voter: Voter | undefined,
    still: boolean,
  ): unknown {
    const { name, value } = (isRecord(args) ? args : {}) as Record<string, unknown>;
    const kept =
      typeof name === "string" && Object.hasOwn(info.remembers, name) && info.remembers[name];
    if (typeof name !== "string" || !kept)
      throw new SandboxError(
        "error",
        `${saidAs(fn)}: "${String(name)}" isn't in the plugin's \`remembers\`.`,
      );
    // A page everyone gets is the same for everyone, so it never knows who's looking.
    if (fn === "recall") return voter ? this.broker.remembered.recall(p, name, voter.key) : null;
    if (still || !voter)
      throw new SandboxError(
        "error",
        "user.set only works in an action, when a visitor presses something.",
      );
    this.broker.remembered.remember(p, name, voter.key, value ?? null, kept.days);
    if (value !== null && value !== undefined) voter.voted = true;
    return null;
  }

  private send(p: Principal, info: PluginInfo, args: unknown): null {
    const { event, data } = (args ?? {}) as { event?: unknown; data?: unknown };
    const stop = (why: string): never => {
      throw new SandboxError("error", why);
    };
    if (typeof event !== "string" || !Object.hasOwn(info.sends, event))
      return stop(`events.send: "${String(event)}" isn't in the plugin's \`sends\`.`);
    const said = isRecord(data) ? data : {};
    const extra = Object.keys(said).find((k) => !Object.hasOwn(info.sends[event]?.data ?? {}, k));
    if (extra)
      return stop(
        `events.send: "${extra}" isn't in what \`sends\` says "${event}" has. Add it there, so the owner knows it's shared.`,
      );
    if (JSON.stringify(said).length > 10_000)
      return stop(`events.send: "${event}" has too much in it.`);
    this.onSend?.(event, said);
    this.broker.pluginJobs.say(p, event, said);
    return null;
  }

  /** The item a handler is about: all of it, if the plugin may read it, or only which one it is. */
  private about(p: Principal, { doc, path = null }: Given, tags?: Set<string>): object | null {
    if (!doc) return null;
    const { id, type, status = "published" } = doc;
    const bare = { id, type, slug: null, url: path, status };
    if (status !== "published" || !Object.hasOwn(this.broker.types, type)) return bare;
    try {
      const ask = { type, verb: "get", ask: { which: id } };
      return (this.content(p, ask, tags ? { tags } : {}) as object | null) ?? bare;
    } catch (err) {
      if (isContentFlurryError(err, "CF-AUTH001")) return bare;
      throw err;
    }
  }

  /** `content.posts.find(…)` and the rest. With `read`, whoever that is can only look. */
  private content(
    p: Principal,
    args: unknown,
    options: { read?: string; tags?: Set<string>; preview?: Doc },
  ) {
    const { type, verb, ask } = isRecord(args) ? args : {};
    if (options.read && !readVerbs.includes(String(verb)))
      throw new SandboxError(
        "error",
        `${options.read} can only read, so content.${type}.${verb} doesn't work there. Use it in an action, a webhook, an event or a schedule.`,
      );
    const { tags, preview } = options;
    return new ContentService(this.broker, p, {
      says: `the ${p.name} plugin`,
      insights: this.insights(p, tags),
      ...(tags ? { onRead: (tag: string) => tags.add(tag) } : {}),
      ...(preview ? { preview } : {}),
    }).call(String(type), String(verb), isRecord(ask) ? ask : {});
  }

  private hostCall(p: Principal, fn: string, args: unknown, tags?: Set<string>): unknown {
    const a = (args ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    switch (fn) {
      case "site": {
        tags?.add("type:site");
        return (
          this.broker.find(systemPrincipal, "site", {
            limit: 1,
            locale: this.broker.defaultLocale,
          })[0]?.data ?? {}
        );
      }
      case "media":
        tags?.add(`media:${a.id}`);
        try {
          return this.picture(p, str(a.id));
        } catch (err) {
          if (isContentFlurryError(err, "CF-AUTH001")) throw err;
          return null;
        }
      case "money": {
        const currency = str(a.currency);
        if (currencyProblem(currency) || !Number.isSafeInteger(a.amount))
          throw new SandboxError(
            "error",
            'money takes a whole amount and a currency, such as money(1250, "USD").',
          );
        return formatMoney(a.amount as number, currency);
      }
      case "stored":
        tags?.add(storageTag(p.name, str(a.key)));
        return this.broker.storage.get(p, str(a.key));
      case "store":
        this.broker.storage.set(p, a.key, a.value);
        return null;
      case "counts":
        return this.broker.counts.read(p, str(a.name), Array.isArray(a.ids) ? a.ids : []);
      case "adjust":
        return this.broker.counts.change(p, Array.isArray(a.changes) ? a.changes : []);
      case "log":
        this.log?.info("Plugin log", { plugin: p.name, message: str(a.message).slice(0, 1000) });
        return null;
      default:
        throw new SandboxError("error", `Unknown host function ${fn}`);
    }
  }

  private picture(p: Principal, id: string) {
    const { url, alt, width, height, mime, srcset } = existing(
      this.broker.images.get(p, id),
      "image",
      id,
    );
    return { id, url, alt, width, height, mime, srcset };
  }
}

/** Why a plugin says no. Anything but words (or nothing) is a mistake in the plugin. */
function reasonsIn(value: unknown): string[] {
  if (value === null || value === true) return [];
  const all = (Array.isArray(value) ? value : [value]).filter((v) => v !== null);
  if (!all.every((v) => typeof v === "string"))
    throw new SandboxError(
      "error",
      "A check has to return its reasons as text, or nothing when all is well.",
    );
  return all
    .map((v: string) => v.trim().slice(0, 300))
    .filter(Boolean)
    .slice(0, 5);
}

/** Which of the widgets on the site. */
type Placed = Pick<PlacedWidget, "plugin" | "id">;
const same = (a: Placed, b: Placed) => a.plugin === b.plugin && a.id === b.id;

/** The handler for an event. One for that type goes before one for everything. */
function handlerFor(info: PluginInfo, event: string, type: string | null): string | undefined {
  return type === null
    ? info.events[event]
    : (info.events[`${event}:${type}`] ?? info.events[`${event}:*`]);
}

/** What only looks at content. */
const readVerbs = ["get", "find", "related", "count", "insights", "authors"];

/** What a plugin calls what it asks the site for. */
const saidAs = (fn: string): string =>
  ({
    recall: "user.get",
    remember: "user.set",
    member: "user.me",
    counts: "counts.get",
    stored: "storage.get",
    store: "storage.set",
    adjust: "changing counts",
    connected: "services.connected",
    send: "events.send",
  })[fn] ?? fn;

/** A refusal tells the plugin's author which permission to ask for. */
function withPermission(err: unknown, fn: string, args: unknown): unknown {
  if (fn === "media" && isContentFlurryError(err, "CF-AUTH001"))
    return new SandboxError(
      "error",
      `${err.message} It needs "media:read" in its permissions, and the owner's approval.`,
    );
  if (fn !== "content") return err;
  const verb = isRecord(args) ? String(args.verb) : "";
  const ofVerb = verb === "publish" ? verb : verb === "remove" ? "delete" : "write";
  const action =
    // Changing something starts with reading what's written so far.
    err instanceof Error && / see .*\bdrafts\b/.test(err.message)
      ? "readDrafts"
      : readVerbs.includes(verb)
        ? "read"
        : ofVerb;
  const type = isRecord(args) ? args.type : undefined;
  // What it follows a link to may be what's refused, and the message already says which that is.
  const options = isRecord(args) && isRecord(args.ask) ? args.ask.options : {};
  const query = isRecord(options) && isRecord(options.query) ? options.query : {};
  const through = Object.values(query).some(
    (v) => isRecord(v) && !Object.keys(v).some((test) => test.startsWith("$")),
  );
  if (verb === "related" || through || (isRecord(options) && options.with)) return err;
  if (typeof type !== "string" || !isContentFlurryError(err) || err.code !== "CF-AUTH001")
    return err;
  return new SandboxError(
    "error",
    `${err.message} It needs "content:${action}:${type}" in its permissions, and the owner's approval.`,
  );
}

/** Content types the plugins bring, to add to the site's own. */
export function pluginTypes(plugins: readonly LoadedPlugin[]): Record<string, TypeDef> {
  return Object.assign({}, ...plugins.map((p) => p.info.types));
}
