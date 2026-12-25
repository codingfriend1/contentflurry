import {
  all,
  type Can,
  type If,
  isPluginKind,
  isRecord,
  kindNameProblem,
  type DataPermission as Permission,
  type PluginSchedule,
  pathSteps,
  pluginEvents,
  pluginMailPerAddress,
  pluginMailPerHour,
  published,
  type SettingField,
  type SettingValue,
  settingValues,
  typeName,
  within,
} from "@contentflurry/core";
import { type ContentType, erasableFields, settings } from "@contentflurry/schema";
import type { Test } from "@contentflurry/schema/content";

type Plain = string | number | boolean;

/**
 * What a plugin may do, as a role says it. Most plugins write none: it's worked out from their code.
 * Left out, `fields` is all but the sensitive ones, `whose` is any, and `if` is always, or what's live
 * when it only sees.
 */
export interface PluginPermission {
  can: ("see" | "create" | "write" | "delete" | "email" | "ban")[];
  /** Kinds of content, `all` of them, or `images`, `readers`, `groups`, `owner`, `staff`, `members` and `subscribers`. */
  tables: string[];
  /** `published` is publishing. */
  fields?: string[] | undefined;
  whose?: "any" | "own" | undefined;
  /** Such as `{ categories: { slug: "news" } }`, for items that link to that one. */
  if?: true | Record<string, unknown> | undefined;
}

/** A condition on the slug of what a field links to, since nobody who writes a plugin knows its id. */
type Linked = { slug: string | Chosen };
export const isLinked = (wanted: unknown): wanted is Linked =>
  isRecord(wanted) && (typeof wanted.slug === "string" || isChosen(wanted.slug));

/**
 * A value in a condition that the owner chooses, in one of the plugin's settings. What it is until they
 * do is part of what they approve, so a new version can't move the limit by changing its default.
 */
interface Chosen {
  $option: string;
  label: string;
  default: Plain;
}
const isChosen = (v: unknown): v is Chosen => isRecord(v) && typeof v.$option === "string";

type Settings = Readonly<Record<string, SettingField>>;

/**
 * Says about each setting in a condition what the owner has to know. Throws the reason when a setting
 * can't be there.
 */
function withChosen(when: Record<string, unknown>, settings: Settings): Record<string, unknown> {
  const chosen = (v: Chosen, test: string): Chosen => {
    const field = Object.hasOwn(settings, v.$option) ? settings[v.$option] : undefined;
    if (!field) throw new Error(`there's no setting called “${v.$option}”`);
    if (field.kind === "media" || (field.kind === "choice" && field.many))
      throw new Error(`“${v.$option}” can't be in a condition, since it isn't one word or number`);
    if (/^\$[gl]te?$/.test(test) && field.kind !== "number")
      throw new Error(`“${v.$option}” has to be a number to be in ${test}`);
    const usual = settingValues(settings, {})[v.$option] as Plain;
    return { $option: v.$option, label: field.label, default: usual };
  };
  const look = (v: unknown, test: string): unknown =>
    isChosen(v)
      ? chosen(v, test)
      : Array.isArray(v)
        ? v.map((x) => look(x, test))
        : isRecord(v)
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, look(x, k)]))
          : v;
  return Object.fromEntries(
    Object.entries(when).map(([name, wanted]) => {
      if (name === published && isChosen(wanted))
        throw new Error("a setting can't say whether it's about what's published");
      return [name, look(wanted, name)];
    }),
  );
}

/** What was found in the code, without conditions on what isn't a setting. It then asks for more, and works. */
export const settled = (found: PluginPermission, settings: Settings): PluginPermission =>
  typeof found.if !== "object"
    ? found
    : {
        ...found,
        if: Object.fromEntries(
          Object.entries(found.if).filter(([name, wanted]) => {
            try {
              withChosen({ [name]: wanted }, settings);
              return true;
            } catch {
              return false;
            }
          }),
        ),
      };

/** A condition with what the owner chose by now. Nothing has a setting that's empty. */
function asChosen(when: If, saved: Readonly<Record<string, unknown>>): If {
  if (when === true) return true;
  // As it was saved: what a new version makes of it, such as a shorter one, is no choice of the owner's.
  const now = (v: unknown): unknown =>
    isChosen(v)
      ? ((Object.hasOwn(saved, v.$option) ? saved[v.$option] : v.default) as SettingValue)
      : Array.isArray(v)
        ? v.filter((x) => !isChosen(x) || now(x) !== "").map(now)
        : isRecord(v)
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, now(x)]))
          : v;
  return Object.fromEntries(
    Object.entries(when).map(([name, wanted]) => {
      const value = now(wanted);
      const empty = isChosen(wanted) && (value === "" || typeof value === "object");
      return [name, empty ? { $in: [] } : value];
    }),
  ) as If;
}

/** What can be allowed for something that isn't content, and what the site calls it. */
const besides: Record<string, Partial<Record<string, string>>> = {
  images: { see: "media:read", create: "media:write" },
  readers: { see: "readers:read" },
  groups: { create: "groups:create" },
  owner: { email: "people:email:owner" },
  staff: { see: "people:read:staff", email: "people:email:staff" },
  members: {
    see: "people:read:members",
    email: "people:email:members",
    ban: "people:ban:members",
    delete: "people:remove:members",
  },
  subscribers: {
    see: "people:read:subscribers",
    email: "people:email:subscribers",
    create: "people:create:subscribers",
    delete: "people:remove:subscribers",
  },
};

/** How a permission about content is kept among what the owner approved: as a role would hold it. */
const allow = "allow:";
export const contentAsk = (p: Permission): string => `${allow}${JSON.stringify(p)}`;
/** The permission in it, or null for anything else a plugin asks. */
export const permissionIn = (ask: string): Permission | null =>
  ask.startsWith(allow) ? (JSON.parse(ask.slice(allow.length)) as Permission) : null;

/** To read the item it's about: the page it's on, or what something happened to. */
export const docAsk = "doc";

/** What each permission asks of the owner, one thing at a time, or what's wrong with one. */
export function asksFor(
  permissions: readonly PluginPermission[],
  settings: Settings = {},
): string[] | { problem: string } {
  const asks: string[] = [];
  for (const { can, tables, fields = [all], whose = "any", if: written } of permissions) {
    let when = written;
    try {
      if (typeof written === "object") when = withChosen(written, settings);
    } catch (err) {
      return { problem: (err as Error).message };
    }
    for (const table of tables) {
      const other = Object.hasOwn(besides, table) ? besides[table] : undefined;
      if (other) {
        const no = can.find((word) => !other[word]);
        if (no)
          return {
            problem: `a plugin can't “${no}” ${table}. It can ${Object.keys(other).join(", ")}`,
          };
        if (when !== undefined || whose !== "any" || !fields.includes(all))
          return { problem: `${table} can only be allowed as a whole` };
        asks.push(...can.map((word) => other[word] as string));
        continue;
      }
      const [type] = pathSteps(table);
      if (table !== "comments" && table !== all && !isPluginKind(type) && kindNameProblem(type))
        return { problem: `there's nothing called “${table}” that a plugin can be allowed` };
      const no = can.find(
        (word) => !(table === "comments" ? ["see"] : contentWords).includes(word),
      );
      if (no) return { problem: `a plugin can't “${no}” ${table === all ? "content" : table}` };
      const one = (words: Can[], of: string[] | undefined, always: If = true) =>
        asks.push(
          contentAsk({
            can: words,
            tables: [table],
            ...(of ? { fields: of } : {}),
            whose,
            if: (when as If | undefined) ?? always,
          } as Permission),
        );
      if (can.includes("see")) one(["see"], fields, { published: true });
      const changes = can.filter((word) => word === "create" || word === "write");
      const written = fields.filter((name) => name !== published);
      if (changes.length && written.length) one(changes, written);
      if (can.includes("write") && fields.includes(published)) one(["write"], [published]);
      if (can.includes("delete")) one(["delete"], undefined);
    }
  }
  return [...new Set(asks)];
}
const contentWords = ["see", "create", "write", "delete"];

/** How someone writes the permission that's missing. */
export const asWritten = (can: string, table: string): string =>
  `{ can: ["${can}"], tables: ["${table}"] }`;

/** A type by name: the ones every site has are plural, and a plugin can call its own either way. */
const several = (type: string) => {
  const words = isPluginKind(type) ? typeName(type).toLowerCase() : type.replaceAll("_", " ");
  return words.endsWith("s") ? words : `${words}s`;
};
/** What a permission is about, such as `posts`, or `posts.categories` for what those link to. */
const things = (table: string): string => {
  const [type, field] = pathSteps(table);
  if (type === all || type === "*") return "all your content";
  return field ? `${several(field)} of your ${several(type)}` : `your ${several(type)}`;
};
const wordsOf = (name: string) =>
  name
    .replaceAll("_", " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();

/** What the site knows about a permission that its own words don't say. */
interface AboutFields {
  isSensitive(table: string, field: string): boolean;
  /** Whether a kind has no pages, so nothing in it is published. */
  isPrivate(table: string): boolean;
}

/** Whether it can put all of a kind in another order, which is live at once (D-197). */
export function ordersLive(p: Permission, known?: Kinds): boolean {
  const fields = p.fields ?? [all];
  return (
    (p.can as readonly Can[]).includes("write") &&
    (fields.includes(all) || fields.includes("order")) &&
    p.whose !== "own" &&
    p.if === true &&
    !p.tables.some((table) => known?.isPrivate(table))
  );
}

/** A permission about content, in words for the owner. */
function contentWordsOf(p: Permission, known?: Kinds): string {
  const [asked = ""] = p.tables;
  // On a site it's known what a link goes to, so `posts.categories` is “your categories” there.
  const table = (known && pathSteps(asked).length > 1 && kindOf(asked, known)) || asked;
  const can = p.can as readonly Can[];
  const { published: live, ...rest } = (p.if === true ? {} : p.if) as Record<string, unknown>;
  const named = (p.fields ?? []).filter((f) => f !== all && f !== published);
  const apart = named.filter((f) => known?.isSensitive(table, f));
  const of =
    (p.fields?.includes(all) ?? true)
      ? things(table)
      : named.length
        ? `the ${list.format(named.map(wordsOf))} of ${things(table)}`
        : `the titles and addresses of ${things(table)}`;
  const when = Object.entries(rest).map(([name, wanted]) => conditionWords(wordsOf(name), wanted));
  const only = [
    ...(when.length ? [`only where ${list.format(when)}`] : []),
    ...(p.whose === "own" ? ["only what it made itself"] : []),
  ];
  const ends = `${only.length ? `, ${only.join(", ")}` : ""}${
    apart.length
      ? `${p.fields?.includes(all) ? `, with the ${list.format(apart.map(wordsOf))}` : ""}. ${list.format(apart.map((f) => `“${wordsOf(f)}”`))} ${apart.length === 1 ? "is" : "are"} sensitive`
      : ""
  }`;
  if (p.fields?.length === 1 && p.fields[0] === published)
    return `Publish and unpublish ${things(table)}${ends}`;
  if (can.includes("delete")) return `Move ${things(table)} to the trash${ends}`;
  // Where each one is in the order of them all isn't part of a draft.
  const orders = ordersLive(p, known) ? ", and the order live at once" : "";
  if (can.includes("create"))
    return `${can.includes("write") ? "Create and change" : "Create"} drafts of ${things(table)}${orders}${ends}`;
  if (can.includes("write")) {
    if (p.fields?.includes(all)) return `Change drafts of ${things(table)}${orders}${ends}`;
    if (named.length === 1 && named[0] === "order")
      return `Change the order of ${things(table)}, live at once${ends}`;
    return `Change ${of}, as a draft${orders}${ends}`;
  }
  if (table === "comments" || known?.isPrivate(table)) return `Read ${of}${ends}`;
  return live ? `Read ${of} (published)${ends}` : `Read ${of}, also in unpublished drafts${ends}`;
}

/** The kinds of content it names, in what it asks to do or to hear about. */
export const typesNamed = (asks: readonly string[]): string[] => [
  ...new Set(
    asks.flatMap((ask) => {
      const [what, event = "", type = ""] = ask.split(":");
      const names =
        permissionIn(ask)?.tables ??
        (what === "event" && event.startsWith("content.") ? [type] : []);
      return names.map((name) => pathSteps(name)[0]);
    }),
  ),
];

/** A name this site doesn't know, such as `post` for `posts`, finds nothing and is often a mistake. */
function notHere(table = "", known?: Kinds): string {
  const [type] = pathSteps(table);
  if (!known || type === all || type === "*" || type === "comments" || known.fields(type))
    return "";
  return `. Your site has no content called “${type}”, so this does nothing`;
}

function conditionWords(name: string, wanted: unknown): string {
  const said = (v: unknown): string =>
    isChosen(v)
      ? `what you choose under “${v.label}”${v.default === "" ? "" : ` (${said(v.default)} until you do)`}`
      : typeof v === "string"
        ? `“${v}”`
        : String(v);
  if (isChosen(wanted)) return `${name} is ${said(wanted)}`;
  if (wanted === true) return `“${name}” is on`;
  if (wanted === false) return `“${name}” is off`;
  if (isLinked(wanted)) return `${name} has ${said(wanted.slug)}`;
  if (!isRecord(wanted)) return `${name} is ${said(wanted)}`;
  const tests: Record<string, string> = {
    $gt: "more than",
    $gte: "at least",
    $lt: "less than",
    $lte: "at most",
  };
  return Object.entries(wanted)
    .map(([test, than]) =>
      test === "$in" && Array.isArray(than)
        ? `${name} is ${new Intl.ListFormat("en", { type: "disjunction" }).format(than.map(said))}`
        : test === "$exists"
          ? `${name} is ${than ? "filled in" : "empty"}`
          : `${name} is ${tests[test] ?? test} ${said(than)}`,
    )
    .join(" and ");
}

// What a plugin reacts to, and how often it runs by itself, is approved like a permission. It's worked
// out from the plugin's `events` and `schedules`, so a plugin can't do either without it showing.
const eventAsk = (event: string) => `event:${event}`;
const scheduleAsk = (s: PluginSchedule) => `schedule:${s.every}`;

/** What a plugin tells other plugins: when, and what's in it, in words for the owner. */
export interface SentEvent {
  when: string;
  data: Record<string, string>;
}
// The words are part of what's approved, so a plugin that starts to share more has to ask again.
const sendAsk = (name: string, { when, data }: SentEvent) =>
  `send:${name}:${JSON.stringify([when, ...Object.values(data)])}`;

/** What Google calls some kinds of access, in plain words. Any other is shown as Google writes it. */
const googleAccess: Record<string, string> = {
  "webmasters.readonly": "see your Search Console data",
  "analytics.readonly": "see your Google Analytics data",
};

// What a plugin can read is part of what's approved, so one that could start to send more asks again.
const serviceAsk = (
  name: string,
  host = "",
  why: string,
  reads: readonly string[],
  scopes: readonly string[] = [],
) => `service:${name}:${JSON.stringify([host, why, ...reads, ...scopes.map((s) => `scope:${s}`)])}`;

/** What a permission lets it get hold of: which kind of content, and whether that's also in drafts. */
function toSend(ask: string): string[] {
  if (ask === docAsk || /^(media:read$|readers:read$|people:read:)/.test(ask)) return [ask];
  const p = permissionIn(ask);
  if (!p?.fields || (p.fields.length === 1 && p.fields[0] === published)) return [];
  const live = p.if !== true && p.if.published === true;
  return p.tables.map((t) => `content:${live ? "read" : "readDrafts"}:${t === all ? "*" : t}`);
}

/** Everything a plugin can get hold of, and so could send to a service. */
function canSend(info: {
  permissions: readonly string[];
  events: Record<string, string>;
  types: Record<string, unknown>;
  actions: Record<string, unknown>;
  webhooks: Record<string, unknown>;
  insights: Record<string, { onePer?: readonly string[] | undefined }>;
  groups: Record<string, unknown>;
  people: Record<string, unknown>;
}): string[] {
  return [
    ...new Set(info.permissions.flatMap(toSend).sort()),
    ...(Object.keys(info.actions).length ? ["forms"] : []),
    ...(Object.keys(info.webhooks).length ? ["hooks"] : []),
    ...(Object.keys(info.types).length ? ["stored"] : []),
    ...(Object.values(info.insights).some((e) => e.onePer) ? ["votes"] : []),
    ...(Object.keys(info.groups).length || info.permissions.includes("groups:create")
      ? ["groups"]
      : []),
    ...(Object.keys(info.people).length ? ["people"] : []),
    ...(Object.keys(info.events).some((e) => pluginEvent.test(e)) ? ["told"] : []),
  ];
}

function sentWords(what: string): string {
  if (what === "forms") return "what people type into its forms";
  if (what === "hooks") return "what services send it";
  if (what === "stored") return "everything it has stored";
  if (what === "votes") return "how often visitors chose something, and on which page";
  if (what === "groups") return "the email addresses of who's in its groups";
  if (what === "people") return "the email addresses of the people it keeps";
  if (what === "people:read:members") return "your members' email addresses";
  if (what === "people:read:subscribers") return "your subscribers' email addresses";
  if (what === "people:read:staff") return "the names of who works on your site";
  if (what === "told") return "what other plugins tell it";
  if (what === "media:read") return "your images";
  if (what === docAsk) return "the pages it works on";
  if (what === "readers:read") return "how often your pages are read";
  const [, action, target = "*"] = what.split(":");
  return action === "readDrafts" ? `unpublished drafts of ${things(target)}` : things(target);
}

const peopleWords: Record<string, string> = {
  "people:read:members":
    "See your members: their email addresses, when they joined and who is banned",
  "people:read:staff": "See who works on your site: their names and roles, but not their addresses",
  "people:read:subscribers": "See who gets your emails: their addresses, and since when",
  "people:create:subscribers":
    "Offer people your emails. Each gets one email to confirm it, and isn't on the list until they do",
  "people:email:owner": "Send email to you, the site owner",
  "people:email:staff": "Email who works on your site, without seeing their addresses",
  "people:email:members": `Email your members, without seeing their addresses. Each email says why and has a link to stop them, and at most ${pluginMailPerHour} go out an hour`,
  "people:email:subscribers":
    "Email your subscribers about a page that's live: your site's own email, once for each page",
  "people:ban:members":
    "Ban members, so they can't sign in or comment, and lift a ban. They're told by email",
  "people:remove:members":
    "Delete members' accounts with everything kept about them. That can't be undone. They're told by email",
  "people:remove:subscribers": "Take people off your email list",
};

/** Who an event counts once, and what's kept about them. */
function countedOnce(onePer: string): string {
  if (!onePer) return ", every time it happens. Nothing is kept about who it was";
  const per = onePer.split("+");
  const member = per.includes("member");
  const daily = !per.includes("browser") && per.includes("day");
  const who = daily
    ? `${member ? "Each member counts once. Everyone else" : "Each visitor"} counts once a day if you turn that on under Readers, and every time until then`
    : per.includes("browser")
      ? "Each visitor counts once"
      : "Each member counts once, and nobody else does";
  return `. ${who}${
    member
      ? ". Your site keeps which members did until they delete their account, and the plugin can't see it"
      : ", and nobody can see who it was"
  }`;
}

const list = new Intl.ListFormat("en", { type: "conjunction" });
const including = (data: readonly string[]) => (data.length ? `, with ${list.format(data)}` : "");

/** The types with pages of their own. Those `public` without pages, and the rest is private. */
const openTypes = (types: Record<string, Pick<ContentType, "route">>) =>
  Object.keys(types).filter((t) => types[t]?.route);
const shownTypes = (types: Record<string, Pick<ContentType, "route" | "drafts">>) =>
  Object.keys(types).filter((t) => !types[t]?.route && types[t]?.drafts);

export function asksOf(info: {
  before: Record<string, string>;
  events: Record<string, string>;
  sends: Record<string, SentEvent>;
  schedules: Record<string, PluginSchedule>;
  services: Record<
    string,
    {
      host?: string | undefined;
      why: string;
      key?: { account?: { scopes: string[] } | undefined } | undefined;
      signs?: unknown;
      redirects?: readonly string[] | undefined;
    }
  >;
  permissions: readonly string[];
  types: Record<string, Pick<ContentType, "route" | "drafts" | "fields">>;
  actions: Record<string, unknown>;
  webhooks: Record<string, { from: string }>;
  insights: Record<string, { label: string; onePer?: readonly string[] | undefined }>;
  remembers: Record<string, { what: string; days: number }>;
  emails?: { what: string } | undefined;
  groups: Record<string, { label: string; what: string }>;
  people: Record<string, { label: string; days: number }>;
  parts: readonly string[];
}): string[] {
  return [
    ...(info.parts.length ? [partsAsk] : []),
    ...openTypes(info.types).map((type) => `pages:${type}`),
    ...shownTypes(info.types).map((type) => `shown:${type}`),
    // First, since it reads what's about to be published.
    ...Object.keys(info.before).map((name) => `check:${name}`),
    ...Object.keys(info.events).map(eventAsk),
    ...Object.entries(info.sends).map(([name, sent]) => sendAsk(name, sent)),
    ...Object.entries(info.insights).map(
      ([name, { label, onePer = [] }]) => `insights:${name}:${onePer.join("+")}:${label}`,
    ),
    ...Object.entries(info.remembers).map(
      ([name, { what, days }]) => `remembers:${name}:${days}:${what}`,
    ),
    ...new Set(Object.values(info.schedules).map(scheduleAsk)),
    ...Object.entries(info.services).map(([name, { host, why, key }]) =>
      serviceAsk(name, host, why, canSend(info), key?.account?.scopes),
    ),
    ...Object.entries(info.services).flatMap(([name, { redirects }]) =>
      redirects?.length ? [`redirects:${name}:${JSON.stringify(redirects)}`] : [],
    ),
    ...(info.emails ? [`emails:${info.emails.what}`] : []),
    ...Object.values(info.people).map((k) => `kinds:${k.days}:${k.label}`),
    ...Object.values(info.groups).map((g) => `groups:${g.label}:${g.what}`),
    ...Object.entries(info.types).flatMap(([type, t]) => {
      const { fields = [] } = erasableFields(t) ?? {};
      const names = (some: typeof fields) => some.map((f) => f.name).join(",");
      const least = fields.filter(
        (f) => typeof f.requiredPreservationDays === "number" && f.requiredPreservationDays > 0,
      );
      // The address is kept the longest.
      return fields[0]
        ? [
            `personal:${type}:${fields[0].autoEraseAfterDays}:${names(fields)}:${names(fields.filter((f) => f.requiredPreservationDays === settings.taxRecordPreservationDays))}${least.length ? `:${least.map((f) => `${f.name}=${f.requiredPreservationDays}`).join(",")}` : ""}`,
          ]
        : [];
    }),
    ...new Set(
      Object.values(info.webhooks).map(({ from }) => {
        const s = info.services[from];
        return `hooks:${from}:${JSON.stringify([s?.host ?? "", Boolean(s?.signs)])}`;
      }),
    ),
  ];
}

/** Whether something approved is one of those, and so gives no right to read or change anything. */
export const isAsk = (p: string): boolean =>
  /^(event|schedule|send|check|service|hooks|pages|shown|insights|remembers|redirects|emails|personal|groups|kinds|browser):/.test(
    p,
  );

/** One for all of them: what they can't do is the same, however many there are. */
const partsAsk = "browser:parts";

/** Another plugin's event, such as `shop:order-paid`. The site's own have a dot in their first part. */
const pluginEvent = /^(?!media:)[a-z][a-z0-9-]{0,39}:[a-z][a-z0-9-]{0,39}$/;

const contentEvents = Object.entries(pluginEvents).flatMap(([name, e]) =>
  e.typed ? [name.slice("content.".length)] : [],
);
/** The event the site knows as `content.published:posts`, as a plugin says it: `posts.published`. */
const contentEvent = new RegExp(
  `^((?:plugins\\.[a-z][a-z0-9_]*\\.)?[a-z][a-z0-9_]*|\\*)\\.(${contentEvents.join("|")})$`,
);

/** What's wrong with an event a plugin wants to hear about, or null. */
export function eventProblem(name: string): string | null {
  if (pluginEvent.test(name) || contentEvent.test(name)) return null;
  if (Object.hasOwn(pluginEvents, name) && !name.startsWith("content.")) return null;
  return `there is no event called "${name}". Use ${contentEvents
    .map((e) => `"posts.${e}"`)
    .join(
      ", ",
    )} with any kind of content in place of "posts" or "*" for all of it, "media.added", or one from another plugin, such as "shop:order-paid"`;
}

/** An event as the site calls it. */
export function siteEvent(name: string): string {
  const [, type, what] = contentEvent.exec(name) ?? [];
  return what ? `content.${what}:${type}` : name;
}

/**
 * The plain-language line the owner reads before approving a plugin. `sentBy` finds what another
 * plugin on the site says about an event it sends.
 */
export function describePermission(
  p: string,
  sentBy: (plugin: string, event: string) => SentEvent | undefined = () => undefined,
  known?: Kinds,
): string {
  const content = permissionIn(p);
  if (content) return contentWordsOf(content, known) + notHere(content.tables[0], known);
  if (p === docAsk) return "Read the pages it works on (published)";
  if (p.startsWith("send:")) {
    const [when, ...data] = JSON.parse(p.slice(p.indexOf(":", 5) + 1)) as [string, ...string[]];
    return `Tell your other plugins when ${when}${including(data)}`;
  }
  if (p.startsWith("service:")) {
    const [host, why, ...all] = JSON.parse(p.slice(p.indexOf(":", 8) + 1)) as string[];
    const reads = all.filter((r) => !r.startsWith("scope:"));
    const scopes = all
      .filter((r) => r.startsWith("scope:"))
      .map((r) => {
        const name = r.split("/").at(-1) ?? r;
        return googleAccess[name] ?? `“${name}”`;
      });
    return `Contact ${host || "an address you fill in"}. The plugin says this is to: “${why}”.${
      scopes.length
        ? ` It signs in to Google with a service account you add, and asks Google for this access: ${list.format(scopes)}.`
        : ""
    } ${
      reads.length
        ? `It could send there ${list.format(reads.map(sentWords))}`
        : "It can't read anything on your site to send there"
    }`;
  }
  if (p.startsWith("hooks:")) {
    const [host, signed] = JSON.parse(p.slice(p.indexOf(":", 6) + 1)) as [string, boolean];
    return `Hear from ${host || "the service you fill in"} at an address of its own, such as when a payment goes through. ${
      signed
        ? "The site checks each message is signed with a secret you add"
        : "Anyone could send there, so the plugin has to ask the service whether it's so"
    }`;
  }
  if (p.startsWith("event:") && pluginEvent.test(p.slice(6))) {
    const [plugin = "", event = ""] = p.slice(6).split(":");
    const sent = sentBy(plugin, event);
    return sent
      ? `Hear from the ${plugin} plugin when ${sent.when}${including(Object.values(sent.data))}`
      : `Hear about “${event}” from a plugin called ${plugin}, which isn't on your site or doesn't send it`;
  }
  if (p === partsAsk)
    return "Run its own code in your visitors' browsers, in a locked frame. It sees what people do inside that frame, but not the page around it or anyone's sign-in";
  if (p.startsWith("redirects:")) {
    const hosts = JSON.parse(p.slice(p.indexOf(":", 10) + 1)) as string[];
    return `Send visitors to ${list.format(hosts)} when they press something, such as to pay. They leave your site for that page`;
  }
  if (p.startsWith("personal:")) {
    const [, type = "", days = "", about = "", tax = "", least = ""] = p.split(":");
    const fields = about.split(",").filter(Boolean);
    const forTax = tax.split(",").filter(Boolean);
    const named = fields.length > 1 ? `: ${list.format(fields)}` : " with their email address";
    const kept = forTax.length
      ? ` ${list.format(forTax)} ${forTax.length === 1 ? "stays" : "stay"} as long as the law where you are needs ${forTax.length === 1 ? "it" : "them"} on the record, as you set it on the Privacy page.`
      : "";
    const preserved = least
      .split(",")
      .filter(Boolean)
      .map((one) => one.split("="))
      .map(
        ([name, most]) =>
          ` ${name} stays for ${most} days after the last change, even when they ask.`,
      )
      .join("");
    return `Keep ${things(type)}, each about one person${named}. Those are in that person's data when they download it. When they're erased, or at most ${days} days after it last changes, those details are taken out and the rest stays, such as what was bought and for how much.${kept}${preserved} You can change how long each is kept on the Privacy page. It can see the email address of a member who's signed in and sends one of its forms, to find theirs`;
  }
  if (p.startsWith("kinds:")) {
    const [, days = "", ...label] = p.split(":");
    return `Keep a list of people by email address: “${label.join(":")}”. Each is forgotten when they're erased, or ${days} days after the plugin last had to do with them, and it's in their data when they download it. It can see the email address of a member who's signed in and sends one of its forms`;
  }
  const people = peopleWords[p];
  if (people) return people;
  if (p === "groups:create")
    return "Make groups of members of its own, such as one for each course, and choose who's in them. It can see their email addresses. Pages you keep for a group open only for who's in it";
  if (p.startsWith("groups:")) {
    const [, label = "", ...what] = p.split(":");
    return `Choose who's in the group “${label}”, for ${what.join(":")}. It can see their email addresses. Pages you keep for the group open only for who's in it, and you can take anyone out`;
  }
  if (p.startsWith("emails:"))
    return `Email people at an address they give it, or that a service sends it, for: “${p.slice(7)}”. Each email says it's from your site and why. At most ${pluginMailPerHour} an hour, and ${pluginMailPerAddress} to one address`;
  if (p.startsWith("remembers:")) {
    const [, , days = "", ...what] = p.split(":");
    return `Keep ${what.join(":")} for each visitor who hasn't signed in, for ${days} ${days === "1" ? "day" : "days"} after they last change it. Nobody can tell who it belongs to`;
  }
  if (p.startsWith("insights:")) {
    const [, , onePer = "", ...label] = p.split(":");
    return `Count “${label.join(":")}”${countedOnce(onePer)}`;
  }
  const [area, action, target = "*"] = p.split(":");
  if (area === "pages")
    return `Add ${several(String(action))} to your content, each with a page that anyone can read once it's published`;
  if (area === "shown")
    return `Add ${several(String(action))} to your content, which anyone can read and your theme can show once they're published, without pages of their own`;
  if (area === "check")
    return `Check ${target === "*" ? "everything with its own page" : things(target)} before publishing, and warn you when something's wrong. It can't stop you`;
  if (area === "schedule") return `Run by itself every ${action}`;
  if (area === "event") {
    const event = pluginEvents[action as keyof typeof pluginEvents];
    if (!event) return p;
    return event.typed
      ? `Do something when ${target === "*" ? "any of your pages, posts or other content" : things(target)} ${event.words}${notHere(target, known)}`
      : `Do something ${event.words.charAt(0).toLowerCase()}${event.words.slice(1)}`;
  }
  if (p === "media:read") return "See your images";
  if (p === "media:write") return "Add images";
  if (p === "readers:read")
    return "See what's counted about your pages: views, reads, what other plugins count, how long and how far, where readers came from and their kind of device. Never who they are";
  return p;
}

/** What the site says about its own kinds of content, to put a permission to use. */
export interface Kinds extends AboutFields {
  /** Every kind a plugin can be allowed at once: all but comments and what plugins collected. */
  every: readonly string[];
  fields(type: string): Record<string, { kind: string; to?: string }> | undefined;
  titleOf(type: string): string;
  /** The items of a kind at this address, by id. */
  idsOf(type: string, slug: string): string[];
}

/** The kind that a table means here: `posts.categories` is whatever the categories of posts link to. */
export function kindOf(table: string, kinds: Pick<Kinds, "fields">): string | null {
  const [type, ...steps] = pathSteps(table);
  return steps.reduce<string | null>((at, name) => {
    const field = at === null ? undefined : kinds.fields(at)?.[name];
    // The other way around, such as a category's posts.
    return field?.to ?? (kinds.fields(name) ? name : null);
  }, type);
}

/** What was approved, as a role on this site holds it. */
export function permissionsOf(
  approved: readonly string[],
  kinds: Kinds,
  /** What the owner saved in the plugin's settings. */
  saved: Readonly<Record<string, unknown>> = {},
): Permission[] {
  const whole = { fields: [all], whose: "any", if: true } as const;
  return approved.flatMap((ask): Permission[] => {
    if (ask === "readers:read") return [{ can: ["see"], tables: ["readers"], ...whole }];
    if (ask === "media:read") return [{ can: ["see"], tables: ["images"], ...whole }];
    if (ask === "media:write")
      return [{ can: ["see", "create", "write"], tables: ["images"], ...whole }];
    const held = permissionIn(ask);
    if (!held) return [];
    const p = { ...held, if: asChosen(held.if, saved) } as Permission;
    const [table = ""] = p.tables;
    const named = table === all ? kinds.every : [kindOf(table, kinds)];
    return named.flatMap((type): Permission[] => {
      if (type === null) return [];
      // Nobody can tell it apart without its title, so a new one always has that.
      const creates = (p.can as readonly Can[]).includes("create");
      const fields = creates && p.fields ? [...p.fields, kinds.titleOf(type)] : p.fields;
      const here = {
        ...p,
        tables: [type],
        ...(fields ? { fields } : {}),
        if: hereIf(p.if, type, kinds),
      } as Permission;
      // Looking for an address takes seeing the addresses of what it goes to.
      const looksAt = Object.entries(p.if === true ? {} : p.if).flatMap(([name, wanted]) => {
        const to = isLinked(wanted) ? kinds.fields(type)?.[name]?.to : undefined;
        return to ? [to] : [];
      });
      if (!creates)
        return [
          here,
          ...looksAt.map(
            (to): Permission => ({
              can: ["see"],
              tables: [to],
              fields: ["slug"],
              whose: "any",
              if: { published: true },
            }),
          ),
        ];
      // Making something takes writing what's in it, and what it made is open to it.
      return [
        here,
        { ...here, can: ["write"], whose: "own" } as Permission,
        { can: ["see"], tables: [type], fields: [all], whose: "own", if: true },
      ];
    });
  });
}

/** A condition as it is on this site: an address as the items that have it, and no word about pages where there are none. */
function hereIf(when: If, type: string, kinds: Kinds): If {
  if (when === true) return true;
  const here = Object.entries(when).flatMap(([name, wanted]): [string, Plain | Test][] => {
    if (name === published && kinds.isPrivate(type)) return [];
    const to = isLinked(wanted) ? kinds.fields(type)?.[name]?.to : undefined;
    return [
      [
        name,
        isLinked(wanted)
          ? { $in: to && wanted.slug ? kinds.idsOf(to, String(wanted.slug)) : [] }
          : wanted,
      ],
    ];
  });
  return here.length ? Object.fromEntries(here) : true;
}

/**
 * Whether what the owner approved already allows this, so an update that needs no more doesn't ask. A
 * sensitive field is only allowed by its name.
 */
export function isAllowed(ask: string, approved: readonly string[], kinds: Kinds): boolean {
  if (approved.includes(ask)) return true;
  if (ask === docAsk) return approved.some((other) => opensAll(permissionIn(other)));
  if (ask.startsWith("service:")) {
    const [host, why, ...reads] = partsOfService(ask);
    return approved.some((other) => {
      if (!other.startsWith(`${ask.slice(0, ask.indexOf(":", 8))}:`)) return false;
      const [itsHost, itsWhy, ...all] = partsOfService(other);
      return (
        itsHost === host &&
        itsWhy === why &&
        reads.every(
          (r) =>
            all.includes(r) ||
            (all.includes("content:read:*") && (r === docAsk || r.startsWith("content:read:"))),
        )
      );
    });
  }
  const p = permissionIn(ask);
  if (!p) return false;
  const [table = ""] = p.tables;
  const type = kindOf(table, kinds);
  return approved.some((other) => {
    const held = permissionIn(other);
    if (!held) return false;
    const [on = ""] = held.tables;
    const same =
      on === all ? type !== null && kinds.every.includes(type) : kindOf(on, kinds) === type;
    const apart = p.fields?.filter((f) => type && kinds.isSensitive(type, f)) ?? [];
    return (
      same &&
      type !== null &&
      apart.every((f) => held.fields?.includes(f)) &&
      within({ ...p, tables: [type] }, { ...held, tables: [type] })
    );
  });
}
const partsOfService = (ask: string) => JSON.parse(ask.slice(ask.indexOf(":", 8) + 1)) as string[];
const opensAll = (p: Permission | null) =>
  Boolean(p?.tables.includes(all) && p.fields?.includes(all)) &&
  (p?.if === true || Object.keys(p?.if ?? {}).join() === published);
