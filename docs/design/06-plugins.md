# 06 — Plugins

> **Where this stands (2026-12-15).** Built: one-file plugins with their own content types, page fragments, form routes, and reading or writing content with approved permissions, in the QuickJS sandbox (D-030), not Extism. They use `definePlugin`. A plugin that fails three times in a row is turned off, and Claude can propose versions (D-033). Permissions plugins can ask for today: `content:*`, `media:*` and `email:send`. `email:send` writes to the owner only, once they've set up email (D-085). A newsletter signup and a contact form come with ContentFlurry, and are added, updated, undone and removed in the admin (D-101), as do MailerLite (D-118) and related posts (D-119). Plugins published on npm are looked up by name, shown with what they may do, and added and updated the same way (D-105). Plugins react to events with `on` and run by themselves with `schedules`, both approved like permissions; a failed one is tried again, then shown to the owner (D-109). Plugins tell each other things with `sends` and `ctx.send` (D-110). With the owner's approval, one can check what's about to be published and warn about it, using `before` (D-111, D-113). It can suggest rules for publishing with `suggests`, which the owner turns on (D-115). It contacts outside services listed in `services` with `ctx.fetch`, instead of the `net:` and `secrets:` permissions below (D-117). Still to come: filters and a key-value store. Plugins can have settings the owner changes in the admin (D-103). `contentflurry new plugin` starts one, `contentflurry dev` uses changes as they're saved, and `contentflurry plugin test` runs its tests in the real sandbox, so there's no Node shim, no compile step and nothing to compare (D-102). The owner can move, reorder and hide what plugins show on pages (D-122); a fragment's slot is only where it starts. To build one today, follow the [plugin guide](https://contentflurry.com/guides/build-a-plugin). A plugin's type with a `route` is content like any other, with pages; without one it's private (D-140). Decisions: [decisions.md](../decisions.md).

A plugin adds content types, fields, behavior, routes, scheduled jobs, page fragments and settings. It runs in a WebAssembly sandbox and can do only what its manifest declares and the site owner grants.

## Principles

1. **Declare first, code second.** Most of a plugin is its manifest: types, fields, settings and permissions. Core generates the admin screens, tables, API endpoints and install prompt from it.
2. **Least privilege.** No permission, no capability. A plugin with no permissions can still transform data it's handed.
3. **Off the hot path.** Plugin output is cached like everything else. Plugins never run on a cache hit.
4. **Never block the core loop.** A failing plugin can't stop saving, publishing or serving pages.
5. **One file is enough.** A plugin can be a single `plugin.ts` with the manifest and handlers together.

## A complete plugin

```ts
// plugins/reading-time/plugin.ts
import { plugin, f, on } from "@contentflurry/plugin-sdk";

export default plugin({
  name: "reading-time",
  version: "1.0.0",
  core: "^1.0",
  description: "Adds an estimated reading time to posts.",
  permissions: ["content:read:post"],
  extends: {
    post: { readingMinutes: f.int({ admin: { readOnly: true, section: "Details" } }) },
  },
  settings: { wordsPerMinute: f.int({ default: 230, min: 100, max: 500 }) },
  handlers: {
    "content.beforeSave:post": on.filter(async (doc, ctx) => {
      const words = ctx.text.wordCount(doc.body);
      return { ...doc, ext: { ...doc.ext, readingMinutes: Math.max(1, Math.round(words / ctx.settings.wordsPerMinute)) } };
    }),
  },
});
```

Fields a plugin adds to another type live under that document's `ext.<plugin-name>` namespace, so plugins never collide with each other or with site fields.

## Manifest reference

| Key | Purpose |
|---|---|
| `name`, `version`, `description`, `homepage`, `license`, `author` | Identity. `name` is unique; scoped names (`@acme/reviews`) recommended. |
| `core` | Semver range of the core plugin API it supports |
| `requires` | Other plugins it depends on, with semver ranges |
| `permissions` | Capabilities requested (see vocabulary below) |
| `types` | New content types it owns |
| `extends` | Fields added to existing types (namespaced under `ext.<name>`) |
| `settings` | Settings schema; generates the settings screen; stored as a versioned singleton |
| `handlers` | Event and filter subscriptions with ordering hints |
| `routes` | HTTP endpoints under `/_p/<name>/…`, or claimed public paths (requires `route:public`) |
| `jobs` | Scheduled jobs (cron syntax) and queue consumers |
| `fragments` | Renderable pieces for theme slots (`article.after`, `footer`) |
| `blocks` | Editor blocks whose render is provided by the plugin |
| `admin` | Placement: settings section, document panels, a top-level area (with `admin:area`) |
| `migrations` | Data migrations between plugin versions |
| `spec` | Path to `SPEC.md` describing intended behavior (used by agents, see [09-ai.md](09-ai.md)) |

## Permission vocabulary

What a plugin asks for in its manifest. Format: `area:action[:target]`. Once approved, each becomes a permission like those in a role ([Authorization](08-security-privacy.md#authorization)), so the broker has one set of rules to check.

| Permission | Allows |
|---|---|
| `content:read:<type>` / `content:read:*` | Read published content of a type |
| `content:readDrafts:<type>` | Read drafts |
| `content:write:<type>` | Create and update drafts |
| `content:publish:<type>` | Publish and unpublish |
| `content:delete:<type>` | Move to trash |
| `content:rawHtml` | Create legacy HTML blocks |
| `media:read`, `media:write` | Read and upload media |
| `users:read:public` | Read public profile fields (name, avatar) |
| `users:read:email` | Read email addresses |
| `net:<host>` | Outbound HTTPS to a host (exact or `*.example.com`) |
| `email:send` | Send email through the site's mail configuration |
| `route:public` | Claim public URL paths (each path listed in the manifest) |
| `admin:area` | Add a top-level admin area |
| `secrets:<name>` | Read a named secret the owner provides (API keys) |
| `jobs:schedule` | Register scheduled jobs |

Own data (a plugin's own types, KV store and settings) needs no permission.

**At install**, the owner sees permissions in plain language: "Read your posts", "Send data to api.acme.com", "Send email on your behalf". **On update**, only the changes are shown, and new permissions require approval before the update applies. Owners can decline optional permissions marked `optional: true`; the plugin must handle their absence.

## Runtime

- Built with the Extism JS PDK (QuickJS compiled to WebAssembly) from TypeScript. Rust and Go PDKs are supported for performance-critical plugins.
- Each call gets a fresh or reset instance from a pool. Plugins can't keep in-memory state between calls; they use their KV store or types.
- Communication with the host is JSON messages validated against JSON Schemas generated from the SDK types.

### Runtime limits

| Limit | Default |
|---|---|
| Memory per instance | 64 MB |
| Filter call (synchronous, in a save or publish) | 250 ms |
| Event handler (async) | 10 s |
| Job | 60 s |
| Route handler | 5 s |
| Outbound requests per call | 10 |
| Outbound response size | 5 MB |
| KV storage per plugin | 50 MB |

Exceeding a limit aborts the call, logs it and shows it in Site health. A filter that fails or times out is skipped (the unfiltered value continues) and the save completes, with a warning shown to the editor.

### Host functions

Generated from granted permissions: `query`, `get`, `write`, `publish`, `kv.get/set/delete/list`, `fetch` (allowlisted hosts only; private and link-local IP ranges always blocked, DNS re-checked after resolution to prevent rebinding), `email.send`, `secrets.get`, `log`, `text.wordCount/extract`, `now`, `random`.

## Events and filters (MVP catalog)

**Filters** transform a value synchronously and must return it. **Events** notify asynchronously.

| Name | Kind | Payload |
|---|---|---|
| `content.validate:<type>` | filter | Document → list of validation messages |
| `content.beforeSave:<type>` | filter | Document → document |
| `content.saved:<type>` | event | Document, version |
| `content.beforePublish:<type>` | filter | Document → document, or a blocking error with a message |
| `content.published:<type>` | event | Document, previous version |
| `content.unpublished:<type>`, `content.deleted:<type>` | event | Document |
| `media.uploaded` | event | Media |
| `user.created`, `user.signedIn` | event | Public user |
| `render.head` | filter | Head tags for a document → head tags (cached with the page) |
| `sitemap.entries` | filter | Entries → entries |
| `search.document` | filter | Extracted text → text (add searchable content) |
| `feed.item` | filter | Feed item → feed item |
| `form.submitted:<form>` | event | Submission (for plugin-owned forms) |

**Ordering:** handlers declare `after: ["seo"]` or `before: ["…"]`. Core sorts them topologically at install; cycles are rejected with a clear error. No numeric priorities.

## Fragments

```ts
fragments: {
  "article.after": { render: "renderReviews", cache: "shared" },
}
```

- A fragment returns a restricted node tree (elements from an allowlist, text, links, images from media, and island references), not raw HTML. Core serializes and escapes it.
- Fragments are cached with the page and tagged `plugin:<name>` plus whatever data they read.
- A fragment may declare `cache: "personal"` to become a hole (requires a reason in the manifest, shown at install).

## Routes

- Plugin routes live under `/_p/<name>/…` and receive a request object (method, path, query, validated body, the signed-in user if any and if `users:read:public` is granted).
- Responses: JSON, a redirect, or a node tree rendered inside the theme's `Document` layout.
- CSRF protection and rate limiting are applied by core. Routes declare `auth: "none" | "user" | "role:<name>"`.

## Data

- **Own types** are full content types: versioned, queryable, exportable, visible in the admin (or hidden with `admin: { hidden: true }`).
- **KV store** for small state (tokens, last sync time).
- **Migrations** between plugin versions are declared functions that receive old documents and return new ones, run in the sandbox with an automatic backup first.
- **Uninstall** offers: keep data (default, so reinstalling restores it) or delete everything the plugin owns, previewed with counts.

## Lifecycle

`install` (permissions granted, types created) → `activate` → `upgrade` (permission diff, migrations) → `deactivate` (handlers and fragments stop; data kept) → `uninstall` (optional data removal). Every step is in the audit log and can be undone until data is removed.

## API stability

- The plugin API is versioned with semver, independent of core's release version.
- Deprecations last at least one major version with runtime warnings and codemods (`contentflurry codemod <name>`).
- Before each core release, CI runs every example plugin and (later) every registry plugin's tests against the release candidate.

## Developer experience

- `contentflurry new plugin <name>`: one-file scaffold with a test and a `SPEC.md` template.
- `contentflurry dev` runs plugins through the **Node dev shim**: same host API, real TypeScript, breakpoints, hot reload, permission checks still enforced.
- `contentflurry plugin build`: compile to WebAssembly; `contentflurry plugin test`: run tests in both shim and WebAssembly modes and compare (parity).
- Test harness: an in-memory site with fixtures, a fake clock, fake outbound HTTP, and assertions on permission use.

```ts
import { testSite } from "@contentflurry/testing";
test("sets reading time on save", async () => {
  const site = await testSite({ plugins: ["./plugin.ts"] });
  const post = await site.as("editor").create("post", { title: "Hi", body: words(460) });
  expect(post.ext["reading-time"].readingMinutes).toBe(2);
});
```

- Errors carry a code, a plain explanation and a fix, with a docs link: `CF-P012: Plugin "reviews" called fetch("tracker.example") without permission net:tracker.example. Add it to permissions in plugin.ts.`

## Escape hatch

Some extensions need more than the sandbox allows (a native image codec, a heavy search engine). These can run as **services**: separate processes or remote endpoints the plugin talks to through `net:` permissions. Core itself never loads untrusted native code.

## Example plugins shipped with MVP

| Plugin | Demonstrates |
|---|---|
| `reading-time` | `extends`, filters, settings |
| `contact-form` | Own type (submissions, `publishable: false`), public route, `email:send`, spam honeypot and rate limiting, a fragment, a block |
| `webhook-notifier` | Events, `net:` permissions with owner-configured hosts, secrets, retries via jobs |
