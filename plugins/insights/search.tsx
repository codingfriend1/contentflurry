import {
  Chart,
  type Fields,
  Layout,
  type PluginContext,
  type SettingValue,
} from "@contentflurry/plugin-sdk";
import type { ComponentChildren } from "preact";

// What Google Search Console knows about the site: how often it showed up in Google and was clicked.
// Admin pages can't wait for another service, so a schedule copies each day into one stored item,
// and the page reads those. Google only gives days it's done with, after two or three of them, so a
// day is copied once and never again. Its days are by the clock in California.

export type Ctx = PluginContext<Record<string, SettingValue>, "insights.search_day", "google">;
/** How far back the first runs go. Google keeps 16 months; the site keeps 400 days of its own. */
const back = 400;
/** Nobody found the site on a day Google leaves out, or it isn't done with it. After this many days, it is. */
const surely = 10;
/** Days asked about together, and how many times in one run. Each time takes two requests. */
const together = 7;
const times = 3;
/** Days nobody found the site need no request, but storing many still takes time. */
const emptyDays = 60;
/** Rows to ask for at once, so an answer stays well under what a site takes in. */
const rowsAtOnce = 2500;
/** Searches and pages kept for each day, and shown. */
const top = 25;

export interface Row {
  key: string;
  clicks: number;
  impressions: number;
  position: number;
}
type Day = {
  day: string;
  clicks: number;
  impressions: number;
  position: number;
  queries: Row[];
  pages: Row[];
};

const dayMs = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const shift = (day: string, days: number) => isoDay(Date.parse(`${day}T00:00:00Z`) + days * dayMs);
const monthOf = (day: string) => day.slice(0, 7);

/** The property the owner chose, or the site's own address. */
function propertyOf(ctx: Ctx): string | null {
  const chosen = String(ctx.options.searchProperty ?? "").trim();
  if (chosen) return chosen;
  return ctx.siteUrl ? `${ctx.siteUrl}/` : null;
}

async function ask(
  ctx: Ctx,
  property: string,
  body: Record<string, unknown>,
): Promise<{ keys: string[]; clicks: number; impressions: number; position: number }[]> {
  const path = `/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`;
  const answer = await ctx.services.google.post(path, { body });
  if (!answer.ok) {
    const why = answer.json()?.error?.message;
    throw new Error(`Search Console answered ${answer.status}${why ? `: ${why}` : "."}`);
  }
  const rows = answer.json()?.rows;
  return Array.isArray(rows) ? rows : [];
}

const rowOf = (r: { keys: string[]; clicks: number; impressions: number; position: number }) => ({
  key: String(r.keys?.at(-1) ?? ""),
  clicks: Number(r.clicks) || 0,
  impressions: Number(r.impressions) || 0,
  position: Math.round((Number(r.position) || 0) * 10) / 10,
});

/** The days stored for this property, a month at a time. Only some fields, when that's enough. */
async function storedDays(
  ctx: Ctx,
  property: string,
  from: string,
  to: string,
  fields?: Fields,
): Promise<Day[]> {
  const all: Day[] = [];
  for (let month = monthOf(from); month <= monthOf(to); month = monthOf(shift(`${month}-01`, 31))) {
    const days = await ctx.content.plugins.insights.search_day.find({
      query: { property, month },
      limit: 31,
      ...(fields ? { fields } : {}),
    });
    all.push(...(days as unknown as Day[]));
  }
  return all.filter((d) => d.day >= from && d.day <= to);
}

const store = async (ctx: Ctx, property: string, day: Day) => {
  const days = ctx.content.plugins.insights.search_day;
  await days.create({
    title: day.day,
    slug: `${day.day}-${property.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`
      .slice(0, 80)
      .replace(/-$/, ""),
    property,
    month: monthOf(day.day),
    ...day,
  });
};

/** Copy days that aren't stored yet, the newest first and some at a time. */
export async function copySearch(ctx: Ctx): Promise<void> {
  const property = propertyOf(ctx);
  if (!property || !ctx.services.google.connected) return;
  const last = shift(ctx.today, -2);
  const first = shift(last, 1 - back);
  const known = new Set(
    (await storedDays(ctx, property, first, last, { day: true })).map((d) => d.day),
  );
  const missing = Array.from({ length: back }, (_, i) => shift(last, -i)).filter(
    (day) => !known.has(day),
  );
  if (!missing.length) return;
  const totals = new Map(
    (
      await ask(ctx, property, {
        startDate: missing.at(-1),
        endDate: missing[0],
        dimensions: ["date"],
      })
    ).map((r) => [String(r.keys[0]), rowOf(r)]),
  );
  const newest = [...totals.keys()].sort().at(-1) ?? "";
  const sure = shift(ctx.today, -surely);
  const ready = missing.filter((day) => day <= newest || day <= sure);

  for (const day of ready.filter((d) => !totals.has(d)).slice(0, emptyDays))
    await store(ctx, property, {
      day,
      clicks: 0,
      impressions: 0,
      position: 0,
      queries: [],
      pages: [],
    });

  let left = ready.filter((day) => totals.has(day));
  for (let i = 0; i < times && left.length; i++) {
    const to = left[0] as string;
    const days = left.filter((day) => day > shift(to, -together));
    left = left.slice(days.length);
    const of = async (dimension: string) => {
      const rows = await ask(ctx, property, {
        startDate: days.at(-1),
        endDate: to,
        dimensions: ["date", dimension],
        rowLimit: rowsAtOnce,
      });
      // They come with the most clicked first.
      return (day: string) =>
        rows
          .filter((r) => r.keys[0] === day)
          .slice(0, top)
          .map(rowOf);
    };
    const [queries, pages] = await Promise.all([of("query"), of("page")]);
    for (const day of days) {
      const { clicks = 0, impressions = 0, position = 0 } = totals.get(day) ?? {};
      await store(ctx, property, {
        day,
        clicks,
        impressions,
        position,
        queries: queries(day),
        pages: pages(day),
      });
    }
  }
}

/** Rows from many days added up, the most clicked first. Position is weighed by how often it showed. */
function addUp(lists: Row[][]): Row[] {
  const all = new Map<string, Row & { weighed: number }>();
  for (const row of lists.flat()) {
    const it = all.get(row.key) ?? {
      key: row.key,
      clicks: 0,
      impressions: 0,
      position: 0,
      weighed: 0,
    };
    it.clicks += row.clicks;
    it.impressions += row.impressions;
    it.weighed += row.position * row.impressions;
    all.set(row.key, it);
  }
  return [...all.values()]
    .map(({ weighed, ...r }) => ({ ...r, position: r.impressions ? weighed / r.impressions : 0 }))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, top);
}

const share = (part: number, whole: number) =>
  whole ? `${Math.round((1000 * part) / whole) / 10}%` : "0%";
const place = (n: number) => (n ? n.toFixed(1) : "–");

/** A table with its first column words and the rest numbers. */
type Column = string | { label: string; href?: string; sorted?: boolean };
export const Numbers = (props: { head: Column[]; rows: ComponentChildren[][] }) => (
  <Layout.Table
    columns={props.head.map((column, i) =>
      i ? { ...(typeof column === "string" ? { label: column } : column), numbers: true } : column,
    )}
    rows={props.rows}
  />
);

const title = "In Google search";
const Say = ({ children }: { children: ComponentChildren }) => (
  <Layout.Card title={title}>
    <p>{children}</p>
  </Layout.Card>
);
const Settings = () => <a href="/admin/plugins/insights/settings">Open the settings</a>;

/** The Google part of the page, for these days. */
export async function SearchSection({ ctx, days: all }: { ctx: Ctx; days: string[] }) {
  if (!ctx.services.google.connected)
    return (
      <Say>
        Connect Google Search Console under this plugin's settings to see how often your pages show
        up in Google, and for what. <Settings />
      </Say>
    );
  const property = propertyOf(ctx);
  if (!property)
    return (
      <Say>
        Type your Search Console property under this plugin's settings. <Settings />
      </Say>
    );
  const stored = new Map(
    (await storedDays(ctx, property, all[0] as string, all.at(-1) as string)).map((d) => [
      d.day,
      d,
    ]),
  );
  if (!stored.size)
    return (
      <Say>
        Nothing from Google for these days yet. It's copied once an hour, and Google takes two or
        three days to count a day. If something goes wrong, Home says so.
      </Say>
    );
  // Later days aren't counted yet, so they'd look like days nobody came.
  const newest = [...stored.keys()].sort().at(-1) as string;
  const shown = all.filter((day) => day <= newest);
  const days = shown.map((d) => stored.get(d));
  const have = days.filter((d): d is Day => Boolean(d));
  const clicks = have.reduce((t, d) => t + d.clicks, 0);
  const impressions = have.reduce((t, d) => t + d.impressions, 0);
  const position =
    impressions && have.reduce((t, d) => t + d.position * d.impressions, 0) / impressions;
  const missing = shown.length - have.length;
  const Top = (props: { name: string; pick: (d: Day) => Row[]; link?: boolean }) => (
    <Numbers
      head={[props.name, "Clicks", "Shown", "Clicked", "Place"]}
      rows={addUp(have.map(props.pick)).map((r) => [
        props.link ? <a href={r.key}>{r.key.replace(/^https?:\/\/[^/]+/, "") || "/"}</a> : r.key,
        r.clicks,
        r.impressions,
        share(r.clicks, r.impressions),
        place(r.position),
      ])}
    />
  );
  return (
    <Layout.Card title={title}>
      <Chart.Stats>
        <Chart.Stat label="Clicks" value={clicks} />
        <Chart.Stat label="Shown in results" value={impressions} />
        <Chart.Stat label="Clicked" value={share(clicks, impressions)} />
        <Chart.Stat label="Average place" value={place(position)} />
      </Chart.Stats>
      {/* Each has its own scale: next to how often pages are shown, clicks would look like none. */}
      <Chart.Line
        label="Clicks a day"
        x={shown}
        series={[{ name: "Clicks", values: days.map((d) => d?.clicks ?? 0) }]}
      />
      <Chart.Line
        label="Times shown a day"
        x={shown}
        series={[{ name: "Shown", values: days.map((d) => d?.impressions ?? 0) }]}
      />
      <Top name="What people searched for" pick={(d) => d.queries} />
      <Top name="Page" pick={(d) => d.pages} link />
      <p class="muted">
        From Google Search Console, up to {newest}. Google takes two or three days to count a day,
        and leaves out rare searches.
        {missing > 0 &&
          ` ${missing} of these days are still missing. Older ones are copied every hour, a few weeks at a time.`}
      </p>
    </Layout.Card>
  );
}
