import {
  Chart,
  type Days,
  definePlugin,
  f,
  type GroupBy,
  type GroupSort,
  grouped,
  type InsightsRow,
  Layout,
} from "@contentflurry/plugin-sdk";
import { type Ctx, copySearch, Numbers, SearchSection } from "./search.tsx";

// A page of charts made from the site's own count of readers. It's an example of an admin page: it
// asks `insights` a few questions, and the admin draws the answers. Nothing here knows who anyone is,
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

/** What the pages can be sorted by, in the order of their columns. */
const sorts: [GroupSort, string][] = [
  ["views", "Views"],
  ["reads", "Reads"],
  ["readRate", "Read rate"],
  ["seconds", "Time on it"],
  ["depth", "How far"],
];

/** What the address of the page says: which days, sorted by what, and one page alone. */
interface At {
  days: string;
  sort: GroupSort;
  page?: string | undefined;
}
const link = ({ days, sort, page }: At) =>
  `?days=${days}${sort === "views" ? "" : `&sort=${sort}`}${page ? `&page=${encodeURIComponent(page)}` : ""}`;

type Ranges = { now: Days; before: Days | null; all: string[] };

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
/** One group of views, by whatever they're grouped by. */
interface Part {
  name: string;
  views: number;
}
const partsOf = <B extends GroupBy>(rows: InsightsRow<B>[], by: B): Part[] =>
  rows.map((row) => ({ name: String(row[by]), views: row.views }));

/** Parts of the whole in the order given, with words for each key. */
const Split = (props: {
  label: string;
  rows: Part[];
  words: Record<string, string>;
  order?: string[];
}) => (
  <Chart.Split
    label={props.label}
    parts={(props.order ?? Object.keys(props.words)).map((key) => ({
      name: props.words[key] ?? key,
      value: props.rows.find((r) => r.name === key)?.views ?? 0,
    }))}
  />
);

/** Bars with words for each key and its share of the whole. */
const Bars = (props: { label: string; rows: Part[]; words: Record<string, string> }) => {
  const all = props.rows.reduce((t, r) => t + r.views, 0);
  return (
    <Chart.Bars
      label={props.label}
      bars={props.rows.map(({ name, views }) => ({
        name: props.words[name] ?? name,
        value: views,
        note: `${share(views, all)}%`,
      }))}
    />
  );
};

/** What plugins counted, such as hearts and downloads. */
const Events = ({ rows }: { rows: { event: string; label: string; total: number }[] }) =>
  rows.length > 0 && (
    <Layout.Card title="What people did">
      <Chart.Bars
        label="How often each happened"
        bars={rows.map(({ label, total }) => ({ name: label, value: total }))}
      />
    </Layout.Card>
  );

const RangeLinks = ({ at }: { at: At }) => (
  <Layout.Choices
    label="Range of days"
    choices={Object.entries(ranges).map(([key, words]) => ({
      label: words,
      href: link({ ...at, days: key }),
      current: key === at.days,
    }))}
  />
);

/** The numbers at the top, each with the period before and a line of every day. */
async function headline({ insights }: Ctx, range: Ranges, id?: string) {
  const query = id ? { query: { id } } : {};
  const now = await insights.get({ ...range.now, ...query });
  const before = range.before && (await insights.get({ ...range.before, ...query }));
  const days = new Map(
    (await insights.find({ ...range.now, ...query, by: "day" })).map((d) => [d.day, d] as const),
  );
  const each = range.all.map((d) => days.get(d) ?? { views: 0, visits: 0, reads: 0 });
  return {
    now,
    happened: <Events rows={await insights.find({ ...range.now, ...query, by: "event" })} />,
    tiles: (
      <Chart.Stats>
        <Chart.Stat
          label="Views"
          value={now.views}
          {...(before ? { previous: before.views } : {})}
          trend={each.map((d) => d.views)}
        />
        <Chart.Stat
          label="Visits"
          value={now.visits}
          {...(before ? { previous: before.visits } : {})}
          trend={each.map((d) => d.visits)}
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

async function Whole({ ctx, at, range }: { ctx: Ctx; at: At; range: Ranges }) {
  const top = await headline(ctx, range);
  if (!top.now.views)
    return (
      <>
        <RangeLinks at={at} />
        <Layout.Card title="Nothing counted in these days">
          <p>
            A view counts once a visitor has stayed on a page for 30 seconds. Your own visits don't
            count. Check that counting is on under <a href="/admin/readers">Readers</a>.
          </p>
        </Layout.Card>
        {top.happened}
        <SearchSection ctx={ctx} days={range.all} />
      </>
    );
  const { insights } = ctx;
  const parts = async <B extends GroupBy>(by: B) =>
    partsOf(await insights.find({ ...range.now, by }), by);
  const pages = await insights.find({
    ...range.now,
    by: "page",
    sort: { [at.sort]: -1 },
    limit: 25,
  });
  const mostViews = Math.max(...pages.map((p) => p.views));
  const sites = (await insights.find({ ...range.now, by: "site", limit: 10 })).filter(
    (r) => r.site,
  );
  const campaigns = (await insights.find({ ...range.now, by: "campaign", limit: 10 })).filter(
    (r) => r.campaign,
  );
  const leftOut = (await parts("leftOut")).reduce((t, r) => t + r.views, 0);
  return (
    <>
      <RangeLinks at={at} />
      {top.tiles}
      {top.trend}
      <div id="read">
        <Layout.Card title="What's read">
          <Numbers
            head={[
              "Page",
              ...sorts.map(([sort, label]) => ({
                label,
                href: `${link({ ...at, sort })}#read`,
                sorted: sort === at.sort,
              })),
            ]}
            rows={pages.map((p) => [
              p.id ? (
                <a href={link({ ...at, page: p.id })}>{p.title ?? p.page}</a>
              ) : (
                (p.title ?? p.page)
              ),
              <Chart.Meter key="views" value={p.views} max={mostViews} shown={grouped(p.views)} />,
              p.reads,
              `${share(p.reads, p.views)}%`,
              minutes(p.seconds),
              `${p.depth}%`,
            ])}
          />
        </Layout.Card>
      </div>
      <Layout.Columns>
        <Layout.Card title="Where readers came from">
          <Bars label="How they found you" rows={await parts("source")} words={sources} />
          {sites.length > 0 && (
            <Numbers
              head={["Website or app", "Views", "Reads"]}
              rows={sites.map((s) => [s.site, s.views, s.reads])}
            />
          )}
          {campaigns.length > 0 && (
            <Numbers
              head={["Campaign", "Views", "Reads"]}
              rows={campaigns.map((s) => [s.campaign, s.views, s.reads])}
            />
          )}
        </Layout.Card>
        <Layout.Card title="How they read">
          <Split
            label="How far down they got"
            rows={await parts("depthRange")}
            words={depths}
            order={depthOrder}
          />
          <Split label="How long they stayed" rows={await parts("timeRange")} words={times} />
          <Split label="On what" rows={await parts("device")} words={devices} />
        </Layout.Card>
      </Layout.Columns>
      {top.happened}
      <SearchSection ctx={ctx} days={range.all} />
      {leftOut > 0 && (
        <p class="muted">
          Left out: {grouped(leftOut)} views by robots, or too many from one place.
        </p>
      )}
    </>
  );
}

async function OnePage(props: { ctx: Ctx; at: At; range: Ranges; id: string }) {
  const { ctx, at, range, id } = props;
  const { insights } = ctx;
  const one = { ...range.now, query: { id } };
  const parts = async <B extends GroupBy>(by: B) =>
    partsOf(await insights.find({ ...one, by }), by);
  const top = await headline(ctx, range, id);
  const [about] = await insights.find({ ...one, by: "page", limit: 1 });
  const back = (
    <p>
      <a href={link({ ...at, page: undefined })}>← All pages</a>
    </p>
  );
  if (!about)
    return (
      <>
        {back}
        <RangeLinks at={at} />
        <Layout.Card title="No views of this page in these days" />
        {top.happened}
      </>
    );
  const path = about.url ?? about.page;
  const next = await insights.find({ ...range.now, by: "page", cameFrom: path, limit: 8 });
  const before = (await insights.find({ ...one, by: "cameFrom", limit: 8 })).filter(
    (r) => r.cameFrom,
  );
  return (
    <>
      {back}
      <h2>
        <a href={path}>{about.title ?? path}</a>
      </h2>
      <RangeLinks at={at} />
      {top.tiles}
      {top.trend}
      <Layout.Columns>
        <Layout.Card title="How they read it">
          <Split
            label="How far down they got"
            rows={await parts("depthRange")}
            words={depths}
            order={depthOrder}
          />
          <Split label="How long they stayed" rows={await parts("timeRange")} words={times} />
        </Layout.Card>
        <Layout.Card title="Where readers came from">
          <Bars label="How they found it" rows={await parts("source")} words={sources} />
        </Layout.Card>
      </Layout.Columns>
      {top.happened}
      <Layout.Card title="Before and after">
        {before.length > 0 && (
          <Numbers
            head={["Read just before", "Views"]}
            rows={before.map((r) => [r.cameFrom, r.views])}
          />
        )}
        {next.length > 0 && (
          <Numbers
            head={["Read next", "Views"]}
            rows={next.map((r) => [r.title ?? r.page, r.views])}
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
  version: "1.4.1",
  description:
    "Adds a page of charts to the admin: what's read, where readers came from, how far they got and on what, and how people find you in Google if you connect Search Console.",
  settings: {
    searchProperty: f.text({
      label: "Search Console property",
      help: "Leave it empty for your site's address. For a domain property, type sc-domain: and the domain, such as sc-domain:example.com.",
    }),
  },
  content: {
    search_day: {
      managedBy: "plugin",
      titleField: "title",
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
    },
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
        const sort = sorts.find(([key]) => key === ctx.req.query("sort"))?.[0] ?? "views";
        const at = { days, sort, page };
        return page ? (
          <OnePage ctx={ctx} at={at} range={range} id={page} />
        ) : (
          <Whole ctx={ctx} at={at} range={range} />
        );
      },
    },
  },
});
