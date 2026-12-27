---
title: Insights
section: More for plugins
order: 42
summary: How often something was read, liked or shared. Only ever totals, never who.
---
Every number about an item is in one place:

```ts
await insights.get(doc.id);
// { views: 3400, visits: 2900, reads: 2100, likes: 57,
//   hearts: 48, stars: { "4": 3, "5": 9 }, minutes: 310 }
```

These are totals for everyone. For what the visitor in front of you did, use [`insights.recorded`](/docs/count-what-people-do).

- **The events you count need no permission.** The owner approves the rest, such as views and reads.
- **A view** is someone who was really there for 30 seconds, once the owner [turns that on](/guides/readers). **A read** is when they got most of the way down.
- **A visit** begins with a view that came from another site, or from nowhere. Opening a second page of yours continues it.
- **Another plugin's** have its name in front: `insights["reactions:hearts"]`. It's 0 while that plugin is off.

## What has the most

```ts
const top = await insights.find({ sort: { hearts: -1 }, limit: 10 });
```

Each has its `id`, `title`, `url` and totals. Add `query: { type: "recipes" }` for one type. Something without a page of its own is there too, and its `url` is null.

## Count something yourself

Name it in `insights`, and record it when it happens:

```ts
insights: { shares: {} },
actions: {
  share: async ({ doc, insights }) => {
    if (doc) await insights.record("shares", { id: doc.id });
  },
},
```

[Count what people do](/docs/count-what-people-do) has the rest: choices, details, and counting each person once.

## One event in groups

```ts
await insights.find({ event: "downloads", by: "details.file" });
// [{ "details.file": "guide.pdf", downloads: 12 }, …]
```

`by` is `day`, `page`, `choice` or one of its details. Add `from` and `to` for some days. For every event at once, `insights.find({ by: "event" })` gives each one's `event`, `label` and `total`.

## Chart readers over time

Ask about some days, at most 400 of them:

```tsx
const month = { from: "2026-11-17", to: "2026-12-16" };
const total = await insights.get(month);
const days = await insights.find({ ...month, by: "day" });
return (
  <Chart.Line
    label="Views and reads"
    x={days.map((d) => d.day)}
    series={[
      { name: "Views", values: days.map((d) => d.views) },
      { name: "Reads", values: days.map((d) => d.reads) },
    ]}
  />
);
```

Group them with `by`. Each row has what it's about under that name, such as `row.source`, then `views`, `visits`, `reads`, the average `seconds` and how far down they got as `depth`:

| `by` | What you get |
|---|---|
| `day` | In order. Days nobody came are left out |
| `page` | With its `title`, `url` and `id` |
| `source` | `search`, `social`, `ai`, `email`, `referral`, `internal` or `direct` |
| `site` | Such as Google |
| `campaign`, `device` | `phone`, `tablet` or `computer` |
| `cameFrom` | The page of your site before |
| `depthRange`, `timeRange` | How far down, and how many minutes |
| `leftOut` | What wasn't counted, such as robots |

The rows with the most views come first. Put something else first with `sort`: `{ reads: -1 }`, or `visits`, `readRate`, `seconds` or `depth`. Days and ranges stay in order.

With `day` and `page`, each row has your events too.

Narrow it with `query`, such as `{ type: "posts" }` or `{ id: doc.id }`, and with `source` or `cameFrom`. This doesn't work in a widget, which would be out of date after every reader.
