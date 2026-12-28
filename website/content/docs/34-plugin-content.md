---
title: Content in a plugin
section: Plugins
order: 34
summary: Keep what people send, or bring a whole content type with pages of its own.
---
`content` describes what your plugin brings, the same way as in [`contentflurry.config.ts`](/docs/content-types). This one is private, for what visitors send:

```ts
content: {
  entry: {
    managedBy: "plugin",
    titleField: "message",
    fields: { message: f.text({ required: true, multiline: true }) },
  },
},
```

**Only for content your plugin brings itself.** To work with what the site has already, such as its posts, leave `content` out and [use it by its name](/docs/reading-and-writing): `content.posts`.

In a plugin called `guestbook`, that's `content.plugins.guestbook.entry`:

```ts
await content.plugins.guestbook.entry.create({ message });
```

It's the same name in a theme and in `doc.type`, which is `"plugins.guestbook.entry"`. A dash in the plugin's name is `_`.

- **Your plugin needs no permission** to read and change what it brings. While a page is drawn, it can only read.
- **Themes, Claude and other plugins** can't read it unless the owner says so.

## Where it is in the admin

`managedBy` says who looks after it:

| Write | Where the owner finds it |
|---|---|
| *nothing*, or `managedBy: "admin"` | Under **Content**, next to posts and pages. People add and edit it in a form made from its fields |
| `managedBy: "plugin"` | Under **Plugins**. People read, search, trash and download it there, and only your plugin adds and changes it |

**Use `"plugin"` for what your plugin fills itself**, such as what visitors sent or what it brought from a service:

```ts
entry: {
  managedBy: "plugin",
  titleField: "message",
  fields: { message: f.text({ required: true, multiline: true }) },
},
```

![The admin's menu with Plugins open. Under it are Installed plugins and Guestbook entries, and beside it a list of three messages with a search and a Download CSV button.](../images/plugin-content-private.png)

**Leave it out for what people write**, such as recipes:

![The admin's menu with Content open. Cooked recipes is in it after Pages, Posts, Categories and Tags, and beside it a list of three live recipes with a New cooked recipe button.](../images/plugin-content-pages.png)

It only changes where people work with it. [Who can see it](#who-can-see-it) and whether it has drafts don't depend on it.

They're named after the plugin and the type. For another name, add `label: "Recipes"` and `one: "Recipe"` beside `titleField`.

## When the plugin is off or removed

What people sent is never deleted with a plugin:

| Your plugin is | What's in its content |
|---|---|
| Turned off | Stays. The owner can read it, and your code doesn't run |
| Removed in the admin | Stays, and the owner still finds it where it was. A type with nothing in it goes |
| Added again | Your plugin finds everything as it was |
| A folder that's taken out of the site | Stays in the database, and shows again when the folder is back |

## Who can see it

| Write | And you get |
|---|---|
| *nothing* | Private |
| `route: "/recipes/:slug"` | A page for each one, in search, the sitemap and the web API |
| `drafts: true` | No pages, but with drafts, versions and publishing like a post, such as testimonials |

**Decide before anyone uses it.** A type that kept things in private stays private, even if a later version changes this, since what's there may be about people.

## Bring content with pages

```tsx plugins/cooked/plugin.tsx
import { definePlugin, f } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "cooked",
  version: "1.0.0",
  description: "Adds recipes, each with a page that says how long it takes.",
  content: {
    recipe: {
      route: "/cooked/:slug",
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
      render: ({ doc }) => (doc?.type === "plugins.cooked.recipe" ? <p>Ready in {doc.minutes} minutes</p> : null),
    },
  },
});
```

- **The theme draws the page**: the title, the text and your widgets. Add what's special, such as the minutes, as a widget.
- **Use `excerpt` and `cover`** for a summary and a picture. Search results and link previews pick those up.
- **What people wrote outlives the plugin.** When it's removed, its content and pages stay.
- **Give it an address of its own.** If the site has `/recipes/` already, two recipes can't both be at `/recipes/soup`.
- **The owner can move what they have into it**, such as recipes from WordPress: [Move everything to another type](/guides/content-types#rename-combine-or-remove-a-type).

## Keep it up to date

A [schedule](/docs/events-and-schedules) can bring items from a service: `create` and `publish` add one, `update(id, { title })` changes a draft, and `remove(id)` takes one away.

## Small things

For something like when you last synced, use `storage`. It needs no permission:

```ts
const since = storage.get("last-sync") ?? "2026-01-01";
storage.set("last-sync", now);
```

It keeps anything that can be JSON, in up to 200 keys of 100,000 characters. `null` forgets one.

> Never put anything about a person there. It wouldn't go when they ask to be erased.
