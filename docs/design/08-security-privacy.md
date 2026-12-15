# 08 — Security and privacy

## Threat model

| Actor | Goal | Main defenses |
|---|---|---|
| Anonymous visitor | Exploit forms, routes, uploads; deface; denial of service | Validation everywhere, rate limits, CSRF protection, cache absorbs load, no public uploads by default |
| Malicious content author (or compromised account) | Inject scripts (stored XSS), escalate privileges | Structured rich text, escaping by default, role permissions, audit log, raw HTML gated |
| Malicious or buggy plugin | Read or exfiltrate data, take over the site, mine crypto | WebAssembly sandbox, permissions, network allowlist, resource limits, permission diffs on update |
| Malicious theme | Same as plugin | Render worker without filesystem, network, env or child processes; data only via broker |
| Compromised dependency (supply chain) | Run code in core | Minimal dependencies, lockfile, provenance checks, automated scanning, pinned versions |
| AI agent misled by prompt injection | Publish or change content, leak data | Scoped tokens, propose-not-publish default, untrusted content marking, server-side checks, audit |
| Attacker with network position | Steal sessions | HTTPS required in production, secure cookies, HSTS |
| Lost or stolen backups | Read data | Optional encryption of backups with a key from env |

## Authentication

- **Better Auth** with: passkeys (recommended, prompted after first sign-in), email + password, TOTP second factor. Magic links when email is configured.
- Passwords: checked against length and a breached-password list (local k-anonymity check against a bundled or downloaded list; no third-party call unless enabled).
- **Sessions:** httpOnly, `Secure`, `SameSite=Lax` cookies; rotated on sign-in and privilege change; idle timeout 14 days, absolute 90 days (configurable); list and revoke sessions in the admin.
- **Rate limiting** on sign-in, password reset and invites, per account and per IP, with exponential backoff.
- Owners can require passkeys or TOTP for roles (default: required for Owner and Admin after setup).
- **No XML-RPC**, no legacy auth endpoints.

## Authorization

- One capability model for users, agents and plugins (vocabulary in [06-plugins.md](06-plugins.md#permission-vocabulary)).
- Every check happens in the data broker, the single path to data. API handlers, MCP tools, render workers and plugin host functions all call it with a principal.
- Default roles (summary):

| Role | Can |
|---|---|
| Owner | Everything, including transferring ownership and deleting the site |
| Admin | Everything except ownership transfer |
| Editor | Write, publish and delete any content; manage media, navigation, categories |
| Author | Write and publish own content, and what is shared with them; delete own content; upload media |
| Contributor | Write own drafts; can't publish |
| Viewer | Read drafts and previews (for clients and reviewers) |

## Web security

- **CSRF:** admin API requires a CSRF token header plus `Origin`/`Sec-Fetch-Site` checks on state-changing requests.
- **XSS:** themes render through JSX, which escapes by default. Rich text is a validated node tree; link URLs are checked against allowed schemes (`http`, `https`, `mailto`, `tel`, relative). Legacy HTML blocks are sanitized with a strict allowlist on render and need `content:rawHtml` to create.
- **Content Security Policy:** strict CSP for the admin (no inline scripts, nonces for the few required). Public site gets a sensible default CSP the theme can extend through its manifest.
- **Headers:** HSTS (production), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` minimal, frame-ancestors restricted for the admin.
- **Embeds:** video and social embeds only from an allowlist of providers, rendered as click-to-load facades by default (privacy and performance).

## Uploads

- MIME type checked by content sniffing, not the extension. Allowlist: common images, PDF, audio, video, plain documents.
- **SVG:** sanitized to remove scripts and external references, or disallowed by setting (default: allowed for Editors and above, sanitized).
- Size limits per type (default 25 MB images, 500 MB video).
- **EXIF location stripped by default** from images (privacy), with an option to keep for photographers.
- Files are stored under random names; served with `Content-Disposition` for non-image types and from the media route, never executed.

## Outbound requests (SSRF)

- Only plugins with `net:<host>` and core features (webhooks, embeds, update checks if enabled) make outbound requests.
- Requests resolve DNS, then refuse private, loopback, link-local and metadata addresses (IPv4 and IPv6), and re-check after redirects. HTTPS only by default.
- Webhook destinations are owner-entered and shown in the audit log.

## Secrets

- `CONTENTFLURRY_SECRET` from the environment derives signing and encryption keys (HKDF with purpose labels).
- Plugin secrets (API keys entered by the owner) are encrypted at rest and only readable by plugins with `secrets:<name>`.
- Secrets never appear in logs, exports (unless explicitly included and encrypted), or API responses.

## Audit log

- Append-only table recording: sign-ins, permission changes, content publish/unpublish/delete, settings changes, plugin and theme install/update/uninstall, agent actions, exports, restores.
- Each entry: time, principal (and on whose behalf for agents), action, target, summary, and hashes of before/after state.
- Admins can read and export the log but not edit it through the application. Entries are chained by hash so tampering with the database file is detectable.
- Retention default 1 year, configurable.

## Supply chain

- **Dependency policy:** every new runtime dependency needs a reason in the pull request (what it replaces, size, maintenance status, license). Prefer fewer, well-maintained packages.
- pnpm with a committed lockfile; `pnpm audit` and an advisory scanner in CI; automated update PRs grouped weekly.
- Publish core packages with npm provenance (Sigstore). Verify provenance of plugin packages when available, and show it at install.
- Reproducible builds for releases (Phase 2).

## Privacy

- **No telemetry by default.** An optional, clearly described, anonymous usage report can be turned on by the owner.
- **No third-party requests from the admin** (no CDN fonts, no remote scripts). Update checks are opt-in or point to a configurable endpoint.
- **Visitors:** core sets no cookies for anonymous visitors. Session cookies only for signed-in users and segment cookies only when the site declares segments. Themes and plugins that set cookies must declare them, which feeds an automatic cookie list for the privacy page.
- **Data subject tools:** export and delete a user's personal data (account, submissions, authored content reassignment) from the admin, logged in the audit log.
- **Analytics** (Phase 2): optional privacy-respecting, cookie-free page view counts computed on the server. Third-party analytics only through plugins with declared permissions.
- **Logs** keep IP addresses truncated by default and rotate after 14 days.

## Backups

- Daily automatic backups (database online backup plus a manifest of media files), kept 7 daily and 4 weekly by default.
- Optional encryption with a key from the environment, and optional upload to S3-compatible storage.
- Restore is tested in CI: back up a fixture site, restore into an empty directory, run the full content check.

## Vulnerability handling

- `SECURITY.md` with a private reporting channel and response targets (acknowledge in 3 days, fix critical issues within 14 days).
- `/.well-known/security.txt` served by default with the owner's contact (configurable).
- Security releases are separate patch releases with clear upgrade notes, and the admin shows them prominently.

## Security test suites (CI)

- **Sandbox escape suite:** plugins and themes attempting filesystem, network, environment, process, timing and memory abuse; reading other plugins' data; calling host functions without permission; DNS rebinding; oversized payloads. Every attempt must fail safely.
- **Cache leak suite:** differential multi-user rendering ([04-rendering.md](04-rendering.md#correctness-differential-testing)).
- **Web suite:** CSRF, XSS payload corpus through every field type and block, auth flows, rate limits, header checks.
- **Rich text sanitizer fuzzing** with fast-check and a known-payload corpus.
- **Authorization matrix:** every API endpoint and MCP tool called by every role and token scope; results compared to an expected matrix.
