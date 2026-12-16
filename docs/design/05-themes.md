# 05 — Themes

> **Where this stands (2026-12-15).** Built: layouts and components in TSX, plugin slots, two themes (Starter and Editorial), and owner settings declared in `theme.json` (D-049, D-051, D-052), which replaced `tokens.json` and the manifest below. Themes can suggest types and plugins (D-061), and Claude can propose versions (D-032). A theme can be updated from the admin, keeping what Claude changed (D-097). A slot can hold the theme's own version of what a plugin shows (D-119), and the owner chooses which plugins show in which slot (D-122), so `slots` in the manifest below isn't needed. Editorial is the flagship and the one to copy from (D-120). Any theme on npm can be looked up, previewed and used from the admin (D-121). Callouts, banners, buttons and rows of features come with the editor, and themes style them (D-123). Plugins' pieces can go in the text too (D-124). Interactive parts go in `interactive/` (D-127). `<Comments>` from the SDK draws comments (D-137). Still to come: blocks of a theme's own, overrides, `theme check` and `theme snapshot`. To build one today, follow the [theme guide](https://contentflurry.com/guides/build-a-theme). Decisions: [decisions.md](../decisions.md).

A theme is a package of components, layouts, block renderers, design tokens and assets. It is code that runs in a sandboxed render worker (see [02-architecture.md](02-architecture.md#render-workers-packagesrender)). It has no network or filesystem access at runtime.

## Package structure

```
themes/starter/
├─ theme.ts            # manifest
├─ routes.ts           # route → layout mapping
├─ tokens.json         # design tokens (W3C Design Tokens format)
├─ layouts/            # Home.tsx, Article.tsx, Page.tsx, BlogIndex.tsx, NotFound.tsx …
├─ components/         # Header.tsx, Footer.tsx, PostCard.tsx, Nav.tsx …
├─ islands/            # interactive components (menu toggle, search box)
├─ styles/             # global.css (resets, base typography)
├─ locales/            # en.json … theme UI strings
└─ assets/             # fonts, icons, images
```

### Manifest

```ts
// theme.ts
import { defineTheme } from "@contentflurry/theme-sdk";
export default defineTheme({
  name: "@contentflurry/theme-starter",
  version: "1.0.0",
  core: "^1.0",
  supports: { types: ["post", "page", "category"], locales: "any" },
  slots: ["header", "footer", "article.after", "sidebar"],   // where plugin fragments may appear
  overridable: ["Header", "Footer", "PostCard", "Hero"],     // public component API
});
```

## Design tokens

- `tokens.json` follows the W3C Design Tokens Community Group format. Tokens are grouped: `color`, `font`, `size`, `space`, `radius`, `shadow`, `motion`, `layout`.
- At build time, tokens become CSS custom properties (`--color-accent`), typed TypeScript constants, and a JSON Schema for the admin's Design screen.
- Each token can be marked `editable` with constraints: a color must meet contrast against its paired token, a font must be one of the bundled families, a size stays within a range.
- **Site owners edit token values in the admin** (Design → Colors and type). Values are stored in the `design` singleton, so they get drafts, preview and history, and they survive theme updates.
- Contrast is checked live in the admin. Choices that fail WCAG AA for text pairs are blocked with an explanation and a suggested fix.
- Dark mode is a token set (`modes: { light, dark }`), not separate CSS.

## Components and layouts

- Components are Preact function components rendered on the server.
- Props are typed from the generated content types (`Post`, `Page`), so `post.author.name` autocompletes and a typo fails `contentflurry build`.
- Layouts are components that receive `{ ctx, doc }` and return the page body. A root `Document` component renders `<html>`, `<head>` (core injects SEO tags, canonical URL, structured data and asset links), and the body.

```tsx
// layouts/Article.tsx
import { Picture, RichText, Slot, type LayoutProps } from "@contentflurry/theme-sdk";
import type { Post } from "@contentflurry/types";

export default async function Article({ ctx, doc }: LayoutProps<Post>) {
  const related = await ctx.query("post")
    .where({ categories: { contains: doc.categories[0]?.id }, id: { ne: doc.id } })
    .orderBy("publishedAt", "desc").limit(3).all();
  return (
    <article class="article">
      <h1>{doc.title}</h1>
      {doc.cover && <Picture media={doc.cover} sizes="(min-width: 60rem) 60rem, 100vw" priority />}
      <RichText value={doc.body} />
      <Slot name="article.after" doc={doc} />
      <RelatedPosts posts={related} />
    </article>
  );
}
```

## Overrides instead of child themes

- A site (or an agency's site kit) can override any component listed in `overridable` by placing a file in `overrides/` with the same name.
- `contentflurry build` checks the override's props against the original's exported prop types. If a theme update changes a component's props, the build fails with a clear message naming the override and the change, instead of silently breaking.
- Overrides can wrap the original: `import { Original } from "@contentflurry/theme-sdk/original"`.
- Token overrides (defaults for a client kit) live in `overrides/tokens.json`.

## Blocks

*Built differently (D-123, D-136).* Callouts, banners, buttons and rows of features are core blocks every theme styles. A theme adds its own by naming them in `theme.json` under `blocks`, with what a new one starts with, and can draw them with a component under `blocks` in `defineTheme`.

- A theme's block is a named box of ordinary blocks (`themeBlock` with a `name`), typed into in place, and `::: name` in Markdown. It has no fields, so there's no side panel and no second editor.
- A theme that doesn't have the block draws what's in it. The editor keeps the box and says so.
- **Not built:** blocks with fields of their own, showing the theme's own look inside the editor (Preview does that), and ready-made patterns of several blocks.

## Islands

*As built:* a component in `interactive/`, shown with `<Interactive>` and run in a frame of its own (D-127). The [theme guide](https://contentflurry.com/guides/build-a-theme) shows how.

```tsx
// islands/MenuToggle.tsx
import { island } from "@contentflurry/theme-sdk";
export default island({ hydrate: "interaction" }, function MenuToggle({ label }: { label: string }) {
  const [open, setOpen] = useState(false);
  return <button aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>;
});
```

Islands are the only theme code that runs in the browser. They receive serialized props only.

## Accessibility requirements for themes

Checked by `contentflurry theme check` and in the registry later:
- Landmarks (`header`, `nav`, `main`, `footer`), a skip link, one `h1` per page, logical heading order.
- All interactive elements reachable and operable by keyboard, with visible focus styles.
- Images require alt text or an explicit decorative flag (the editor enforces this; themes must render it).
- Color pairs meet WCAG AA, enforced through tokens.
- `prefers-reduced-motion` respected.
- axe-core run over every layout with fixture content: zero serious violations.

## Starter theme (MVP)

One theme, built with the same SDK as everyone else's. It must handle these site types well:
- **Blog or publication:** home with latest posts, article, category archive, author page, search.
- **Small business:** home made of sections (hero, features, testimonials, call to action, FAQ), pages, contact page (with the contact-form plugin).
- **Portfolio:** project grid and project page (an example custom type in the starter config).

Requirements: meets every budget in [04-rendering.md](04-rendering.md#performance-budgets-starter-theme), light and dark modes, three bundled font pairings, RTL-ready CSS (logical properties), print styles for articles.

## Developer loop

- `contentflurry dev`: server, admin and theme with hot reload. Theme edits re-render the open page without losing scroll position.
- **Seed content:** `contentflurry seed` loads realistic fixture content for every type. `contentflurry pull --content` copies content from a production site with personal data anonymized (requires an API token with read access).
- **Dev overlay** (toggle with a keyboard shortcut): outlines each region with its cache class (shared, segment, hole, island), shows tags, render times and which component rendered it.
- `contentflurry theme check`: types, accessibility, budgets, token contrast, override compatibility.
- Visual regression: `contentflurry theme snapshot` captures every layout at three widths with Playwright and compares against approved images.

## Distribution

MVP: themes install from a local path or an npm-compatible package reference, pinned in the lockfile. The theme bundle is built at install or deploy time, not at request time. Registry distribution with signing comes in Phase 2.

*As built:* themes from npm are added in the admin by name, not installed as packages (D-121).

## Phase 2: visual theme builder

A visual editor for layouts and sections that writes the same component and token files a developer would, with edits working in both directions. It's a design goal from day one that theme code stays simple enough for this: plain components, tokens, and section lists, not deep abstractions.
