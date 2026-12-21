---
title: Building blocks
section: Learn
order: 2
summary: Every part you can build with, each in a few lines. Skim it once, then come back when you need one.
---
There are three places to put code. Start with the question on the left.

| I want to… | It belongs in |
|---|---|
| Keep a new kind of thing, such as events | [Content types](#content-type) |
| Change how something looks | [A theme](#layout) |
| Add something visitors or editors can use | [A plugin](#widget) |
| Work with the site from another app | [The web API](#web-api) |

**A few words used everywhere here:** the *owner* is whoever runs the site, a *visitor* is anyone who opens it, and the *admin* is where the owner writes, at `/admin`.

New to how these work together? See [How it fits together](/docs/how-it-fits-together).

## Everywhere

### Content type

What your site holds. You get an editor, pages, search and an API for it.

```ts
events: {
  label: "Events",
  one: "Event",
  url: "/events/:slug",
  titleField: "title",
  fields: {
    title: f.text({ required: true }),
    slug: f.slug({ from: "title", unique: true, required: true }),
    startsAt: f.datetime({ indexed: true }),
  },
}
```

[Content types](/docs/content-types) · [Fields](/docs/fields)

### Finding content

The same in themes and plugins.

```ts
const next = await content.events.find({
  query: { startsAt: { $gt: now } },
  sort: { startsAt: 1 },
  limit: 5,
});
```

[Read and write content](/docs/reading-and-writing)

## In a theme

### Layout

How one kind of page looks.

```tsx
export function Event({ doc }: LayoutProps) {
  return <h1>{doc?.title}</h1>;
}
```

[Layouts](/docs/layouts)

### Theme setting

Something the owner can change without code, with a live preview. It goes in `theme.json`.

```json
{
  "options": {
    "wide": { "kind": "boolean", "label": "Use the whole width", "default": false }
  }
}
```

[Theme settings](/docs/theme-settings)

### Slot

A place where plugins can show something.

```tsx
<Slot name="article.end" />
```

[Blocks and plugin places](/docs/blocks-and-places)

### Interactive part

The only code that runs in the visitor's browser, for a calculator or a quiz. Plugins can have them too.

```tsx
<Interactive part="savings" title="Savings calculator" props={{ rate: 4 }} />
```

[Interactive parts](/docs/interactive-parts)

## In a plugin

### Widget

Something it shows on pages.

```tsx
widgets: {
  hello: { areas: ["footer"], render: () => <p>Hello!</p> },
}
```

[Widgets](/docs/widgets)

### Action

What happens when someone sends a form.

```ts
actions: {
  join: async ({ req, user }) => {
    await user.subscribe(req.form().email);
    return { message: "Check your inbox!" };
  },
}
```

[Forms and actions](/docs/forms-and-actions)

### Something to count

Hearts, stars, downloads or "Did this help?". Each time counts, or each person once.

```ts
insights: { hearts: { label: "Hearts", onePer: "browser" } }
```

[Count what people do](/docs/count-what-people-do)

### Plugin setting

Something the owner can change, such as the words it shows.

```ts
settings: {
  greeting: f.text({ label: "Greeting", default: "Hello!" }),
}
```

[Plugin settings](/docs/plugin-settings)

### Event

Do something when something happens.

```ts
events: {
  "posts.published": ({ doc, log }) => log(`${doc?.title} is live`),
}
```

### Schedule

Do something every hour, day or week.

```ts
schedules: {
  digest: { every: "week", on: "monday", at: "08:00", run: sendDigest },
}
```

[Events and schedules](/docs/events-and-schedules)

### Service and webhook

Call another company's API with a service, and hear back from it with a webhook. The owner types in the key, and your code never sees it. [Which is which?](/docs/how-it-fits-together#what-a-webhook-is)

```ts
services: {
  mailer: { host: "api.example.com", why: "add people to your mailing list", key: {} },
}
```

[Other services](/docs/services)

### People, groups and email

```ts
const supporters = groups.get("supporters");
await supporters.members.add([{ email, until: "2027-12-31" }]);
await user.email({ subject: "Thank you", text: "You're in!" });
```

[People, groups and email](/docs/people-and-email)

### Admin page

A page of your own in the admin, with charts.

```tsx
admin: {
  sales: {
    title: "Sales",
    render: () => <Chart.Stat label="Sold" value={120} previous={95} />,
  },
}
```

[Admin pages](/docs/admin-pages)

### Check

Warn before something is published.

```ts
before: {
  "publish:posts": ({ doc }) => {
    if (!doc?.cover) return "Add a cover picture.";
  },
}
```

[Checks and rules](/docs/checks-and-rules)

## From outside

### Web API

```bash
curl -H "Authorization: Bearer YOUR_KEY" https://example.com/api/v1/content/events
```

[Web API](/docs/web-api)

### Outgoing webhook

Your site tells another tool when something goes live.

[Webhooks](/docs/webhooks)

### AI agents

Claude and others work with your site through MCP, with permissions you choose.

[AI agents](/guides/ai-agents)
