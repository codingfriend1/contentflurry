import { type InsightsApi, insightsFor } from "@contentflurry/schema/insights";
import type { Principal } from "../access/principal.ts";
import type { Data } from "../data/broker/types.ts";
import type { Broker } from "../data/broker.ts";
import {
  type Counted,
  type CountedEvent,
  type EventName,
  noTotals,
  orders,
  siteNumbers,
  type Total,
  type Totals,
} from "../data/insights.ts";
import { type ViewsBy, type ViewsSort, viewGroups } from "../data/views.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { type Ask, isRecord } from "./ask.ts";
import { ContentService } from "./content.ts";

export interface InsightsServiceOptions {
  /** Told what was looked at, as cache tags, so a page that shows it is drawn again when it changes. */
  onRead?: (tag: string) => void;
  /**
   * For a page that's kept: what others count is as of the last ten minutes, and a plugin's own is
   * as of now, so its widget is right after someone presses something in it.
   */
  page?: boolean;
  /** Everything there is, whoever it's for, as in a theme. Otherwise that's for who may see readers. */
  all?: boolean;
}

const wrong = (reason: string): never => {
  throw new ContentFlurryError("CF-READ001", { reason });
};

/** What `insights.get(…)` does in a theme, a plugin and the admin (D-224). */
export class InsightsService {
  private readonly broker: Broker;
  private readonly p: Principal;
  private readonly options: InsightsServiceOptions;
  /** The plugin that asks, whose own go by their names alone. */
  private readonly me: string | undefined;
  private readonly all: boolean;

  constructor(broker: Broker, p: Principal, options: InsightsServiceOptions = {}) {
    this.broker = broker;
    this.p = p;
    this.options = options;
    this.me = p.kind === "plugin" ? p.name : undefined;
    this.all = options.all || broker.views.mayRead(p);
  }

  /** For code that isn't in a sandbox: `new InsightsService(broker, me).client().get(id)`. */
  client(): InsightsApi {
    return insightsFor((verb, ask) => this.call(verb, ask));
  }

  /** One call, as it comes out of a sandbox. Nothing in `ask` is known to be what it should be. */
  call(verb: string, ask: Ask): unknown {
    switch (verb) {
      case "get":
        return this.get(ask);
      case "find":
        if (ask.event !== undefined) return this.event(ask);
        if (ask.by === "event") return this.each(ask);
        return ask.by === undefined ? this.most(ask) : this.groups(ask);
      case "record":
      case "undo":
      case "recorded":
        return wrong(`insights.${verb} is for a plugin's own code`);
      default:
        return wrong(`there's no insights.${verb}`);
    }
  }

  /** What's counted about each of these, by id. */
  of(ids: readonly string[]): Map<string, Data> {
    const totals = this.totals(ids);
    if (this.all) for (const id of ids) this.options.onRead?.(`insights:${id}`);
    return new Map(ids.map((id) => [id, this.shape(totals.get(id))]));
  }

  /** What there is about an item that whoever asks can't open: every number is 0. */
  nothing(): Data {
    return this.shape();
  }

  /** What `sort: { "insights.reads": -1 }` goes by, with the plugin's name for its own. */
  order(asked: string): string {
    if ((siteNumbers as readonly string[]).includes(asked)) {
      if (!this.all) this.refuseOthers(asked);
      return asked;
    }
    const { plugin, name } = this.eventNamed(asked);
    return `${plugin}:${name}`;
  }

  /** The event a plugin calls that: its own by its name, and another's with that plugin's name in front. */
  private eventNamed(asked: string): EventName {
    if (asked.includes(":")) {
      const [plugin = "", name = ""] = asked.split(":");
      if (!this.all && plugin !== this.me) this.refuseOthers(asked);
      return { plugin, name };
    }
    const own = this.counted().find(({ plugin }) => plugin === this.me)?.events ?? {};
    if (!this.me)
      wrong(`\`${asked}\` needs the name of a plugin in front, such as \`reactions:hearts\``);
    if (!Object.hasOwn(own, asked)) wrong(`\`${asked}\` isn't in the plugin's \`insights\``);
    return { plugin: this.me ?? "", name: asked };
  }

  private refuseOthers(asked: string): never {
    return wrong(
      `\`${asked}\` isn't the plugin's own, so the plugin needs { can: ["see"], tables: ["readers"] } in its \`permissions\``,
    );
  }

  private counted(): Counted[] {
    return this.broker.insights.counted();
  }

  /** Every event whoever asks may read about, by the name they know it by. */
  private events(): { full: string; called: string; is: CountedEvent }[] {
    return this.counted()
      .filter(({ plugin }) => this.all || plugin === this.me)
      .flatMap(({ plugin, events }) =>
        Object.entries(events).map(([name, is]) => ({
          full: `${plugin}:${name}`,
          called: plugin === this.me ? name : `${plugin}:${name}`,
          is,
        })),
      );
  }

  private totals(ids: readonly string[] | null): Map<string, Totals> {
    const { insights } = this.broker;
    if (!this.options.page) return insights.now(ids, this.all ? undefined : this.me);
    const own = this.me ? insights.now(ids, this.me) : new Map<string, Totals>();
    if (!this.all) return own;
    const shown = insights.shown(ids);
    const mine = Object.keys(this.counted().find((c) => c.plugin === this.me)?.events ?? {});
    for (const id of new Set([...own.keys(), ...shown.keys()])) {
      const then = shown.get(id) ?? noTotals();
      const events = { ...then.events };
      // What was taken back since isn't there any more.
      for (const name of mine) delete events[`${this.me}:${name}`];
      shown.set(id, { ...then, events: { ...events, ...own.get(id)?.events } });
    }
    return shown;
  }

  /** Only what's counted now, 0 where there's nothing yet, by the names whoever asks knows. */
  private shape(t: Totals = noTotals()): Data {
    const out: Data = this.all
      ? Object.fromEntries(siteNumbers.map((name) => [name, t[name]]))
      : {};
    if (this.all) this.options.onRead?.("insights:counted");
    for (const { full, called, is } of this.events()) out[called] = t.events[full] ?? nothing(is);
    return out;
  }

  /** The items a question is about, or null for everything. */
  private which(ask: Ask): string[] | null {
    if (ask.id !== undefined) return [String(ask.id)];
    if (ask.query === undefined) return null;
    if (!isRecord(ask.query)) return wrong("`query` isn't an object");
    const { type, ...query } = ask.query;
    if (type === undefined && typeof query.id === "string" && Object.keys(query).length === 1)
      return [query.id];
    if (typeof type !== "string") return wrong('`query` needs a `type`, such as { type: "posts" }');
    if (!Object.hasOwn(this.broker.types, type)) return wrong(`there's no type called ${type}`);
    if (!Object.keys(query).length) return this.broker.idsOfType(type);
    return new ContentService(this.broker, this.p).idsOf(type, query);
  }

  private get(ask: Ask): Data {
    const ids = this.which(ask);
    if (ask.from !== undefined || ask.to !== undefined) {
      const [row = {}] = this.group(ask, undefined, ids);
      return row;
    }
    if (typeof ask.id === "string") return this.of([ask.id]).get(ask.id) ?? {};
    this.notOnPages("several items together change");
    const all = noTotals();
    for (const t of this.totals(ids).values()) {
      for (const name of siteNumbers) all[name] += t[name];
      for (const [name, total] of Object.entries(t.events))
        all.events[name] = plus(all.events[name], total);
    }
    return this.shape(all);
  }

  /** What everyone can open with the most of something. */
  private most(ask: Ask): Data[] {
    const [[by, way] = [], ...more] = Object.entries(isRecord(ask.sort) ? ask.sort : {});
    if (!by || more.length || way !== -1)
      return wrong('find needs `by`, such as "day", or one `sort`, such as { views: -1 }');
    const key = this.order(by);
    this.options.onRead?.(`insights:by:${key}`);
    const limit = Math.min(Math.max(Math.floor(Number(ask.limit) || 10), 1), 500);
    const found: Data[] = [];
    const sorted = [...this.totals(this.which(ask))]
      .map(([id, t]) => ({ id, t, n: orders(t).get(key) ?? 0 }))
      .filter(({ n }) => n > 0)
      .sort((a, b) => b.n - a.n || (a.id < b.id ? 1 : -1));
    for (const { id, t } of sorted) {
      const page = this.broker.views.openPage(id);
      if (!page) continue;
      this.options.onRead?.(`doc:${id}`);
      found.push({ ...this.shape(t), ...page });
      if (found.length === limit) break;
    }
    return found;
  }

  /** Every event that happened, with the words the owner knows it by. */
  private each(ask: Ask): Data[] {
    this.notOnPages("events change");
    const days = this.daysOf(ask);
    const events = new Map(this.events().map((e) => [e.full, e]));
    const found = new Map<string, number>();
    for (const { event, n } of this.broker.insights.sums("'all'", {
      ids: this.which(ask),
      ...days,
    }))
      if (events.has(event)) found.set(event, (found.get(event) ?? 0) + n);
    return [...found]
      .filter(([, total]) => total > 0)
      .sort(([, a], [, b]) => b - a)
      .slice(0, Math.max(Math.floor(Number(ask.limit) || 50), 1))
      .map(([full, total]) => {
        const e = events.get(full);
        return { event: e?.called, label: e?.is.label, total };
      });
  }

  /** The days asked about, when there are any. */
  private daysOf({ from, to }: Ask): { days?: { from: string; to: string } } {
    if (from === undefined && to === undefined) return {};
    const days = { from: String(from), to: String(to) };
    this.broker.views.checkDays(days);
    return { days };
  }

  /** One event in groups, such as by the file that was downloaded. */
  private event(ask: Ask): Data[] {
    const { event, by, limit } = ask;
    this.notOnPages("events change");
    if (typeof event !== "string") return wrong("`event` is the name of one, such as `downloads`");
    const named = this.eventNamed(event);
    const is = this.events().find(({ full }) => full === `${named.plugin}:${named.name}`)?.is;
    const ways = [
      "day",
      "page",
      ...(is?.choices ? ["choice"] : []),
      ...Object.keys(is?.details ?? {}).map((name) => `details.${name}`),
    ];
    // A plugin that's off counts nothing.
    if (!is) return [];
    if (typeof by !== "string" || !ways.includes(by))
      return wrong(`\`${event}\` can be grouped by ${ways.map((way) => `"${way}"`).join(", ")}`);
    const rows = this.broker.insights
      .group(named, by, { ids: this.which(ask), ...this.daysOf(ask) })
      .map(({ key, n }): Data => {
        const page = by === "page" ? this.broker.views.openPage(key) : null;
        return { [by]: key, [event]: n, ...page };
      });
    // Only what anyone may open has a title there, and the rest isn't told about.
    const told = by === "page" ? rows.filter((row) => row.id) : rows;
    const most = Math.floor(Number(limit) || (by === "day" ? told.length : 50));
    return told.slice(0, Math.max(most, 1));
  }

  private groups(ask: Ask): Data[] {
    if (!(viewGroups as readonly unknown[]).includes(ask.by))
      return wrong(`there's no \`by: "${String(ask.by)}"\``);
    return this.group(ask, ask.by as ViewsBy, this.which(ask));
  }

  private group(ask: Ask, by: ViewsBy | undefined, ids: string[] | null): Data[] {
    this.notOnPages("views change");
    const days = { from: String(ask.from), to: String(ask.to) };
    const { source, cameFrom, limit } = ask;
    const only = {
      ...(typeof source === "string" ? { source: source as never } : {}),
      ...(typeof cameFrom === "string" ? { cameFrom } : {}),
    };
    const rows = this.broker.views.group(this.p, {
      ...days,
      ...only,
      ...(by ? { by } : {}),
      ...(ids ? { ids } : {}),
      ...(ask.sort === undefined ? {} : { sort: this.sortOf(ask.sort) }),
      ...(limit === undefined ? {} : { limit: Number(limit) }),
    });
    if (by === "leftOut") return rows.map(({ key, views }) => ({ leftOut: key, views }));
    const found = rows.map(({ key, ...row }) => ({ ...(by ? { [by]: key } : {}), ...row }) as Data);
    // Events have a day and an item, and nothing about where someone came from.
    if ((by && by !== "day" && by !== "page") || Object.keys(only).length) return found;
    const events = this.events();
    const called = new Map(events.map((e) => [e.full, e.called]));
    const none = () => Object.fromEntries(events.map((e) => [e.called, nothing(e.is)]));
    const at = new Map(found.map((row) => [by ? row[by] : "all", row]));
    for (const row of found) Object.assign(row, none());
    const key = by === "day" ? "day" : by === "page" ? "document_id" : "'all'";
    for (const sum of this.broker.insights.sums(key, { ids, days })) {
      // An item nobody viewed in these days isn't in a list of what was viewed.
      if (!at.has(sum.key) && by !== "day") continue;
      const row = at.get(sum.key) ?? {
        day: sum.key,
        views: 0,
        visits: 0,
        reads: 0,
        seconds: 0,
        depth: 0,
        ...none(),
      };
      if (!at.has(sum.key)) found.push(row);
      at.set(sum.key, row);
      const name = called.get(sum.event);
      if (!name) continue;
      row[name] = sum.choice
        ? { ...(row[name] as Record<string, number>), [sum.choice]: sum.n }
        : sum.n;
    }
    return by === "day" ? found.sort((a, b) => (String(a.day) < String(b.day) ? -1 : 1)) : found;
  }

  /** The one number groups are sorted by. Whether there is such a number is for `views` to say. */
  private sortOf(asked: unknown): ViewsSort {
    const [[by, way] = [], ...more] = Object.entries(isRecord(asked) ? asked : {});
    if (!by || more.length || way !== -1)
      return wrong("`sort` is one number, the most first, such as { reads: -1 }");
    return by as ViewsSort;
  }

  private notOnPages(what: string): void {
    if (this.options.page)
      wrong(
        `${what} with every reader, so a page can't show that. Use it on an admin page, or order a list with \`sort: { "insights.reads": -1 }\``,
      );
  }
}

const nothing = (is: CountedEvent): Total => (is.choices ? {} : 0);

/** Two totals together. An event that got choices later can have been a number before. */
function plus(a: Total | undefined, b: Total): Total {
  if (typeof b === "number") return (typeof a === "number" ? a : 0) + b;
  const sum = typeof a === "object" ? { ...a } : {};
  for (const [name, n] of Object.entries(b)) sum[name] = (sum[name] ?? 0) + n;
  return sum;
}
