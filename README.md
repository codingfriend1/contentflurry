# ContentFlurry

An open-source publishing platform that keeps what made WordPress win (you own it, it installs in minutes, it runs on cheap hosting, non-developers can run a site) and rebuilds everything underneath:

- **Structured content** stored as typed data, not HTML blobs
- **Sandboxed plugins and themes** with permissions you can read before installing
- **Static-site speed** through cached pages that clear exactly when their content changes
- **A calm admin** where nothing goes live by accident and previews match the real site
- **AI agents as accountable users** that propose changes for human approval through MCP
- **Runs on one small server** with SQLite; a CDN is optional

**[Website and guides](https://contentflurry.com)** · **[Try the demo](https://demo.contentflurry.com)** · **[npm](https://www.npmjs.com/package/contentflurry)**

## Status

An early build: ready to try and contribute to, but not yet for sites where a breach would hurt.

**Working today**

- Writing: a visual editor with autosave, drafts of live pages, previews, scheduling, history and compare
- Design: two themes with settings and a live preview, menus, and themes of your own
- Plugins: sandboxed, with permissions the owner approves
- People: passkeys, roles down to single fields, groups, access that ends, and an activity log
- Claude: its own account that proposes changes, and never goes beyond the person it works for
- Other tools: a web API with keys, and signed webhooks
- Members: accounts for visitors with no passwords, and pages only they can open
- Email, through a mail account you already have: invites, and a note when something needs you
- Moving and keeping: WordPress import, daily backups, and export to plain files

Webhooks, email and members arrive on npm with the release after 0.1.0.

**Not yet:** plugin events and outbound requests, and per-user parts of cached pages. The [roadmap](docs/design/14-roadmap.md#where-things-stand-2026-12-15) has the full list.

## Start a site

With Node.js 24.11 or newer:

```bash
npx create-contentflurry my-site
```

It installs ContentFlurry in a new folder, starts the site on your computer and opens its admin. See the [install guide](https://contentflurry.com/guides/install).

## Try it in the Claude desktop app

Build the extension from a copy of this repository (you need git and pnpm):

```bash
git clone https://github.com/codingfriend1/contentflurry.git
cd contentflurry
pnpm i
pnpm build:extension
```

Then double-click `dist/contentflurry.mcpb` (or drag it into Claude's window) and choose a site folder. Ask Claude something like "What can you do with my ContentFlurry site?" or "Draft a blog post about our opening hours". Claude replies with a private preview link; nothing goes live until it's published.

Have a WordPress site? Ask Claude to "import my WordPress site". It opens the admin's Import page, which copies in your posts, pages, categories, tags and images through WordPress's public API. Old addresses keep working: they redirect to the new ones. From a terminal, run `npx contentflurry import https://example.com` in your site's folder.

## Develop

```bash
pnpm dev    # serves the fixture site at http://localhost:4321
pnpm test
```

## Design documents

These describe the whole plan. Each one opens with what's built so far.

| Doc | What it covers |
|---|---|
| [00 Vision](docs/design/00-vision.md) | Values, personas, scope, success measures |
| [01 Self-critique](docs/design/01-self-critique.md) | What the first ideas got wrong and how the design changed |
| [02 Architecture](docs/design/02-architecture.md) | Processes, trust boundaries, stack, request flows |
| [03 Content model](docs/design/03-content-model.md) | Schema DSL, storage, rich text, lifecycle, query API, migrations |
| [04 Rendering](docs/design/04-rendering.md) | Routes, render contexts, holes, segments, cache tags, previews |
| [05 Themes](docs/design/05-themes.md) | Tokens, components, overrides, blocks, islands, starter theme |
| [06 Plugins](docs/design/06-plugins.md) | Manifest, permissions, runtime, events, fragments, routes, DX |
| [07 Admin UX](docs/design/07-admin-ux.md) | Information architecture, editor, lists, media, design, health |
| [08 Security & privacy](docs/design/08-security-privacy.md) | Threat model, auth, web security, uploads, SSRF, audit, privacy |
| [09 AI](docs/design/09-ai.md) | Agent accounts, MCP tools, prompt-injection defenses, spec-first plugins |
| [10 API & integrations](docs/design/10-api-integrations.md) | REST, webhooks, email, SEO, search, export, future commerce |
| [11 Operations](docs/design/11-operations.md) | Install, deploy, updates, backups, observability, CLI |
| [12 WordPress migration](docs/design/12-wordpress-migration.md) | Importer, mapping, redirects, plugin equivalents |
| [13 Quality](docs/design/13-quality.md) | Test layers, performance budgets, definition of done |
| [14 Roadmap](docs/design/14-roadmap.md) | MVP milestones with acceptance criteria, phases, risks, open decisions |
| [Decision log](docs/decisions.md) | Decisions and their reasons |

## For AI agents

Start with [AGENTS.md](AGENTS.md).

## License

The core is licensed under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`): you can use, change and self-host it freely, and if you run a changed version for others over a network, you share your changes.

The pieces you build on are licensed under [Apache-2.0](packages/plugin-sdk/LICENSE), so your own plugins and themes can use any license: the plugin SDK (`packages/plugin-sdk`), the theme SDK (`packages/theme-sdk`), the built-in themes (`themes/`) and the example plugins (`examples/plugins/`). Each of these folders has its own `LICENSE` file.
