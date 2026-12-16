# 14 — MVP scope, milestones and roadmap

## MVP in one paragraph

A single-node publishing platform on SQLite that a small publication or business can install in minutes, import from WordPress, edit calmly (drafts of live pages, preview, schedule, history), style without code (tokens, navigation), extend with sandboxed plugins, and let AI agents draft content through MCP for human approval, all with built-in SEO, caching, backups and a fully accessible admin.

## Not in MVP

Real-time collaboration, change sets, the form builder (a plugin covers contact forms), translation UI (storage is locale-ready), Postgres, multiple app nodes, edge-side holes, the plugin registry, visual schema editor, visual theme builder, custom plugin admin UI, commerce, memberships, newsletters, multisite, single binary, built-in AI assistance.

## Where things stand (2026-12-15)

Work went in slices through the milestones (D-016), so most are partly done. Each design doc opens with what's built in its area.

| Milestone | State | Built | Still to come |
|---|---|---|---|
| M0 Foundations | Done | Monorepo, CI, errors, logging, `doctor` | — |
| M1 Content core | Mostly | Types, broker, permissions, versions, scheduling, search, activity log, web API, types that change without losing content, OpenAPI | Versions in the web API |
| M2 Rendering | Partly | Theme sandbox, cache tags, previews, sitemap, feed, head tags, interactive parts, fresh parts, Cloudflare in front, `llms.txt` | Segments |
| M3 Admin and lists | Mostly | Seven areas, filters, bulk changes, command palette, people, groups, roles as plain sentences (D-145), members, pages only members can open, comments, saved views | Inline edits |
| M4 Editor and media | Mostly | Visual editor, callouts, banners, buttons and rows of features, autosave, compare, scheduling, image library with replacing and deleting everywhere, resized images, the part of an image that stays in view, folders for images, checks before publishing | Tags for images |
| M5 Plugins | Mostly | Sandbox, approval, own types, fragments, form routes, six built-in plugins with updates, one for each way to build, reacting to events and to each other, schedules, warnings before publishing, contacting outside services | — |
| M6 Themes and design | Mostly | Two finished themes, theme settings with live preview, menus, themes from npm, places for plugins the owner fills, plugins' pieces in the text of a page, a theme's own blocks | Overrides, theme checks |
| M7 AI and integrations | Mostly | Claude's tools, proposals, limits, review list, keys, webhooks, email, an address for other agents, image tools | Signing in for agents that can't use a key |
| M8 Migration and launch | Partly | WordPress import with authors and comments, backups, static export, installer, npm packages, guides | Docker, WXR |
| M9 Trust and control | Done | D-053 to D-061 | — |
| M10 Privacy by default | Done | D-062 to D-066 | — |

Next: making it safe for a real site. Old HTML blocks are done (D-089); so are locked backups kept off the server (D-093); so is updating a theme from the admin (D-097); so are hearing about new versions of ContentFlurry (D-098) and installing them from the admin (D-099). Browser and accessibility tests run on every pull request (D-100). Plugins that come with ContentFlurry are added and updated in the admin (D-101). People who build plugins have commands to start and test one, see changes as they save, and get errors with the file and line (D-102). Plugins can have settings an owner changes in the admin (D-103). Code editors suggest and check plugins, themes and tests as they're written (D-104). Any plugin published on npm can be added by its name, updated and undone in the admin (D-105), and so can any theme (D-121). The owner chooses where on a page each plugin shows (D-122), and whoever writes can put one in the text (D-124). The editor points out what is worth fixing before you publish (D-106). Version 0.4.1 has everything up to D-100.

Also in progress: one small library per idea, each with one way to do things, replacing what grew in several places. Done: smaller backups (D-144), access (D-145), queries, fields and settings, jobs, actions (D-150), accounts (D-151 to D-153), the pages of the admin (D-154) and checks before publishing (D-155). Next are extensions: the same way to find, check, update and undo themes and plugins.

## Milestones

Each milestone ends with a working, demoable system. Acceptance criteria are written so an agent can verify them.

### M0 — Foundations
- pnpm monorepo with the package layout from [02-architecture.md](02-architecture.md#repository-layout); TypeScript strict; Biome; Vitest; Playwright; Turborepo; CI on GitHub Actions.
- `contentflurry` CLI skeleton with `dev`, `build`, `start`, `doctor`.
- Config loading and validation for `contentflurry.config.ts`; environment variable handling; structured logging; error code system.

**Accept when:** `pnpm i && pnpm test && pnpm build` pass in CI on Linux and macOS; `contentflurry doctor` reports a valid fixture config; an invalid config produces an error with a code and a fix.

### M1 — Content core
- Schema DSL → types, JSON Schema, indexes; snapshot-based migrations (additive automatic, destructive blocked without a migration file).
- Data broker with the query API, principals and permissions; documents, versions, drafts, publish, unpublish, trash, restore; references and "where used"; routes and auto-redirects; FTS5 search; job queue with scheduled publishing.
- Better Auth: Owner setup, passwords, passkeys, sessions; default roles.
- REST API for content, singletons, schema, me; OpenAPI generation.
- Audit log.

**Accept when:** integration tests cover the full lifecycle; property tests for migrations and queries pass; the authorization matrix passes for all default roles; scheduled publishing works with a fake clock.

### M2 — Rendering
- Render worker pool with Node permission model (including the escape spike; decide fallback if needed and record in the decision log).
- Routes, layouts, shared/segment/personal contexts, holes, islands, assets; cache with tags, coalescing, stale-while-revalidate; previews with signed links.
- Starter theme, first pass (blog layouts).
- Core routes: sitemap, feeds, robots, llms.txt, security.txt; SEO head tags and JSON-LD.
- One CDN adapter.

**Accept when:** differential cache tests pass over 1,000 random edit sequences; multi-user identity tests pass; theme sandbox escape tests pass; cached TTFB and uncached render budgets met on the benchmark.

### M3 — Admin shell and content lists
- Admin SPA on the design system; IA from [07-admin-ux.md](07-admin-ux.md#information-architecture); role-aware Home; command palette; notifications center; keyboard shortcuts.
- Content lists: columns, filters, saved views, inline and bulk edit, bulk actions.
- Settings: General, SEO, Search, Email, API tokens; Users and roles with invites and "view as".

**Accept when:** e2e tests for list, filter, saved views, bulk edit and invites pass; axe shows zero serious violations on every screen; keyboard-only script completes "find a post and change its category".

### M4 — Editor and media
- Tiptap/ProseMirror editor with core blocks, Markdown shortcuts, slash menu, outline; theme blocks rendered through the server; fields panel generated from schema.
- Autosave, optimistic locking with presence, publish panel with checks, scheduling, undo publish, history with compare and restore (whole or per field), live preview with widths.
- Media library: upload, variants, focal point, alt text, folders, tags, usage, replace, duplicates; EXIF location stripping.

**Accept when:** e2e "write, preview, schedule, publish, undo" passes; "edit a published page without changing the live site until publish" passes; sanitizer fuzzing passes; image pipeline produces AVIF/WebP/JPEG variants within budget.

### M5 — Plugins
- Extism plugin host with permissions → host functions, limits, pooling; manifest validation; events and filters catalog; ordering; fragments; routes; jobs; KV; own types and `extends`; settings screens; lifecycle including permission diffs on update and uninstall choices.
- Plugin SDK, Node dev shim, `contentflurry new plugin`, `plugin build`, `plugin test` with parity.
- Example plugins: reading-time, contact-form, webhook-notifier.

**Accept when:** the sandbox escape suite passes; parity tests pass for all examples; a failing or slow plugin never blocks save, publish or page serving (tested); install and update screens show permissions in plain language.

### M6 — Themes and design
- Tokens pipeline (DTCG → CSS variables, types, admin schema); Design screen with live preview and contrast enforcement; navigation editor; homepage setting; click-to-edit from the site.
- Overrides with prop compatibility checks; `contentflurry theme check` and `snapshot`.
- Starter theme complete: blog, business sections, portfolio; light/dark; RTL-ready.

**Accept when:** starter theme meets every budget and gets Lighthouse 100 for performance and accessibility on fixture pages; changing a token previews live and publishes as a draft; an incompatible override fails the build with a clear message.

### M7 — AI and integrations
- Agent principals, tokens, rate limits, anomaly pause; MCP server with the MVP tools; Markdown ↔ rich text conversion; untrusted content marking; Review list in the admin.
- Webhooks with signing, retries and delivery log; SMTP email.

**Accept when:** an agent using an MCP client can query content, create a draft with blocks and media, and get a preview link, but cannot publish without the explicit grant (tested); prompt-injection fixtures in content don't widen what the agent can do; webhook deliveries are signed and retried.

### M8 — Migration, operations and launch
- WordPress WXR importer with plan, mapping review, background job, report, redirects.
- Backups, restore, export, import; admin-driven updates with smoke check and automatic rollback; setup wizard with setup token; Docker image; `create-contentflurry`.
- Docs for every MVP guide; `llms.txt` for docs.

**Accept when:** golden import fixtures meet fidelity targets; 1,000-post import under 10 minutes on the benchmark machine; backup → restore round trip passes; a person new to the project goes from `npx create-contentflurry` to a published post in under 5 minutes in a usability test.

### M9 — Trust and control
- **One error format everywhere.** Every error response, expected or not, uses Problem Details (RFC 9457, `application/problem+json`): `type`, `title`, `status`, `detail`, plus our `code`, `fix` and a `reference` id. HTML pages show the same fields. Unexpected errors show only a safe message and the reference id; the full details go to the server log under that id.
- **Friendly pages for common statuses.** 400, 401, 403, 404, 405, 409, 413, 415, 422, 429, 500 and 503 each get a plain message and a next step, on the public site (in the theme's look, with a safe fallback) and in the admin.
- **Logs that can't leak.** The logger hides secrets, tokens, cookies, passwords and email addresses by key and by pattern, and unexpected errors are logged through it with their reference id.
- **A complete audit trail.** The audit log adds sign-ins, sign-outs, failed sign-ins, invite use and refused requests (permission denied, rate limited), with the IP address shortened. Entries are kept for a set time (default 90 days). An Audit page filters by person, action and date, and exports to CSV.
- **Custom roles.** The owner builds roles from the existing permissions, as a grid of content types against read, write, publish and delete, plus site settings. The five built-in roles stay as starting points. Permission checks stay in the broker.
- **Themes can recommend.** A theme can list content types and plugins it works best with; the admin offers to add them and never adds anything without the owner's OK.
- **Safe configuration.** At start-up and in `contentflurry doctor`, every environment variable is checked for presence and shape: a production secret at least 32 random bytes, a public address with `https://`, a writable data folder, a valid port. Each problem names the variable, what's wrong and how to fix it, and in production the site refuses to start with a missing secret instead of making one up.
- **A guided deploy.** `contentflurry deploy` asks where the site will run (this computer, Node hosting such as Hostinger, a VPS, or a static export), generates the secret, asks for the public address, writes the environment settings to paste into the host (never committing them), runs the checks, and prints the remaining steps.

**Accept when:** no response from any route can expose a stack trace or internal path (test sweeps every route with forced failures); every error body validates against RFC 9457; a log sweep with seeded secrets finds none in output; a failed sign-in appears on the Audit page within one second; a custom role can't do anything its grid doesn't allow (broker tests); a person new to the project can deploy with `contentflurry deploy` without reading the docs, and a deploy missing its secret stops with a clear message.

**Status (2026-12-15):** all eight items are built (D-053 to D-061). Passkeys also require user verification, so a passkey sign-in is two factors (D-060).

### M10 — Privacy by default (built)
The site keeps as little personal data as it can while keeping the safeguards above: an email to sign in, an optional name, shortened IP addresses in the activity log, one sign-in cookie, no passwords and no tracking.
- **See and take your data.** Anyone with an account can download what the site holds about them (account, passkeys by name, sessions, activity entries) as JSON from their account page; the owner can do the same for anyone.
- **Erase a person.** When someone is removed, the owner can erase them: email and name are deleted, their activity entries and authorship keep a stable placeholder ("Former member 3"), and their sessions, passkeys and invites are gone. What happens to their work is a choice made at erase time: if they ask for it to be deleted and it's theirs to remove, the owner deletes it (published pages included, with their redirects and media); if they agree it can stay, or the site holds the rights to it (for example work made for the site), it stays under the placeholder name. The choice and its reason are recorded in the activity log.
- **Retention for everything.** Sessions, expired invites, failed sign-ins and backups each have a stated lifetime, listed on a Privacy page in the admin with what is kept and why.
- **A privacy notice starter.** The admin offers a plain privacy notice for the public site that matches what the site actually collects, which the owner edits and publishes.
- **Encryption at rest, explained.** The hosting guide covers disk encryption on common hosts, and `doctor --production` reminds the operator to confirm it.

**Accept when:** an exported file contains everything the database holds about that person and nothing about anyone else; after an erase, a search of the database and backups made afterwards finds neither the email nor the name, nor (when deletion was chosen) any of their documents; the Privacy page's list matches the database schema (a test fails if a new personal field appears without a stated purpose and lifetime).

## Next: faster and livelier pages

1. **A security review of everything that's built.** *Done on 2026-12-15 (D-125), and repeated before 1.0.* Look for ways in through sign-in, permissions, uploads, plugins, themes, agents, the API, outgoing requests, backups and what's installed. Each problem found is fixed, with a test that fails without the fix. Anything serious that's in a published version is released before its details are written down here.
2. **Small interactive parts, parts that aren't cached, and CDNs.** [04-rendering.md](04-rendering.md) describes islands, holes, segments and CDN adapters. Islands are done, as interactive parts in frames (D-127). Parts that are drawn again while their page stays cached are done too (D-128), and so is Cloudflare (D-129). It still has to be tried with a real account.

**Accept when:** every finding is fixed or has a written reason to leave it; a page with no interactive part still ships no JavaScript; a cached page never holds anything about one visitor; a part drawn again is never older than it says; and a change shows on a page behind a CDN as soon as it does without one.

## Themes worth choosing, plugins worth copying

What people meet first, and what developers copy. It comes once plugins have events and scheduled jobs, since the plugins below show those.

1. **A flagship theme.** A design good enough to sell, ready to use out of the box, for a blog. *This is Editorial, redesigned (D-120).* It shows what a theme can do: layouts, settings with live preview, light and dark, members' pages, and plugin parts in place. Its code is the example other theme makers copy: short, commented where a choice isn't obvious, fast, and fully accessible. Starter is then brought to the same standard.
2. **A core set of plugins, one for each kind.** Each is useful by itself and shows one way to build: adding something to every page, its own content with a form, reacting to events, work on a schedule, calling another service, and settings. Contact form and Newsletter are the first two. The plugin guide points to the one that matches what you're making.

**Accept when:** someone new can pick the theme and have a site they'd show a customer within ten minutes, without code; both pass the accessibility and speed checks; and every kind of plugin in the guide has a finished one to copy, with tests.

## Ideas worth keeping

From the first redesign of this project, read again in December 2026 against what's been built. None is started, and each gets its own decision first.

1. **Undo right after publishing.** A button in the message that says "Published", so a mistake takes one click and not a trip to History.
2. **What an addition costs, before you approve it.** A plugin or theme shows what it adds to a page, in kilobytes and milliseconds, beside its permissions.
3. **The slowest pages and plugins, in Site health.** Measured on the server, with nothing kept about visitors.
4. **More to judge a plugin by.** Who made it, where its code is, how long it's been around, and whether it's on a list we've checked. Never anything collected from other people's sites.
5. **Shared definitions for common things.** A product, an event or a review means the same to every theme and plugin, so changing one doesn't mean redoing the other. Books and other types are the first place to try it.
6. **Work that survives a lost connection.** What's typed while offline is kept in the browser and saved when it's back.
7. **Claude looks after the site.** It proposes fixes for broken links and outdated posts on the review list that already exists, and never publishes them.

Left out on purpose: sending a change to a share of visitors first (one small server, with previews and undo, doesn't need it), a written spec for every plugin, and paying people to review plugins.

## Once most features are in: tests, then a cleanup

In this order, so the tests catch anything the cleanup breaks.

1. **A thorough test suite.** Tests for everything people rely on, including what today's suites leave out: [13-quality.md](13-quality.md) lists those. *Done 2026-12-15, except visual comparisons and other browsers.*
2. **A major refactor.** Better organized, less repetition and fewer lines, easier to read and maintain. The largest files, the admin and the data broker, are split by area. Nothing changes for the people using a site, or for existing themes and plugins. *Done 2026-12-15 (D-142).*

**Accept when:** the full suite passes before and after the refactor, with no test loosened to get there.

**An idea, not decided:** Vue for themes and plugins, beside today's TSX themes and plain TypeScript plugins.

## Later: a real site, moved over in full

Port the whole theme of an established WordPress site, as the test of whether ContentFlurry can replace WordPress for a real one. Comments are done (D-137). Books are a plugin (D-140). It still needs the site's other content types. The theme belongs to that site, so it stays on its owner's computer: nothing of it goes into this repository, and whatever every site would need goes into core.

**Accept when:** the owner compares the two side by side and would switch.

## Phase 2 (after MVP)

Real-time collaboration (Yjs) and suggestion mode; change sets; form builder; translation UI; Postgres adapter and multi-node; edge holes and segment variation at the CDN; plugin registry with signing, provenance and permission display; custom plugin admin UI in sandboxed iframes; visual schema editor and managed schema mode; built-in AI assistance (bring your own provider); board and calendar views; client mode and white-labeling; single binary; semantic search; privacy-respecting analytics; WordPress REST import and agent-assisted plugin porting.

## Phase 3

Commerce core (products, carts, checkout, payments via plugins); memberships; newsletters; multi-tenant hosting; visual theme builder; spec-based plugin regeneration with canary rollout; registry licensing and payouts; edge read replicas.

## Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Scope creep delays MVP | High | High | Strict milestone acceptance criteria; "not in MVP" list; decision log for any addition |
| Node permission model insufficient for render isolation | Medium | High | M2 spike first; fallback to QuickJS-in-WebAssembly rendering with heavier caching |
| QuickJS plugin performance too slow | Medium | Medium | Plugins off the hot path; Rust/Go PDKs; pooling; budgets in CI |
| SQLite write contention on busy sites | Low | Medium | Single write queue, WAL, batched autosaves; Postgres in Phase 2 |
| Editor complexity (ProseMirror) eats the schedule | High | High | Use Tiptap's MIT core; limit MVP blocks; strong e2e coverage |
| Non-developers blocked by code-defined schema | High | Medium | Starter configs cover common sites; visual schema editor early in Phase 2 |
| Adoption: WordPress ecosystem gravity | High | High | Excellent importer, plugin equivalents guide, agent-assisted porting, hosting partnerships |
| AI-written code in this repo lowers quality | Medium | High | Invariants, tests at every layer, human review on security-sensitive areas, small PRs |
| Maintainer bandwidth | High | High | Narrow MVP; clear docs so agents and contributors can work independently |
| License choice deters contributors or hosts | Medium | Medium | Decide before first public release (below) |

## Open decisions

These need the project owner's call. Each has a recommendation.

| Decision | Options | Recommendation |
|---|---|---|
| **Name** | ContentFlurry (npm and GitHub names were free on 2026-12-13) | Run a trademark search before a wider launch |
| **Core license** | Decided (D-015): AGPL-3.0 for core, Apache-2.0 for SDKs, built-in themes and example plugins | — |
| **Governance** | Single maintainer; foundation later; company-backed | Single maintainer with a public roadmap and decision log at first |
| **Sustainability** | Hosted offering; paid support; registry fees; sponsorship | Decide after MVP; keep self-hosting first-class regardless (V1, V2) |
| **Admin framework** | React (chosen) vs Preact compat | Keep React for React Aria and ecosystem |
