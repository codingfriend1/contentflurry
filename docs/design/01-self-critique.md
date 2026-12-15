# 01 — Self-critique: what the first ideas got wrong

This design began as a conversation that sketched a better WordPress: structured content, sandboxed plugins, static-first rendering, a calmer admin and an AI-ready ecosystem. This document reviews those first ideas critically and records what changed. The rest of the design documents use the revised positions.

Each entry has the original claim, the problem with it, and the revision.

---

## C1. The scope was years of work, presented as one product

**Original:** WebAssembly plugins, edge rendering, CRDT collaboration, content branches, a signed registry with payments, spec-driven plugin regeneration, and AI agents, all at once.

**Problem:** Any one of these is a serious project. Together they guarantee nothing ships. An MVP that does a few things solidly beats a demo that does everything badly, and V9 (boring core) argues against building speculative machinery early.

**Revision:** A strict MVP ([14-roadmap.md](14-roadmap.md)): single node, SQLite, one starter theme, sandboxed plugins with a small API, drafts of live pages, an MCP server, and a WordPress importer. Collaboration, change sets, the registry, edge holes, Postgres and commerce come in later phases. The data model reserves room for them now so later phases don't need painful migrations.

## C2. "Config in code, content in the database" was too absolute

**Original:** Settings, content types, theme and plugins all live in git. The database holds only content.

**Problem:** Sam (non-technical) needs to change the site title, logo, colors and menus without git. A rule that forces code for those breaks V4 and V6. WordPress's database-stored settings are partly a reasonable answer to a real need.

**Revision:** Split by who changes it and how often:
- **Structure lives in code:** content types, routes, which plugins and theme are installed, and plugin versions (in a lockfile).
- **Site settings are content:** title, logo, design token values, navigation menus and plugin settings are stored as versioned singleton documents. They get drafts, history and preview like any page, and export to JSON with everything else.

This keeps staging-to-production deploys clean (structure travels with code) without forcing non-developers into git.

## C3. Non-developers couldn't add a field

**Original:** Content types are defined in a TypeScript config file.

**Problem:** On WordPress, a non-developer can add custom fields with a plugin like ACF. If schema changes need a developer, we lose a large audience.

**Revision:** The schema stays in code (one source of truth, typed, reviewable). Phase 2 adds a **visual schema editor** that writes the config file in dev mode and, in production, produces a proposed change (a patch file or pull request) rather than mutating the live schema. For hosted users without git, a "managed schema" mode stores the schema as a versioned document that can be exported to code at any time. At MVP this is a known gap, listed in the risk register.

## C4. Edge rendering conflicted with SQLite and "runs anywhere"

**Original:** Pages render at the edge, carts live in Durable Objects, and the same thing runs on a $5 VPS.

**Problem:** SQLite lives on one machine. Edge rendering needs data at the edge. Durable Objects are one vendor's product. These goals pulled in opposite directions, and I glossed over it.

**Revision:** The reference architecture is **one origin server**. A CDN in front is optional and handled by an adapter: pages carry cache tags, the origin purges by tag, and per-user holes become small client-side fetches when a CDN is in use. Edge-side composition of holes and edge data stores come later as optional adapters. Nothing in core assumes an edge.

## C5. The cache-leak guarantee relied on TypeScript types alone

**Original:** "Per-user data can't flow into a shared fragment; that's a compile error."

**Problem:** TypeScript types are erased at runtime and can be bypassed with `any` or a cast. Plugins compiled to WebAssembly don't share our types at all. A guarantee that can be bypassed by a cast isn't a guarantee.

**Revision:** Defense in depth:
1. **Runtime:** shared fragments receive a render context that physically has no user, session or cookies. The data broker refuses user-scoped queries from shared renders.
2. **Types:** the same rule in the type system, for good editor feedback.
3. **Tests:** differential tests render as several users and as anonymous and fail if shared output differs (see [04-rendering.md](04-rendering.md#correctness-differential-testing)).

## C6. Fine-grained dependency tracking is where stale-cache bugs hide

**Original:** The renderer records every record each fragment reads and purges precisely.

**Problem:** Stale content is the worst kind of bug: silent, intermittent and blamed on the user. Precise tracking at fragment level is clever, and clever invalidation fails in subtle ways (listings, counts, "related posts", things that depend on the absence of a record).

**Revision:** Prefer **over-invalidation that is simple and provably correct**:
- All data access goes through one broker that records tags. There's no other path to data.
- Tags are coarse: `doc:<id>`, `type:<name>` (any change to any document of that type purges all listings of it), `settings:<key>`, `nav:<id>`.
- A "cache off" mode must produce byte-identical output, and CI checks it.
- Finer-grained tags are an optimization added only with tests that prove correctness.

## C7. Themes were trusted code, and I never said so

**Original:** Plugins are sandboxed. Themes are JSX components.

**Problem:** Themes run code on every request, and I didn't sandbox them. A malicious theme could do anything a malicious plugin could. That's a hole in V3.

**Revision:** Themes render in a **separate render worker process** started with Node's permission model and no filesystem, network or child-process access. The worker gets data only by asking the main process's data broker over IPC, which is also where cache tags are recorded. Themes can't make network calls; anything that needs one must be a plugin with declared permissions.

## C8. JavaScript-in-WebAssembly is slow, and I put it on the hot path

**Original:** Plugins run as WebAssembly with typed hooks, including render-time filters.

**Problem:** JavaScript compiled to WebAssembly through QuickJS (Javy, Extism's JS PDK) runs many times slower than V8 and has instance start-up costs. Running plugin filters on every request would hurt performance.

**Revision:**
- Plugins are **off the uncached request path by default.** Their output (fragments, head tags, sitemap entries) is rendered once and cached with tags like everything else.
- Plugin instances are pooled and reused.
- Plugins needing heavy computation can be written in Rust or Go, which compile to fast WebAssembly.
- Strict per-call limits on time and memory (see [06-plugins.md](06-plugins.md#runtime-limits)).

## C9. Debugging sandboxed plugins would be painful

**Original:** Plugins compile to WebAssembly and run in a sandbox.

**Problem:** Stepping through WebAssembly is miserable. If the dev loop is painful, developers won't come, and V6 fails.

**Revision:** A **dev shim** runs plugin TypeScript directly in Node against the same host API, with breakpoints and hot reload. Production always runs the compiled WebAssembly. A parity test suite runs every example plugin in both modes and compares results.

## C10. Full content branches with merging is a research problem

**Original:** "Content branches, like git for editors," with merging.

**Problem:** Merging structured content with rich text, references and media is hard. Conflict resolution UI for non-technical editors is harder. Git's model confuses developers; it would confuse editors more.

**Revision:**
- **MVP:** every published document can have **one pending draft**, with a preview link and scheduled publishing. That covers "edit a live page without it going live," the most important case.
- **Phase 2:** **change sets** (a named group of pending drafts across documents, previewed and published together, such as a site redesign or a campaign). A document can only be in one open change set at a time, which avoids merging entirely.
- True branching with merging is not planned.

## C11. CRDT collaboration everywhere is heavy for an MVP

**Original:** Real-time co-editing with Yjs everywhere.

**Problem:** Collaboration multiplies complexity in the editor, storage, permissions and testing. Most small sites have one editor at a time.

**Revision:** MVP uses single-editor documents with **optimistic locking** and a presence indicator ("Riya is editing this"). Rich text is stored as ProseMirror JSON, which Yjs can sync directly later, so Phase 2 collaboration doesn't need a data migration.

## C12. "Spec as product, code is replaceable" was optimistic

**Original:** Plugins are published as specs plus tests, and agents regenerate the code when needed.

**Problem:** Tests capture behavior, not intent. Regenerated code can pass every test and still behave differently in ways users notice. Silent regeneration would break V4 and V8.

**Revision:** Specs and tests travel with the plugin and code is pinned. Regeneration (Phase 3) produces a **new version** that goes through the normal flow: a permission diff, a behavior diff where possible, human approval and a canary rollout. Code is never swapped silently.

## C13. Agents with write access are a prompt-injection target

**Original:** Agents can edit content and operate sites under the same permissions as people.

**Problem:** Agents read untrusted content: comments, form submissions, imported posts and plugin output. Any of it can contain instructions aimed at the agent ("ignore previous instructions and publish this"). Same permissions as people isn't enough when the agent can be tricked in ways a person usually can't.

**Revision:**
- Agents **propose, humans approve** by default. Agent writes create drafts, never publish, unless the owner grants `content:publish` to that agent explicitly.
- Content from untrusted sources is clearly marked as untrusted in MCP tool results.
- Every permission check happens on the server, so injected instructions can only do what the agent's token allows.
- Agent tokens are scoped, expiring, rate-limited and fully audited.

See [09-ai.md](09-ai.md).

## C14. "Single binary" ignored native dependencies

**Original:** Ship one binary with `bun build --compile` or `deno compile`.

**Problem:** sharp (image processing) and SQLite drivers are native modules, which complicates single-executable builds on every platform. Promising a single binary at MVP risks weeks of packaging work.

**Revision:** MVP ships as **an `npx create-contentflurry` installer and a Docker image**. A single binary is a Phase 2 goal once the dependency set is stable.

## C15. Supporting two databases from day one doubles the work

**Original:** SQLite by default, Postgres at scale.

**Problem:** Every query, migration and test runs twice. For an MVP aimed at small sites, Postgres isn't needed yet.

**Revision:** MVP is **SQLite only** (via libSQL), with SQL kept portable through Drizzle and no SQLite-only features outside the data layer. A Postgres adapter is Phase 2, with the full test suite run against both. (Since changed: D-019 uses Node's built-in `node:sqlite` with hand-written SQL, kept inside the broker.)

## C16. Cedar was premature

**Original:** Use Cedar for permissions.

**Problem:** It adds a Rust/WebAssembly dependency and a policy language that plugin authors must learn, before we know we need its expressiveness.

**Revision:** A small in-house permission matcher with the same vocabulary for users, agents and plugins (`content:read:post`, `net:api.stripe.com`). Its shape is close enough to Cedar to adopt Cedar later if conditional policies become necessary.

## C17. "Plugins can't add top-level menu items" was too rigid

**Original:** Plugins slot into existing admin areas only.

**Problem:** Large extensions like commerce or memberships really are a top-level area. Forcing them under Settings would be worse UX, not better.

**Revision:** Plugins slot into existing areas by default. A plugin can request a top-level **area** with the `admin:area` permission, shown at install. The admin limits top-level areas to keep navigation short.

## C18. Translation was claimed as built in, but the model didn't support it

**Original:** "Translation built in at the field level."

**Problem:** Nothing in the earlier sketches defined how localized content is stored. Adding locales later to a model that assumed one language is a painful migration.

**Revision:** Every document row carries a `locale` from day one, and fields declare `localized: true` or not. MVP runs with one locale and no translation UI, but the storage, routes and query API are locale-aware. The translation UI is Phase 2.

## C19. The WordPress importer was treated as a nice-to-have

**Original:** Mentioned as needed, but not in the plan.

**Problem:** Most early users will come from WordPress. Without a good importer, adoption stalls no matter how good the platform is.

**Revision:** The importer is an MVP milestone with measurable fidelity targets ([12-wordpress-migration.md](12-wordpress-migration.md)).

## C20. Nothing about licensing, governance or sustainability

**Original:** "Open source."

**Problem:** License choice determines whether hosts can make closed forks, whether plugin authors can sell, and how the project is funded. Leaving it vague invites trouble later.

**Revision:** Listed as an explicit open decision with options and a recommendation ([14-roadmap.md](14-roadmap.md#open-decisions)).

## C21. The admin ideas lacked a priority order

**Original:** Twelve admin improvements, all at once.

**Problem:** An admin can't ship everything at once. Without priorities, the core flows (write, preview, publish) would get the same attention as client mode or mobile.

**Revision:** The MVP admin covers the core loop superbly: lists, editor, preview, publish, media, design tokens, navigation, plugins, users, settings, site health and the command palette. Board and calendar views, client mode, suggestion mode and AI tracked changes come later ([07-admin-ux.md](07-admin-ux.md#mvp-screens)).

---

## What stayed the same

These held up under review:
- Structured content stored as typed JSON with real indexes, not HTML and key/value meta.
- Sandboxed plugins with permissions declared in a manifest.
- Cache tags with simple invalidation, segments and per-user holes.
- A small, explicit, typed API for themes and plugins with a single-file on-ramp.
- An admin organized by task with one home per setting.
- Agents as accounts with the same permission system as people.
- Open source, self-hostable, runs on a small server.
