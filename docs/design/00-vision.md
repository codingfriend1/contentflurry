# 00 — Vision, values and scope

> **Hearthpress**: a hearth is the center of a home, a place that is yours; "press" is the publishing tradition. A trademark search is still needed before a wider launch (see [14-roadmap.md](14-roadmap.md#open-decisions)).

## One sentence

An open-source publishing platform that keeps what made WordPress win (you own it, it installs in minutes, it runs on cheap hosting, non-developers can run a site) and rebuilds everything underneath so it's safe by default, fast without plugins, pleasant to build on, and something AI agents can build and operate without being trusted blindly.

## Why now

1. **WordPress's moat is weakening.** Its advantage is a twenty-year ecosystem of plugins and themes. AI can now write and port plugins quickly, so a newcomer with a better foundation can catch up on breadth far faster than before.
2. **The plugin trust model is breaking.** Every WordPress plugin runs with full access. That was tolerable when humans wrote plugins slowly. It's not tolerable when agents produce them by the thousand.
3. **The pieces now exist.** WebAssembly sandboxes (Extism), structured editors (ProseMirror), CRDTs (Yjs), typed SQL (Drizzle), embedded databases (SQLite/libSQL), accessible UI primitives (React Aria) and agent protocols (MCP) are all production-ready.

## Values

These are binding. When a design choice conflicts with a value, the value wins or the conflict is written down in [decisions.md](../decisions.md) with a reason.

| # | Value | In practice | How we'd notice we broke it |
|---|---|---|---|
| V1 | **You own it** | Open source. Full export of content, media, schema and settings in open formats. No required account with us or anyone. | A feature needs our servers, or export loses data. |
| V2 | **Runs anywhere cheap** | Reference deployment is one small server with SQLite. A CDN or edge network makes it faster but is never required. | Install requires Redis, Kubernetes, a specific cloud, or more than 1 GB RAM. |
| V3 | **Safe by default** | Plugins and themes run sandboxed with declared permissions. Risky work (auth, payments, caching, data isolation) lives in a small trusted core. | A plugin can read or change data it didn't declare. One user's data appears in a shared cache. |
| V4 | **Calm, honest UX** | One home per setting. Previews match the live site. Changes don't go live by accident. No notification spam. | A user can't predict what will happen when they press a button. |
| V5 | **Structured, portable content** | Content is typed data, not HTML blobs. The same content feeds web pages, APIs, feeds and agents. | Content can only be read by rendering it. |
| V6 | **Easy first step, high ceiling** | A single file is a complete plugin or block. Advanced power exists behind clearly labeled escape hatches. | "Hello world" needs more than one file or more than a minute. |
| V7 | **Accessible to everyone** | WCAG 2.2 AA for the admin and the starter theme, tested in CI. | An admin task can't be done with a keyboard alone. |
| V8 | **AI under the same rules as people** | Agents get accounts, permissions, an audit trail and approval steps, exactly like human users. They propose; humans approve by default. | An agent can do something a human with the same role couldn't. |
| V9 | **Boring, stable core** | Small surface, versioned APIs, a published deprecation policy, slow and careful change. | Plugin authors must rewrite code every major release. |
| V10 | **Private by default** | No telemetry, no third-party requests from the admin, and no visitor tracking unless the owner turns it on. | The admin loads a font from Google. |

## Non-goals (for the foreseeable future)

- **Running WordPress plugins or themes.** We import WordPress content and help port plugins. We don't execute PHP.
- **A page builder with free-form absolute positioning.** Layout comes from themes and structured blocks. Sites stay accessible and responsive by construction.
- **A hosted SaaS-only product.** A hosted offering may exist, but self-hosting is first-class forever (V1, V2).
- **Being everything at MVP.** Commerce, memberships, forums and multisite are designed for (extension points, data model) but not built at MVP. See [14-roadmap.md](14-roadmap.md).

## Who it's for

| Persona | Who | What they need most |
|---|---|---|
| **Sam, site owner** | Runs a small business or publication. Not technical. | Set up quickly, edit without fear, never lose work, never get hacked through a plugin. |
| **Riya, writer/editor** | Writes and edits daily, often with others. | A calm editor, drafts of live pages, review and scheduling, a preview she trusts. |
| **Theo, developer** | Builds themes and plugins, alone or for clients. | Types, fast reload, clear errors, a test harness, a stable API. |
| **Ana, agency** | Builds and maintains many client sites. | Lock design for clients, repeatable setups, safe updates across sites. |
| **Hal, host** | Runs hosting for thousands of sites. | Low resource use, environment-based config, health checks, safe automatic updates. |
| **Agent** | An AI agent operating a site or building extensions. | A machine-readable schema, scoped permissions, fast feedback, a way to propose changes for approval. |

## Jobs to be done (MVP)

1. Install and publish the first post in under 5 minutes.
2. Move an existing WordPress blog or brochure site over with URLs, media and SEO metadata intact.
3. Edit a live page without the edits going live until approved.
4. Change the site's colors, fonts and navigation without code.
5. Add a feature with a plugin and know exactly what that plugin can access.
6. Let an AI agent draft content or fixes that a human reviews and publishes.
7. Back up, export and restore the whole site with one command.

## MVP success measures

| Measure | Target |
|---|---|
| Install to first published post | < 5 minutes for a non-developer following the wizard |
| WordPress import | 1,000-post site in < 10 minutes; ≥ 95% of posts need no manual fixes |
| Cached page response, 1 vCPU / 1 GB VPS | p95 time to first byte < 30 ms at 200 requests/second |
| Uncached render of a typical page | p95 < 150 ms |
| Starter theme | Lighthouse 100 for performance and accessibility; 0 KB JavaScript on pages without islands |
| Admin accessibility | Zero serious or critical axe violations on every screen; every task works by keyboard |
| Plugin isolation | 100% of the sandbox escape test suite passes (see [13-quality.md](13-quality.md)) |
| Agent builds a plugin | An agent turns a spec template into a working plugin with passing tests in one session |

## Where we sit among existing tools

| Tool | What it gets right | Where it falls short of our goals |
|---|---|---|
| WordPress | Ownership, ecosystem, ease for non-developers | Full-trust plugins, HTML-blob content, config in the database, slow without caching plugins |
| Ghost | Focus, speed, good writing experience | Publishing-only; limited extensibility |
| Payload | Schema defined as config in code, TypeScript | Built on Next.js; plugins run in-process with full trust |
| Strapi / Directus | Structured content, admin UIs | Headless-only by default; full-trust plugins |
| Sanity | Portable Text, real-time collaboration | Hosted content store; not self-hosted end to end |
| Craft / Statamic | Config in files, good authoring | PHP, commercial licensing (Craft), full-trust plugins |

The gap: no one combines structured content, sandboxed extensions, static-first rendering that still handles dynamic sites, and WordPress-level ease of self-hosting.
