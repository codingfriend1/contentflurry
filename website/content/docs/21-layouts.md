---
title: Layouts
section: Themes
order: 21
summary: One function for each kind of page. It gets the content and returns HTML.
---
```tsx theme/layouts/Event.tsx
import { formatDate, type LayoutProps, RichText } from "@contentflurry/theme-sdk";

export async function Event({ doc, media }: LayoutProps) {
  if (!doc) return null;
  const cover = media.get(doc.cover);
  const speakers = await doc.related("speakers");

  return (
    <article>
      <h1>{doc.title}</h1>
      <p>{formatDate(doc.startsAt)}</p>
      {cover && <img src={cover.url} srcset={cover.srcset} alt={cover.alt} />}
      <RichText value={doc.description} />
      <p>With {speakers.map((s) => s.name).join(", ")}</p>
    </article>
  );
}
```

Then say which content it's for, by the type's name:

```tsx theme/index.tsx
import { defineTheme } from "@contentflurry/theme-sdk";
import starter from "./index.original.tsx";
import { Event } from "./layouts/Event.tsx";

export default defineTheme({
  ...starter,
  layouts: { ...starter.layouts, events: Event },
});
```

## What a layout gets

One object. Take what you need:

| Name | What it is |
|---|---|
| `doc` | What the page is about, with its fields on it: `doc.title` |
| `content` | [The site's content](/docs/reading-and-writing). A theme can only read, and only what's live |
| `media` | `media.get(doc.cover)` gives an image's `url`, `alt`, `width`, `height` and `srcset`, or null |
| `options` | What the owner chose in [your theme's settings](/docs/theme-settings) |
| `branding` | What visitors see about the site, such as `title` and `tagline` |
| `user.isSignedIn` | Whether the visitor is a member who signed in. Never who. Null on a site without members |
| `path`, `locale`, `now`, `today` | The address, the language, and the time and day it's drawn |

More for special pages: [`view`](/docs/lists#more-than-one-order), [`search`](/docs/comments-search-email#search), `insights` and `static`. The [theme reference](/docs/theme-api) has them all.

## Names with a meaning

Besides a layout for each type, there are a few special ones. Starter has them all, so add only what you want to change:

| Layout | For |
|---|---|
| `home` | The front page |
| `notFound` | A page that isn't there |
| `list` | A page that lists everything of a type, such as `/events`. Use `await doc.related("items", { limit: 20 })` |
| `search` | [Search results](/docs/comments-search-email#search) |
| `default` | Any type without a layout of its own |

`Document` is the whole HTML page around a layout, with `title` and `children`.

## Components can fetch

Any component can be `async`, so a list can find its own posts:

```tsx
async function Latest({ content }: Pick<LayoutProps, "content">) {
  const posts = await content.posts.find({ sort: { publishedAt: -1 }, limit: 3 });
  return (
    <ul>
      {posts.map((post) => (
        <li key={post.id}>
          <a href={post.url}>{post.title}</a>
        </li>
      ))}
    </ul>
  );
}
```

## Ready-made pieces

All from `@contentflurry/theme-sdk`:

| | |
|---|---|
| `<RichText value={doc.body} />` | Formatted text, with every block from the editor |
| `headings(doc.body)` | For a table of contents |
| `readingTime(doc.body)` | In minutes |
| `plainText(doc.body, 160)` | The start of it, as plain text |
| `formatDate(doc.publishedAt)` | In the time zone and style the owner chose |
| `formatMoney(doc.price, "USD")` | `1250` becomes `$12.50` |
| `await mainMenu()` | The menu the owner made, with its dropdowns |
| `<Video url={…} title={…} />` | YouTube or Vimeo, which loads only after someone presses it |

## Fields the owner added

The owner can add fields in the admin. They may be empty, or not there on another site, so check first:

```tsx
{doc.in_short && <p class="in-short">{doc.in_short}</p>}
```

The name to use is on the **Content → Content types** page.

Next: [show lists](/docs/lists).
