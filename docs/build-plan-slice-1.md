# Build plan: Slice 1, "Owner's test drive"

Status: complete. Kept as a record of the plan; [the roadmap](design/14-roadmap.md) has the current state.

## Goal

ContentFlurry runs from the Claude desktop app. The owner installs one extension file in Claude, has a local site in about five minutes, asks Claude to import their existing WordPress site, and then directs Claude in chat to change content, the theme and plugins. Every AI change is a draft they can preview, publish and roll back, and a badly written plugin can't hurt the site.

## Running from the Claude desktop app

- **Claude is the AI.** The owner's Claude subscription does the AI work, so there is no API key to set up and no per-token bill. ContentFlurry itself makes no AI calls.
- **Install is one file.** ContentFlurry ships as a Claude desktop extension (an `.mcpb` MCP bundle). The owner double-clicks it or drags it into Claude. Claude's desktop app includes Node.js, so non-coders don't need to install Node, a database or a web server.
- **The extension is the server.** When Claude starts the extension, it starts the local ContentFlurry site (`http://localhost:4321`, data in a folder the owner picks) and exposes MCP tools to Claude: import a site, query content, write drafts, preview, edit theme tokens, propose plugins and theme changes, see history, roll back. Publishing and granting plugin permissions need the owner's click in the ContentFlurry admin or an explicit grant, never just a chat message.
- **Chat first, admin second.** The owner mostly works in Claude chat ("add a sermon archive page"). Claude replies with preview links. The browser admin is for reviewing, publishing, rolling back and approving permissions.
- **Coders get more.** A Claude Code plugin (skills plus the same MCP server) helps coders write themes and plugins in the Code tab, with `contentflurry` CLI commands for tests and builds. The `npx create-contentflurry` path stays for servers and people who don't use Claude.
- **Other AI clients still work.** It's a standard MCP server, so any MCP client can connect, but Claude desktop is the supported, tested path.

## Why a slice instead of M0 → M8 in order

The roadmap builds layer by layer, so the importer (M8) would come last. This slice cuts a thin path through every layer so the owner can test the real experience early. It uses the stack and invariants already decided (D-001 to D-013) and leaves the full acceptance criteria of each milestone for later passes. This reordering will be recorded as D-016.

## The test site

The first real site is an existing personal WordPress blog. Checked on 2026-12-14 through its public WordPress REST API:

- 86 posts, 3 pages, 101 media items, 7 categories
- A custom theme
- A newsletter signup plugin and one custom plugin on the public site

Because the REST API is public, the importer can pull everything without the owner exporting a WXR file or sharing a password. REST import was Phase 2 in [12-wordpress-migration.md](design/12-wordpress-migration.md); it moves into this slice, and WXR import stays in M8.

## Steps

Each step ends with something the owner can run.

| # | Step | Roadmap source | Done when |
|---|---|---|---|
| 1 | **Foundations.** pnpm monorepo, TypeScript strict, Biome, Vitest, error codes, `contentflurry` CLI with `dev` and `doctor` | M0 | `pnpm i && pnpm test` pass; `contentflurry doctor` checks a fixture site |
| 2 | **Content core.** SQLite (`node:sqlite`, D-019), schema DSL for post, page, category, person, media, navigation; data broker with principals and permission checks; drafts, publish, version history, one-click restore; audit log | M1 (subset) | Integration tests cover draft → publish → edit → rollback; an unauthorized principal is refused in the broker |
| 3 | **Rendering.** Theme render worker started with Node's permission model (no fs, net or child processes); routes that keep the old permalinks; page cache with tags; starter blog theme | M2 (subset) | The sandbox escape spike passes on Node 24, or the fallback is recorded; the fixture site renders |
| 4 | **Claude desktop extension and minimal admin.** `.mcpb` bundle that starts the site and its MCP server; first-run setup in chat (site name, data folder, owner login link); small admin: content list, editor, preview, publish, history with restore. `npx create-contentflurry` as the second path | M3, M4, M8 (subset) | A new user goes from installing the extension to a published post in under 5 minutes, without installing Node |
| 5 | **Import the test site.** WordPress REST importer: posts, pages, categories, media, menus, authors, old URLs kept; import report | M8 (REST variant) | All 86 posts, 3 pages and media import; spot-checked pages match text and images of the original |
| 6 | **Recreate the look.** A theme for the test site, built from the starter theme with tokens (colors, fonts, layout) matching the original; side-by-side compare page | M6 (subset) | The owner compares home, a post, an archive and About side by side |
| 7 | **Sandboxed plugins.** Extism WebAssembly plugin host; manifest with declared permissions shown in plain language; resource limits; a crashing plugin is disabled automatically. Example: a newsletter signup plugin that replaces the test site's current one (stores signups, can only email the owner) | M5 (subset) | Escape tests pass; a deliberately broken plugin doesn't stop pages from serving |
| 8 | **Full MCP tool set for Claude.** Agent account for Claude; tools to read content, write drafts, edit theme tokens, propose theme code and plugins, and roll back. Agents can't publish without an explicit grant. Theme and plugin code changes are versioned and roll back with one click | M7 (subset) | From Claude: "draft a new blog post" makes a draft with a preview link; publishing is refused until the owner grants it |

## Not in this slice

Passkeys, CDN adapter, full admin polish (saved views, bulk edit, command palette), media variants beyond basic resizing, webhooks, scheduled publishing UI, backups UI, Docker image, built-in AI chat inside the admin (Claude desktop is the AI). All stay in their roadmap milestones.

## Runtime dependencies this slice adds

Each is already named in the design docs: the MCPB CLI (build time only), Hono, Drizzle with libSQL (not used in the end, D-019), Better Auth, Tiptap, React 19 with React Aria Components, Preact with `preact-render-to-string`, Extism host SDK and JS PDK, sharp, the MCP TypeScript SDK, Zod. Approving this plan approves these. Anything else gets asked about first.

## Open questions for the owner

1. License (D-015) can wait until the first public release. Until then the repo stays unlicensed.
2. Should the slice ship as one pull request per step (recommended, matching the under-400-lines guideline as closely as practical), or one long-running branch?

## Risks

- Native modules (libSQL, sharp) have to be bundled per platform inside the extension. Mitigation: build Mac (Apple silicon and Intel) and Windows bundles, and fall back to Node's built-in `node:sqlite` and a slower image path if a native module can't load. The Node version inside Claude desktop is checked in step 1.
- The site runs only while Claude desktop is open. That's fine for local testing; going live uses the same code on a small server (`npx create-contentflurry` or Docker).

- The Node permission model may not fully isolate themes (step 3). The fallback is rendering in QuickJS-in-WebAssembly, which is slower but uses the same sandbox as plugins.
- The custom theme may use layouts that take a few rounds to match. The compare page in step 6 makes gaps visible.
- Content from the old site may contain shortcodes or page-builder markup. Those import as sanitized legacy HTML blocks and are listed in the report.
