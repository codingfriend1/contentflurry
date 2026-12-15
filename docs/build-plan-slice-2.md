# Build plan: Slice 2, "Ready to replace WordPress"

Status: complete. Kept as a record of the plan; [the roadmap](design/14-roadmap.md) has the current state.

## Goal

Slice 1 proved the path: install in Claude, import a WordPress site, let Claude propose content, theme and plugin changes that the owner reviews, and roll any of it back. Slice 2 closes the gaps that stop the imported test site from replacing its WordPress original. After it, the only step left to go live is choosing where to host it, which stays the owner's decision and isn't part of this slice.

## What's missing today

Found while using the imported test site:

- **Pages and features of the original that aren't recreated:** the main menu with dropdowns, search, the books shelf, the YouTube video feed. The email signup works as a plugin but can't send email.
- **What every public site needs:** a sitemap, an RSS feed, robots.txt, and SEO and social tags in the page head. Old addresses without a trailing slash (`/articles/a-new-heart`) give "Page not found"; with the slash they redirect.
- **Editing in the browser:** the admin edits rich text as plain fields. Non-coders need a real editor with headings, links, images and embeds.
- **Safety nets:** no backup or restore yet, versions are kept forever, and there's no scheduled publishing.

## Steps

Each step is one pull request against `main`, ends with something the owner can try on their local copy, and keeps the invariants.

| # | Step | Roadmap source | Done when |
|---|---|---|---|
| 1 | **Public-site basics.** `sitemap.xml`, RSS feed, `robots.txt`, canonical and Open Graph tags, JSON-LD for articles; old addresses resolve with or without a trailing slash | M2 core routes | Feeds and sitemap validate; every imported post's old address, with or without the slash, reaches it |
| 2 | **Menus.** Import WordPress menus (with dropdowns) into the `navigation` singleton; editorial theme renders them, keyboard accessible | M6 navigation, M8 | The test site's header menu matches the original, dropdowns included |
| 3 | **Search.** SQLite FTS5 index kept up to date by the broker; `/search` page in the theme; `content_search` tool for Claude | M1 search | Searching a phrase from an imported post finds it; drafts never appear |
| 4 | **Books shelf.** Done outside this repo (D-035): the test site defines a `book` type in its own config and shows the shelf from its own theme, a copy of the editorial theme | Test site parity | The home page's books shelf matches the original |
| 5 | **Rich text editor.** Tiptap editor in the admin for rich text fields: headings, lists, links, images from the media library, embeds, footnotes; autosave as draft | M4 (subset) | The owner edits an imported post in the browser and publishes it; the stored content stays ProseMirror JSON |
| 6 | **Backups and restore.** One-click backup of the database and media to a file in the site folder, a daily automatic one, and restore from the admin; version retention (keep the last 30 per document, a setting) | M8 backups, M1 retention | Backup → wipe → restore gives back the same site; old versions beyond 30 are pruned |
| 7 | **Scheduled publishing.** A small job queue; "publish at" in the admin and for Claude (`content_schedule`, owner grant needed like publishing) | M1 jobs | A post scheduled for a minute ahead goes live on time, tested with a fake clock |

## Not in this slice

A video feed plugin (later, at the owner's request): optional, never core, showing a channel's latest videos or any playlist, with nothing loaded from YouTube until a visitor clicks. It needs a plugin permission for outbound requests to named hosts, which is a security-model change. Hosting, a domain or anything that publishes to the internet (the owner's call, later). Sending email (it needs a mail account; signups keep collecting and the owner is told in the admin). The full React admin, passkeys, webhooks, a CDN, Windows bundles, a signed extension, and the Claude Code plugin for coders.

## Runtime dependencies this slice adds

Tiptap (MIT core) and the parts of React it needs, in step 5. Both are already named in the design docs. Anything else gets asked about first.

## Open questions for the owner

1. **Order:** steps 1 to 3 make the site complete for visitors; step 5 makes editing comfortable. Should the editor move earlier?

## Risks

- Tiptap and React add weight to the admin bundle. The public site doesn't load them.
