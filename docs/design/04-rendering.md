# 04 — Rendering and caching

> **Where this stands (2026-12-15).** Built: shared pages with cache tags, tested for cache on equals cache off; previews with signed links; a sitemap, feeds, `llms.txt` and `robots.txt`; and drafts checked at phone, tablet and full width. A theme's interactive parts (islands) run in frames cut off from the site, and pages without one carry no JavaScript (D-127). Guests and signed-in members get separately cached pages, the first segment (D-088). The owner can put a page first, write their own search titles, and hide pages from search engines (D-091). A part that changes by itself can be drawn again while its page stays cached (D-128). Cloudflare can keep pages, and is told what changed (D-129). Still to come: segments a site declares, and `security.txt`. Themes map layouts by content type in `index.tsx`, not in a `routes.ts`. Decisions: [decisions.md](../decisions.md).

Goal: static-site speed for every page, while still supporting logged-in users, per-segment content and live data. Correctness beats cleverness: a stale page is a worse bug than a slow one.

## Model

Every part of a page falls into one of four classes:

| Class | Same for | Example | How it's served |
|---|---|---|---|
| **Shared** | Everyone | Article body, navigation, footer | Cached until its tags are purged |
| **Segment** | A small, declared group | Price in EUR, member-only article | Cached once per segment value |
| **Personal (hole)** | One visitor | "Signed in as Sam", cart count | Rendered per request, never cached |
| **Origin** | — | Checkout, form submission, admin | Never cached; handled by routes, not pages |

## Routes and layouts

- Each type with a `route` pattern gets public pages. The theme maps types to layouts in its `routes.ts`:

```ts
// themes/starter/routes.ts
import { defineRoutes } from "@contentflurry/theme-sdk";
export default defineRoutes({
  "/": "Home",
  "type:post": "Article",
  "type:page": "Page",
  "type:category": "CategoryArchive",
  "/blog": "BlogIndex",
  "/search": { layout: "Search", cache: "segment" },
  "404": "NotFound",
});
```

- No filename magic. A missing mapping falls back to a visible default (`Document`) and the dev overlay says so.
- Feeds and machine endpoints are core routes: `/sitemap.xml`, `/feed.xml` (and per-category feeds), `/robots.txt`, `/llms.txt`, `/.well-known/security.txt`.

## Render context

Layouts and components receive a render context. Its shape depends on the class being rendered.

```ts
interface SharedContext {
  url: URL; locale: string; route: RouteMatch;
  query: QueryFn; singleton: SingletonFn;    // via the data broker; records tags
  site: SiteSettings; design: DesignTokens;  // shortcuts, also tagged
  asset(path: string): string;               // fingerprinted asset URL
  t(key: string, vars?: object): string;     // theme translations
}
interface SegmentContext extends SharedContext { segment: Readonly<Record<string, string>> }
interface PersonalContext extends SegmentContext { user: PublicUser | null }
```

**Rules (enforced at runtime, mirrored in types):**
- A shared render has no `segment` or `user`. A segment render has no `user`.
- The broker rejects user-scoped queries (`ctx.query("order").mine()`) from shared or segment renders.
- Reading cookies, headers or the clock directly isn't possible in render workers. `ctx.now` is provided and is fixed per render; pages that depend on time (scheduled content) are invalidated by the scheduler.

## Holes

*As built (D-128):* called fresh parts, and nobody's own. A theme's `fresh/` folder or a plugin's piece is drawn again once it's a chosen number of seconds old, or anything on the site changes. Themes are still told only whether someone is a member, so there is nothing personal to draw yet: what's below waits for a feature that needs it.

A personal part of a page is declared as a hole:

```tsx
import { hole } from "@contentflurry/theme-sdk";

export const AccountLink = hole("account-link", ({ user, t }) =>
  user ? <a href="/account">{t("signedInAs", { name: user.name })}</a>
       : <a href="/login">{t("signIn")}</a>
);
```

- In the cached shell a hole is a placeholder with a stable id and fallback content.
- **Without a CDN:** the main process renders holes per request and streams them into the response before sending. No client JavaScript needed.
- **With a CDN:** the shell is cached at the CDN and each hole becomes a tiny island that fetches `/_hole/<id>` (uncached, credentialed, same origin). Fallback content shows until it loads; holes must reserve their size to avoid layout shift.
- Holes must be cheap: a time budget of 20 ms each. Over budget logs a warning in Site health.

## Segments

Segments are declared, low-cardinality dimensions resolved from the request in the main process.

```ts
// contentflurry.config.ts
segments: {
  currency: { values: ["USD", "EUR", "GBP"], from: (req) => req.cookie("currency") ?? geoCurrency(req) },
  member:   { values: ["guest", "member"],   from: (req, session) => session?.isMember ? "member" : "guest" },
}
```

- Declared values only; anything else maps to the first value. This keeps the number of cached variants bounded.
- A page or fragment opts into segments it reads (`cache: "segment"` on the route or by reading `ctx.segment.x`, which the render worker reports). The cache key includes only the segments actually read.
- With a CDN, segments become a cookie the CDN varies on (adapter-specific). Phase 2.

## Cache

- **Key:** `(path, locale, sorted segment values read)`.
- **Value:** rendered HTML with hole placeholders, an island manifest, a tag set, created time, and the render's ETag.
- **Storage:** in-memory LRU (default 128 MB) with an optional disk tier in `data/cache/`. Warm on start-up for the home page and recent posts.
- **Freshness:** entries stay valid until purged by tag. No TTL-based freshness for content; an optional max age (default 24 h) guards against bugs.
- **Stale-while-revalidate:** after a purge, the next request is served the stale copy while one background render replaces it, unless the purge was marked `hard` (deletions, unpublishing, legal takedowns), which serves fresh only.
- **Coalescing:** concurrent misses for one key share one render.

### Tags

Recorded automatically by the broker for every read during a render:

| Tag | Recorded when | Purged when |
|---|---|---|
| `doc:<id>` | A document is read | That document is published, unpublished, deleted, or a referenced document it includes changes |
| `type:<name>` | A listing or count query runs on that type | Any document of that type changes status or published content |
| `singleton:<name>` | A singleton is read | It's published |
| `media:<id>` | Media metadata is read (alt text, focal point) | Media metadata changes |
| `route:<path>` | Always, for the page itself | Manual purge, redirects created |
| `plugin:<name>` | A plugin fragment is used | The plugin publishes new output, settings change, or it's updated |
| `theme` | Always | Theme or design tokens change (purges everything) |

This deliberately over-invalidates (see C6). Finer tags are an optimization, allowed only with tests that prove correctness.

### Correctness: differential testing

A core testing tool, used in CI and available to theme and plugin developers:

1. Render a fixture site's pages with the cache off.
2. Render them again through the cache, applying a random sequence of edits, publishes, deletes and setting changes, purging only by tags.
3. Compare. Any difference is a missing tag or a leak.
4. Render each page as anonymous and as several users and segments. Shared output must be byte-identical across users; segment output must be identical within a segment.

## Islands

*As built (D-127):* called interactive parts. The list below was the first design. Hydrating theme code in the page would let a stranger's theme act as whoever is signed in, because the admin is at the same address. So each part is a frame the browser treats as another website, drawn there rather than on the server, and loaded when it's about to be seen.

- Interactive parts of a theme are islands: Preact components marked `island()` that hydrate on the client.
- Hydration strategies: `load`, `idle`, `visible`, `interaction`.
- Each page ships only the JavaScript for islands it contains. A page with no islands ships zero JavaScript.
- Islands receive serialized props from the server render; they never get the render context.

## Assets

- Theme CSS and JavaScript are bundled by Vite at build time with content hashes. Served with long-lived immutable caching.
- CSS is scoped per component (CSS modules or `@scope`) and split per route where possible.
- Fonts are self-hosted (no third-party requests, V10), subset, `font-display: swap`, preloaded only when used above the fold.
- Images use `<Picture>` from the theme SDK: AVIF/WebP/JPEG sources, `srcset` from the media pipeline, focal-point cropping, lazy loading below the fold, width and height always set.

## Previews

- Drafts render through the same pipeline, with the cache bypassed and a draft-aware broker.
- Preview links are signed, expire (default 7 days), and can be shared with people who don't have accounts.
- Previews show a small, removable banner: "Preview of unpublished changes".
- Device widths in the editor preview use the real render in an iframe, not a simulation.

## Errors

- A render error on a page with a cached copy serves the cached copy and records the error in Site health.
- Without a cached copy, the theme's error layout renders; if that fails, a minimal core error page renders.
- Developers see full stack traces in dev mode, with the source location in the theme, in a browser on the same computer (D-067).

## CDN adapters

*As built (D-129):* Cloudflare only, set up in the admin. There's no adapter interface until a second one shows what they share. Pages carry `Cloudflare-CDN-Cache-Control` and `Cache-Tag`, and `packages/server/src/cdn.ts` clears by tag. A page with fresh parts may be kept until the first one is due, so it needs no script. Everything else says `CDN-Cache-Control: no-store`.

An adapter implements: send `Cache-Tag`-style headers, purge by tags, purge everything, and vary on a segment cookie. MVP ships `none` and one real adapter (Cloudflare or Fastly, decided in M2). Without a CDN, `Cache-Control: no-cache` plus `ETag` lets browsers revalidate cheaply against the origin cache.

## Performance budgets (starter theme)

| Metric | Budget |
|---|---|
| Cached time to first byte (origin, p95) | < 30 ms |
| Uncached render (p95) | < 150 ms |
| HTML size, typical article | < 50 KB compressed |
| CSS, typical page | < 30 KB compressed |
| JavaScript, page with no islands | 0 KB |
| Largest Contentful Paint, mid-range phone on 4G | < 2.0 s |
| Cumulative Layout Shift | < 0.05 |
