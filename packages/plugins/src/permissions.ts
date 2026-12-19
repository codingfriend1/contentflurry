import {
  kindNameProblem,
  type Permission,
  type PluginSchedule,
  pluginEvents,
  pluginMailPerAddress,
  pluginMailPerHour,
  published,
} from "@contentflurry/core";

// The permissions a plugin may ask for in this release. Outside services
// aren't among them: they're worked out from the plugin's `services` (D-117).
const supported =
  /^(content:(read|readDrafts|write|publish|delete):([a-z][a-z0-9_]*|\*)|content:(read|readDrafts|write):[a-z][a-z0-9_]*\.[a-z]\w*|media:(read|write)|groups:create|readers:read|people:(read:(members|staff|subscribers)|email:(owner|staff|members|subscribers)|create:subscribers|ban:members|remove:(members|subscribers)))$/;

export function isSupportedPermission(p: string): boolean {
  const [area, , named = "*"] = p.split(":");
  const target = named.split(".")[0] ?? "";
  // Otherwise `content:read:all` would be everything.
  if (p === "content:read:comments") return true;
  return supported.test(p) && (area !== "content" || target === "*" || !kindNameProblem(target));
}

/** A type by name: the ones every site has are plural, and a plugin can call its own either way. */
const several = (type: string) => {
  const words = type.replaceAll("_", " ");
  return words.endsWith("s") ? words : `${words}s`;
};
/** What a permission is about: a kind of content, or one field of it, such as `patients.phone`. */
const things = (target: string): string => {
  const [type = "", field] = target.split(".");
  if (field) return `“${field.replaceAll("_", " ")}” of ${things(type)}`;
  return type === "*" ? "all your content" : `your ${several(type)}`;
};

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

/** Everything a plugin can get hold of, and so could send to a service. */
function canSend(info: {
  permissions: readonly string[];
  events: Record<string, string>;
  types: Record<string, unknown>;
  actions: Record<string, unknown>;
  webhooks: Record<string, unknown>;
  votes: Record<string, unknown>;
  polls: Record<string, unknown>;
  groups: Record<string, unknown>;
  people: Record<string, unknown>;
}): string[] {
  return [
    ...info.permissions
      .filter((p) => /^(content:(read|readDrafts):|media:read$|readers:read$|people:read:)/.test(p))
      .sort(),
    ...(Object.keys(info.actions).length ? ["forms"] : []),
    ...(Object.keys(info.webhooks).length ? ["hooks"] : []),
    ...(Object.keys(info.types).length ? ["stored"] : []),
    ...(Object.keys({ ...info.votes, ...info.polls }).length ? ["votes"] : []),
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
  if (what === "readers:read") return "how often your pages are read";
  const [, action, target = "*"] = what.split(":");
  return action === "readDrafts" && !target.includes(".")
    ? `unpublished drafts of ${things(target)}`
    : things(target);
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

const list = new Intl.ListFormat("en", { type: "conjunction" });
const including = (data: readonly string[]) => (data.length ? `, with ${list.format(data)}` : "");

/** The types with pages of their own. Those `shown` without pages, and the rest is private. */
const openTypes = (types: Record<string, { route?: string | undefined }>) =>
  Object.keys(types).filter((t) => types[t]?.route);
const shownTypes = (
  types: Record<string, { route?: string | undefined; shown?: boolean | undefined }>,
) => Object.keys(types).filter((t) => !types[t]?.route && types[t]?.shown);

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
  types: Record<
    string,
    {
      route?: string | undefined;
      shown?: boolean | undefined;
      personal?:
        | {
            email: string;
            days: number;
            fields?: string[] | undefined;
            forTax?: string[] | undefined;
          }
        | undefined;
    }
  >;
  actions: Record<string, unknown>;
  webhooks: Record<string, { from: string }>;
  insights: Record<string, { label: string }>;
  votes: Record<string, { label: string }>;
  polls: Record<string, { label: string }>;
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
    ...(["insights", "votes", "polls"] as const).flatMap((kind) =>
      Object.entries(info[kind]).map(([name, { label }]) => `${kind}:${name}:${label}`),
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
    ...Object.entries(info.types).flatMap(([type, t]) =>
      t.personal
        ? [
            `personal:${type}:${t.personal.days}:${[t.personal.email, ...(t.personal.fields ?? [])].join(",")}:${(t.personal.forTax ?? []).join(",")}`,
          ]
        : [],
    ),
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
  /^(event|schedule|send|check|service|hooks|pages|shown|insights|votes|polls|remembers|redirects|emails|personal|groups|kinds|browser):/.test(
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
const contentEvent = new RegExp(`^([a-z][a-z0-9_]*|\\*)\\.(${contentEvents.join("|")})$`);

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
): string {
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
    const [, type = "", days = "", about = "", tax = ""] = p.split(":");
    const fields = about.split(",").filter(Boolean);
    const forTax = tax.split(",").filter(Boolean);
    const named = fields.length > 1 ? `: ${list.format(fields)}` : " with their email address";
    const kept = forTax.length
      ? ` ${list.format(forTax)} ${forTax.length === 1 ? "stays" : "stay"} as long as the law where you are needs ${forTax.length === 1 ? "it" : "them"} on the record, as you set it on the Privacy page.`
      : "";
    return `Keep ${things(type)}, each about one person${named}. Those are in that person's data when they download it. When they're erased, or ${days} days after it last changes, those details are taken out and the rest stays, such as what was bought and for how much.${kept} It can see the email address of a member who's signed in and sends one of its forms, to find theirs`;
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
  if (p.startsWith("insights:"))
    return `Keep count of “${p.split(":").slice(2).join(":")}” for each of your pages`;
  if (p.startsWith("votes:") || p.startsWith("polls:")) {
    const [kind, , ...label] = p.split(":");
    return `Count ${kind === "polls" ? "answers to " : ""}“${label.join(":")}”. Each visitor counts once, and nobody can see who it was`;
  }
  const [area, action, target = "*"] = p.split(":");
  if (area === "content") {
    switch (action) {
      case "read":
        return `Read ${things(target)} (published)`;
      case "readDrafts":
        return `Read ${target.includes(".") ? `${things(target)}, also in unpublished drafts` : `unpublished drafts of ${things(target)}`}`;
      case "write":
        return target.includes(".")
          ? `See and change ${things(target)}, as a draft`
          : `Create and change drafts of ${things(target)}`;
      case "publish":
        return `Publish and unpublish ${things(target)}`;
      case "delete":
        return `Move ${things(target)} to the trash`;
    }
  }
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
      ? `Do something when ${target === "*" ? "any of your pages, posts or other content" : things(target)} ${event.words}`
      : `Do something ${event.words.charAt(0).toLowerCase()}${event.words.slice(1)}`;
  }
  if (p === "media:read") return "See your images";
  if (p === "media:write") return "Add images";
  if (p === "readers:read")
    return "See what's counted about your pages: views, reads, what other plugins count, how long and how far, where readers came from and their kind of device. Never who they are";
  return p;
}

/**
 * What was approved, as a role says it. `*` is every kind of content in `types`, and nothing else on
 * the site.
 */
export function permissionsOf(approved: readonly string[], types: readonly string[]): Permission[] {
  const every = { whose: "any", if: true } as const;
  return approved.map((permission): Permission => {
    const [area, action = "", target = ""] = permission.split(":");
    if (area === "readers") return { can: ["see"], tables: ["readers"], fields: ["all"], ...every };
    const fields = ["all"];
    if (area === "media")
      return {
        can: action === "write" ? ["see", "create", "write"] : ["see"],
        tables: ["images"],
        fields,
        ...every,
      };
    const [type = "", field] = target.split(".");
    const tables = type === "*" ? types : [type];
    // One field by its name, which a sensitive one needs (D-228).
    if (field)
      return {
        can: action === "write" ? ["write"] : ["see"],
        tables,
        fields: [field],
        whose: "any",
        if: action === "read" ? { published: true } : true,
      };
    switch (action) {
      case "read":
        return { can: ["see"], tables, fields, whose: "any", if: { published: true } };
      case "write":
        return { can: ["create", "write"], tables, fields, ...every };
      case "publish":
        return { can: ["write"], tables, fields: [published], ...every };
      case "delete":
        return { can: ["delete"], tables, ...every };
      default:
        return { can: ["see"], tables, fields, ...every };
    }
  });
}
