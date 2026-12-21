import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { BrokerHost } from "./members.ts";

/**
 * Every total in one place (D-239): views and reads, and the events plugins record. An event is one
 * row for each day and item with how often it happened, and one more for each choice and detail, so
 * nothing says which happened together. What pages show and lists go by is worked out now and then
 * (`rank`), and kept beside it.
 *
 * An event that counts once for each person also leaves a mark: which item, what was chosen, and who as
 * the event says. For a browser that's a scrambled number, different for every item and event, so
 * nobody can tell that two are the same person's. There's no time beside a mark. Events belong to the
 * plugin that declares them. It only ever sees how many there are, and what the visitor it's answering
 * right now recorded.
 */

/** How many, or for an event with choices, how many chose each. */
export type Total = number | Record<string, number>;

export interface Totals {
  views: number;
  visits: number;
  reads: number;
  likes: number;
  /** `reactions:hearts` → how many. */
  events: Record<string, Total>;
}

/**
 * Who an event counts once: each browser, each member, or whoever has the same address and browser on
 * one day. A list means the first that applies.
 */
export const eventPeople = ["browser", "member", "day"] as const;
export type EventPerson = (typeof eventPeople)[number];

/** What a plugin says about one of its events. */
export interface CountedEvent {
  label: string;
  /** Without any, it's a number. */
  choices?: readonly string[] | undefined;
  /** Whether each says that someone likes the item, or which choices do. */
  likes?: boolean | readonly string[] | undefined;
  /** Each detail, and the values it can have. */
  details?: Readonly<Record<string, readonly (string | number)[]>> | undefined;
  /** Without any, every one counts and nothing is kept about who. */
  onePer?: readonly EventPerson[] | undefined;
}

/** What a plugin that's on counts, by its own names. */
export interface Counted {
  plugin: string;
  events: Readonly<Record<string, CountedEvent>>;
}

/** One event of a plugin, such as a heart in Reactions. */
export interface EventName {
  plugin: string;
  name: string;
}

/** What was recorded, and about which item. An empty id is the whole site. */
export interface Happened {
  documentId: string;
  choice: string;
  value: number;
  details: Record<string, string>;
}

/** An item everyone can open, and what was recorded on it. The whole site has no id. */
export interface EventPage {
  id: string;
  title: string;
  url: string | null;
  total: number;
  /** How many chose each answer. */
  by: Record<string, number>;
}

/** The secret in a visitor's own browser. It's never stored here, only what's made from it. */
export type VoterKey = string;
/** Whoever an event is about, as far as the site can tell. */
export interface EventWho {
  browser?: VoterKey | undefined;
  member?: string | undefined;
  /** Their internet address and browser. It's never stored, and what's made from it goes the next day. */
  day?: string | undefined;
}

/** On one item. A number beyond this is more likely a mistake. */
export const mostBrought = 100_000;

/** Brought over from another site. Before 0.26.0 some had no day either, and theirs is empty. */
const broughtDay = "old";

interface InsightsHost extends BrokerHost {
  /** Today, where the site is. */
  today(): string;
  changed(tags: string[]): void;
  titleOf(documentId: string): string;
  pathOf(documentId: string): string | null;
}

export const noTotals = (): Totals => ({ views: 0, visits: 0, reads: 0, likes: 0, events: {} });
export const sumOf = (by: Record<string, number>): number =>
  Object.values(by).reduce((sum, n) => sum + n, 0);
const numberOf = (total: Total): number => (typeof total === "number" ? total : sumOf(total));

/** What the site counts itself. */
export const siteNumbers = ["views", "visits", "reads", "likes"] as const;
const eventName = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/;

/** The numbers a list can be in order of, such as `reads` or `reactions:hearts`. */
export function orders(t: Totals): Map<string, number> {
  return new Map<string, number>([
    ...siteNumbers.map((name) => [name, t[name]] as const),
    ...Object.entries(t.events).map(([name, total]) => [name, numberOf(total)] as const),
  ]);
}

/** The same in SQL, for the document `d`. */
export function orderSql(by: string): string {
  const event = eventName.test(by);
  if (!event && !(siteNumbers as readonly string[]).includes(by))
    throw new ContentFlurryError("CF-QRY003", { most: by });
  const path = event ? `'$.events."${by}"'` : `'$.${by}'`;
  return `COALESCE((SELECT CASE json_type(shown, ${path})
    WHEN 'object' THEN (SELECT SUM(value) FROM json_each(shown, ${path}))
    ELSE json_extract(shown, ${path}) END FROM popularity WHERE document_id = d.id), 0)`;
}

export class Insights {
  private readonly host: InsightsHost;
  /** What's counted now. The plugin host knows. */
  counted: () => Counted[] = () => [];
  private before: string | undefined;
  /** Never stored, so after its day, or a restart, nobody can make the same mark again. */
  private salt: { day: string; secret: string } | undefined;

  constructor(host: InsightsHost) {
    this.host = host;
  }

  private get db() {
    return this.host.db;
  }

  /** Exactly what's counted about these, or about every item there's something about. */
  now(ids: readonly string[] | null, only?: string): Map<string, Totals> {
    const found = new Map<string, Totals>();
    const of = (id: string) => {
      const t = found.get(id) ?? noTotals();
      found.set(id, t);
      return t;
    };
    const { sql, args } = among(ids);
    for (const { id, ...seen } of this.db.ask<{
      id: string;
      views: number;
      visits: number;
      reads: number;
    }>(`SELECT document_id AS id, views, visits, reads FROM popularity WHERE 1 ${sql}`, ...args))
      Object.assign(of(id), seen);
    for (const { key, event, choice, n, is } of this.sums("document_id", { ids, only })) {
      const t = of(key);
      const said = is.choices ? choice !== "" : true;
      if (is.choices) {
        const by = (t.events[event] as Record<string, number> | undefined) ?? {};
        if (said) by[choice] = n;
        t.events[event] = by;
      } else t.events[event] = n;
      if (said && (is.likes === true || (Array.isArray(is.likes) && is.likes.includes(choice))))
        t.likes += n;
    }
    return found;
  }

  /**
   * How often each event of the plugins that are on happened, by item or day, or in all. One with
   * choices has a row for each choice, and any other just the one.
   */
  sums(
    by: "document_id" | "day" | "'all'",
    {
      ids = null,
      only,
      days,
    }: { ids?: readonly string[] | null; only?: string | undefined; days?: DayRange } = {},
  ): { key: string; event: string; choice: string; n: number; is: CountedEvent }[] {
    const { sql, args } = among(ids);
    const during = days ? "AND day BETWEEN ? AND ?" : "";
    return this.counted()
      .filter(({ plugin }) => !only || plugin === only)
      .flatMap(({ plugin, events }) =>
        this.db
          .ask<{ key: string; name: string; part: string; choice: string; n: number }>(
            `SELECT ${by} AS key, name, part, choice, SUM(value) AS n FROM events
             WHERE plugin = ? AND part IN ('', 'choice') ${sql} ${during}
             GROUP BY 1, 2, 3, 4 HAVING n <> 0 ORDER BY 4`,
            `plugin:${plugin}`,
            ...args,
            ...(days ? [days.from, days.to] : []),
          )
          .flatMap(({ key, name, part, choice, n }) => {
            const is = Object.hasOwn(events, name) ? events[name] : undefined;
            if (!is || (part === "choice") !== Boolean(is.choices)) return [];
            return [{ key, event: `${plugin}:${name}`, choice, n, is }];
          }),
      );
  }

  /** One event in groups: by `day`, by item, or by what was said in one of its parts. */
  group(
    { plugin, name }: EventName,
    by: string,
    { ids = null, days }: { ids?: readonly string[] | null; days?: DayRange } = {},
  ): { key: string; n: number }[] {
    const { sql, args } = among(ids);
    const said = by !== "day" && by !== "page";
    const key = said ? "choice" : by === "day" ? "day" : "document_id";
    // What was brought over has no day, and what's about the whole site has no page.
    const some = said ? "" : by === "day" ? "AND day GLOB '[0-9]*'" : "AND document_id <> ''";
    return this.db.ask<{ key: string; n: number }>(
      `SELECT ${key} AS key, SUM(value) AS n FROM events
       WHERE plugin = ? AND name = ? AND part = ? ${sql} ${some} ${days ? "AND day BETWEEN ? AND ?" : ""}
       GROUP BY 1 HAVING n <> 0 ORDER BY ${by === "day" ? "1" : "n DESC, 1"}`,
      `plugin:${plugin}`,
      name,
      said ? by : "",
      ...args,
      ...(days ? [days.from, days.to] : []),
    );
  }

  /** What pages show about these, as of the last `rank`. */
  shown(ids: readonly string[] | null): Map<string, Totals> {
    const rows = ids
      ? ids.flatMap((documentId) => this.db.popularity.find({ documentId }).first() ?? [])
      : this.db.popularity.all();
    return new Map(rows.map((row) => [row.documentId, { ...noTotals(), ...row.shown }]));
  }

  /**
   * Work out what pages show and the order of lists. Now and then instead of after each one: a page is
   * the same for everyone until then, and drawn again only if something changed.
   */
  rank(): void {
    this.saltOf(this.host.today());
    const now = this.now(null);
    // What's about the whole site isn't in any list.
    now.delete("");
    const rows = new Map(this.db.popularity.all().map((row) => [row.documentId, row]));
    const changed = new Set<string>();
    // A plugin was turned on or off, so there's more or less to show than there was.
    const counted = JSON.stringify(this.counted());
    if (counted !== (this.before ?? counted)) changed.add("insights:counted");
    this.before = counted;
    this.host.tx(() => {
      for (const documentId of new Set([...rows.keys(), ...now.keys()])) {
        const row = rows.get(documentId);
        const before = { ...noTotals(), ...row?.shown };
        const shown = now.get(documentId) ?? noTotals();
        if (isDeepStrictEqual(before, shown)) continue;
        changed.add(`insights:${documentId}`);
        const [was, is] = [orders(before), orders(shown)];
        for (const by of new Set([...was.keys(), ...is.keys()]))
          if ((was.get(by) ?? 0) !== (is.get(by) ?? 0)) changed.add(`insights:by:${by}`);
        if (row) this.db.popularity.find({ documentId }).set({ shown });
        else this.db.popularity.add({ documentId, shown });
      }
    });
    if (changed.size) this.host.changed([...changed]);
  }

  /**
   * Count one of a plugin's events, on an item that's live or for the whole site. With `whose`, it
   * counts once for them, and takes the place of what they recorded before. Whether it was counted.
   */
  record(p: Principal, name: string, happened: Happened, whose?: EventWho): boolean {
    const here = { plugin: pluginOf(p), name, documentId: happened.documentId };
    if (!this.isLive(here.documentId)) return false;
    const { choice, value, details } = happened;
    // Not in the activity log: that's for what people who run the site do.
    this.host.tx(() => {
      if (whose) {
        const mark = this.markOf(whose, here);
        const before = this.db.eventMarks.find({ ...here, mark }).first();
        if (before && isDeepStrictEqual(sayingOf(before), { choice, value, details })) return;
        if (before) this.add(here, sayingOf(before), -1);
        this.db.eventMarks.put({ ...here, mark, choice, value, details });
      }
      this.add(here, happened, 1);
    });
    return true;
  }

  /** Take back what they recorded. Whether the item is live, so it could be done. */
  undo(p: Principal, name: string, documentId: string, whose: EventWho): boolean {
    const here = { plugin: pluginOf(p), name, documentId };
    if (!this.isLive(documentId)) return false;
    const mine = this.db.eventMarks.find({ ...here, mark: this.markOf(whose, here) });
    this.host.tx(() => {
      const before = mine.first();
      if (!before) return;
      this.add(here, sayingOf(before), -1);
      mine.remove();
    });
    return true;
  }

  /** What they recorded, or null. The choice is empty when there was none. */
  recorded(p: Principal, name: string, documentId: string, whose: EventWho): string | null {
    const here = { plugin: pluginOf(p), name, documentId };
    const row = this.db.eventMarks.find({ ...here, mark: this.markOf(whose, here) }).first();
    return row?.choice ?? null;
  }

  /** Whether events may count once a day without a cookie: only once the owner said so. */
  countsDays(): boolean {
    return this.db.dayMarks.get() !== null;
  }

  turnDays(p: Principal, on: boolean): void {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "change what the site counts",
      person: true,
    });
    if (on === this.countsDays()) return;
    this.host.change(() => {
      if (on) this.db.dayMarks.save({ since: this.host.now() });
      else {
        this.db.dayMarks.remove();
        this.forgetDays();
      }
      this.host.audit(
        p,
        "insights.settings",
        "days",
        on ? "Started counting people once a day" : "Stopped counting people once a day",
      );
    });
  }

  private forgetDays(): void {
    this.db.eventMarks.find({ mark: { $gte: "day:", $lt: "day;" } }).remove();
    this.salt = undefined;
  }

  /** The secret of one day. The first time it's needed on another day, what the last one made goes. */
  private saltOf(day: string): string {
    if (this.salt?.day !== day) {
      this.forgetDays();
      this.salt = { day, secret: randomBytes(32).toString("base64url") };
    }
    return this.salt?.secret ?? "";
  }

  /** A member's is their id, so it goes with them. Any other can't be traced to someone, or to another. */
  private markOf(
    { member, browser, day }: EventWho,
    { plugin, name, documentId }: { plugin: string; name: string; documentId: string },
  ): string {
    if (member) return member;
    const made = (of: string) =>
      createHash("sha256")
        .update([of, plugin, name, documentId].join("\n"))
        .digest("base64url")
        .slice(0, 22);
    return browser ? made(browser) : `day:${made(`${this.saltOf(this.host.today())}\n${day}`)}`;
  }

  private isLive(id: string): boolean {
    const live = { $in: ["published" as const, "published_with_changes" as const] };
    return !id || this.db.documents.find({ id, status: live, deletedAt: { $exists: false } }).any();
  }

  /** Add to today's totals, or take from them. No total ever goes below 0. */
  private add(
    here: { plugin: string; name: string; documentId: string },
    { choice, value, details }: Omit<Happened, "documentId">,
    times: 1 | -1,
  ): void {
    const parts = [
      { part: "", choice: "" },
      ...(choice ? [{ part: "choice", choice }] : []),
      ...Object.entries(details).map(([name, said]) => ({ part: `details.${name}`, choice: said })),
    ];
    const day = this.host.today();
    for (const part of parts) {
      const row = { ...here, ...part };
      const total = this.db.events
        .find(row)
        .all()
        .reduce((sum, it) => sum + it.value, 0);
      const change = Math.max(value * times, -total);
      const now = this.db.events.find({ ...row, day }).first()?.value ?? 0;
      if (change) this.db.events.put({ ...row, day, value: now + change });
    }
  }

  /**
   * Bring over how often something happened on another site. It has no day, and nobody it's from. Doing
   * it again with a higher number adds only the difference.
   */
  bring(p: Principal, { plugin, name }: EventName, documentId: string, count: number): void {
    this.host.allow(p, { can: "write", table: "plugins", to: "bring over what visitors did" });
    const row = {
      plugin: `plugin:${plugin}`,
      name,
      documentId,
      day: broughtDay,
      part: "",
      choice: "",
    };
    const before = this.db.events.find(row).first()?.value ?? 0;
    const value = Math.max(before, Math.min(count, mostBrought));
    this.host.tx(() => this.db.events.put({ ...row, value }));
  }

  /** Start one of a plugin's events again at nothing, everywhere. */
  clear(p: Principal, { plugin, name }: EventName): void {
    this.host.allow(p, {
      can: "write",
      table: "plugins",
      to: "clear what visitors did",
      person: true,
    });
    const here = { plugin: `plugin:${plugin}`, name };
    this.host.change(() => {
      this.db.events.find(here).remove();
      this.db.eventMarks.find(here).remove();
      this.host.audit(
        p,
        "insights.clear",
        here.plugin,
        `Cleared how often “${name}” happened in the ${plugin} plugin`,
      );
    });
  }

  /** The live pages with the most of one event, the first one the most, for who looks after plugins. */
  forOwner(p: Principal, { plugin, name }: EventName, limit = 10): EventPage[] {
    this.host.allow(p, { can: "write", table: "plugins", to: "see what visitors did" });
    const rows = this.db.ask<{ id: string; choice: string; part: string; n: number }>(
      `SELECT e.document_id AS id, e.part, e.choice, SUM(e.value) AS n FROM events e
       LEFT JOIN documents d ON d.id = e.document_id AND d.deleted_at IS NULL AND d.audience = 'everyone'
         AND d.status IN ('published', 'published_with_changes')
       WHERE e.plugin = ? AND e.name = ? AND e.part IN ('', 'choice') AND (d.id IS NOT NULL OR e.document_id = '')
       GROUP BY 1, 2, 3 HAVING n > 0`,
      `plugin:${plugin}`,
      name,
    );
    const pages = new Map<string, { total: number; by: Record<string, number> }>();
    for (const { id, part, choice, n } of rows) {
      const page = pages.get(id) ?? { total: 0, by: {} };
      if (part) page.by[choice] = n;
      else page.total = n;
      pages.set(id, page);
    }
    return [...pages]
      .sort(([, a], [, b]) => b.total - a.total)
      .slice(0, limit)
      .map(([id, page]) => ({
        id,
        ...page,
        title: id ? this.host.titleOf(id) : "",
        url: id ? this.host.pathOf(id) : null,
      }));
  }

  /** What a member recorded, for their copy of their data. */
  ofMember(id: string): { plugin: string; event: string; page: string; choice: string }[] {
    return this.db.eventMarks
      .find({ mark: id })
      .all()
      .map(({ plugin, name, documentId, choice }) => ({
        plugin: plugin.replace("plugin:", ""),
        event: name,
        page: documentId ? this.host.titleOf(documentId) : "",
        choice,
      }));
  }

  /** Someone's account goes. How often it happened stays, since that says nothing about anyone. */
  forgetMember(id: string): void {
    this.db.eventMarks.find({ mark: id }).remove();
  }
}

export interface DayRange {
  from: string;
  to: string;
}

const among = (ids: readonly string[] | null) =>
  ids === null
    ? { sql: "", args: [] }
    : { sql: "AND document_id IN (SELECT value FROM json_each(?))", args: [JSON.stringify(ids)] };

const sayingOf = ({ choice, value, details }: Omit<Happened, "documentId">) => ({
  choice,
  value,
  details,
});

function pluginOf(p: Principal): string {
  if (p.kind !== "plugin") throw new Error("Only a plugin has events of its own.");
  return p.id;
}
