---
title: Security
section: Why ContentFlurry
order: 4
summary: What protects your site today, and what's still being built.
---
Most WordPress sites that get hacked are hacked through a plugin, because every plugin runs with full access to everything. ContentFlurry starts from the opposite end: nothing gets access it wasn't given.

## Who we defend against

| Threat | Main defenses |
|---|---|
| A buggy or malicious plugin | WebAssembly sandbox, permissions you approve, time and memory limits, auto-off after repeated failures |
| A malicious theme | The same sandbox: no files, network or secrets, and data only through the broker |
| An AI agent misled by text on a page | Drafts by default, its own limited permissions, content marked untrusted, activity log, rollback |
| A visitor attacking forms | Same-site checks, rate limits, validation, plugin forms only on the site's own address |
| Someone stealing a sign-in | Passkeys only (nothing to phish), hashed session tokens, `httpOnly` `SameSite=Strict` cookies |
| An author injecting scripts | Structured rich text, escaping by default, raw HTML only with a special permission |

## Sign-in

- **Passkeys, no passwords.** Phishing-resistant, nothing to reuse or leak.
- **No public sign-up.** People join through a one-time invite link that works once, for 7 days. Only a hash of each link is stored.
- **Sessions** last 30 days and can be ended everywhere at once. Only a hash of the session token is stored.
- **Adding or removing a passkey** needs a recent sign-in, so a stolen cookie alone can't add an attacker's key.
- **Rate limits** on sign-in and passkey attempts, and every failure goes in the activity log.

## Permissions

One permission system covers people, Claude and plugins, and every check happens in the broker. Roles go from Owner to Viewer. Claude's default permissions don't include publishing or deleting. Nobody can make someone an owner, and a restore can't bring back someone you removed.

## On the web

- A strict Content Security Policy on the admin: no inline scripts, and scripts only on the few pages that need them (the editor and passkey pages).
- Form protection with signed tokens and same-site checks.
- `nosniff`, a strict referrer policy, and no framing of the admin.
- Rich text links only allow safe schemes (`http`, `https`, `mailto`, `tel`, relative).
- Uploads are checked by their bytes, not their names; SVG isn't accepted, and files are served with a sandboxing policy.

## Outbound requests

The WordPress importer only fetches public addresses. Every DNS answer and every redirect is checked against private and local network ranges, so an import can't be pointed at your own network.

## Privacy

No telemetry, no third-party requests, no cookies for visitors, and plugin data that holds personal details (like a subscriber list) is hidden from AI unless you grant it by name.

## Still being built

We'd rather say what's missing than imply it's done:

- A published security policy and private reporting channel
- Encrypted backups and off-site backup storage
- A tamper-evident (hash-chained) activity log
- Stripping location data from uploaded photos
- A sandbox-escape test suite run on every change, and a packaged, hardened production server

Until those land, ContentFlurry is for trying out, not for sites where a breach would hurt.
