// Every number about an item in one place: the same in a theme, a plugin and the admin. It runs in the
// sandbox too, so it imports nothing. Only ever totals, never who.
import type { Query } from "./content.ts";

/**
 * What's counted about one item. A plugin's own go by their names, and another plugin's with its name in
 * front: `votes["reactions:hearts"]`. A plugin only gets `views`, `reads`, `likes` and what other plugins
 * count with `readers:read`.
 */
export interface Insights {
  /** Someone was there for 30 seconds. Counted once the owner turns that on. */
  views: number;
  /** They got most of the way down, in a time that fits how long the text is. */
  reads: number;
  /** All votes together, and the answers in polls that say someone likes it. */
  likes: number;
  votes: Record<string, number>;
  /** How many chose each, such as `{ helped: { clear: 9, more: 2 } }`. What nobody chose isn't there. */
  polls: Record<string, Record<string, number>>;
  /** A tally a plugin keeps, such as `shares`. */
  // biome-ignore lint/suspicious/noExplicitAny: each tally is a number, but `votes` beside it isn't
  [tally: string]: any;
}

/** The first and last day, such as `2026-12-01`, by the site's clock and at most 400 days apart. */
export interface Days {
  from: string;
  to: string;
}

/** What was counted in some days. Votes and polls have no date, so nobody can guess whose they are. */
export interface InsightsOfDays {
  views: number;
  reads: number;
  /** Seconds they were really there, on average. */
  seconds: number;
  /** How far down they got, from 0 to 100, on average. */
  depth: number;
  // biome-ignore lint/suspicious/noExplicitAny: a tally, as above
  [tally: string]: any;
}

/** What views can be grouped by. Each row has its own under that name: `row.day`, `row.source`. */
export type GroupBy =
  | "day"
  /** The item's id, or the address of a page that isn't one. With its `title` and `url`. */
  | "page"
  /** `direct`, `internal`, `search`, `social`, `ai`, `email` or `referral`. */
  | "source"
  /** Which website or app, such as Google. */
  | "site"
  | "campaign"
  | "device"
  /** The page of this site they came from. */
  | "cameFrom"
  /** How far down they got: `0-24` … `100`. */
  | "depthRange"
  /** How many minutes they stayed: `0-1`, `1-3`, `3-10`, `10+`. */
  | "timeRange"
  /** What wasn't counted: `robot`, or `many` from one place. How many is in `views`. */
  | "leftOut";

/** Which items: `{ type: "posts" }`, `{ id }`, or with fields, as in `content.posts.find`. */
export interface Which {
  query?: Query;
}

export interface GroupOptions<B extends GroupBy = GroupBy> extends Which, Days {
  by: B;
  /** Only views that came this way, such as `search`. */
  source?: string;
  /** Only views that came from this path of the site: what people read next. */
  cameFrom?: string;
  /** The most rows. Default every one there is for `day` and the two ranges, and 50 otherwise. */
  limit?: number;
}

/** One group of views. Days and ranges come in order, the rest the most viewed first. */
export type InsightsRow<B extends GroupBy = GroupBy> = InsightsOfDays & { [by in B]: string } & {
  /** With `by: "page"`: what it's called and its address. `id` is only there when anyone may open it. */
  id?: string;
  title?: string;
  url?: string;
};

export interface MostOptions extends Which {
  /** The most first: `{ views: -1 }`, `{ likes: -1 }`, `{ "votes.hearts": -1 }` or `{ shares: -1 }`. */
  sort: Record<string, -1>;
  /** Default 10, and at most 500. */
  limit?: number;
}

export interface InsightsApi {
  /** One item's totals, such as `(await insights.get(doc.id)).votes.hearts`. */
  get(id: string): Promise<Insights>;
  /** Only in these days. Needs `readers:read`, and doesn't work in a widget. */
  get(id: string, days: Days): Promise<InsightsOfDays>;
  /** Several items together, such as `{ query: { type: "posts" }, from, to }`, or the whole site. */
  get(which: Which & Days): Promise<InsightsOfDays>;
  get(which: Which): Promise<Insights>;
  /**
   * Views in groups, such as `{ from, to, by: "day" }`. Needs `readers:read`, and doesn't work in a
   * widget, which would be out of date after every reader.
   */
  find<B extends GroupBy>(options: GroupOptions<B>): Promise<InsightsRow<B>[]>;
  /** The pages everyone can open with the most of something, such as `{ sort: { "votes.hearts": -1 } }`. */
  find(options: MostOptions): Promise<(Insights & { id: string; title: string; url: string })[]>;
  /**
   * Add to one of the tallies in your `insights`, by 1 or more. Returns what it became, or null when the
   * item isn't live. Not while a page or a check waits. Views, reads and votes can't be added to.
   */
  add(id: string, tally: string, by?: number): Promise<number | null>;
  /** Take from it. It never goes below 0. */
  subtract(id: string, tally: string, by?: number): Promise<number | null>;
}

/** What the site is asked about insights. */
export type InsightsCall = (verb: string, ask: Record<string, unknown>) => unknown;

export function insightsFor(call: InsightsCall): InsightsApi {
  // biome-ignore lint/suspicious/noExplicitAny: what comes back is the site's own JSON
  const ask = async (verb: string, about: Record<string, unknown>): Promise<any> =>
    call(verb, about);
  return {
    get: async (which: string | object, days?: Days) => {
      // An id that isn't there would mean the whole site.
      if (!which) throw new Error("insights.get needs the id of an item, or a `query`.");
      return ask("get", typeof which === "string" ? { id: which, ...days } : { ...which });
    },
    find: (options: object) => ask("find", { ...options }),
    add: (id, tally, by = 1) => ask("add", { id, tally, by }),
    subtract: (id, tally, by = 1) => ask("add", { id, tally, by: -by }),
  };
}
