---
title: Theme reference
section: Reference
order: 92
summary: What a layout gets, and every component and helper. New to it? Start with “Your first theme”.
---
```tsx
import { type LayoutProps, RichText } from "@contentflurry/theme-sdk";

export function Post({ doc }: LayoutProps) {
  if (!doc) return null;
  return (
    <article>
      <h1>{doc.title}</h1>
      <RichText value={doc.body} />
    </article>
  );
}
```

## What a layout gets

| Name | What it is |
|---|---|
| `doc` | What the page is about, with its fields on it. Null on `home`, `search` and `notFound` |
| `content` | [The site's content](/docs/content-api), to read what's live |
| `media.get(id)` | `url`, `alt`, `width`, `height`, `mime` and `srcset`, or null |
| `options` | What the owner chose in your theme's settings. |
| `branding` | What visitors see about the site: `title`, `tagline`, `logo` |
| `user.isSignedIn` | True or false. Null on a site without members |
| `insights.get(doc.id)` | `views`, `visits`, `reads`, `likes` and what plugins count, as of the last ten minutes |
| `search` | On the search page: `query`, `results`, `close` and `more` |
| `view` | What's after `?view=`, or "" |
| `more` | How far each list is opened. `<ShowMore>` reads it for you |
| `path`, `locale` | The page's address, or null when there's no page there, and its language |
| `now`, `today` | The time it was drawn (UTC), and the day where the site is |
| `static` | True when the site is exported as files, so there's no search and no forms |

`Document` gets these too, with `title` and `children`.

## What a theme has

```tsx
export default defineTheme({
  Document: Shell,
  layouts: { home: Home, notFound: NotFound, posts: Post, default: Page },
});
```

| Key | What it is |
|---|---|
| `Document` | The whole HTML page around a layout |
| `layouts` | One for each content type, and `home`, `notFound`, `list`, `search` and `default` |
| `title` | `({ doc, branding }) => "…"`, for the browser's tab |
| `blocks` | [How your own blocks are drawn](/docs/blocks-and-places#make-a-block) |

## Components

| | What it shows |
|---|---|
| `<RichText value={doc.body} />` | Formatted text, with its blocks |
| `<Slot name="article.end" />` | [What plugins put there](/docs/blocks-and-places) |
| `<Comments doc={doc} />` | Comments, and the form. Nothing while they're off |
| `<ShowMore name="latest" step={9} items={…}>` | A list that grows. Also `as`, `class` and `label` |
| `<Video url={…} title={…} thumb={…} />` | A YouTube or Vimeo video, which loads once someone presses it |
| `<Interactive part="savings" title="…" props={…} height={120}>` | [A part that runs in the browser](/docs/interactive-parts) |
| `<Fresh part="open-now" seconds={60} props={…}>` | A part that's drawn again by itself |
| `<Highlight text={result.snippet} />` | A search result, with the words it matched marked |

## Helpers

| | What you get |
|---|---|
| `await mainMenu()` | The owner's menu: `[{ label, href, children }]` |
| `headings(doc.body)` | `[{ id, text, level }]`, for a table of contents |
| `readingTime(doc.body)` | Minutes. It takes a number of words too |
| `plainText(doc.body, 160)` | The start of it as plain text |
| `formatDate(doc.publishedAt)` | A date in the style the owner chose |
| `formatMoney(doc.price, "USD")` | `$12.50` |
| `commentsOf(doc)` | `{ count, open, threads }`, or null while they're off |

## Files

| | |
|---|---|
| `theme/index.tsx` | The theme itself |
| `theme/theme.json` | Its name, [settings](/docs/theme-settings), blocks and places |
| `theme/styles.css` | Served at `/_theme/styles.css` |
| `theme/fonts/` | `.woff2` files, served at `/_theme/fonts/` |
| `theme/interactive/` | Parts that run in the browser |
| `theme/fresh/` | Parts that are drawn again by themselves |
| `theme/email.tsx` | [The email to subscribers](/docs/comments-search-email#the-email-to-subscribers) |
