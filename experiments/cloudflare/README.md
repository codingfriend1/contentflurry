# Cloudflare spike

Can ContentFlurry run on Cloudflare Workers, and how much processing does a page take? This folder answers that with the smallest working setup. It is an experiment, not a supported way to run a site yet.

## What it runs

One Worker passes every request to one **SQLite-backed Durable Object**. Inside it, the real data broker (`packages/core`) and the real theme renderer (`packages/render`, the QuickJS sandbox) run with no changes to their logic. The starter theme draws pages from 30 dummy posts and a page.

- `src/sqlite.ts` gives the broker a node:sqlite-shaped database on top of the Durable Object's `sql.exec`. Both are synchronous, so it is about 60 lines. Migrations track their version in a table, because Durable Objects don't allow `PRAGMA user_version`.
- `build-theme.ts` compiles the theme and Preact ahead of time and copies QuickJS's WebAssembly next to the Worker, because a Worker has no filesystem and can't compile WebAssembly from bytes at run time.
- Core needed two small hooks for that: `provideVendorModules` (render/vendor.ts) and `provideEngine` (render/sandbox.ts). Resized-image names moved to `core/src/media/names.ts`, so the broker no longer loads the image codecs.

```bash
node experiments/cloudflare/build-theme.ts
cd experiments/cloudflare && npx wrangler dev        # local
cd experiments/cloudflare && npx wrangler deploy     # your account, workers.dev address
```

## Results (December 2026, deployed to a workers.dev test address, free plan)

CPU time per request, read from `wrangler tail`:

| Request | CPU |
|---|---|
| First request after a cold start (load the engine, run migrations, add the dummy posts) | 138 ms, once |
| A page drawn by the theme (home, a post, the About page, search) | 13 to 23 ms |
| The same page again, from the renderer's cache | 0 to 1 ms |

- Pages, the home list and full-text search (SQLite FTS5) all work.
- The upload is 437 KB gzipped, well under the free plan's 3 MB.

## What it means

- **It's feasible.** The parts that were most likely to block it (synchronous SQLite, FTS5 search, the WebAssembly theme sandbox) all work.
- **The free plan is tight.** Workers Free allows 10 ms of CPU per request. Cached pages fit easily, but a page the theme has to draw takes 13 to 23 ms, and the renderer's cache only lives in memory. A real site needs either **Workers Paid ($5 a month, 30 s of CPU per request)** or a cache that survives restarts (stored pages in SQLite or the Cache API), so that most visits are served at about 1 ms.

## What a real port still needs

- **Transactions:** the shim makes `BEGIN`/`COMMIT` no-ops. A Durable Object already writes each request atomically, but a failed broker transaction must roll back; `broker.tx` should call `ctx.storage.transactionSync`.
- **Images** in R2 instead of a folder. Resizing with jSquash is likely too heavy for the free plan's CPU limit, so it may need Workers Paid or resizing on upload elsewhere.
- **The admin** (Hono runs on Workers as it is), sessions and passkeys (`@simplewebauthn/server` supports Workers).
- **Scheduled publishing and backups** with Durable Object alarms. Durable Objects also keep 30 days of point-in-time recovery, and a backup can be exported to R2.
- **Plugins** run in the same sandbox as themes, so they should follow.
- **Themes** compiled at deploy time instead of read from a folder.
- **A deploy command**, `contentflurry deploy cloudflare`, so nobody edits wrangler files by hand.
