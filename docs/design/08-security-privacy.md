# 08 — Security and privacy

> **Where this stands (2026-12-15).** Built: one set of access rules, checked in the broker (D-145); passkeys; roles made of permissions (D-158); confirming it's you; the activity log; safe errors; redacted logs; photo location removal; downloading or erasing a person's data; and accounts for visitors, kept apart from the people who run the site (D-087), with pages only they can open (D-088); and a cleaner for old HTML, which keeps only listed elements and attributes (D-089); and locked backups off the server (D-093). Still to come: a hash-chained log, a security policy with private reporting, and SVG and other file types. Everything built so far was reviewed on 2026-12-15 (D-125). The [security guide](https://contentflurry.com/guides/security) says what protects a site today. Decisions: [decisions.md](../decisions.md).

## Threat model

| Actor | Goal | Main defenses |
|---|---|---|
| Anonymous visitor | Exploit forms, routes, uploads; deface; denial of service | Validation everywhere, rate limits, CSRF protection, cache absorbs load, no public uploads by default |
| Malicious content author (or compromised account) | Inject scripts (stored XSS), escalate privileges | Structured rich text, escaping by default, role permissions, audit log, raw HTML gated |
| Malicious or buggy plugin | Read or exfiltrate data, take over the site, mine crypto | WebAssembly sandbox, permissions, network allowlist, resource limits, permission diffs on update |
| Malicious theme | Same as plugin | Render worker without filesystem, network, env or child processes; data only via broker; its browser code only in sandboxed frames with no network (D-127) |
| Compromised dependency (supply chain) | Run code in core | Minimal dependencies, lockfile, provenance checks, automated scanning, pinned versions |
| AI agent misled by prompt injection | Publish or change content, leak data | Scoped tokens, propose-not-publish default, untrusted content marking, server-side checks, audit |
| Attacker with network position | Steal sessions | HTTPS required in production, secure cookies, HSTS |
| Lost or stolen backups | Read data | Backups sent off the server are locked with a key whose other half only the owner has (D-093) |

## Authentication

- **Passkeys** (WebAuthn, checked with `@simplewebauthn/server`), always with a face, fingerprint or device PIN, so one sign-in is two factors (D-040, D-060).
- **One-time links** for invites, a new device, and the owner's first sign-in or recovery from the server's terminal (D-041). Only a hash is stored.
- **No passwords, ever** (D-062): nothing to phish, reuse or leak, and less personal data.
- **Sessions:** 30 days, `httpOnly`, `SameSite=Strict`, `Secure` on https; only a hash is stored. People can be signed out everywhere, and confirming it's you replaces the session.
- **Email, if the site turns it on:** a code and a link in one email, for people who added an address of their own. It works once, for ten minutes, and never counts as confirming it's you (D-152, D-153).
- **Confirm it's you:** giving access, changing what code runs, restoring the site and handling other people's data need a passkey used in the last five minutes (D-075, D-076).
- **Rate limiting** on sign-in and passkey attempts, with failures in the activity log.

## Authorization

- **Everything is closed until a permission in a role opens it**, for people, Claude, keys and plugins alike. That includes kinds of content added later. Permissions only add, so their order never matters and there are no exceptions to remember.
- A role is a list of permissions, and a permission is plain data (`packages/core/src/access`):

```ts
role("Organizer", [
  {
    can: ["write"],
    tables: ["post"],
    fields: ["categories", "tags"],
    whose: { team: "News" },
    if: { published: false },
  },
])
```

Every part is always written out, so nobody has to know what leaving one out would mean.

| Part | Says |
|---|---|
| `can` | `see`, `create`, `write` (includes seeing), `delete`, `share` |
| `tables` | Kinds of content, or parts of the site such as `images`, `comments` or `themes` |
| `fields` | The fields it opens, or `all`. Only with `see` and `write`. Writing `published` is publishing, and `all` never includes it |
| `whose` | Who made it: `own`, `shared` (their own and what's shared with them), `any`, or people in a group by its kind, such as `{ team: "News" }` |
| `if` | `true`, or what must be so about the record before and after a change |

- Every check happens in the data broker, the single path to data. API handlers, MCP tools, render workers and plugin host functions all call it with a principal.
- An agent works for a person, and what it does has to be allowed for both (D-078). It can never delete or share.
- What a new site starts with:

| Role | Opens |
|---|---|
| Owner | Everything |
| Manager | Everything except the owner's account |
| Editor | Writing, publishing and deleting the usual content and images; comments; redirects |
| Writer | Writing their own posts and ones shared with them; adding images |
| Designer | Design, menus, themes; adding images |
| Community | Members and comments |
| Reviewer | Seeing drafts of posts and pages |
| Claude | Writing the usual content, design, menus and images; suggesting theme and plugin changes |

Owner and Manager are fixed, so a site can't lock everyone out, and only they have people, settings, backups, raw HTML and the activity log. The rest are saved like any role, and can be changed or removed.

## Web security

- **CSRF:** admin API requires a CSRF token header plus `Origin`/`Sec-Fetch-Site` checks on state-changing requests.
- **XSS:** themes render through JSX, which escapes by default. Rich text is a validated node tree; link URLs are checked against allowed schemes (`http`, `https`, `mailto`, `tel`, relative). Legacy HTML blocks are sanitized with a strict allowlist on render and only the Owner and Managers can create them.
- **Content Security Policy:** strict CSP for the admin (no inline scripts, nonces for the few required). Public site gets a sensible default CSP the theme can extend through its manifest.
- **Headers:** HSTS (production), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` minimal, frame-ancestors restricted for the admin.
- **Embeds:** video and social embeds only from an allowlist of providers, rendered as click-to-load facades by default (privacy and performance).

## Uploads

- MIME type checked by content sniffing, not the extension. Allowlist: common images, PDF, audio, video, plain documents.
- **SVG:** sanitized to remove scripts and external references, or disallowed by setting (default: allowed for Editors and above, sanitized).
- Images are unpacked to make smaller copies only up to 60 megapixels, read from the header first. Looking for a photo's place takes bounded time, whatever the file says it holds.
- Size limits per type (default 25 MB images, 500 MB video).
- **EXIF location stripped by default** from images (privacy), with an option to keep for photographers.
- Files are stored under random names; served with `Content-Disposition` for non-image types and from the media route, never executed.

## Outbound requests (SSRF)

- Only plugins with an approved service (D-117) and core features (webhooks, embeds, update checks if enabled, and looking up a plugin on npm when someone who manages the site asks) make outbound requests.
- Requests resolve DNS, then refuse private, loopback, link-local and metadata addresses (IPv4 and IPv6), and re-check after redirects. The connection goes to the address that was checked, never to the name again. HTTPS only by default.
- Webhook destinations are entered by someone who manages the site and checked as the connection is made. Redirects aren't followed (D-084).
- The mail server is checked the same way, and must use TLS (D-085).
- Plugins name a service and a path, never an address, and only the host the owner approved or filled in is contacted. Never while a page is drawn, and never on the demo.

## Secrets

- `CONTENTFLURRY_SECRET` from the environment derives signing and encryption keys (HKDF with purpose labels).
- Plugin secrets (API keys entered by the owner) are encrypted at rest and never given to a plugin. Core adds one to requests for the host it was typed in for (D-117).
- Secrets never appear in logs, exports (unless explicitly included and encrypted), or API responses.

## Audit log

- Append-only table recording: sign-ins, permission changes, content publish/unpublish/delete, settings changes, plugin and theme install/update/uninstall, agent actions, exports, restores.
- Each entry: time, principal (and on whose behalf for agents), action, target, summary, and hashes of before/after state.
- Admins can read and export the log but not edit it through the application. Entries are chained by hash so tampering with the database file is detectable.
- Entries are kept for 90 days, or as long as the site's config says (`keepActivityDays`).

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

- Daily automatic backups (the database, compressed, plus the media files), kept 7 daily and 4 weekly (D-038, D-144).
- Optionally each is sent to the owner's S3-compatible storage, locked with a key whose other half only the owner has (D-093). Copies on the server itself aren't encrypted.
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
