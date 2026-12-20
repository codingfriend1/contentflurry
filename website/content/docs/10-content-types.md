---
title: Content types
section: Content
order: 10
summary: Describe what your site holds, such as events or books, and get an editor, pages, search and an API for it.
---
A content type is a name and a list of fields. You describe it once, in `contentflurry.config.ts`:

```ts contentflurry.config.ts
import { f } from "@contentflurry/schema";

export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-starter",
  plugins: [],
  content: {
    events: {
      label: "Events",
      one: "Event",
      url: "/events/:slug",
      titleField: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ from: "title", unique: true, required: true }),
        startsAt: f.datetime({ indexed: true }),
        place: f.text(),
        cover: f.media({ accept: ["image/*"] }),
        description: f.richText(),
      },
    },
  },
};
```

Restart the site. **Events** is now under **Content**, each event has a page at `/events/my-event`, and code finds them with `content.events`.

> **No code needed:** you can also [make a type in the admin](/guides/content-types). Describe it in code when you keep your site in Git, or want full control.

## Who can see it

One line decides it:

| Write | And you get |
|---|---|
| `url: "/events/:slug"` | A page for each one, which everyone can read |
| `public: true` | No pages, but themes can show them, such as testimonials |
| *neither* | Private: only people who manage the site, such as messages from a form |
| `single: true` | Only one of it, such as a footer |

## All the options

| Option | What it does |
|---|---|
| `label`, `one` | What the admin calls several and one. Left out, they're made from the name |
| `titleField` | The field that names an item in lists and search |
| `fields` | [Its fields](/docs/fields) |
| `personal` | Each item is about one person, such as an order: `{ emailField, otherFields, deleteAfterDays, keepForTax }`. It names the item's own fields about them, which are emptied when they ask to be erased. [See what stays and what goes](/docs/orders-and-stock#an-order) |

## Link types together

A reference points to another type. This gives each event its speakers:

```ts
speakers: f.reference("speakers", { many: true }),
```

Then follow it from either side:

```ts
const speakers = await event.related("speakers");
const events = await speaker.related("events");
```

Next: [pick the right field](/docs/fields), or [draw the page](/docs/layouts).
