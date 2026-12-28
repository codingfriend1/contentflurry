import { currencyProblem } from "@contentflurry/collections/formats";
import {
  type CountedEvent,
  eventPeople,
  fieldNameProblem,
  mostRememberedDays,
  type Need,
  needSchema,
  type PluginSchedule,
  placeId,
  pluginKind,
  prefixProblem,
  type Rule,
  type RuleCondition,
  ruleConditionSchema,
  type SettingField,
  sensitiveProblem,
  settingField,
  settingName,
  siteKinds,
  siteNumbers,
  typeName,
  viewGroups,
  weekdays,
} from "@contentflurry/core";
import { freshSeconds, type InteractiveParts } from "@contentflurry/render";
import {
  type ContentType,
  erasableProblem,
  explicitProblem,
  type PluginContentType,
  rateLimitProblem,
} from "@contentflurry/schema";
import { z } from "zod";
import { type SentEvent, siteEvent } from "./permissions.ts";
import { type PluginService, servicesSchema } from "./services.ts";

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

export interface PluginInfo {
  name: string;
  version: string;
  description: string;
  /** What the owner approves: what its code needs, what it reacts to and how often it runs. */
  permissions: string[];
  types: Record<string, PluginContentType>;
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
  insights: Record<string, PluginEvent>;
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
/** What's beside a plugin's events when they're read, so none can be called that. */
const ownWords = new Set([
  ...siteNumbers,
  ...viewGroups,
  "id",
  "seconds",
  "depth",
  "title",
  "url",
  "choice",
]);
/** One of the events a plugin counts, as its definition says it. */
export type PluginEvent = CountedEvent;
/** What a visitor can choose, and a detail can say. Only these are stored, so nothing they type can be among them. */
const listed = z
  .string()
  .regex(/^[\w.-]{1,60}$/, "use letters, digits, dots, dashes and underscores");
const event = z
  .strictObject({
    label: label.optional(),
    choices: z.array(listed).min(2).max(50).optional(),
    /** Which of them say that someone likes the item, or all of it, for lists of what's liked most. */
    likes: z.union([z.boolean(), z.array(z.string()).max(50)]).optional(),
    details: z
      .record(
        z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, "use letters and digits"),
        z
          .array(z.union([listed, z.number().int()]))
          .min(1)
          .max(100),
      )
      .refine((all) => Object.keys(all).length <= 5, "an event has 5 details at most")
      .optional(),
    onePer: z
      .union([z.enum(eventPeople), z.array(z.enum(eventPeople)).min(1)])
      .transform((one) => [one].flat())
      .optional(),
  })
  .refine(
    ({ choices, likes }) =>
      !Array.isArray(likes) || likes.every((choice) => choices?.includes(choice)),
    "`likes` names some of its `choices`, or is true",
  );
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

export const manifestSchema = z.strictObject({
  name,
  version: z.string().regex(/^\d+\.\d+\.\d+$/, "use a version like 1.0.0"),
  description: z.string().min(1).max(300),
  permissions: z
    .array(
      z.strictObject({
        can: z.array(z.enum(["see", "create", "write", "delete", "email", "ban"])).min(1),
        tables: z.array(z.string()).min(1),
        fields: z.array(z.string()).min(1).optional(),
        whose: z.enum(["any", "own"]).optional(),
        if: z
          .union([
            z.literal(true),
            z.record(
              z.string(),
              z.union([z.string(), z.number(), z.boolean(), z.record(z.string(), z.unknown())]),
            ),
          ])
          .optional(),
      }),
    )
    .default([]),
  /** The same shape as in a site's settings file (D-214). */
  content: z
    .record(
      z.string().regex(/^[a-z][a-z0-9_]*$/, "use lowercase letters, digits and _"),
      z
        .strictObject({
          label: z.string().min(1).max(60).optional(),
          one: z.string().min(1).max(60).optional(),
          titleField: z.string().optional(),
          fields: z.record(
            z.string().refine((name) => !fieldNameProblem(name), {
              error: (issue) => fieldNameProblem(String(issue.input)) ?? "use another name",
            }),
            field,
          ),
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
          /** Written and published like a post, without pages, such as videos from another site that a theme shows. */
          drafts: z.boolean().optional(),
          /** Who looks after it: people, under Content in the admin, or this plugin. */
          managedBy: z.enum(["admin", "plugin"]).optional(),
          /** How many one person can add in a while, such as reviews: `{ most: 5, minutes: 10 }`. */
          rateLimit: z
            .unknown()
            .refine((l) => !rateLimitProblem(l), {
              error: (issue) => rateLimitProblem(issue.input) ?? "write it as { most, minutes }",
            })
            .optional(),
        })
        .superRefine((t, ctx) => {
          const outside = explicitProblem(t as ContentType);
          if (outside) ctx.addIssue({ code: "custom", message: outside, path: ["titleField"] });
          const message = sensitiveProblem(t as ContentType);
          if (message) ctx.addIssue({ code: "custom", message, path: ["fields"] });
          const problem = erasableProblem(t.fields as ContentType["fields"]);
          if (problem)
            ctx.addIssue({
              code: "custom",
              message: problem.message,
              path: ["fields", problem.field],
            });
        })
        .transform((t) => t as PluginContentType),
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
          /^publish:((?:plugins\.[a-z][a-z0-9_]*\.)?[a-z][a-z0-9_]*|\*)$/,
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
  /** The events it records, such as hearts (D-239). */
  insights: named(event).refine(
    (all) => !Object.keys(all).some((name) => ownWords.has(name)),
    `an event can't be called ${[...ownWords].join(", ")}`,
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
  /** Name → an outside service it contacts, such as with `services.mailer.post`. */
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

/** The definition as the site uses it: each handler by where it is, and events as the site calls them. */
export function infoOf(
  {
    content,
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
    types: Object.fromEntries(
      Object.entries(content).map(([name, type]) => [pluginKind(rest.name, name), type]),
    ),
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
