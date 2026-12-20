---
title: Content in a plugin
section: Plugins
order: 34
summary: Keep what people send, or bring a whole kind of content with pages of its own.
---
A plugin's types are [content types](/docs/content-types) named after it. This one is private, for what visitors send:

```ts
types: {
  guestbook_entry: type.collection({
    title: "message",
    fields: { message: f.text({ required: true, multiline: true }) },
  }),
},
```

Use it as `content.guestbook_entry`, with no permission needed. The owner finds what's in it under **Plugins**. Themes, Claude and other plugins can't read it unless the owner says so.

## Who can see it

| Write | And you get |
|---|---|
| *nothing* | Private |
| `route: "/recipes/:slug"` | A page for each one, in search, the sitemap and the web API |
| `shown: true` | No pages, but anyone can read it once it's published, such as testimonials |

**Decide before anyone uses it.** A type that kept things in private stays private, even if a later version changes this, since what's there may be about people.

## Bring content with pages

```tsx plugins/recipe/plugin.tsx
import { definePlugin, f, type } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "recipe",
  version: "1.0.0",
  description: "Adds recipes, each with a page that says how long it takes.",
  types: {
    recipe: type.collection({
      route: "/recipes/:slug",
      title: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ from: "title", unique: true, required: true }),
        excerpt: f.text({ multiline: true, label: "Summary" }),
        cover: f.media({ accept: ["image/*"] }),
        minutes: f.int({ min: 1, label: "Minutes it takes" }),
        body: f.richText(),
      },
    }),
  },
  widgets: {
    time: {
      areas: ["article.start"],
      render: ({ doc }) => (doc?.type === "recipe" ? <p>Ready in {doc.minutes} minutes</p> : null),
    },
  },
});
```

- **The theme draws the page**: the title, the text and your widgets. Add what's special, such as the minutes, as a widget.
- **Use `excerpt` and `cover`** for a summary and a picture. Search results and link previews pick those up.
- **What people wrote outlives the plugin.** When it's removed, its content and pages stay.
- **It can take over what the site has.** If the owner already has a type with the same name, such as from WordPress, yours takes it over with everything in it. They're told first.

## Keep it up to date

A [schedule](/docs/events-and-schedules) can bring items from a service: `create` and `publish` add one, `update(id, { title })` changes a draft, and `remove(id)` takes one away.

## Small things

For something like when you last synced, use `storage`. It needs no permission:

```ts
const since = storage.get("last-sync") ?? "2026-01-01";
storage.set("last-sync", now);
```

It keeps anything that can be JSON, up to 100,000 characters for a key and 200 keys. `null` forgets it. Never put anything about a person there, because it wouldn't go when they ask to be erased.
