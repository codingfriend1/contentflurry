import {
  chart,
  definePlugin,
  el,
  type FragmentNode,
  f,
  grouped,
  layout,
  type StatsQuestion,
  type StatsRow,
  type,
} from "@contentflurry/plugin-sdk";
import { type Ctx, copySearch, searchSection, searchType } from "./search.ts";

// A page of charts made from the site's own count of readers. It's an example of an admin page: it
// asks `stats.views` a few questions, and the admin draws the answers. Nothing here knows who anyone is,
// because the site never does.

const ranges: Record<string, string> = {
  "7": "7 days",
  "30": "30 days",
  "90": "90 days",
  "365": "12 months",
};
const sources: Record<string, string> = {
  search: "Search engines",
  social: "Social media",
  ai: "AI assistants",
  email: "Email",
  referral: "Other websites",
  internal: "Another of your pages",
  direct: "Typed or bookmarked",
};
// In the order they're shown: an object would put "100" first, since it looks like a number.
const depthOrder = ["0-24", "25-49", "50-74", "75-99", "100"];
const depths: Record<string, string> = {
  "0-24": "Less than a quarter",
  "25-49": "A quarter",
  "50-74": "Half",
  "75-99": "Three quarters",
  "100": "To the end",
};
const times: Record<string, string> = {
  "0-1": "Under a minute",
  "1-3": "1 to 3 minutes",
  "3-10": "3 to 10 minutes",
  "10+": "More than 10 minutes",
};
const devices: Record<string, string> = { phone: "Phone", tablet: "Tablet", computer: "Computer" };

type Range = { from: string; to: string };
type Ranges = { now: Range; before: Range | null; all: string[] };

const dayMs = 86_400_000;
/** How many days the site keeps. */
const kept = 400;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** The `days` days up to today, and the same number before them to compare with, if all are still there. */
function rangeOf(day: string, days: number): Ranges {
  const today = Date.parse(`${day}T00:00:00Z`);
  const first = today - (days - 1) * dayMs;
  const all = Array.from({ length: days }, (_, i) => isoDay(first + i * dayMs));
  return {
    now: { from: isoDay(first), to: isoDay(today) },
    before:
      days * 2 <= kept ? { from: isoDay(first - days * dayMs), to: isoDay(first - dayMs) } : null,
    all,
  };
}

const share = (part: number, whole: number) => (whole ? Math.round((100 * part) / whole) : 0);
const minutes = (seconds: number) =>
  seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
const totals = (ctx: Ctx, q: StatsQuestion) =>
  ctx.stats.views(q)[0] ?? { key: "all", views: 0, reads: 0, seconds: 0, depth: 0 };

const card = (title: string, ...children: (FragmentNode | false | null)[]) =>
  layout.card({ title }, ...children);

/** A table with its first column words and the rest numbers. */
function table(head: string[], rows: (string | number | FragmentNode)[][]): FragmentNode {
  return layout.table({
    columns: head.map((label, i) => (i ? { label, numbers: true } : label)),
    rows,
  });
}

/** Parts of the whole in the order given, with words for each key. */
function split(label: string, rows: StatsRow[], words: Record<string, string>, order: string[]) {
  return chart.split({
    label,
    parts: order.map((key) => ({
      name: words[key] ?? key,
      value: rows.find((r) => r.key === key)?.views ?? 0,
    })),
  });
}

/** Bars in the order given, with words for each key and its share of the whole. */
function bars(label: string, rows: StatsRow[], words: Record<string, string>, order?: string[]) {
  const all = rows.reduce((t, r) => t + r.views, 0);
  const keys = order ?? rows.map((r) => r.key);
  return chart.bars({
    label,
    bars: keys.map((key) => {
      const views = rows.find((r) => r.key === key)?.views ?? 0;
      return { name: words[key] ?? key, value: views, note: `${share(views, all)}%` };
    }),
  });
}

function rangeLinks(days: string, page: string | null): FragmentNode {
  const more = page ? `&page=${encodeURIComponent(page)}` : "";
  return layout.choices(
    "Range of days",
    Object.entries(ranges).map(([key, words]) => ({
      label: words,
      href: `?days=${key}${more}`,
      current: key === days,
    })),
  );
}

/** The numbers at the top, each with the period before and a line of every day. */
function headline(ctx: Ctx, range: Ranges, only: Partial<StatsQuestion>) {
  const now = totals(ctx, { ...range.now, ...only });
  const before = range.before && totals(ctx, { ...range.before, ...only });
  const days = new Map(
    ctx.stats.views({ ...range.now, ...only, by: "day" }).map((d) => [d.key, d]),
  );
  const each = range.all.map((d) => days.get(d) ?? { views: 0, reads: 0 });
  return {
    now,
    tiles: chart.stats(
      chart.stat({
        label: "Views",
        value: now.views,
        ...(before ? { previous: before.views } : {}),
        trend: each.map((d) => d.views),
      }),
      chart.stat({
        label: "Reads",
        value: now.reads,
        ...(before ? { previous: before.reads } : {}),
        trend: each.map((d) => d.reads),
      }),
      chart.stat({ label: "Read rate", value: `${share(now.reads, now.views)}%` }),
      chart.stat({ label: "Time on a page", value: minutes(now.seconds) }),
    ),
    trend: chart.line({
      label: "Views and reads a day",
      x: range.all,
      series: [
        { name: "Views", values: each.map((d) => d.views) },
        { name: "Reads", values: each.map((d) => d.reads) },
      ],
    }),
  };
}

function nothingYet(): FragmentNode {
  return card(
    "Nothing counted in these days",
    el(
      "p",
      null,
      "A view counts once a visitor has stayed on a page for 30 seconds. Your own visits don't count. Check that counting is on under ",
      el("a", { href: "/admin/readers" }, "Readers"),
      ".",
    ),
  );
}

async function whole(ctx: Ctx, days: string, range: Ranges): Promise<FragmentNode[]> {
  const top = headline(ctx, range, {});
  if (!top.now.views)
    return [rangeLinks(days, null), nothingYet(), await searchSection(ctx, range.all, table)];
  const pages = ctx.stats.views({ ...range.now, by: "page", limit: 25 });
  const sites = ctx.stats.views({ ...range.now, by: "site", limit: 10 }).filter((r) => r.key);
  const campaigns = ctx.stats
    .views({ ...range.now, by: "campaign", limit: 10 })
    .filter((r) => r.key);
  const leftOut = ctx.stats.views({ ...range.now, by: "leftOut" }).reduce((t, r) => t + r.views, 0);
  const pagesCard = card(
    "What's read",
    table(
      ["Page", "Views", "Reads", "Read rate", "Time on it", "How far"],
      pages.map((p) => [
        p.id
          ? el("a", { href: `?days=${days}&page=${encodeURIComponent(p.id)}` }, p.title ?? p.key)
          : (p.title ?? p.key),
        chart.meter({ value: p.views, max: pages[0]?.views ?? 1, shown: grouped(p.views) }),
        p.reads,
        `${share(p.reads, p.views)}%`,
        minutes(p.seconds),
        `${p.depth}%`,
      ]),
    ),
  );
  return [
    rangeLinks(days, null),
    top.tiles,
    card("Every day", top.trend),
    pagesCard,
    layout.columns(
      card(
        "Where readers came from",
        bars("How they found you", ctx.stats.views({ ...range.now, by: "source" }), sources),
        sites.length > 0 &&
          table(
            ["Website or app", "Views", "Reads"],
            sites.map((s) => [s.key, s.views, s.reads]),
          ),
        campaigns.length > 0 &&
          table(
            ["Campaign", "Views", "Reads"],
            campaigns.map((s) => [s.key, s.views, s.reads]),
          ),
      ),
      card(
        "How they read",
        split(
          "How far down they got",
          ctx.stats.views({ ...range.now, by: "depth" }),
          depths,
          depthOrder,
        ),
        split(
          "How long they stayed",
          ctx.stats.views({ ...range.now, by: "time" }),
          times,
          Object.keys(times),
        ),
        split(
          "On what",
          ctx.stats.views({ ...range.now, by: "device" }),
          devices,
          Object.keys(devices),
        ),
      ),
    ),
    await searchSection(ctx, range.all, table),
    leftOut > 0 &&
      el(
        "p",
        { class: "muted" },
        `Left out: ${grouped(leftOut)} views by robots, or too many from one place.`,
      ),
  ].filter((n): n is FragmentNode => Boolean(n));
}

function onePage(ctx: Ctx, days: string, range: Ranges, id: string): FragmentNode[] {
  const top = headline(ctx, range, { page: id });
  const about = ctx.stats.views({ ...range.now, by: "page", page: id, limit: 1 })[0];
  const back = el("p", null, el("a", { href: `?days=${days}` }, "← All pages"));
  if (!about) return [back, rangeLinks(days, id), card("No views of this page in these days")];
  const path = about.url ?? about.key;
  const next = ctx.stats.views({ ...range.now, by: "page", cameFrom: path, limit: 8 });
  const before = ctx.stats
    .views({ ...range.now, by: "cameFrom", page: id, limit: 8 })
    .filter((r) => r.key);
  return [
    back,
    el("h2", null, el("a", { href: path }, about.title ?? path)),
    rangeLinks(days, id),
    top.tiles,
    card("Every day", top.trend),
    layout.columns(
      card(
        "How they read it",
        split(
          "How far down they got",
          ctx.stats.views({ ...range.now, page: id, by: "depth" }),
          depths,
          depthOrder,
        ),
        split(
          "How long they stayed",
          ctx.stats.views({ ...range.now, page: id, by: "time" }),
          times,
          Object.keys(times),
        ),
      ),
      card(
        "Where readers came from",
        bars(
          "How they found it",
          ctx.stats.views({ ...range.now, page: id, by: "source" }),
          sources,
        ),
      ),
    ),
    card(
      "Before and after",
      before.length > 0 &&
        table(
          ["Read just before", "Views"],
          before.map((r) => [r.key, r.views]),
        ),
      next.length > 0 &&
        table(
          ["Read next", "Views"],
          next.map((r) => [r.title ?? r.key, r.views]),
        ),
      !before.length &&
        !next.length &&
        el("p", null, "Nobody went from another of your pages to this one, or on from it, yet."),
    ),
  ];
}

export default definePlugin({
  name: "insights",
  version: "1.2.0",
  description:
    "Adds a page of charts to the admin: what's read, where readers came from, how far they got and on what, and how people find you in Google if you connect Search Console.",
  permissions: ["readers:read"],
  settings: {
    searchProperty: f.text({
      label: "Search Console property",
      help: "Leave it empty for your site's address. For a domain property, type sc-domain: and the domain, such as sc-domain:example.com.",
    }),
  },
  types: {
    [searchType]: type.collection({
      title: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ from: "title", unique: true, required: true }),
        property: f.text({ required: true, indexed: true }),
        month: f.text({ required: true, indexed: true }),
        day: f.text({ required: true }),
        clicks: f.int(),
        impressions: f.int(),
        position: f.number(),
        queries: f.json(),
        pages: f.json(),
      },
    }),
  },
  services: {
    google: {
      host: "searchconsole.googleapis.com",
      why: "show how often your pages come up in Google search, and for what",
      optional: true,
      key: {
        label: "Service account key (JSON)",
        url: "https://contentflurry.com/guides/plugins#add-google-search",
        account: { scopes: ["https://www.googleapis.com/auth/webmasters.readonly"] },
      },
    },
  },
  schedules: { search: { every: "hour", run: "copySearch" } },
  admin: {
    insights: {
      title: "Insights",
      run: "dashboard",
      lede: "What people read on your site, without knowing who they are.",
    },
  },
  handlers: {
    copySearch: (ctx) => copySearch(ctx),
    dashboard: (ctx) => {
      const asked = ctx.req.query("days") ?? "";
      const days = Object.hasOwn(ranges, asked) ? asked : "30";
      const range = rangeOf(ctx.today, Number(days));
      const page = ctx.req.query("page")?.slice(0, 80) || null;
      return page ? onePage(ctx, days, range, page) : whole(ctx, days, range);
    },
  },
});
