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

- Writing: a visual editor with autosave, drafts of live pages, previews, scheduling, history and compare
- Design: two themes with settings and a live preview, menus, and themes of your own
- Plugins: sandboxed, with permissions the owner approves, and eight to start with
- People: passkeys, roles down to single fields, groups, access that ends, and an activity log
- Claude: its own account that proposes changes, and never goes beyond the person it works for
- Other tools: a web API with keys, and signed webhooks
- Members: accounts for visitors with no passwords, comments, and pages only they can open
- Subscribers: people get your new posts by email, from your own mail account
- Email, through a mail account you already have: invites, and a note when something needs you
- Moving and keeping: WordPress import, daily backups, updates from the admin, and export to plain files

The [roadmap](docs/roadmap.md) has the full list, and what comes next.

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

## How it works inside

[Inside ContentFlurry](docs/README.md) shows how the code fits together and leads to a page for each part. [Decisions](docs/decisions.md) says what was chosen and why.

## For AI agents

Start with [AGENTS.md](AGENTS.md).

## Security

Found a problem? [Report it privately](SECURITY.md), so it can be fixed before others know.

## License

The core is licensed under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`): you can use, change and self-host it freely, and if you run a changed version for others over a network, you share your changes.

The pieces you build on are licensed under [Apache-2.0](packages/plugin-sdk/LICENSE), so your own plugins and themes can use any license: the plugin SDK (`packages/plugin-sdk`), the theme SDK (`packages/theme-sdk`), the built-in themes (`themes/`) and the built-in plugins (`plugins/`). Each of these folders has its own `LICENSE` file.
