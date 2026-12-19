import { isDeepStrictEqual } from "node:util";
import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { BrokerHost } from "./members.ts";

/**
 * Every total about an item in one place (D-224): views and reads, votes, polls, and the tallies plugins
 * keep. What pages show and lists go by is worked out now and then (`rank`), and kept beside it.
 */
export interface Totals {
  views: number;
  reads: number;
  likes: number;
  /** `reactions:hearts` → how many. */
  votes: Record<string, number>;
  /** `helpful:why` → how many chose each. */
  polls: Record<string, Record<string, number>>;
  /** `sharing:shares` → how many. */
  tallies: Record<string, number>;
}

/** What a plugin that's on counts, by its own names. */
export interface Counted {
  plugin: string;
  votes: readonly string[];
  /** Each poll, and the answers in it that say someone likes the page. */
  polls: Readonly<Record<string, readonly string[]>>;
  tallies: readonly string[];
}

interface InsightsHost extends BrokerHost {
  /** Today, where the site is. */
  today(): string;
  changed(tags: string[]): void;
}

const none = (): Totals => ({ views: 0, reads: 0, likes: 0, votes: {}, polls: {}, tallies: {} });
export const sumOf = (by: Record<string, number>): number =>
  Object.values(by).reduce((sum, n) => sum + n, 0);

const full = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/;
const order = /^(?:views|reads|likes|(?:(?:votes|polls)\.)?[a-z][a-z0-9-]*:[a-z][a-z0-9-]*)$/;

/** The numbers a list can be in order of, such as `reads`, `votes.reactions:hearts` or `sharing:shares`. */
export function orders(t: Totals): Map<string, number> {
  const of = (before: string, all: Record<string, number>) =>
    Object.entries(all).map(([name, n]) => [before + name, n] as const);
  return new Map<string, number>([
    ["views", t.views],
    ["reads", t.reads],
    ["likes", t.likes],
    ...of("votes.", t.votes),
    ...Object.entries(t.polls).map(([name, by]) => [`polls.${name}`, sumOf(by)] as const),
    ...of("", t.tallies),
  ]);
}

/** The same in SQL, for the document `d`. Polls have no single number kept, so they can't be one. */
export function orderSql(by: string): string {
  if (!order.test(by) || by.startsWith("polls."))
    throw new ContentFlurryError("CF-QRY003", { most: by });
  const name = by.replace("votes.", "");
  const path = !full.test(name) ? name : `${by === name ? "tallies" : "votes"}."${name}"`;
  return `COALESCE((SELECT json_extract(shown, '$.${path}') FROM popularity WHERE document_id = d.id), 0)`;
}

export class Insights {
  private readonly host: InsightsHost;
  /** What's counted now. The plugin host knows. */
  counted: () => Counted[] = () => [];
  private before: string | undefined;

  constructor(host: InsightsHost) {
    this.host = host;
  }

  private get db() {
    return this.host.db;
  }

  /** Exactly what's counted about these, or about every item there's something about. */
  now(ids: readonly string[] | null, only?: string): Map<string, Totals> {
    const list = ids && JSON.stringify(ids);
    const about = list === null ? "" : "AND document_id IN (SELECT value FROM json_each(?))";
    const args = list === null ? [] : [list];
    const found = new Map<string, Totals>();
    const of = (id: string) => {
      const t = found.get(id) ?? none();
      found.set(id, t);
      return t;
    };
    for (const { id, ...seen } of this.db.ask<{ id: string; views: number; reads: number }>(
      `SELECT document_id AS id, views, reads FROM popularity WHERE 1 ${about}`,
      ...args,
    ))
      Object.assign(of(id), seen);
    const counted = this.counted().filter(({ plugin }) => !only || plugin === only);
    for (const { plugin, votes, polls, tallies } of counted) {
      for (const { id, name, value, n } of this.db.ask<{
        id: string;
        name: string;
        value: string;
        n: number;
      }>(
        `SELECT document_id AS id, name, value, COUNT(*) AS n FROM votes WHERE plugin = ? ${about} GROUP BY document_id, name, value ORDER BY value`,
        `plugin:${plugin}`,
        ...args,
      )) {
        const t = of(id);
        const key = `${plugin}:${name}`;
        if (votes.includes(name)) {
          t.votes[key] = (t.votes[key] ?? 0) + n;
          t.likes += n;
        } else if (Object.hasOwn(polls, name)) {
          t.polls[key] = { ...t.polls[key], [value]: n };
          if (polls[name]?.includes(value)) t.likes += n;
        }
      }
      for (const { id, name, n } of this.db.ask<{ id: string; name: string; n: number }>(
        `SELECT document_id AS id, name, SUM(value) AS n FROM tallies WHERE plugin = ? ${about} GROUP BY document_id, name`,
        `plugin:${plugin}`,
        ...args,
      ))
        if (tallies.includes(name)) of(id).tallies[`${plugin}:${name}`] = n;
    }
    return found;
  }

  /** What pages show about these, as of the last `rank`. */
  shown(ids: readonly string[] | null): Map<string, Totals> {
    const rows = ids
      ? ids.flatMap((documentId) => this.db.popularity.find({ documentId }).first() ?? [])
      : this.db.popularity.all();
    return new Map(rows.map((row) => [row.documentId, { ...none(), ...row.shown }]));
  }

  /**
   * Work out what pages show and the order of lists. Now and then instead of after each one: a page is
   * the same for everyone until then, and drawn again only if something changed.
   */
  rank(): void {
    const now = this.now(null);
    const rows = new Map(this.db.popularity.all().map((row) => [row.documentId, row]));
    const changed = new Set<string>();
    // A plugin was turned on or off, so there's more or less to show than there was.
    const counted = JSON.stringify(this.counted());
    if (counted !== (this.before ?? counted)) changed.add("insights:counted");
    this.before = counted;
    this.host.tx(() => {
      for (const documentId of new Set([...rows.keys(), ...now.keys()])) {
        const row = rows.get(documentId);
        const before = { ...none(), ...row?.shown };
        const shown = now.get(documentId) ?? none();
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

  /** Add to a plugin's own tally on an item that's live, or take from it, never below 0. */
  add(p: Principal, documentId: string, name: string, by: number): number | null {
    if (p.kind !== "plugin") throw new Error("Only a plugin has tallies of its own.");
    const live = { $in: ["published" as const, "published_with_changes" as const] };
    if (
      !this.db.documents.find({ id: documentId, status: live, deletedAt: { $exists: false } }).any()
    )
      return null;
    const here = { plugin: p.id, name, documentId };
    const today = { ...here, day: this.host.today() };
    return this.host.tx(() => {
      const total = this.db.tallies
        .find(here)
        .all()
        .reduce((sum, row) => sum + row.value, 0);
      const change = Math.max(by, -total);
      const value = (this.db.tallies.find(today).first()?.value ?? 0) + change;
      this.db.tallies.put({ ...today, value });
      return total + change;
    });
  }

  /** What was added to tallies in some days, for the whole site, each day or each item. */
  tallied(
    days: { from: string; to: string },
    by: "day" | "page" | null,
    ids: readonly string[] | null,
  ): { key: string; name: string; n: number }[] {
    const key = { day: "day", page: "document_id", all: "'all'" }[by ?? "all"];
    const on = new Set(this.counted().flatMap((c) => c.tallies.map((t) => `${c.plugin}:${t}`)));
    return this.db
      .ask<{ key: string; name: string; n: number }>(
        `SELECT ${key} AS key, substr(plugin, 8) || ':' || name AS name, SUM(value) AS n FROM tallies
         WHERE day BETWEEN ? AND ? ${ids ? "AND document_id IN (SELECT value FROM json_each(?))" : ""}
         GROUP BY 1, 2`,
        days.from,
        days.to,
        ...(ids ? [JSON.stringify(ids)] : []),
      )
      .filter(({ name }) => on.has(name));
  }
}
