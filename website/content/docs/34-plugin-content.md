---
title: Content in a plugin
section: Plugins
order: 34
summary: Keep what people send, or bring a whole content type with pages of its own.
---
`content` describes what your plugin brings, the same way as in [`contentflurry.config.ts`](/docs/content-types). Each name starts with your plugin's, so two plugins can't clash. This one is private, for what visitors send:

```ts
content: {
  guestbook_entry: {
    titleField: "message",
    fields: { message: f.text({ required: true, multiline: true }) },
  },
},
```

**Only for content your plugin brings itself.** To work with what the site has already, such as its posts, leave `content` out and [read it](/docs/reading-and-writing).

Use it as `content.guestbook_entry`. Your plugin can read, create, change and delete everything that it brings itself, with no permission needed. While a page is drawn it can only read. Themes, Claude and other plugins can't read it unless the owner says so.

**In the admin** it has its own page under **Plugins**, here called “Guestbook entries”. The owner can read, search, trash and download what's there, but not edit it, since it's what visitors sent. What has a `url` or is `public` is under **Content** instead, and is written and published like a post.

## When the plugin is off or removed

What people sent is never deleted with a plugin:

| Your plugin is | What's in its content |
|---|---|
| Turned off | Stays. The owner can read it, and your code doesn't run |
| Removed in the admin | Stays, and the owner still finds it under **Plugins**. A type with nothing in it goes |
| Added again | Your plugin finds everything as it was |
| A folder that's taken out of the site | Stays in the database, and shows again when the folder is back |

## Who can see it

| Write | And you get |
|---|---|
| *nothing* | Private |
| `url: "/recipes/:slug"` | A page for each one, in search, the sitemap and the web API |
| `public: true` | No pages, but anyone can read it once it's published, such as testimonials |

**Decide before anyone uses it.** A type that kept things in private stays private, even if a later version changes this, since what's there may be about people.

## Bring content with pages

```tsx plugins/recipe/plugin.tsx
import { definePlugin, f } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "recipe",
  version: "1.0.0",
  description: "Adds recipes, each with a page that says how long it takes.",
  content: {
    recipe: {
      url: "/recipes/:slug",
      titleField: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ from: "title", unique: true, required: true }),
        excerpt: f.text({ multiline: true, label: "Summary" }),
        cover: f.media({ accept: ["image/*"] }),
        minutes: f.int({ min: 1, label: "Minutes it takes" }),
        body: f.richText(),
      },
    },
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
