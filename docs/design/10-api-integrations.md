# 10 — API, SEO and integrations

## REST API

> **Built so far (D-082):** keys for outside tools, `/me`, `/types`, and listing, reading, creating, updating and publishing content, images, search (D-126), and the OpenAPI document, made for each key from what it can see and do. A test compares it with the API's routes, so neither can be forgotten. Only a key gets in: the admin doesn't use this API, so cookies are ignored. Deleting and unpublishing aren't offered to keys. Still to come: versions, singletons and public read access.

- Base path `/api/v1`. JSON only. An OpenAPI 3.1 document is generated per site from the schema at `/api/v1/openapi.json`, so clients and agents get exact types.
- **Authentication:** session cookie + CSRF token (admin SPA), or `Authorization: Bearer <token>` (API tokens and agent tokens).
- **Public read access:** published content of types marked `api: { public: true }` can be read without a token (off by default). CORS origins configurable.

### Endpoints (MVP)

| Method & path | Purpose |
|---|---|
| `GET /content/{type}` | List with filters (`?filter[publishedAt][gte]=…`), sort, `include`, cursor pagination |
| `GET /content/{type}/{id}` | One document (`?version=draft|published|<id>`) |
| `POST /content/{type}` | Create draft |
| `PATCH /content/{type}/{id}` | Update draft (requires `If-Match` with the base version for optimistic locking) |
| `POST /content/{type}/{id}/publish` | Publish (optional `at` for scheduling) |
| `POST /content/{type}/{id}/unpublish` | Unpublish |
| `DELETE /content/{type}/{id}` | Move to trash |
| `GET /content/{type}/{id}/versions` | Version history |
| `GET /singletons/{name}` / `PATCH` / `POST …/publish` | Singletons |
| `GET /media`, `POST /media`, `PATCH /media/{id}` | Media |
| `GET /search?q=` | Full-text search across public types |
| `GET /schema` | Content schema (JSON Schema) |
| `GET /me` | Current principal and capabilities |
| `/users`, `/roles`, `/tokens`, `/agents`, `/plugins`, `/health`, `/jobs`, `/audit` | Admin resources |

### Conventions

- Errors: Problem Details (RFC 9457) with `code` and `fix`, and correct HTTP status codes. A failed `If-Match` is 412 and a missing one is 428.
- `ETag` on every resource; `If-None-Match` for cheap revalidation.
- Rate limits per token, with `RateLimit-*` headers.
- Dates in ISO 8601 UTC.
- Versioning: breaking changes only in a new major path (`/api/v2`), with the old version kept for at least 12 months.

## Webhooks

Built as D-084.

- Set up in the admin under People → Outside tools: a name, an https address, and which events to send.
- Payloads carry ids, not content or people, and are signed as [Standard Webhooks](https://www.standardwebhooks.com) describes (HMAC-SHA256 over the id, the time and the body).
- A message is saved in the same transaction as the change and sent afterwards, with retries for up to 24 hours, a delivery log (the result, never the tool's answer) and manual redelivery.
- SSRF protections apply ([08-security-privacy.md](08-security-privacy.md#outbound-requests-ssrf)).

## Email

> **Built so far (D-085):** SMTP, set up under Settings → Email rather than with `CONTENTFLURRY_SMTP_URL`. Invites and sign-in links, and messages to the owner about drafts, plugins, access and problems. No provider adapters: every provider offers SMTP. Still to come: themeable and translated templates, and anything sent to readers.

> Not built yet. Invites are links you copy and send yourself, and people sign in with passkeys, so there are no password resets (D-041, D-062).

- Adapter interface; MVP ships SMTP (`CONTENTFLURRY_SMTP_URL`). Provider adapters (Postmark, SES, Resend) come through plugins with `net:` permissions.
- Core emails: invites, sign-in alerts, scheduled publish failures, backup failures. Templates are themeable and translatable.
- Without email configured, invites produce copyable links and the admin says clearly that email is off.

## SEO (built in, not a plugin)

> Built so far: titles, descriptions (your own or worked out), hiding from search engines, canonical, social and JSON-LD tags, one sitemap, a feed for the site and for each category and tag (D-130), `llms.txt`, `robots.txt`, and automatic redirects. Still to come: the rest of the SEO report.

- **Per document:** SEO title, meta description, canonical override, noindex toggle, share image, with a live preview of search result and social cards.
- **Defaults:** title template (`%title% · %site%`), default share image, per-type rules.
- **Generated:** `<title>`, meta description, canonical, Open Graph and Twitter/X card tags, `hreflang` when multilingual, JSON-LD structured data (Article, WebPage, Person, Organization, BreadcrumbList; types can map fields to schema.org properties in config).
- **Sitemaps:** `/sitemap.xml` index with per-type sitemaps, `lastmod` from publish times, excluding noindex documents.
- **Feeds:** RSS/Atom for posts and per category.
- **Redirects:** automatic on URL changes, manual management, 410 for intentionally removed content, import from CSV.
- **robots.txt** managed in settings; staging environments default to `noindex` everywhere.
- **llms.txt** generated from public content (optional, on by default), listing key pages with summaries.
- **Checks** in the publish panel and a site-wide SEO report in Site health (missing descriptions, duplicate titles, orphaned pages, broken internal links).

## Search

> Built: the first point, and a `/search` page (D-034). It forgives typos, offers the closest pages when none has every word, and finds pages by the names of their categories (D-086). The web API searches too. Still to come: text added by plugins.

- SQLite FTS5 index of extracted plain text from published documents (title boosted), with locale-aware tokenization where available.
- `/search` route in the theme and `GET /api/v1/search`.
- Plugins can add searchable text via `search.document` and later provide alternative backends (Meilisearch, Typesense) through an adapter.
- Phase 2: semantic search with `sqlite-vec` using owner-configured embeddings.

## Forms

- MVP: forms come from plugins. The newsletter example shows how.
- Phase 2: a core form builder (fields from the same schema DSL, submissions as a non-publishable type, spam protection without third-party CAPTCHAs: honeypot, timing, rate limits, optional proof-of-work).

## Import and export

> Built so far: `contentflurry export` writes the public site as plain files for a static host (D-042), and `contentflurry import` copies a WordPress site in. The full archive below isn't built; copying the site's folder moves everything.

- `contentflurry export`: one archive with the database snapshot, media files, `contentflurry.config.ts`, theme and plugin references, and a JSON export of all content (one file per document, readable without ContentFlurry).
- `contentflurry import`: restore an export into an empty site.
- Per-type JSON and CSV export from the admin (selected rows or all).
- WordPress import: see [12-wordpress-migration.md](12-wordpress-migration.md).

## Future integrations (designed for, not in MVP)

- **Commerce:** product, variant, price, inventory and order types; cart holes and segment pricing; checkout as origin routes; payment providers as plugins with `net:` permissions. Money handling stays in a trusted core module, not in plugins.
- **Memberships:** member segment, gated content variants, payment through the same commerce core.
- **Newsletters:** post-to-email using the email adapter and a subscriber type.
- **Multisite / multi-tenant:** one process serving many sites, each with its own database file; designed so the data broker is always scoped to one site.
