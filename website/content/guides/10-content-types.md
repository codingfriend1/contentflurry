---
title: Your own content types
section: Build
order: 14
summary: Add types like events, recipes or books, with their own fields and addresses.
---
Besides posts, pages, categories and tags, a site can have its own types. Add them to `types` in `contentflurry.config.ts`:

```ts
import { f, type } from "@contentflurry/schema";

export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "./theme",
  plugins: [],
  types: {
    event: type.collection({
      route: "/events/:slug",
      title: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ from: "title", unique: true, required: true }),
        startsAt: f.datetime({ indexed: true }),
        place: f.text(),
        cover: f.media({ accept: ["image/*"] }),
        description: f.richText(),
      },
    }),
  },
};
```

Restart the site and **Event** appears under **Content**, with a form built from its fields. Claude can read and draft events too.

## Collections and singletons

- `type.collection` is for many items (events, recipes). Give it a `route` so each item gets its own address, or leave it out for items that only appear inside other pages.
- `type.singleton` is for one item, like site settings or a footer.

## Field kinds

| Field | For |
|---|---|
| `f.text()` | A line of text, or many with `{ multiline: true }` |
| `f.richText()` | Formatted text with the visual editor |
| `f.slug()` | The address part, filled from another field with `{ from: "title" }` |
| `f.number()`, `f.int()`, `f.boolean()` | Numbers and yes/no |
| `f.enum(["draft", "final"])` | One of a fixed list |
| `f.datetime()` | A date and time |
| `f.url()` | A checked web address |
| `f.media()` | An image or file from the media library |
| `f.reference("category", { many: true })` | Links to other items |

Add `{ indexed: true }` to fields you sort or filter by, and `{ required: true }` or `{ unique: true }` where needed.

To show your type on the site, give it a layout in your theme: the layout's name is the type's name. See [Build a theme](/guides/build-a-theme).
