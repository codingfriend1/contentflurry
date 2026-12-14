# 02 — Architecture

## Shape of the system

One origin server, made of a few processes with clear trust boundaries. Everything runs on one small machine. A CDN in front is optional.

```mermaid
flowchart LR
  subgraph Visitors
    B[Browser]
  end
  subgraph Origin["Origin server (one machine)"]
    direction LR
    M["Main process<br/>HTTP (Hono) · auth · data broker<br/>cache · jobs · events · MCP"]
    R["Render workers<br/>themes + blocks<br/>no fs / net / child processes"]
    P["Plugin host<br/>Extism WebAssembly instances<br/>host functions = permissions"]
    I["Media worker<br/>sharp"]
    DB[("SQLite (libSQL)<br/>WAL mode")]
    FS[("data/media<br/>data/backups")]
  end
  CDN["CDN (optional)<br/>cache tags + purge"]
  A["Admin SPA<br/>React + React Aria"]
  AG["AI agent<br/>MCP client"]

  B --> CDN --> M
  B --> M
  A -->|"admin API (JSON)"| M
  AG -->|MCP over HTTP| M
  M <-->|IPC: render requests,<br/>data queries| R
  M <--> P
  M --> I
  M --> DB
  M --> FS
  I --> FS
```

### Trust boundaries

| Component | Trust | Can access |
|---|---|---|
| Main process | Trusted (core code only) | Database, filesystem, network, secrets |
| Render workers | Untrusted code (themes, block renderers) | Only what the data broker returns over IPC. No filesystem, network, environment variables or child processes. |
| Plugin host | Untrusted code (plugins) | Only host functions allowed by the plugin's granted permissions |
| Media worker | Trusted code processing untrusted files | The media directory; runs with memory and time limits |
| Admin SPA | Runs in the user's browser | The admin API, as the signed-in user |
| Agents | External | The MCP endpoint and REST API, as an agent account with scoped permissions |

**Invariant:** untrusted code never touches the database, filesystem or network directly. Every access goes through a core function that checks permissions and records cache tags.

## Processes

### Main process (`packages/core`)
- **HTTP server:** Hono on Node.js 24 LTS. Routes: public site, `/admin` (SPA assets), `/api/v1` (REST), `/mcp` (MCP over streamable HTTP), `/_p/<plugin>/…` (plugin routes), `/_hole/…` (per-user holes when a CDN is in use), `/_media/…` (media variants).
- **Data broker:** the only code that talks to the database. Exposes a typed query API, enforces permissions for the calling principal (user, agent, plugin, render context), and records cache tags for render requests.
- **Cache:** in-memory LRU with an optional disk tier. Entries are keyed by path, locale and segment, and tagged. See [04-rendering.md](04-rendering.md).
- **Event bus:** synchronous filters and asynchronous events, dispatched to core handlers and plugins in declared order.
- **Job runner:** SQLite-backed queue for scheduled publishing, webhooks, image processing, plugin cron jobs, backups and imports. Retries with backoff and a dead-letter view in Site health.
- **Auth:** Better Auth (passwords, passkeys, sessions, optional TOTP).
- **MCP server:** official MCP TypeScript SDK. See [09-ai.md](09-ai.md).

### Render workers (`packages/render`)
- A pool of Node.js child processes started with `--permission` and no `--allow-fs-*`, `--allow-child-process` or `--allow-worker` grants. Theme code is loaded from a pre-bundled file passed at start-up, so no filesystem access is needed at runtime.
- Each render request carries a route match and a render context. Data comes back from the broker over IPC on demand.
- Server-side JSX via Preact and `preact-render-to-string`. Islands hydrate with Preact on the client.
- If a worker crashes or exceeds its time budget (default 2 s), it is killed and replaced, and the request is served from the last good cached copy if there is one.

> **Resolved (D-020):** the spike showed Node 24's permission model doesn't block network access, so themes run inside QuickJS compiled to WebAssembly instead. Theme code is compiled with sucrase and loaded through an import allowlist; data comes only from host functions backed by the broker.

### Plugin host (`packages/plugin-host`)
- Extism host SDK running WebAssembly plugins compiled with the Extism JS PDK (TypeScript) or other PDKs (Rust, Go).
- One pooled instance set per plugin, with memory and time limits per call.
- Host functions are generated from the permission vocabulary. A plugin without `net:api.example.com` simply has no working `fetch` for that host.

### Media worker
- A worker thread running sharp. Generates AVIF/WebP/JPEG variants and responsive sizes, reads dimensions, strips EXIF location data, computes a perceptual hash for duplicate detection.

## Repository layout

```
contentflurry/
├─ packages/
│  ├─ core/               # main process: http, data broker, cache, auth, jobs, events
│  ├─ schema/             # content schema DSL → TS types, JSON Schema, Drizzle tables, migrations
│  ├─ render/             # render worker, JSX runtime, islands, asset manifest
│  ├─ plugin-host/        # Extism host, permission → host function mapping, limits
│  ├─ plugin-sdk/         # what plugin authors import; also the Node dev shim
│  ├─ theme-sdk/          # what theme authors import: components, tokens, hooks
│  ├─ editor/             # Tiptap/ProseMirror schema, core blocks, block field UI
│  ├─ ui/                 # admin design system on React Aria Components
│  ├─ admin/              # admin SPA
│  ├─ mcp/                # MCP tools, resources, agent policy
│  ├─ importer-wordpress/ # WXR parser, block/HTML conversion, report
│  ├─ cli/                # create-contentflurry, contentflurry dev/build/migrate/export/import/backup
│  └─ testing/            # site harness, fixtures, differential and sandbox test suites
├─ themes/starter/
├─ plugins/examples/      # reading-time, contact-form, webhook-notifier
├─ docs/
└─ AGENTS.md
```

## Stack (MVP)

| Concern | Choice | Notes |
|---|---|---|
| Language | TypeScript (strict), ESM | One language across core, themes, admin and default plugins |
| Runtime | Node.js 24 LTS | Permission model for render workers; broad native module support |
| HTTP | Hono | Portable; can move to other runtimes later |
| Build/dev | Vite (Rolldown) | Theme and admin builds, hot reload |
| Database | SQLite via Node's built-in `node:sqlite`, WAL mode | One writer queue in the broker; Postgres in Phase 2 (D-019) |
| ORM / SQL | Hand-written SQL in the broker | Field data is JSON per version; indexes via `json_extract` (D-019) |
| Validation | Own schema DSL → JSON Schema; Zod 4 internally; Standard Schema exposed | |
| Rich text | Tiptap (MIT core only) on ProseMirror | Stored as ProseMirror JSON; Yjs-ready |
| Admin UI | React 19 + React Aria Components | Accessibility primitives |
| Theme rendering | Preact + preact-render-to-string | Small islands |
| CSS | Native CSS + Lightning CSS; tokens as custom properties | Tailwind allowed in themes, not in core |
| Images | sharp | |
| Auth | Better Auth | Passkeys, passwords, TOTP |
| Plugins | Extism (host) + Extism JS PDK | Rust/Go PDKs also supported |
| Search | SQLite FTS5 | Pluggable later (Meilisearch, Typesense) |
| Jobs | Own SQLite-backed queue | Small; pg-boss equivalent when on Postgres |
| AI protocol | MCP TypeScript SDK | |
| Tests | Vitest, Playwright, axe-core, fast-check | |
| Lint/format | Biome | |
| Packages | pnpm workspaces + Turborepo | |

## Key request flows

### Public page (cache hit)
1. Router matches the path to a route and resolves locale and segment (see [04-rendering.md](04-rendering.md#segments)).
2. Cache lookup by `(path, locale, segment)`. Hit.
3. If the page has per-user holes, render each hole (they're small and uncached) and stream them into the shell.
4. Respond with `ETag`, `Cache-Control` and `Cache-Tag` headers.

### Public page (cache miss)
1. Router match as above.
2. Main process sends a render request to a worker with a shared render context (no user).
3. The worker renders, asking the broker for data over IPC. The broker records a tag for every read.
4. The result (HTML with hole placeholders, island manifest, tags) is stored in the cache.
5. Holes are filled and the response is sent. Concurrent requests for the same key wait for one render (request coalescing).

### Publish
1. Admin calls `POST /api/v1/content/post/{id}/publish`.
2. In one transaction: the draft version becomes the published version, routes and redirects update, references are re-indexed, the search index updates.
3. After commit: purge tags `doc:{id}` and `type:post`, emit `content.published` to plugins (async), enqueue webhooks, write an audit entry.
4. Optional: warm the cache for the document's URL and the home page.

### Plugin event
1. Core emits `content.published` with a typed payload.
2. The plugin host calls subscribed plugins in topological order (declared `after`/`before`), each in its own instance with limits.
3. Plugin side effects (writes to its own data, outbound fetch) go through host functions that enforce permissions.
4. Failures are logged, retried for async events, and surfaced in Site health. A failing plugin never blocks publishing.

## Configuration

Structure lives in `contentflurry.config.ts`. Secrets live in environment variables. Site settings live in the database as content (see [01-self-critique.md](01-self-critique.md#c2-config-in-code-content-in-the-database-was-too-absolute)).

```ts
// contentflurry.config.ts
import { defineConfig, f, type } from "@contentflurry/schema";

export default defineConfig({
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "@contentflurry/theme-starter",
  plugins: ["./plugins/reading-time", "@acme/contact-form@^1.2.0"],
  types: {
    post: type.collection({
      route: "/blog/:slug",
      title: "title",
      fields: {
        title: f.text({ required: true, localized: true }),
        slug: f.slug({ from: "title", unique: true }),
        excerpt: f.text({ multiline: true, localized: true }),
        body: f.richText({ localized: true }),
        cover: f.media({ accept: ["image/*"] }),
        author: f.reference("person"),
        categories: f.reference("category", { many: true }),
        publishedAt: f.datetime({ indexed: true }),
      },
    }),
  },
});
```

Environment variables (all optional except the secret):

| Variable | Purpose | Default |
|---|---|---|
| `CONTENTFLURRY_SECRET` | Signing and encryption key (required) | none |
| `CONTENTFLURRY_DATA_DIR` | Database, media, backups | `./data` |
| `CONTENTFLURRY_PUBLIC_URL` | Canonical URL | from request in dev |
| `CONTENTFLURRY_PORT` | HTTP port | `4321` (3000 clashes with many dev servers) |
| `CONTENTFLURRY_SMTP_URL` | Outgoing email | email disabled |
| `CONTENTFLURRY_CDN` | CDN adapter (`cloudflare`, `fastly`, `none`) | `none` |
| `CONTENTFLURRY_LOG_LEVEL` | Log verbosity | `info` |

## Performance design

- **SQLite:** WAL mode, one write queue (writes serialized in the broker), reads concurrent, prepared statements, `synchronous=NORMAL`. Expected write throughput is far beyond what a content site needs.
- **Cache first:** most traffic never reaches a render worker.
- **Coalescing:** one render per cache key under load.
- **Budgets:** checked in CI ([13-quality.md](13-quality.md#performance-budgets)).
