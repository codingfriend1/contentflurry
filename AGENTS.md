# AGENTS.md — instructions for AI agents building ContentFlurry

This file is for AI coding agents (and humans) working in this repository. Read it fully before your first change.

## Read in this order

1. [docs/README.md](docs/README.md): how the code fits together, with a page for each part
2. The README of the part you're changing
3. [docs/decisions.md](docs/decisions.md): what was chosen, and why
4. [docs/roadmap.md](docs/roadmap.md): what's done and what's next

The [values](website/content/guides/01b-values.md) are binding. When a change conflicts with one, the value wins, or the conflict is written down as a decision.

## Architectural invariants

Never break these. If a task seems to require breaking one, stop and ask a human.

1. **One path to data.** Only the data broker (`packages/core`) talks to the database. Nothing else imports the database client.
2. **Permissions are checked in the broker** for every principal (user, agent, plugin, render context). Never only in UI or API handlers.
3. **Untrusted code is isolated.** Themes and plugins run in the QuickJS WebAssembly sandbox (D-020, D-030) with no filesystem, network, environment or process access. Core never loads third-party code into the main process's own JavaScript realm; sandboxes may run inside it.
4. **Shared renders have no user.** Shared and segment render contexts never contain user, session or cookie data, enforced at runtime.
5. **Every render read records cache tags.** No data reaches a render without going through the broker.
6. **Cache off equals cache on.** Output with the cache disabled must match cached output; the differential suite enforces it.
7. **Content is structured.** Rich text is stored as ProseMirror JSON, never HTML. Raw HTML exists only in legacy HTML blocks, sanitized on render.
8. **Plugins never block the core loop.** Plugin failures or timeouts can't prevent saving, publishing or serving pages. A plugin can warn before publishing, but only rules the owner chose and core checks can stop it (D-113, D-155).
9. **Agents propose by default.** MCP writes create drafts. Publishing requires an explicit grant.
10. **No third-party requests by default** from the admin or the public site (fonts, scripts, analytics, update checks).
11. **Locale-aware from day one.** Documents have a locale; queries and routes take it into account even with one locale.
12. **Write text so it can be translated later.** Whole sentences with their values filled in, never pieces joined together. Translating itself is on the roadmap.
13. **Every error has a code, a plain message and a fix.**
14. **Runs on one small server.** No required external services (Redis, Postgres, cloud APIs).

## Conventions

- TypeScript strict, ESM only, Node.js 24 LTS.
- Named exports; no default exports except where a framework requires them (config files, plugin and theme entry points).
- Files and folders in `kebab-case`; types and components in `PascalCase`; functions and variables in `camelCase`.
- Validate all external input at the boundary (HTTP, IPC, plugin host messages, MCP) with schemas generated from the schema DSL or Zod.
- Errors: throw `ContentFlurryError` with a registered code (`CF-<area><number>`), message, fix, status and optional docs link. Register new codes in `packages/core/src/errors/codes.ts`. How errors work is the `libraries/errors` library.
- Libraries: `libraries/` holds general parts that know nothing about ContentFlurry (D-229). A library never imports from `packages/` or names ContentFlurry, has a README that starts with an example, and is private. What's ours is passed in as an option.
- Logging: structured, through the core logger; never `console.log` in committed code; never log secrets or personal data.
- Formatting and linting: Biome. Don't hand-format.
- Comments explain why, not what.
- The data broker holds a class for each subject, such as `members` or `trash`, on top of a few layers that all of them use (D-142). `packages/core/src/data/README.md` lists both. Put something new in the subject it belongs to, or in a new one, not in a layer. Which data someone may read or change is worked out only in `packages/core/src/data/decisions.ts`, and abilities (D-254) in `able`.
- Tables are described in `packages/core/src/data/tables.ts`, with what each keeps about people and what a restore does with it. Ask them with `db.<table>.find({ … })`; how is in `packages/core/src/query/README.md`. Write SQL only for a question about several tables.
- In the admin (`packages/admin/src`), each area has a folder in `pages/`, and each section there is a Hono app that `admin.ts` mounts at its address. What they share comes from `tools.ts`. How a page is made is in `packages/admin/src/pages/README.md`. Let errors through: `admin.ts` shows them. Catch one only to answer it differently, such as keeping what was typed. A new page also appears in `packages/testing/test/who-may-what.md`: update it with `pnpm test who-may-what -u`, and read who can use it.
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
pnpm build:npm         # build the two npm packages; `node scripts/check-npm.ts` installs and tries them,
                       # and `node scripts/check-update.ts` updates a site made with the version before
pnpm website:build     # build contentflurry.com into website/dist
pnpm contentflurry import <wordpress-url> [site-folder] [--drafts]   # copy a WordPress site in
```

## Versions and releases

- **No old ways are kept** (D-240). A change to plugins, themes, the web API, Claude's tools or the command updates the code of the sites in use in the same go, and the release notes say what to write now. The database keeps only the upgrades the sites in use still need.
- **The version is in three places**: `packages/cli/package.json`, `packages/create-contentflurry/package.json` and `packages/desktop/extension/manifest.json`. The first also has the release notes, newest first, in `releases`. They show in the admin, so write them for the person who owns the site.
- **A database change is one entry in `upgrades`** in `schema.ts` for everything between two releases. Never change one that's been released.
- **Before a release**: `pnpm build:npm`, `node scripts/check-npm.ts` and `node scripts/check-update.ts`.
- **To publish**, run the Publish workflow (`.github/workflows/publish.yml`) on main from the Actions tab. It checks and builds both packages, waits for the owner to approve, publishes them to npm with trusted publishing, and makes the GitHub release from those notes.

## This repository is public

Never commit names, email addresses, keys, paths of someone's computer, or the content or theme of a real site. Use made-up data in tests, docs and screenshots.

## How to do a task

1. Read the README of the part it belongs to, and look for a decision about it.
2. Say what someone will be able to do when it's done.
3. Write a failing test for that.
4. Make the smallest change that passes it. Prefer boring code.
5. Run `pnpm typecheck && pnpm lint && pnpm test`, and `pnpm test:e2e` if you changed the admin, the editor or a theme.
6. Update the docs in the same change: the guides for people with a site in `website/content/guides`, the docs for developers in `website/content/docs` (every example there is run by `packages/cli/test/docs.test.ts`), the README beside the code, and the roadmap. Record a design decision in `docs/decisions.md`.
7. Keep pull requests small (aim for under 400 changed lines, excluding generated files and fixtures), with a description of what, why, and how it was verified.

## Definition of done

1. It does what was asked, and nothing else changed.
2. It has tests where the behavior is, and they pass. A fix has a test that failed before it.
3. `pnpm typecheck`, `pnpm lint` and `pnpm test` pass, and `pnpm test:e2e` when pages changed.
4. New pages work with a keyboard and pass the accessibility check.
5. Errors have a code, a plain message and a fix.
6. There's no new runtime dependency that nobody agreed to.
7. The docs say how it works now.
8. The invariants above still hold.

## Ask a human before

- Adding a runtime dependency (include: what it replaces, size, maintenance, license).
- Changing anything in the invariants list, what `packages/core/src/access` opens or keeps closed, or the security model.
- Changing a public API (plugin SDK, theme SDK, REST, MCP, CLI) in a breaking way. The same change says what to write now in the release notes (D-240).
- Changing the license or the name.
- Deleting data in a database upgrade (`upgrades` in `schema.ts`) or changing backup/restore behavior.

## Security-sensitive areas

Changes here need a human reviewer: data broker, auth, plugin host, render worker, sanitizer, uploads, outbound requests, MCP permission filtering, audit log, backups.

## Writing docs

- Say how things are today. When something changes, rewrite or remove what was there: no “this used to”, no notes about what was corrected. The history is in git.
- Start a README with what the part is for and an example, then what someone changing it has to know. Link to the code for the rest.
- Code is the truth. When a page disagrees with it, fix one of them in the same change.
