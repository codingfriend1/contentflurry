// Every number a site counts in one place: the same in a theme, a plugin and the admin. It runs in the
// sandbox too, so it imports nothing. Only ever totals, never who.
import type { Query } from "./content.ts";

/** How often something was recorded, or for an event with `choices`, how many chose each. */
// biome-ignore lint/suspicious/noExplicitAny: a number or an object, by what the event is
type Recorded = any;

/**
 * What's counted about one item. A plugin's own events go by their names, and another plugin's with its
 * name in front: `insights["reactions:hearts"]`, which is 0 while that plugin is off. A plugin only gets
 * `views`, `visits`, `reads`, `likes` and what other plugins count when the owner allowed that.
 */
export interface Insights {
  /** Someone was there for 30 seconds. Counted once the owner turns that on. */
  views: number;
  /** Views that began a visit: they came from another site, or from nowhere, and not from a page of this one. */
  visits: number;
  /** They got most of the way down, in a time that fits how long the text is. */
  reads: number;
  /** Every event that says someone likes it, such as a heart, together. */
  likes: number;
  [event: string]: Recorded;
}

/** The first and last day, such as `2026-12-01`, by the site's clock and at most 400 days apart. */
export interface Days {
  from: string;
  to: string;
}

/** What was counted in some days. */
export interface InsightsOfDays {
  views: number;
  visits: number;
  reads: number;
  /** Seconds they were really there, on average. */
  seconds: number;
  /** How far down they got, from 0 to 100, on average. */
  depth: number;
  [event: string]: Recorded;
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

/** What groups of views can be sorted by. `readRate` is how many of the views were reads. */
export type GroupSort = "views" | "visits" | "reads" | "readRate" | "seconds" | "depth";

/** What one event can be grouped by. */
export type EventBy = "day" | "page" | "choice" | `details.${string}`;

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
  /** Another number to put the most of first, such as `{ readRate: -1 }`. Days and ranges stay in order. */
  sort?: { [by in GroupSort]?: -1 };
  /** The most rows. Default every one there is for `day` and the two ranges, and 50 otherwise. */
  limit?: number;
}

/** One event in groups, such as `{ event: "downloads", by: "details.file" }`. Without days, all there is. */
export interface EventOptions<E extends string = string, B extends EventBy = EventBy>
  extends Which,
    Partial<Days> {
  event: E;
  by: B;
  /** The most rows. Default every one there is for `day`, and 50 otherwise. */
  limit?: number;
}

/** One group of views. Days and ranges come in order, the rest the most viewed first unless you `sort` them. */
export type InsightsRow<B extends GroupBy = GroupBy> = InsightsOfDays & { [by in B]: string } & {
  /** With `by: "page"`: what it's called and its address. `id` is only there when anyone may open it. */
  id?: string;
  title?: string;
  url?: string;
};

/** One group of one event, such as `{ "details.file": "guide.pdf", downloads: 12 }`. Days come in order, the rest the most first. */
export type EventRow<E extends string = string, B extends EventBy = EventBy> = {
  [by in B]: string;
} & { [event in E]: number } & { id?: string; title?: string; url?: string | null };

export interface MostOptions extends Which {
  /** The most first: `{ views: -1 }`, `{ likes: -1 }` or by an event, such as `{ hearts: -1 }`. */
  sort: Record<string, -1>;
  /** Default 10, and at most 500. */
  limit?: number;
}

/** What someone did, for `insights.record`. */
export interface RecordOptions {
  /** The item it's about, of any type. Left out, it's about the whole site. */
  id?: string;
  /** One of the event's `choices`, which it needs when it has them. */
  choice?: string;
  /** What this one counts for, a whole number. Default 1. Less than 0 takes away, and the total never goes below 0. */
  value?: number;
  /** Values that the event's `details` list, such as `{ file: "guide.pdf" }`. */
  details?: Record<string, string | number>;
}

export interface InsightsApi {
  /** One item's totals, such as `(await insights.get(doc.id)).hearts`. */
  get(id: string): Promise<Insights>;
  /** Only in these days. It doesn't work in a widget. */
  get(id: string, days: Days): Promise<InsightsOfDays>;
  /** Several items together, such as `{ query: { type: "posts" }, from, to }`, or the whole site. */
  get(which: Which & Days): Promise<InsightsOfDays>;
  get(which: Which): Promise<Insights>;
  /** One event in groups, such as `{ event: "downloads", by: "details.file" }`. */
  find<const E extends string, const B extends EventBy>(
    options: EventOptions<E, B>,
  ): Promise<EventRow<E, B>[]>;
  /** Every event that happened, the most first. Without days, all there is. */
  find(
    options: Which & Partial<Days> & { by: "event"; limit?: number },
  ): Promise<{ event: string; label: string; total: number }[]>;
  /**
   * Views in groups, such as `{ from, to, by: "day" }`. It doesn't work in a
   * widget, which would be out of date after every reader.
   */
  find<B extends GroupBy>(options: GroupOptions<B>): Promise<InsightsRow<B>[]>;
  /**
   * What everyone can see with the most of something, such as `{ sort: { hearts: -1 } }`. `url` is null
   * for an item without a page of its own.
   */
  find(
    options: MostOptions,
  ): Promise<(Insights & { id: string; title: string; url: string | null })[]>;
  /**
   * Count one of the events in your `insights`: `await insights.record("hearts", { id: doc.id })`. One
   * with `onePer` counts once for each person, and recording it again changes what they said. Not while
   * a page or a check waits. False when it wasn't counted: the item isn't live, or the event is only
   * for members and nobody is signed in.
   */
  record(event: string, options?: RecordOptions): Promise<boolean>;
  /** Take back what this visitor recorded, for an event with `onePer`. */
  undo(event: string, options?: { id?: string }): Promise<boolean>;
  /**
   * What this visitor recorded, for an event with `onePer`: their choice, or true when it has none, or
   * null. Always null in a page everyone gets: a widget that `answers` draws itself again for whoever
   * pressed something.
   */
  recorded(event: string, options?: { id?: string }): Promise<string | true | null>;
}

/** What the site is asked about insights. */
export type InsightsCall = (verb: string, ask: Record<string, unknown>) => unknown;

/** Another plugin's events are 0 while it's off, instead of missing. */
export function counted<T>(found: T): T {
  if (found === null || typeof found !== "object") return found;
  return new Proxy(found, {
    get: (all, name) =>
      typeof name === "string" && name.includes(":") && !Object.hasOwn(all, name)
        ? 0
        : Reflect.get(all, name),
  });
}

export function insightsFor(call: InsightsCall): InsightsApi {
  // biome-ignore lint/suspicious/noExplicitAny: what comes back is the site's own JSON
  const ask = async (verb: string, about: Record<string, unknown>): Promise<any> =>
    call(verb, about);
  return {
    get: async (which: string | object, days?: Days) => {
      // An id that isn't there would mean the whole site.
      if (!which) throw new Error("insights.get needs the id of an item, or a `query`.");
      return counted(
        await ask("get", typeof which === "string" ? { id: which, ...days } : { ...which }),
      );
    },
    find: async (options: object) => (await ask("find", { ...options })).map(counted),
    record: (event, options) => ask("record", { event, ...about("record", options) }),
    undo: (event, options) => ask("undo", { event, ...about("undo", options) }),
    recorded: (event, options) => ask("recorded", { event, ...about("recorded", options) }),
  };
}

/** An `id` that's there but empty would count for the whole site by mistake. */
function about(verb: string, options: object = {}): object {
  if (options === null || typeof options !== "object")
    throw new Error(`insights.${verb} takes an object after the name, such as { id: doc.id }.`);
  if ("id" in options && !options.id)
    throw new Error(`insights.${verb}: \`id\` is empty. Leave it out to count for the whole site.`);
  return options;
}
