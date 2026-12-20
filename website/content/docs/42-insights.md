---
title: Insights
section: Plugins
order: 42
summary: How often something was read, liked or shared. Only ever totals, never who.
---
Every number about an item is in one place:

```ts
await insights.get(doc.id);
// { views: 3400, reads: 2100, likes: 48, shares: 12,
//   votes: { hearts: 48 }, polls: { helped: { clear: 9 } } }
```

- **Your own votes, polls and tallies need no permission.** The owner approves the rest, such as views and reads.
- **A view** is someone who was really there for 30 seconds, once the owner [turns that on](/guides/readers). **A read** is when they got most of the way down.
- **Another plugin's** have its name in front: `votes["reactions:hearts"]`.

## What has the most

```ts
const top = await insights.find({ sort: { "votes.hearts": -1 }, limit: 10 });
```

Each has its `title`, `url` and totals.

## Keep a tally

To count something yourself, name it in `insights`:

```ts
insights: { shares: {} },
actions: {
  share: async ({ doc, insights }) => {
    if (doc) await insights.add(doc.id, "shares");
  },
},
```

`insights.add(id, "shares", 5)` adds more at once, and `insights.subtract` takes away. You can't add to views, reads or votes.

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

Group them with `by`. Each row has what it's about under that name, such as `row.source`, then `views`, `reads`, the average `seconds` and how far down they got as `depth`:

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

Narrow it with `query`, such as `{ type: "posts" }` or `{ id: doc.id }`, and with `source` or `cameFrom`. This doesn't work in a widget, which would be out of date after every reader.
