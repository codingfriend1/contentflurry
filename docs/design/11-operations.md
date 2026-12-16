# 11 — Installation and operations

> **Where this stands (2026-12-15).** Built: `npx create-contentflurry` (D-083), running on a Node host with `start` (D-045), start-up checks (D-056), the guided `deploy` (D-057), daily backups and restore (D-038), locked backups off the server and recovery onto a new one (D-093), and readable or JSON logs (D-063). Still to come: Docker, `/health` and `/ready`, staging copies and updates from the admin. Decisions: [decisions.md](../decisions.md).

## Installation paths (MVP)

1. **`npx create-contentflurry my-site`**: asks three questions (site type: blog, business or portfolio; site name; whether to load sample content), writes the project, installs dependencies, and starts the dev server with the setup wizard open.
2. **Docker:** `docker run -p 3000:3000 -v contentflurry-data:/data -e CONTENTFLURRY_SECRET=… contentflurry/contentflurry` runs the starter project; mount a project directory to use your own config.
3. **Hosts** (Hal): an official image plus documented environment variables, `/health` and `/ready` endpoints, and a non-interactive setup (`CONTENTFLURRY_SETUP_TOKEN`) for one-click installers.

Single-binary distribution is a Phase 2 goal (see C14).

> **Built so far (D-083):** the first path, without the questions about site type and sample content. It only asks for a folder name, so a person gets to their site sooner.

## Setup wizard

> **Built:** the installer opens the admin already signed in, or `contentflurry setup-link` prints a one-time link on a server. The owner adds a passkey and gets started; there are no passwords and no separate wizard yet.

The original design, on the first visit to a fresh site:
1. Create the Owner account (passkey offered first, password as fallback).
2. Site name, language, timezone (detected from the browser).
3. Optional: import from WordPress (upload a WXR export).
4. Done: land on Home with the first-run checklist.

The wizard must take under two minutes. It requires a setup token printed in the server log (or provided by the host) so a fresh public install can't be claimed by a stranger.

## System requirements

| Resource | Minimum | Comfortable |
|---|---|---|
| CPU | 1 vCPU | 2 vCPU |
| RAM | 512 MB | 1 GB |
| Disk | 1 GB + media | SSD |
| Node.js | 24 LTS | — |
| OS | Linux, macOS, Windows (WSL for production) | Linux |

## Data directory

```
data/
├─ contentflurry.db         # SQLite database (WAL files alongside)
├─ media/             # originals and variants, content-addressed paths
├─ cache/             # optional disk cache tier (safe to delete)
├─ backups/           # local backups
└─ logs/              # rotated JSON logs (if file logging enabled)
```

Everything needed to move a site is the project directory plus `data/` (or a `contentflurry export` archive).

## Environments and deploys

- **Structure** (config, theme, plugins, migrations) deploys with code: git push, build, restart.
- **Content and site settings** stay in the production database.
- **Staging:** a copy of production made with `contentflurry export` / `import` or `contentflurry pull` (content and media, with personal data anonymized). Staging sets `noindex` and shows an environment badge in the admin.
- **Zero-downtime restart:** the new process starts, runs migrations, warms the cache, then takes over the port (systemd socket activation or the Docker health check pattern). Documented recipes for systemd, Docker Compose, Fly.io, Render and a plain VPS with Caddy.

## Updates

> Built so far: updating the theme from the admin, with a preview and an undo (D-097), and an optional daily look for new versions of ContentFlurry (D-098), which can be installed from the admin with a backup first and an automatic way back (D-099). Plugins that come with ContentFlurry are added, updated and removed in the admin (D-101). Security fixes are never installed by themselves.

- Core, theme and plugin versions are pinned in the lockfile.
- **Admin-driven updates** (for non-developers on hosts that support it): the admin shows available updates; applying one takes a backup, installs, migrates and restarts, then runs a smoke check (home page, a post, the admin). On failure it rolls back automatically and reports why.
- **Developer-driven updates:** update the lockfile, deploy.
- **Security patches** can be auto-applied (default on for patch releases of core, off for minor and major).
- Migrations are forward-only; rollback means restoring the pre-update backup and the previous version together, which the update flow does automatically.

## Backups and restore

- Daily backup job: SQLite online backup (`VACUUM INTO` a temporary file), compressed, plus the media files as hard links, so an unchanged file is stored once (D-144).
- Retention: 7 daily, 4 weekly (configurable). Optionally sent to S3-compatible storage, locked with the owner's recovery key (D-093).
- `contentflurry backup now`, `contentflurry backup list`, `contentflurry restore <backup>` (restores into the data directory after backing up the current state).
- Admin: Site health → Backups with download and restore.

## Observability

- Structured JSON logs to stdout (and optionally files), with request ids and principal ids.
- `/health` (process alive) and `/ready` (database reachable, migrations applied, render workers up).
- Admin Site health shows errors, slow requests, cache hit rate, job failures and plugin call times.
- Optional OpenTelemetry export of traces and metrics (Phase 2).

## Scaling story

- **MVP:** one node, SQLite, in-memory cache, optional CDN. This handles the overwhelming majority of sites; with a CDN and cache tags, traffic spikes mostly never reach the origin.
- **Phase 2:** Postgres adapter for larger sites and multiple app nodes; shared cache tier (Redis or Valkey, optional); media on S3-compatible storage.
- **Phase 3:** read replicas of SQLite (libSQL/Turso-style replication) for edge reads; multi-tenant hosting.

## CLI reference (MVP)

> **Commands today:** `doctor`, `dev`, `start`, `import`, `export`, `deploy`, `secret`, `setup-link`, `recover` and `help`. Run `contentflurry help` for what each one does. Backups are made and restored in the admin. The table is the original plan; `export` and `import` mean something else today (D-028, D-042).

| Command | Purpose |
|---|---|
| `contentflurry dev` | Development server with hot reload |
| `contentflurry build` | Type check, build theme and admin assets, compile plugins |
| `contentflurry start` | Production server |
| `contentflurry migrate [--plan]` | Apply or show schema migrations |
| `contentflurry seed` | Load fixture content |
| `contentflurry export` / `import` | Full site archive |
| `contentflurry pull --content` | Copy content from another site (anonymized) |
| `contentflurry backup now|list` / `restore` | Backups |
| `contentflurry import-wordpress <file.xml>` | WordPress import |
| `contentflurry new plugin|block|theme <name>` | Scaffolds |
| `contentflurry plugin build|test` | Plugin compile and tests |
| `contentflurry theme check|snapshot` | Theme checks and visual snapshots |
| `contentflurry users add|reset-password` | Recovery when locked out |
| `contentflurry doctor` | Diagnose config, permissions, versions, disk space |
| `contentflurry codemod <name>` | Automated code updates for API changes |
