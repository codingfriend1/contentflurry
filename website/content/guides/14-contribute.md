---
title: Contribute
section: Help build it
order: 27
summary: How the code is organized, how to run the tests, and where to start.
---
ContentFlurry is open source and early, so there's a lot to shape. Issues and pull requests are welcome on GitHub.

## The code

It's a pnpm monorepo in TypeScript, run directly by Node.js with no build step. You need Node.js 24.11 or newer, git, and pnpm (turn it on with `corepack enable`).

```bash
git clone https://github.com/codingfriend1/contentflurry.git
cd contentflurry
pnpm i
pnpm dev
```

`pnpm dev` runs an example site at http://localhost:4321. In this folder, use `pnpm contentflurry` where the guides say `npx contentflurry`, with your site's folder at the end.

| Folder | What's there |
|---|---|
| `packages/core` | The data broker (the only code that touches the database), permissions, versions, backups |
| `packages/schema` | Content types and fields |
| `packages/plugin-sdk`, `packages/theme-sdk` | What plugins and themes import |
| `packages/render` | The renderer, theme sandbox and cache |
| `packages/server` | The web server for a site |
| `packages/admin` | The admin pages and editor |
| `packages/plugins` | The plugin host |
| `packages/mcp`, `packages/desktop` | Claude's tools and the desktop extension |
| `packages/import-wordpress` | The WordPress importer |
| `packages/cli`, `packages/create-contentflurry` | The `contentflurry` command and the installer |
| `themes/`, `plugins/` | Built-in themes and plugins |
| `website/` | contentflurry.com, including these guides |
| `examples/demo` | A demo site where each visitor gets a private copy |
| `docs/` | How the code fits together, the decisions and the roadmap |

## Run the checks

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm test:e2e
```

The last one uses a real site in Chrome, which needs to be installed, and checks that every page is accessible.

## Before you start

Read [how the code fits together](https://github.com/codingfriend1/contentflurry/blob/main/docs/README.md) and `AGENTS.md`. The [roadmap](https://github.com/codingfriend1/contentflurry/blob/main/docs/roadmap.md) has ideas for where to start. A few rules matter most: only the broker talks to the database, permissions are checked there for everyone, plugins and themes stay sandboxed, AI proposes by default, and nothing contacts another company unless the owner asks.

## Licenses

The core is AGPL-3.0: use it, change it and host it freely; if you offer a changed version to others over a network, share your changes. The plugin SDK, theme SDK, built-in themes and example plugins are Apache-2.0, so your own plugins and themes can use any license.
