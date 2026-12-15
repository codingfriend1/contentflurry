---
title: Build a theme
section: Build
order: 15
summary: Layouts in JSX, data from the site, and a sandbox that keeps visitors safe.
---
A theme decides how your site looks. It's a folder of TSX files (JSX with TypeScript), written like React components, plus a stylesheet. Start from a copy of a built-in theme:

```bash
cp -r themes/starter ~/my-site/theme
```

and set `theme: "./theme"` in your site's settings file.

## The entry file

`theme/index.tsx` names a document shell and a layout for each kind of page:

```tsx
import { defineTheme } from "@contentflurry/theme-sdk";
import { Shell } from "./components/Shell.tsx";
import { Article, Home, NotFound, Page } from "./layouts/index.tsx";

export default defineTheme({
  Document: Shell,
  layouts: { home: Home, post: Article, page: Page, notFound: NotFound },
});
```

Layouts are chosen by content type (`post`, `page`, `event`), plus `home`, `notFound`, an optional `search` and an optional `default` for types without their own.

## A layout

```tsx
import { formatDate, type LayoutProps, RichText } from "@contentflurry/theme-sdk";

export function Article({ ctx, doc }: LayoutProps) {
  if (!doc) return null;
  return (
    <article>
      <h1>{String(doc.data.title)}</h1>
      <p>{formatDate(doc.data.publishedAt)}</p>
      <RichText value={doc.data.body} />
    </article>
  );
}
```

## Reading content

Layouts get `ctx`, which reads the site's published content:

- `ctx.query("post", { orderBy: ["publishedAt", "desc"], limit: 10 })` lists items.
- `ctx.get(id)` and `ctx.bySlug("page", "about")` fetch one.
- `ctx.media(doc.data.cover)` gives an image's address, size and alt text.
- `ctx.site` holds site settings; `ctx.path` is the current address.

The SDK also has `RichText`, `headings` (for a table of contents), `readingTime`, `plainText`, `formatDate`, `Video` and `Highlight`.

## Styles and fonts

`theme/styles.css` is served at `/_theme/styles.css`. Use `--cf-color-*` and `--cf-font-*` CSS variables for colors and fonts, and offer three style kits the owner picks from under **Design → Style**: blocks like `[data-cf-kit="night"] { --cf-kit-name: "Night"; --cf-color-background: #14171c; … }`. The first kit should match your `:root` values. Keep text and links at a contrast of at least 4.5 to 1 in every kit.

## Options

A theme can offer a few layout choices in `theme/theme.json`. Each is a switch or a choice between named layouts, and the owner sets them under **Design → Style**:

```json
{
  "options": {
    "header": { "type": "choice", "label": "Header", "choices": { "split": "Name left, menu right", "centered": "Centered" }, "default": "split" },
    "showReadingTime": { "type": "boolean", "label": "Show reading time", "default": true }
  }
}
```

Layouts read the values as `ctx.options.header` and `ctx.options.showReadingTime`. A value is always one the theme declared, or its default. Turning options into classes on `<body>` keeps most of them to a line of CSS. Fonts go in `theme/fonts/` as `.woff2` files.

## The sandbox

Themes run in a WebAssembly sandbox: no files, no network, no clock (use `ctx.now`), and a time and memory limit. Every read goes through the site, which is how pages are cached and updated when content changes. A theme can't reach anything a visitor shouldn't see.

## With Claude

Ask Claude to change your theme. It proposes a complete new version, the site checks that it compiles and renders, and you preview it and switch to it under **Design → Theme**. You can switch back at any time.
