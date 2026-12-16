# AGENTS.md — instructions for AI agents building ContentFlurry

This file is for AI coding agents (and humans) working in this repository. Read it fully before your first change.

## Project status

Slices 1 to 4 and milestones M9 and M10 are built, and ContentFlurry is on npm. [The roadmap](docs/design/14-roadmap.md#where-things-stand-2026-12-15) shows what's done and what's next in each milestone. The design documents in `docs/design/` describe the whole intent, so each opens with what's built so far and what changed. The user guides live in `website/content/guides`.

## Read in this order

1. [docs/design/00-vision.md](docs/design/00-vision.md): values (binding) and scope
2. [docs/design/01-self-critique.md](docs/design/01-self-critique.md): why the design is shaped the way it is
3. [docs/design/14-roadmap.md](docs/design/14-roadmap.md): milestones and acceptance criteria
4. [docs/design/02-architecture.md](docs/design/02-architecture.md): processes, trust boundaries, stack
5. The design doc for the area you're working on
6. [docs/decisions.md](docs/decisions.md): decisions made since the design was written

## Architectural invariants

Never break these. If a task seems to require breaking one, stop and ask a human.

1. **One path to data.** Only the data broker (`packages/core`) talks to the database. Nothing else imports the database client.
2. **Permissions are checked in the broker** for every principal (user, agent, plugin, render context). Never only in UI or API handlers.
3. **Untrusted code is isolated.** Themes run in the QuickJS WebAssembly sandbox (D-020) with no filesystem, network, environment or process access. Plugins run in the WebAssembly host. Core never loads third-party code into the main process's own JavaScript realm; sandboxes may run inside it.
4. **Shared renders have no user.** Shared and segment render contexts never contain user, session or cookie data, enforced at runtime.
5. **Every render read records cache tags.** No data reaches a render without going through the broker.
6. **Cache off equals cache on.** Output with the cache disabled must match cached output; the differential suite enforces it.
7. **Content is structured.** Rich text is stored as ProseMirror JSON, never HTML. Raw HTML exists only in legacy HTML blocks, sanitized on render.
8. **Plugins never block the core loop.** Plugin failures or timeouts can't prevent saving, publishing or serving pages. A plugin can warn before publishing, but only rules the owner chose and core checks can stop it (D-112, D-113).
9. **Agents propose by default.** MCP writes create drafts. Publishing requires an explicit grant.
10. **No third-party requests by default** from the admin or the public site (fonts, scripts, analytics, update checks).
11. **Locale-aware from day one.** Documents have a locale; queries and routes take it into account even with one locale.
12. **All user-facing strings go through i18n.**
13. **Every error has a code, a plain message and a fix.**
14. **Runs on one small server.** No required external services (Redis, Postgres, cloud APIs) in MVP.

## Conventions

- TypeScript strict, ESM only, Node.js 24 LTS.
- Named exports; no default exports except where a framework requires them (config files, plugin and theme entry points).
- Files and folders in `kebab-case`; types and components in `PascalCase`; functions and variables in `camelCase`.
- Validate all external input at the boundary (HTTP, IPC, plugin host messages, MCP) with schemas generated from the schema DSL or Zod.
- Errors: throw `ContentFlurryError` with a registered code (`CF-<area><number>`), message, fix and optional docs link. Register new codes in `packages/core/src/errors/codes.ts`.
- Logging: structured, through the core logger; never `console.log` in committed code; never log secrets or personal data.
- Formatting and linting: Biome. Don't hand-format.
- Comments explain why, not what.
- The data broker is one class in layers: `packages/core/src/data/broker.ts` says which file covers what (D-142). Put a method in the lowest layer that has what it needs.
- Tables are described in `packages/core/src/data/tables.ts`, with what each keeps about people and what a restore does with it. Ask them with `db.<table>.find({ … })`; how is in `packages/core/src/query/README.md`. Write SQL only for a question about several tables.
- In the admin (`packages/admin/src`), each area has a file in `pages/` that adds its addresses, and what they share comes from `tools.ts`. How a page is made is in `packages/admin/src/pages/README.md`. Let errors through: `admin.ts` shows them. Catch one only to answer it differently, such as keeping what was typed. A new page also appears in `packages/testing/test/who-may-what.md`: update it with `pnpm test who-may-what -u`, and read who can use it.
- What themes and plugins share, from npm to updates, is in `packages/server/src/extensions`, with a README. Only what differs goes in `themes.ts` or `plugins.ts` there.

## Commands

TypeScript runs directly on Node 24 (native type stripping), so there is no build step in development. Use only erasable TypeScript syntax (no enums, namespaces or parameter properties) and import local files with their `.ts` extension.

```bash
pnpm i                 # install
pnpm test              # unit + integration (Vitest)
pnpm test:e2e          # use the site and check accessibility in a real Chrome (needs Chrome installed)
pnpm typecheck         # tsc, no emit
pnpm lint              # Biome; `pnpm format` fixes formatting
pnpm build             # the same as typecheck
pnpm build:editor      # rebuild the admin's scripts after changing packages/admin/client or editor
pnpm site:doctor       # run `contentflurry doctor` on the fixture site
pnpm dev               # serve the fixture site at http://localhost:4321
pnpm build:extension   # build dist/contentflurry.mcpb for the Claude desktop app
pnpm build:npm         # build the two npm packages; `node scripts/check-npm.ts` installs and tries them
pnpm website:build     # build contentflurry.com into website/dist
pnpm contentflurry import <wordpress-url> [site-folder] [--drafts]   # copy a WordPress site in
```

Planned: `pnpm test:security`, `pnpm bench`.

## How to do a task

1. Find the milestone item in the roadmap and the design doc section it belongs to.
2. If the docs are ambiguous or wrong, propose a doc change first (small PR or a note in the PR description), then implement.
3. Write a failing test that captures the acceptance criterion.
4. Make the smallest change that passes it. Prefer boring code.
5. Run `pnpm typecheck && pnpm lint && pnpm test`, and `pnpm test:e2e` if you changed the admin, the editor or a theme.
6. Update the docs if behavior or public APIs changed: the user guide in `website/content/guides`, and the note at the top of the design doc. Record any design decision in `docs/decisions.md`.
7. Keep pull requests small (aim for under 400 changed lines, excluding generated files and fixtures), with a description of what, why, and how it was verified.

## Definition of done

See [docs/design/13-quality.md](docs/design/13-quality.md#definition-of-done-for-any-change).

## Ask a human before

- Adding a runtime dependency (include: what it replaces, size, maintenance, license).
- Changing anything in the invariants list, what `packages/core/src/access` opens or keeps closed, or the security model.
- Changing a public API (plugin SDK, theme SDK, REST, MCP, CLI) in a breaking way.
- Choosing a license, name, or anything listed under Open decisions in the roadmap.
- Deleting data in a database upgrade (`upgrades` in `schema.ts`) or changing backup/restore behavior.

## Security-sensitive areas

Changes here need a human reviewer: data broker, auth, plugin host, render worker, sanitizer, uploads, outbound requests, MCP permission filtering, audit log, backups.

## Working with the design docs

- The docs describe intent. Code is the truth once it exists; when they disagree, fix one of them in the same PR.
- Don't add features that aren't in the current milestone without recording why in `docs/decisions.md`.
- Use the self-critique format (original, problem, revision) when you find a design flaw.
