import {
  Chart,
  definePlugin,
  f,
  grouped,
  Layout,
  type StatsQuestion,
  type StatsRow,
  type,
} from "@contentflurry/plugin-sdk";
import { type Ctx, copySearch, Numbers, SearchSection, searchType } from "./search.tsx";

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

/** Parts of the whole in the order given, with words for each key. */
const Split = (props: {
  label: string;
  rows: StatsRow[];
  words: Record<string, string>;
  order?: string[];
}) => (
  <Chart.Split
    label={props.label}
    parts={(props.order ?? Object.keys(props.words)).map((key) => ({
      name: props.words[key] ?? key,
      value: props.rows.find((r) => r.key === key)?.views ?? 0,
    }))}
  />
);

/** Bars with words for each key and its share of the whole. */
const Bars = (props: { label: string; rows: StatsRow[]; words: Record<string, string> }) => {
  const all = props.rows.reduce((t, r) => t + r.views, 0);
  return (
    <Chart.Bars
      label={props.label}
      bars={props.rows.map(({ key, views }) => ({
        name: props.words[key] ?? key,
        value: views,
        note: `${share(views, all)}%`,
      }))}
    />
  );
};

const RangeLinks = ({ days, page }: { days: string; page?: string }) => (
  <Layout.Choices
    label="Range of days"
    choices={Object.entries(ranges).map(([key, words]) => ({
      label: words,
      href: `?days=${key}${page ? `&page=${encodeURIComponent(page)}` : ""}`,
      current: key === days,
    }))}
  />
);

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
    tiles: (
      <Chart.Stats>
        <Chart.Stat
          label="Views"
          value={now.views}
          {...(before ? { previous: before.views } : {})}
          trend={each.map((d) => d.views)}
        />
        <Chart.Stat
          label="Reads"
          value={now.reads}
          {...(before ? { previous: before.reads } : {})}
          trend={each.map((d) => d.reads)}
        />
        <Chart.Stat label="Read rate" value={`${share(now.reads, now.views)}%`} />
        <Chart.Stat label="Time on a page" value={minutes(now.seconds)} />
      </Chart.Stats>
    ),
    trend: (
      <Layout.Card title="Every day">
        <Chart.Line
          label="Views and reads a day"
          x={range.all}
          series={[
            { name: "Views", values: each.map((d) => d.views) },
            { name: "Reads", values: each.map((d) => d.reads) },
          ]}
        />
      </Layout.Card>
    ),
  };
}

function Whole({ ctx, days, range }: { ctx: Ctx; days: string; range: Ranges }) {
  const top = headline(ctx, range, {});
  if (!top.now.views)
    return (
      <>
        <RangeLinks days={days} />
        <Layout.Card title="Nothing counted in these days">
          <p>
            A view counts once a visitor has stayed on a page for 30 seconds. Your own visits don't
            count. Check that counting is on under <a href="/admin/readers">Readers</a>.
          </p>
        </Layout.Card>
        <SearchSection ctx={ctx} days={range.all} />
      </>
    );
  const views = (by: StatsQuestion["by"], limit?: number) =>
    ctx.stats.views({ ...range.now, by, ...(limit ? { limit } : {}) } as StatsQuestion);
  const pages = views("page", 25);
  const sites = views("site", 10).filter((r) => r.key);
  const campaigns = views("campaign", 10).filter((r) => r.key);
  const leftOut = views("leftOut").reduce((t, r) => t + r.views, 0);
  return (
    <>
      <RangeLinks days={days} />
      {top.tiles}
      {top.trend}
      <Layout.Card title="What's read">
        <Numbers
          head={["Page", "Views", "Reads", "Read rate", "Time on it", "How far"]}
          rows={pages.map((p) => [
            p.id ? (
              <a href={`?days=${days}&page=${encodeURIComponent(p.id)}`}>{p.title ?? p.key}</a>
            ) : (
              (p.title ?? p.key)
            ),
            <Chart.Meter
              key="views"
              value={p.views}
              max={pages[0]?.views ?? 1}
              shown={grouped(p.views)}
            />,
            p.reads,
            `${share(p.reads, p.views)}%`,
            minutes(p.seconds),
            `${p.depth}%`,
          ])}
        />
      </Layout.Card>
      <Layout.Columns>
        <Layout.Card title="Where readers came from">
          <Bars label="How they found you" rows={views("source")} words={sources} />
          {sites.length > 0 && (
            <Numbers
              head={["Website or app", "Views", "Reads"]}
              rows={sites.map((s) => [s.key, s.views, s.reads])}
            />
          )}
          {campaigns.length > 0 && (
            <Numbers
              head={["Campaign", "Views", "Reads"]}
              rows={campaigns.map((s) => [s.key, s.views, s.reads])}
            />
          )}
        </Layout.Card>
        <Layout.Card title="How they read">
          <Split
            label="How far down they got"
            rows={views("depth")}
            words={depths}
            order={depthOrder}
          />
          <Split label="How long they stayed" rows={views("time")} words={times} />
          <Split label="On what" rows={views("device")} words={devices} />
        </Layout.Card>
      </Layout.Columns>
      <SearchSection ctx={ctx} days={range.all} />
      {leftOut > 0 && (
        <p class="muted">
          Left out: {grouped(leftOut)} views by robots, or too many from one place.
        </p>
      )}
    </>
  );
}

function OnePage(props: { ctx: Ctx; days: string; range: Ranges; id: string }) {
  const { ctx, days, range, id } = props;
  const top = headline(ctx, range, { page: id });
  const about = ctx.stats.views({ ...range.now, by: "page", page: id, limit: 1 })[0];
  const back = (
    <p>
      <a href={`?days=${days}`}>← All pages</a>
    </p>
  );
  if (!about)
    return (
      <>
        {back}
        <RangeLinks days={days} page={id} />
        <Layout.Card title="No views of this page in these days" />
      </>
    );
  const path = about.url ?? about.key;
  const next = ctx.stats.views({ ...range.now, by: "page", cameFrom: path, limit: 8 });
  const before = ctx.stats
    .views({ ...range.now, by: "cameFrom", page: id, limit: 8 })
    .filter((r) => r.key);
  return (
    <>
      {back}
      <h2>
        <a href={path}>{about.title ?? path}</a>
      </h2>
      <RangeLinks days={days} page={id} />
      {top.tiles}
      {top.trend}
      <Layout.Columns>
        <Layout.Card title="How they read it">
          <Split
            label="How far down they got"
            rows={ctx.stats.views({ ...range.now, page: id, by: "depth" })}
            words={depths}
            order={depthOrder}
          />
          <Split
            label="How long they stayed"
            rows={ctx.stats.views({ ...range.now, page: id, by: "time" })}
            words={times}
          />
        </Layout.Card>
        <Layout.Card title="Where readers came from">
          <Bars
            label="How they found it"
            rows={ctx.stats.views({ ...range.now, page: id, by: "source" })}
            words={sources}
          />
        </Layout.Card>
      </Layout.Columns>
      <Layout.Card title="Before and after">
        {before.length > 0 && (
          <Numbers
            head={["Read just before", "Views"]}
            rows={before.map((r) => [r.key, r.views])}
          />
        )}
        {next.length > 0 && (
          <Numbers
            head={["Read next", "Views"]}
            rows={next.map((r) => [r.title ?? r.key, r.views])}
          />
        )}
        {!before.length && !next.length && (
          <p>Nobody went from another of your pages to this one, or on from it, yet.</p>
        )}
      </Layout.Card>
    </>
  );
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
  schedules: { search: { every: "hour", run: copySearch } },
  admin: {
    insights: {
      title: "Insights",
      lede: "What people read on your site, without knowing who they are.",
      render: (ctx) => {
        const asked = ctx.req.query("days") ?? "";
        const days = Object.hasOwn(ranges, asked) ? asked : "30";
        const range = rangeOf(ctx.today, Number(days));
        const page = ctx.req.query("page")?.slice(0, 80);
        return page ? (
          <OnePage ctx={ctx} days={days} range={range} id={page} />
        ) : (
          <Whole ctx={ctx} days={days} range={range} />
        );
      },
    },
  },
});
