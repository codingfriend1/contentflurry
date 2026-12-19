import { type InsightsApi, insightsFor } from "@contentflurry/schema/insights";
import type { Principal } from "../access/principal.ts";
import type { Data } from "../data/broker/types.ts";
import type { Broker } from "../data/broker.ts";
import { type Counted, orders, type Totals } from "../data/insights.ts";
import { type ViewsBy, viewGroups } from "../data/views.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { type Ask, isRecord } from "./comments.ts";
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
        return ask.by === undefined ? this.most(ask) : this.groups(ask);
      case "add":
        return this.add(ask);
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

  /** What `sort: { "insights.reads": -1 }` goes by, with the plugin's name for its own. */
  order(asked: string): string {
    const [, before = "", name = ""] = /^(votes\.|polls\.)?(.+)$/.exec(asked) ?? [];
    const own = !name.includes(":") && !["views", "reads", "likes"].includes(asked);
    if (!own) return asked;
    const counted = this.counted().find(({ plugin }) => plugin === this.me);
    const names = before
      ? before === "votes."
        ? (counted?.votes ?? [])
        : Object.keys(counted?.polls ?? {})
      : (counted?.tallies ?? []);
    if (!names.includes(name))
      wrong(
        this.me
          ? `\`${asked}\` isn't something the plugin counts`
          : `\`${asked}\` needs the name of a plugin, such as \`votes.reactions:hearts\``,
      );
    return `${before}${this.me}:${name}`;
  }

  private counted(): Counted[] {
    return this.broker.insights.counted();
  }

  private totals(ids: readonly string[] | null): Map<string, Totals> {
    const { insights } = this.broker;
    if (!this.options.page) return insights.now(ids, this.all ? undefined : this.me);
    const own = this.me ? insights.now(ids, this.me) : new Map<string, Totals>();
    if (!this.all) return own;
    const shown = insights.shown(ids);
    for (const [id, { votes, polls, tallies }] of own) {
      const then = shown.get(id);
      shown.set(id, {
        ...(then ?? { views: 0, reads: 0, likes: 0 }),
        votes: { ...then?.votes, ...votes },
        polls: { ...then?.polls, ...polls },
        tallies: { ...then?.tallies, ...tallies },
      });
    }
    return shown;
  }

  /** Only what's counted now, 0 where there's nothing yet, by the names whoever asks knows. */
  private shape(t: Totals | undefined): Data {
    const out: Data = this.all
      ? { views: t?.views ?? 0, reads: t?.reads ?? 0, likes: t?.likes ?? 0 }
      : {};
    if (this.all) this.options.onRead?.("insights:counted");
    const votes: Record<string, number> = {};
    const polls: Record<string, Record<string, number>> = {};
    for (const c of this.counted()) {
      if (!this.all && c.plugin !== this.me) continue;
      const called = (name: string) => (c.plugin === this.me ? name : `${c.plugin}:${name}`);
      for (const name of c.votes) votes[called(name)] = t?.votes[`${c.plugin}:${name}`] ?? 0;
      for (const name of Object.keys(c.polls))
        polls[called(name)] = t?.polls[`${c.plugin}:${name}`] ?? {};
      for (const name of c.tallies) out[called(name)] = t?.tallies[`${c.plugin}:${name}`] ?? 0;
    }
    return { ...out, votes, polls };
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
    const all: Totals = { views: 0, reads: 0, likes: 0, votes: {}, polls: {}, tallies: {} };
    for (const t of this.totals(ids).values()) {
      all.views += t.views;
      all.reads += t.reads;
      all.likes += t.likes;
      addTo(all.votes, t.votes);
      addTo(all.tallies, t.tallies);
      for (const [name, by] of Object.entries(t.polls)) {
        const sum = all.polls[name] ?? {};
        all.polls[name] = sum;
        addTo(sum, by);
      }
    }
    return this.shape(all);
  }

  /** The pages everyone can open with the most of something. */
  private most(ask: Ask): Data[] {
    const [[by, way] = [], ...more] = Object.entries(isRecord(ask.sort) ? ask.sort : {});
    if (!by || more.length || way !== -1)
      return wrong('find needs `by`, such as "day", or one `sort`, such as { views: -1 }');
    const key = this.order(by);
    if (!this.all && !key.includes(":"))
      return wrong(`\`${by}\` needs the readers:read permission`);
    if (!this.all && !key.replace(/^(votes|polls)\./, "").startsWith(`${this.me}:`))
      return wrong(`\`${by}\` is another plugin's, which needs the readers:read permission`);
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
      ...(limit === undefined ? {} : { limit: Number(limit) }),
    });
    if (by === "leftOut") return rows.map(({ key, views }) => ({ leftOut: key, views }));
    const found = rows.map(({ key, ...row }) => ({ ...(by ? { [by]: key } : {}), ...row }) as Data);
    // Tallies have a day and an item, and nothing about where someone came from.
    if ((by && by !== "day" && by !== "page") || Object.keys(only).length) return found;
    const own = `${this.me}:`;
    const called = (name: string) => (name.startsWith(own) ? name.slice(own.length) : name);
    const names = this.counted().flatMap((c) => c.tallies.map((t) => called(`${c.plugin}:${t}`)));
    const at = new Map(found.map((row) => [by ? row[by] : "all", row]));
    for (const row of found) for (const name of names) row[name] = 0;
    for (const { key, name, n } of this.broker.insights.tallied(days, by ?? null, ids)) {
      const row = at.get(key) ?? {
        day: key,
        views: 0,
        reads: 0,
        seconds: 0,
        depth: 0,
        ...Object.fromEntries(names.map((name) => [name, 0])),
      };
      // An item nobody viewed in these days isn't in a list of what was viewed.
      if (!at.has(key) && by !== "day") continue;
      if (!at.has(key)) found.push(row);
      at.set(key, row);
      row[called(name)] = n;
    }
    return by === "day" ? found.sort((a, b) => (String(a.day) < String(b.day) ? -1 : 1)) : found;
  }

  private add(ask: Ask): number | null {
    const { id, tally, by } = ask;
    const mine = this.counted().find(({ plugin }) => plugin === this.me);
    if (typeof tally !== "string" || !mine?.tallies.includes(tally))
      return wrong(
        `\`${String(tally)}\` isn't a tally in the plugin's \`insights\`. Views, reads and votes can't be added to`,
      );
    if (typeof id !== "string") return wrong("it needs the id of an item, such as `doc.id`");
    if (!Number.isSafeInteger(by) || Math.abs(by as number) > 1_000_000)
      return wrong("a tally changes by whole numbers");
    return this.broker.insights.add(this.p, id, tally, by as number);
  }

  private notOnPages(what: string): void {
    if (this.options.page)
      wrong(
        `${what} with every reader, so a page can't show that. Use it on an admin page, or order a list with \`sort: { "insights.reads": -1 }\``,
      );
  }
}

const addTo = (sum: Record<string, number>, more: Record<string, number>) => {
  for (const [name, n] of Object.entries(more)) sum[name] = (sum[name] ?? 0) + n;
};
