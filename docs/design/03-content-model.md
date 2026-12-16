# 03 — Content model

> **Where this stands (2026-12-15).** Built: types and fields in code, versions, drafts, scheduling, rules for what has to be right before publishing (D-112), trash with a page to bring things back and 30 days until they go (D-096), references, redirects, search, per-language storage, who can open a page (D-088), and HTML blocks, cleaned each time they're drawn (D-089), and where each kind of page lives, chosen by the owner (D-090), and site settings for time zone, dates, home page and search engines (D-091). Field kinds so far are `text`, `richText`, `slug`, `number`, `int`, `boolean`, `datetime`, `enum`, `url`, `media`, `reference` and `json`. Still to come: `date`, `email`, `color`, `group` and `list` fields, snapshot-based schema migrations and custom blocks. The table list below is the original sketch; the real one is `packages/core/src/data/migrations.ts`. Decisions: [decisions.md](../decisions.md).

Content is typed data. Everything a site shows, including settings and navigation, is a document of some type, stored as validated JSON with real indexes.

## Concepts

| Concept | Meaning |
|---|---|
| **Type** | A schema: fields, routing, permissions. Defined in `contentflurry.config.ts` or contributed by a plugin. |
| **Collection** | A type with many documents (posts, pages, products). |
| **Singleton** | A type with exactly one document per locale (site settings, design tokens, footer). |
| **Document** | One item of a type, in one locale. Has an id, a status, and versions. |
| **Version** | An immutable snapshot of a document's field values. |
| **Draft / published** | A document points to at most one published version and at most one pending draft version. |
| **Reference** | A typed link from one document to another, indexed for integrity and "where used". |

## Schema DSL

The schema DSL (`@contentflurry/schema`) is the single source of truth. From it we generate TypeScript types, and JSON Schema (for the API, MCP tools and admin forms). Field data is stored as JSON with each version, so a new type needs no tables or migration (D-019).

### Field types (MVP)

| Field | Stored as | Notes |
|---|---|---|
| `f.text()` | string | `multiline`, `maxLength`, `pattern` |
| `f.richText()` | ProseMirror JSON | Allowed blocks and marks configurable |
| `f.slug()` | string | `from` another field; unique per type and locale |
| `f.number()`, `f.int()` | number | `min`, `max`, `step` |
| `f.boolean()` | boolean | |
| `f.date()`, `f.datetime()` | ISO 8601 string | Stored in UTC; displayed in site timezone |
| `f.enum([...])` | string | |
| `f.url()`, `f.email()` | string | Validated |
| `f.color()` | string | CSS color; may reference a design token |
| `f.media()` | media id | `accept`, `many` |
| `f.reference(type)` | document id(s) | `many`, `onDelete: "restrict" \| "nullify"` |
| `f.group({...})` | object | Nested fields |
| `f.list(f.group({...}))` | array | Repeatable groups (FAQs, features) |
| `f.json()` | any JSON | Escape hatch, validated by an optional JSON Schema |

### Common field options

`required`, `default`, `localized` (default `false`), `indexed`, `unique`, `label`, `help`, `admin: { section, widget, hidden, readOnly }`, `validate` (custom function, runs on the server), `renamedFrom` (for migrations).

### Type options

`route` (URL pattern, optional for types without public pages), `title` (field used as the label), `preview` (custom preview URL), `publishable` (default `true`; `false` means saves apply immediately, like a form submission store), `versioning: { keep: 50 }`, `permissions` (overrides per role), `icon`, `admin: { group, listColumns, defaultSort }`.

### Built-in types

| Type | Kind | Purpose |
|---|---|---|
| `page` | collection | Hierarchical pages with `parent` reference |
| `post` | collection | Blog posts (can be removed if not needed) |
| `person` | collection | Authors and team members, optionally linked to a user account |
| `category`, `tag` | collection | Taxonomies are ordinary types with references, not a separate system |
| `navigation` | collection | Menus: a list of links to documents or URLs |
| `redirect` | collection | Managed redirects (many created automatically) |
| `site` | singleton | Title, tagline, logo, favicon, timezone, social profiles |
| `design` | singleton | Design token values (defined by the theme) |
| `seo` | singleton | Defaults: title template, default share image, robots rules |

Media is not a document type. It has its own table because it carries file data and variants, but it uses the same reference and usage-tracking system.

## Storage

All application data lives in SQLite through the data broker. Core tables:

```
documents        id (UUIDv7), type, locale, status, slug, published_version_id,
                 draft_version_id, translation_group_id, created_by, created_at,
                 updated_at, deleted_at
versions         id, document_id, data (JSON), schema_version, created_by,
                 created_at, message, parent_version_id
refs             from_document_id, from_version_id, field_path, to_document_id | to_media_id
routes           path, locale, document_id (unique per path + locale)
redirects        from_path, to_path | to_document_id, status (301/302/410), source (auto|manual)
media            id, filename, mime, size, width, height, focal_x, focal_y, alt (per locale JSON),
                 hash, phash, created_by, created_at
media_variants   media_id, format, width, path
users, sessions, accounts, passkeys   (Better Auth tables)
roles            name, capabilities (JSON)
principals       id, kind (user|agent|plugin|system), name
api_tokens       id, principal_id, scopes, expires_at, last_used_at, hash
audit_log        id, at, principal_id, action, target, before_hash, after_hash, summary
jobs             id, kind, payload, run_at, attempts, status, last_error
plugin_installs  name, version, granted_permissions, status, settings_document_id
plugin_kv        plugin, key, value
schema_snapshots version, snapshot (JSON), applied_at
search_index     FTS5 virtual table over extracted text per document version
```

### Indexing structured fields

Field values live in `versions.data` as JSON. For each field marked `indexed` or `unique`, schema migrations create a **generated column** on a per-type view or index expression (`json_extract(data, '$.publishedAt')`) with a matching index. Listing queries hit indexes; nothing scans JSON.

Published listings query through a `published_documents` view joining `documents` to their published version, so themes never see drafts unless rendering a preview.

### IDs
UUIDv7: sortable by creation time, safe to generate on the client (for offline drafts later), and opaque in URLs.

### Locale
Every document has a `locale`. A translated document is a separate document sharing a `translation_group_id`. Fields with `localized: false` are kept in sync across a translation group by the broker when one is saved. MVP runs with one locale and no translation UI (see C18).

## Rich text

- Stored as ProseMirror JSON in a versioned schema (`richTextSchemaVersion`). Never stored as HTML.
- **Marks:** bold, italic, underline, strike, code, link, subscript, superscript.
- **Core blocks (MVP):** paragraph, heading (2–6), list (bulleted, numbered, checklist), quote, image, gallery, video embed (allowlisted providers), code block, table, callout, button, banner, row of features, divider, details/summary, footnote.
- **Theme and plugin blocks:** registered with a field schema (see [05-themes.md](05-themes.md#blocks)). Stored as a node with typed attributes, validated on save.
- **Legacy HTML block:** holds HTML that couldn't be converted during import. Sanitized on render, flagged in the admin for review, and requires the `content:rawHtml` capability to create manually.
- **Links** to internal documents are stored as references (`{ type: "doc", id }`), so URLs update automatically when slugs change and broken links are detectable.
- **Plain-text extraction** for search, excerpts and agents is a core function, not left to themes.

## Lifecycle

| Status | Meaning |
|---|---|
| `draft` | Never published |
| `scheduled` | Draft with a publish time; a job publishes it |
| `published` | Has a published version and no pending draft |
| `published_with_changes` | Has a published version and a pending draft |
| `archived` | Unpublished but kept; URL returns 410 or redirects |
| (trash) | `deleted_at` set; purged after 30 days |

**Saving** writes a new draft version (autosave every few seconds while editing, coalesced so history isn't flooded). **Publishing** promotes the draft. **Discard changes** drops the pending draft. **Restore** creates a new draft from any old version.

**Optimistic locking:** saves include the version they were based on. If someone else saved in between, the save is rejected with both versions available for comparison (MVP). Phase 2 replaces this with real-time collaboration.

**Retention:** keep the last 50 versions per document by default plus every version that was ever published. Configurable per type.

### Slugs, routes and redirects
- Routes are computed from the type's `route` pattern on publish and stored in `routes`.
- When a published document's path changes, a 301 redirect from the old path is created automatically (`source: auto`).
- Path conflicts are rejected at publish time with a clear message.

### Reference integrity
- Deleting a referenced document is blocked (`restrict`, default) with a "used in" list, or clears the references (`nullify`).
- Every document and media item has a **"where used"** view from the `refs` table.

## Query API

One API used by themes (through the render context), plugins (through host functions), the REST API and MCP tools, with permissions applied per principal.

```ts
const posts = await ctx.query("post")
  .where({ categories: { contains: categoryId }, publishedAt: { lte: now } })
  .orderBy("publishedAt", "desc")
  .limit(10)
  .include(["author", "cover"])   // resolves references in one round trip
  .all();

const page = await ctx.query("page").bySlug("about");
const site = await ctx.singleton("site");
```

- **Operators:** `eq`, `ne`, `in`, `lt`, `lte`, `gt`, `gte`, `contains` (for `many` references and lists), `exists`, `search` (full text). Only indexed fields can be filtered or sorted; the API errors otherwise with a hint to add `indexed: true`.
- **Pagination:** cursor-based. Offset is available for small lists only.
- **Results are typed** from the generated schema types.
- **Tags:** every query from a render context records tags (`doc:<id>` for each result, `type:<name>` for listings).

## Schema migrations

*Built differently (D-135).* Content is JSON, so a changed type needs no migration files:

- At start-up and after a restore, the types in the settings file are compared with those of last time (`fitted_types`). If they're the same, nothing happens.
- **Renames** use `renamedFrom`. The value moves in every version, so old versions never need a second format, and roles, rules and saved views follow.
- **Changes of shape that lose nothing**, such as one reference becoming several, are made the same way.
- **Anything else changes no content.** A value without a field, or that doesn't fit its field, stays saved, survives later edits, and is listed in Site health with how to get it back.
- A backup is taken before any of it changes content. If that fails, the site starts with everything as it was and tries again next time.
- Not built: removing what's left over, and renames in plugins' types, where going back to an older version of the plugin would need the old name again.
