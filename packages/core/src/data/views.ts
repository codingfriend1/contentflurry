import { isDeepStrictEqual } from "node:util";
import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { VisitDevice, VisitSource } from "../net/visit.ts";
import type { BrokerHost } from "./members.ts";
import type { VoteCount } from "./votes.ts";

/**
 * How often pages are read (D-176), once the owner turns that on. Each view is one row: the day, the
 * page, for how long, how far, and where it came from in a word. Nothing says who it was or what time,
 * and nothing is kept on the visitor's device, so two views can't be told to be the same person's.
 */

/** A view counts after this many seconds of someone really being there. */
export const viewAfterSeconds = 30;
/** How long each view is kept: a year to compare with, and a little more. */
export const viewDays = 400;
/** Longer than anyone reads at once, so one forgotten page can't change an average much. */
const longest = 4 * 60 * 60;
const wordsAMinute = 230;

export interface View {
  /** A random number for one opening of one page. Its later reports change the same row. */
  id: string;
  path: string;
  documentId: string | null;
  seconds: number;
  /** How far down the text they got, from 0 to 100. */
  depth: number;
  source: VisitSource;
  site: string;
  campaign: string;
  /** The page of this site they came from, if they did. */
  cameFrom: string;
  device: VisitDevice;
}

/** Why one wasn't counted: a program, or too many from one place. */
export type LeftOut = "robot" | "many";

/** The orders a list can have besides its fields: what's read most, and what's liked most. */
export const mostOrders = { read: "most_read", liked: "most_liked" } as const;
export type Most = keyof typeof mostOrders;

/** Something visitors can choose on a page, from a plugin that's on. */
export interface VoteKind {
  plugin: string;
  name: string;
  /** The answers that say someone liked the page. */
  likes: readonly string[];
}

interface ViewHost extends BrokerHost {
  /** Today, where the site is. */
  today(): string;
  /** How many words the live version has. */
  wordsIn(documentId: string): number;
  titleOf(documentId: string): string;
  pathOf(documentId: string): string | null;
  /** Whether it's live and anyone may open it. */
  isOpen(documentId: string): boolean;
  changed(tags: string[]): void;
}

export class Views {
  private readonly host: ViewHost;
  private kinds: () => VoteKind[] = () => [];

  constructor(host: ViewHost) {
    this.host = host;
  }

  private get db() {
    return this.host.db;
  }

  /** Since when views are counted, or null while they aren't. */
  since(): string | null {
    return this.db.viewSettings.get()?.since ?? null;
  }

  turn(p: Principal, on: boolean): void {
    this.mayChange(p);
    if (on === (this.since() !== null)) return;
    this.host.change(() => {
      if (on) this.db.viewSettings.save({ since: this.host.now() });
      else this.db.viewSettings.remove();
      this.host.audit(
        p,
        "views.settings",
        "views",
        on
          ? "Started counting how often pages are read"
          : "Stopped counting how often pages are read",
      );
    });
    // Every page has the script that counts, or doesn't.
    this.host.changed(["*"]);
  }

  /** Delete everything counted so far. Likes stay, since those are a plugin's. */
  clear(p: Principal): void {
    this.mayChange(p);
    this.host.change(() => {
      this.db.views.every().remove();
      this.db.viewsLeftOut.every().remove();
      this.db.popularity.every().set({ views: 0, reads: 0 });
      this.host.audit(p, "views.clear", "views", "Deleted the counts of how often pages were read");
    });
    this.rank();
  }

  private mayChange(p: Principal): void {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "choose whether readers are counted",
      person: true,
    });
  }

  /** Whether this opening of a page is counted already, so what comes is only more about it. */
  knows(id: string, path: string): boolean {
    return this.db.views.find({ id, path }).any();
  }

  /** Count a view, or say more about one. It never goes down. */
  add(view: View): void {
    const seconds = Math.min(Math.floor(view.seconds), longest);
    if (!this.since() || seconds < viewAfterSeconds) return;
    const before = this.db.views.find({ id: view.id }).first();
    if (before && before.path !== view.path) return;
    const now = {
      seconds: Math.max(seconds, before?.seconds ?? 0),
      depth: Math.min(100, Math.max(Math.round(view.depth), before?.depth ?? 0)),
    };
    const documentId = before ? before.documentId : view.documentId;
    const read = before?.read || (documentId !== null && this.isRead(documentId, now));
    this.host.tx(() => {
      if (before) this.db.views.find({ id: view.id }).set({ ...now, read });
      else this.db.views.add({ ...view, ...now, read, day: this.host.today() });
      if (documentId)
        this.more(documentId, { views: before ? 0 : 1, reads: read && !before?.read ? 1 : 0 });
    });
  }

  /** Most of the way down, after at least a third of the time it takes to read every word. */
  private isRead(documentId: string, { seconds, depth }: { seconds: number; depth: number }) {
    const words = this.host.wordsIn(documentId);
    return (
      words > 0 &&
      depth >= 75 &&
      seconds >= Math.max(viewAfterSeconds, (words / wordsAMinute) * 60 * (1 / 3))
    );
  }

  private more(documentId: string, { views, reads }: { views: number; reads: number }): void {
    const now = this.db.popularity.find({ documentId }).first();
    if (!now) this.db.popularity.add({ documentId, views, reads });
    else
      this.db.popularity
        .find({ documentId })
        .set({ views: now.views + views, reads: now.reads + reads });
  }

  leaveOut(path: string, reason: LeftOut): void {
    if (!this.since()) return;
    const here = { day: this.host.today(), path, reason };
    const now = this.db.viewsLeftOut.find(here).first();
    this.db.viewsLeftOut.put({ ...here, count: (now?.count ?? 0) + 1 });
  }

  /** What visitors can choose now. The plugin host knows. */
  setVoteKinds(kinds: () => VoteKind[]): void {
    this.kinds = kinds;
  }

  /**
   * How often each answer was chosen on a page, as of the last `rank`, or null when no plugin that's on
   * asks for it. For whoever may open the page: it doesn't check.
   */
  votesOn(documentId: string, plugin: string, name: string): VoteCount | null {
    if (!this.kinds().some((kind) => kind.plugin === plugin && kind.name === name)) return null;
    const by = this.db.popularity.find({ documentId }).first()?.votes[`${plugin}/${name}`] ?? {};
    return { total: Object.values(by).reduce((sum, n) => sum + n, 0), by };
  }

  /**
   * Work out the order of lists by what's read or liked most, and the totals themes show. Now and then
   * instead of after each one: a page is the same for everyone until then, and drawn again only if
   * something changed.
   */
  rank(): void {
    const likes = new Map<string, number>();
    const votes = new Map<string, Record<string, Record<string, number>>>();
    for (const { plugin, name, likes: liked } of this.kinds())
      for (const { id, value, n } of this.db.ask<{ id: string; value: string; n: number }>(
        "SELECT document_id AS id, value, COUNT(*) AS n FROM votes WHERE plugin = ? AND name = ? GROUP BY document_id, value ORDER BY value",
        `plugin:${plugin}`,
        name,
      )) {
        const on = votes.get(id) ?? {};
        on[`${plugin}/${name}`] = { ...on[`${plugin}/${name}`], [value]: n };
        votes.set(id, on);
        if (liked.includes(value)) likes.set(id, (likes.get(id) ?? 0) + n);
      }
    const rows = new Map(this.db.popularity.all().map((row) => [row.documentId, row]));
    const changed = new Set<string>();
    this.host.tx(() => {
      for (const documentId of new Set([...rows.keys(), ...votes.keys()])) {
        const row = rows.get(documentId);
        const now = {
          mostRead: row?.reads ?? 0,
          mostLiked: likes.get(documentId) ?? 0,
          votes: votes.get(documentId) ?? {},
        };
        const sameOrder = row?.mostRead === now.mostRead && row.mostLiked === now.mostLiked;
        const sameVotes = isDeepStrictEqual(row?.votes ?? {}, now.votes);
        if (sameOrder && sameVotes) continue;
        if (!sameOrder) changed.add("popularity");
        if (!sameVotes) changed.add(`votes:${documentId}`);
        if (row) this.db.popularity.find({ documentId }).set(now);
        else this.db.popularity.add({ documentId, ...now });
      }
    });
    if (changed.size) this.host.changed([...changed]);
  }

  /** Views older than `viewDays` go. How often a page was read in all stays. */
  prune(): number {
    const day = new Date(Date.parse(this.host.now()) - viewDays * 86_400_000)
      .toISOString()
      .slice(0, 10);
    this.db.viewsLeftOut.find({ day: { $lt: day } }).remove();
    return this.db.views.find({ day: { $lt: day } }).remove();
  }

  /**
   * Views grouped one way, for a plugin's charts. Nothing in a row is about one person, since no row
   * is. A page that isn't open to everyone goes by its address, since a plugin that may see readers
   * may not see drafts or private pages. Rows in order for `day`, `depth` and `time`, and the most viewed first otherwise.
   */
  stats(p: Principal, q: StatsQuestion): StatsRow[] {
    this.host.allow(p, { can: "see", table: "readers", to: "see how often pages are read" });
    const wrong = (reason: string): never => {
      throw new ContentFlurryError("CF-READ001", { reason });
    };
    if (!day.test(String(q.from)) || !day.test(String(q.to)))
      wrong("`from` and `to` need to be days like 2026-12-01");
    if (q.from > q.to) wrong("`from` is after `to`");
    // Written this way round so a day that doesn't exist is refused too.
    if (!(Date.parse(q.to) - Date.parse(q.from) <= viewDays * 86_400_000))
      wrong(`views are kept for ${viewDays} days`);
    if (q.by !== undefined && !(statsGroups as readonly string[]).includes(q.by))
      wrong(`there's no \`by: "${String(q.by)}"\``);
    const inOrder = q.by === "day" || q.by === "depth" || q.by === "time";
    // A chart of days would lose its last ones without a word.
    const limit = Math.min(
      Math.max(Math.floor(Number(q.limit) || (inOrder ? mostRows : 50)), 1),
      mostRows,
    );
    if (q.by === "leftOut")
      return this.db
        .ask<{ key: string; n: number }>(
          "SELECT reason AS key, SUM(count) AS n FROM views_left_out WHERE day BETWEEN ? AND ? GROUP BY reason ORDER BY n DESC",
          q.from,
          q.to,
        )
        .map(({ key, n }) => ({ key, views: n, reads: 0, seconds: 0, depth: 0 }));
    const where = ["day BETWEEN ? AND ?"];
    const args: string[] = [q.from, q.to];
    for (const [column, value] of [
      ["document_id", q.page],
      ["came_from", q.cameFrom],
      ["source", q.source],
    ] as const)
      if (typeof value === "string") {
        where.push(`${column} = ?`);
        args.push(value);
      }
    const key = q.by ? groupBy[q.by] : "'all'";
    const rows = this.db.ask<{
      key: string;
      id: string | null;
      path: string;
      views: number;
      reads: number;
      seconds: number;
      depth: number;
    }>(
      `SELECT ${key} AS key, MAX(document_id) AS id, MAX(path) AS path, COUNT(*) AS views,
        COALESCE(SUM(read), 0) AS reads, COALESCE(ROUND(AVG(seconds)), 0) AS seconds,
        COALESCE(ROUND(AVG(depth)), 0) AS depth
       FROM views WHERE ${where.join(" AND ")}${q.by ? " GROUP BY 1" : ""}
       ORDER BY ${inOrder ? "1" : "views DESC, 1"} LIMIT ${limit}`,
      ...args,
    );
    return rows.map(({ key: k, id, path, ...counts }) => ({
      key: String(k),
      ...counts,
      ...(q.by === "page"
        ? id && this.host.isOpen(id)
          ? { id, title: this.host.titleOf(id), url: this.host.pathOf(id) ?? path }
          : { title: path, url: path }
        : {}),
    }));
  }

  /** The last `days` days in short, for whoever runs the site. */
  summary(p: Principal, days = 30): ViewSummary {
    this.host.allow(p, { can: "see", table: "settings", to: "see how often pages are read" });
    const from = new Date(Date.parse(`${this.host.today()}T00:00:00Z`) - (days - 1) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const [all] = this.db.ask<{ views: number; reads: number }>(
      "SELECT COUNT(*) AS views, COALESCE(SUM(read), 0) AS reads FROM views WHERE day >= ?",
      from,
    );
    const [out] = this.db.ask<{ n: number }>(
      "SELECT COALESCE(SUM(count), 0) AS n FROM views_left_out WHERE day >= ?",
      from,
    );
    const pages = this.db.ask<{ path: string; id: string | null; views: number; reads: number }>(
      `SELECT path, document_id AS id, COUNT(*) AS views, SUM(read) AS reads FROM views
       WHERE day >= ? GROUP BY COALESCE(document_id, path) ORDER BY reads DESC, views DESC, path LIMIT 10`,
      from,
    );
    return {
      views: all?.views ?? 0,
      reads: all?.reads ?? 0,
      leftOut: out?.n ?? 0,
      pages: pages.map(({ id, path, ...counts }) => ({
        title: id ? this.host.titleOf(id) : path,
        url: (id && this.host.pathOf(id)) || path,
        ...counts,
      })),
    };
  }
}

/** What a reader question can group by. */
export const statsGroups = [
  "day",
  "page",
  "source",
  "site",
  "campaign",
  "device",
  "cameFrom",
  "depth",
  "time",
  "leftOut",
] as const;
export type StatsBy = (typeof statsGroups)[number];

export interface StatsQuestion {
  /** The first and last day, such as `2026-12-01`, by the site's clock. */
  from: string;
  to: string;
  /** Leave it out for the totals in one row. */
  by?: StatsBy;
  /** Only views of this item. */
  page?: string;
  /** Only views that came from this path of the site, to see what people read next. */
  cameFrom?: string;
  /** Only views that came this way, such as `search`. */
  source?: VisitSource;
  /** The most rows. Default every one there is for `day`, `depth` and `time`, and 50 otherwise. */
  limit?: number;
}

export interface StatsRow {
  /** What the row is about: a day, a source, a path, `75-99` for how far, `1-3` minutes for time. */
  key: string;
  views: number;
  reads: number;
  /** On average, rounded. */
  seconds: number;
  depth: number;
  /** For `by: "page"`, the item it is, when it's one that's open to everyone. */
  id?: string;
  title?: string;
  url?: string;
}

const mostRows = viewDays + 1;
const day = /^\d{4}-\d{2}-\d{2}$/;
// Buckets of how far and how long, with names that sort the way they read.
const depthKey =
  "CASE WHEN depth >= 100 THEN '100' WHEN depth >= 75 THEN '75-99' WHEN depth >= 50 THEN '50-74' WHEN depth >= 25 THEN '25-49' ELSE '0-24' END";
const timeKey =
  "CASE WHEN seconds >= 600 THEN '10+' WHEN seconds >= 180 THEN '3-10' WHEN seconds >= 60 THEN '1-3' ELSE '0-1' END";
const groupBy: Record<Exclude<StatsBy, "leftOut">, string> = {
  day: "day",
  page: "COALESCE(document_id, path)",
  source: "source",
  site: "site",
  campaign: "campaign",
  device: "device",
  cameFrom: "came_from",
  depth: depthKey,
  time: timeKey,
};

export interface ViewSummary {
  views: number;
  reads: number;
  leftOut: number;
  pages: { title: string; url: string; views: number; reads: number }[];
}

/** The column a list is put in order by. */
export function mostColumn(most: unknown): string {
  if (typeof most === "string" && Object.hasOwn(mostOrders, most)) return mostOrders[most as Most];
  throw new ContentFlurryError("CF-QRY003", { most: String(most) });
}
