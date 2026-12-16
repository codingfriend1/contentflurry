# 13 — Quality: testing, budgets and definition of done

> **Where this stands (2026-12-15).** Every change runs lint, types, the Vitest suite (including cache on equals cache off, sandbox and permission tests), the extension build, and an install from the npm packages, on Linux for pull requests and also macOS after a merge. A second job opens a real site in Chrome (D-100): it does everyday tasks, one with only a keyboard and one on a phone, schedules, restyles the site, invites someone, reviews Claude's draft, and checks every admin page and both themes with axe, in light and dark and at two sizes. `packages/testing/test` looks at the site as a whole: [who may do what](../../packages/testing/test/who-may-what.md) opens every admin page and sends every form as each role, and any change to that table has to be read and agreed to; every address gets odd input; sites saved by older releases are opened by this one; and a site with 2,000 posts stays quick. At each release, run `node packages/testing/keep-version.ts <version>` to add that release to them. Still to come: other browsers, visual comparisons, and the budgets below as measured numbers. Decisions: [decisions.md](../decisions.md).

## Test layers

| Layer | Tool | Covers |
|---|---|---|
| Unit | Vitest | Pure functions: schema compilation, query building, tag computation, text extraction, permission matching |
| Property | fast-check | Schema migrations (random schemas and changes preserve data), query builder (results match a reference filter), rich text round trips (JSON ↔ Markdown ↔ JSON), sanitizer |
| Integration | Vitest + in-memory SQLite + `testSite()` | Broker, API endpoints, publish flow, events, jobs, plugin host |
| Differential cache | `@contentflurry/testing` | Cached vs uncached output under random edit sequences; multi-user shared output identity ([04-rendering.md](04-rendering.md#correctness-differential-testing)) |
| Sandbox security | `@contentflurry/testing` | Escape attempts from plugins and themes ([08-security-privacy.md](08-security-privacy.md#security-test-suites-ci)) |
| Authorization matrix | Generated | Every endpoint and MCP tool × every role and scope |
| Plugin parity | `contentflurry plugin test` | Example plugins give identical results in the Node shim and WebAssembly |
| End to end | Playwright | Setup wizard, write and publish, schedule, preview link, media upload, design tokens, navigation, plugin install with permissions, agent draft review, WordPress import, backup and restore |
| Accessibility | axe-core in Playwright | Every admin screen and every starter theme layout; keyboard-only scripts for key flows |
| Visual regression | Playwright screenshots | Starter theme layouts at three widths, admin key screens |
| Performance | Benchmarks in CI | Budgets below, on a fixed CI machine profile |
| Importer fidelity | Golden WXR fixtures | Conversion output and fidelity score |

## Performance budgets

CI fails if a budget regresses by more than 10% from the recorded baseline, or exceeds its hard limit.

| Measure | Hard limit |
|---|---|
| Cached page TTFB p95 (local benchmark, 200 rps) | 30 ms |
| Uncached article render p95 | 150 ms |
| Publish (with 3 plugins subscribed) p95 | 300 ms |
| Admin list of 10,000 posts, first page | 200 ms server time |
| Admin JS initial load | 250 KB compressed |
| Starter theme JS on article without islands | 0 KB |
| Cold start to ready (fixture site) | 3 s |
| Memory at idle (fixture site) | 200 MB RSS |

## Definition of done (for any change)

A change is done when:
1. It does what the relevant design doc and milestone acceptance criteria say, or the docs are updated in the same change with a reason.
2. Tests exist at the right layer and pass. Bug fixes include a test that failed before the fix.
3. `pnpm typecheck`, `pnpm lint`, `pnpm test` pass; affected e2e, a11y and performance checks pass.
4. User-facing strings go through i18n; new UI is keyboard-accessible and passes axe.
5. Errors have codes, plain messages and fixes.
6. No new runtime dependency without the justification required by the dependency policy.
7. Public API changes (plugin SDK, theme SDK, REST, MCP, CLI) are reflected in docs and the changelog, and follow the deprecation policy.
8. Architectural invariants in [AGENTS.md](../../AGENTS.md#architectural-invariants) still hold.

## Code review rules

- Every change gets a review (human or a separate agent session with no context from the author). Security-sensitive areas (broker, auth, plugin host, render worker, sanitizer, uploads) require a human reviewer.
- Reviewers check correctness first, then invariants, tests, accessibility and docs, then style (style is mostly automated by Biome).
- Small changes: aim for under 400 changed lines per pull request, excluding generated files and fixtures.

## Releases

- Semantic versioning for core, SDKs, REST API and plugin API (each versioned separately where noted).
- Release candidates run the full suite, including example plugins and themes and importer fixtures.
- Changelog written for humans: what changed, who it affects, what to do.
- Security releases as patch versions with advisories.
- Support policy (proposed): each major supported with security fixes for 18 months after the next major.

## Documentation

- Docs live in `docs/` as Markdown, built into a site later. Every public API has reference docs generated from types plus hand-written guides.
- Required guides at MVP: install, first site, content types, themes, blocks, plugins, permissions, deploy, backups, WordPress migration, REST API, MCP for agents.
- `llms.txt` and a combined Markdown file for agents are generated from the docs.
- Every error code has a docs page.
