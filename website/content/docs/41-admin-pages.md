---
title: Admin pages
section: More for plugins
order: 41
summary: A page of your own in the admin, with charts and tables that already look right.
---
```tsx plugins/tally/plugin.tsx
import { Chart, definePlugin, Layout } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "tally",
  version: "1.0.0",
  description: "Shows how many posts you publish.",
  admin: {
    counts: {
      title: "Counts",
      render: async ({ req, content }) => {
        const featured = req.query("only") === "featured";
        const all = await content.posts.find({ limit: 200 });
        const posts = all.filter((post) => !featured || post.featured);
        const years = posts.map((post) => String(post.publishedAt).slice(0, 4));
        const bars = [...new Set(years)].map((name) => ({
          name,
          value: years.filter((y) => y === name).length,
        }));
        return (
          <section>
            <Layout.Choices
              label="Which posts"
              choices={[
                { label: "All", href: "?", current: !featured },
                { label: "Featured", href: "?only=featured", current: featured },
              ]}
            />
            <Chart.Stats>
              <Chart.Stat label="Posts" value={posts.length} />
            </Chart.Stats>
            <Chart.Bars label="Posts each year" bars={bars} />
          </section>
        );
      },
    },
  },
});
```

It's in the menu, at `/admin/plugins/tally/pages/counts`. A link that starts with `?` goes to the same page, and `req.query("only")` reads it. Check it, since whoever opens the page can type it.

## Charts

| | For |
|---|---|
| `<Chart.Line label x series />` | Values over time |
| `<Chart.Bars label bars />` | Comparing amounts |
| `<Chart.Split label parts />` | The parts of one whole. `compact` fits in a table |
| `<Chart.Stat label value previous />` | One number, with the change since before. Put several in `<Chart.Stats>` |
| `<Chart.Meter value max />` | A short bar in a table |

Each has its numbers in a table too, for screen readers.

## Layout

| | For |
|---|---|
| `<Layout.Card title more>` | A card with a title, and a link for more |
| `<Layout.Columns>` | Cards side by side on wide screens |
| `<Layout.Choices label choices />` | A row of links where one is chosen |
| `<Layout.Table columns rows />` | A table. `{ label: "Views", numbers: true }` lines numbers up on the right. Add `href: "?sort=views"` to make the heading a link, and `sorted: true` to the column it's sorted by |

## Good to know

- **Only show things there.** It's drawn each time someone opens it, so don't create or change anything. It can't wait for another service.
- **Who sees it:** the owner and managers. For editors, tick **open plugins' own pages** under **Staff → Roles**. A page of a plugin that sees views or reads is for the owner and managers only.
- **Your plugin reads with its own permissions**, so the page can show people more than their role lets them open.
