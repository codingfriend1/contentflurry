# 07 — Admin UX

> **Where this stands (2026-12-15).** Built as server-rendered pages with small scripts (D-025, D-047), in seven areas: Home, Content, Design, People, Plugins, Settings and Site health. Working: lists with search, filters, saved views and bulk changes; the visual editor with autosave, slash menu, history and compare; scheduling; the image library, as a wall of pictures with details beside it and the same chooser in the editor (D-107); theme settings with live preview; menus; people, groups, roles and access checks; members of the public site, and their comments (D-137); a public name for each person on the team (D-138); outside tools and webhooks; the command palette; Site health; and a three-step welcome for a new owner (D-092). Still to come: inline edits in lists, tags for images, a notifications center, and translations. There's no `packages/ui`. Decisions: [decisions.md](../decisions.md).

## Principles

1. **Organized by task, not by system internals.** People look for "change the menu", not "Appearance → Menus".
2. **One home per thing.** Every setting lives in exactly one place, with a deep link. Search and the command palette find it.
3. **Nothing goes live by accident.** Edits to published content are drafts until published. Publishing is always a deliberate, labeled action, and it can be undone.
4. **What you see is what visitors get.** Previews are the real render.
5. **Calm.** No banners competing for attention, no upsells over your work, no surprise modals.
6. **Fast and forgiving.** Instant navigation, visible autosave, undo everywhere practical, never lose work.
7. **Plain language.** Everyday words first, technical terms on request.
8. **Accessible.** Everything works with a keyboard and a screen reader. WCAG 2.2 AA minimum.

## Information architecture

```
Home                     role-aware overview
Content                  every collection type, grouped (Posts, Pages, People, Categories…)
  └ Media
Design                   Colors & type (tokens) · Navigation · Theme · Homepage
Audience                 Forms & submissions · Users & members  (grows in later phases)
Plugins                  Installed · Add · Permissions
Settings                 General · SEO · Search · Email · Integrations & API · Agents · Advanced
Site health              Status · Jobs · Logs · Backups · Updates
```

- At most seven top-level areas. Plugins add sections inside these by default; a plugin can request a top-level area with `admin:area` (see C17).
- Collection types appear under Content in the order the config declares, with optional grouping.
- The homepage setting lives in **Design → Homepage**, where people expect it, not under Settings → Reading.

## Global elements

- **Command palette (⌘K / Ctrl+K):** searches documents, media, settings (by every label and synonym, such as "permalink" finding the URL format setting), people, and actions ("New post", "Publish all scheduled", "Purge cache", "Invite user"). Recent items at the top. Plugins register actions declaratively.
- **Notifications center:** one bell with severity (info, warning, action needed). Plugins post through an API with rate limits and must say what action resolves the notice. No banners on content screens except for problems with the current document.
- **Status in the top bar:** autosave state, the environment (Production, Staging), and a link to the live site.
- **Keyboard shortcuts:** `?` lists them. `g c` go to Content, `g m` Media, `n` new item in a list, `/` focus filter, `j/k` move through lists, `⌘S` save draft, `⌘⇧P` publish (with confirmation).

## Home

Role-aware. Each module is shown only if relevant:
- **Writer:** my drafts, recently published, comments or feedback on my work (Phase 2), scheduled items.
- **Editor:** waiting for review (Phase 2 review workflow; MVP shows "drafts of published pages"), scheduled this week, recently changed.
- **Admin:** site health summary (one status: "All good" or a short list of things to fix, each with a button), pending updates, plugin problems, storage use.
- **First run:** a short checklist by goal (blog, business, portfolio) instead of empty widgets.

No WordPress-style news feed and no ads.

## Content lists

A database-style view for every collection.

- **Columns** come from the type's `admin.listColumns`, and users can add or remove any field column.
- **Filter** on any indexed field with appropriate controls (date ranges, references, enums, status), and full-text search.
- **Saved views:** personal or shared ("Drafts older than 30 days", "Posts missing an excerpt", "Pages with legacy HTML blocks").
- **Inline edit** for simple fields (title, status, dates, categories) with keyboard support; **bulk edit** any field on selected rows, with a preview of the change and undo.
- **Bulk actions:** publish, unpublish, schedule, move to trash, change author, add/remove categories, export selected.
- **Status** shown as text and an icon, never color alone: Draft, Scheduled (with time), Published, Published · changes pending, Archived.
- **Phase 2:** board view (by status or any enum) and calendar view (by publish date, drag to reschedule).

## Editor

Layout on a wide screen:

```
┌──────────────────────────────────────────────────────────────────────┐
│ ← Posts   "Spring menu"   Draft · saved 4s ago        Preview  Publish ▾ │
├───────────────────────────────────────────────┬──────────────────────┤
│                                               │ Document | Block     │
│   Title                                       │ URL  /blog/spring-menu│
│                                               │ Author, Categories   │
│   Writing area (rich text with blocks)        │ Cover image          │
│                                               │ Excerpt              │
│                                               │ SEO ▸ Share preview  │
│                                               │ Plugin sections ▸    │
└───────────────────────────────────────────────┴──────────────────────┘
```

- **Writing first:** a clean document with the title and body. Fields from the schema sit in the right panel, grouped by `admin.section`. The panel collapses for distraction-free writing.
- **Inserting blocks:** type `/` for a searchable block menu; a `+` button on empty lines for mouse users; Markdown shortcuts (`##`, `-`, `>`, ``` ``` ```, `---`).
- **Block toolbar** appears in one consistent place (above the selected block, pinned to the top when scrolling), never jumping to random positions.
- **Block settings** appear in the panel's Block tab. Text fields of blocks are edited inline.
- **Outline** (list view) toggles in the left margin for long documents: drag to reorder, click to jump.
- **Links:** typing in the link field searches internal documents first; internal links are stored as references.
- **Images:** drag in, paste or pick from Media. Alt text is requested right away with a suggestion (from the image's existing alt text or, if configured, an AI description the editor must confirm). Marking an image decorative is an explicit choice.
- **Autosave** every few seconds while typing, coalesced into one version per editing session. "Saved 4s ago" is always visible. Offline edits queue and sync when back online.
- **Locking:** if someone else is editing, show "Riya is editing" and open read-only, with "Ask to edit" (MVP). Real-time co-editing is Phase 2.

### Publishing

- The **Publish** button opens a short panel, not a modal maze:
  - **Checks**, computed, with fixes: missing alt text, empty excerpt or meta description, broken internal links, headings out of order, very long title, missing cover for share previews. Checks are advisory except where the type declares them required.
  - **When:** now, or schedule (date/time in the site's timezone, shown with the editor's local time if different).
  - **What changes:** for an already published document, a short summary ("Title changed, 2 paragraphs edited, cover replaced") with a link to the full comparison.
- After publishing: a toast with **View** and **Undo** (unpublish or restore the previous version, available for a few minutes and later through history).
- **Discard changes** on a published document returns to the live version after confirmation.

### Preview

- **Preview** opens the real render side by side or in a new tab, with width presets (phone, tablet, desktop) and a "copy share link" button (signed, expiring).
- Preview updates live as you type (debounced).

### History

- A timeline of versions with author, time and message (optional "Save with note").
- **Compare** any two versions: rich text shown with insertions and deletions highlighted, fields shown as before/after.
- **Restore** a whole version or one field from it, which creates a new draft.

## Media

- Grid and list views, with filter by type, date, uploader, usage ("unused"), and missing alt text.
- **Folders** (one per item, for people who think in folders) plus **tags** (many per item).
- Detail panel: preview, alt text (per locale), caption, credit, focal point picker (affects all crops), dimensions, file size, variants, and **Used in** with links.
- **Replace file:** upload a new file for the same media item; every use updates. Variants regenerate; caches purge.
- Duplicate detection on upload ("This looks like an image you already have. Use the existing one?").
- Bulk upload with progress; drag a folder in to keep its structure.

## Design

- **Colors & type:** the theme's editable tokens with live preview of the real site beside them. Contrast checked live; failing choices are blocked with an explanation and a suggested adjustment. Changes are drafts until published, like content.
- **Navigation:** menus as drag-and-drop trees; items link to documents (updating automatically) or URLs. Shows where each menu appears.
- **Homepage:** choose a page or the latest posts.
- **Theme:** current theme, version, available updates; component overrides listed (read-only in MVP).
- **Click to edit from the site:** signed-in editors see a small floating "Edit" control on the live site; clicking a region opens the document or setting that controls it (via a data attribute map emitted in edit mode only, never in cached public HTML).

## Plugins

- Installed list: name, version, status, and **permissions in plain language**, each expandable to show recent usage ("Sent 12 requests to api.acme.com this week").
- Install from a path or package reference (MVP). The install flow shows what the plugin adds (types, fields, admin sections, public pages) and what it can access, before anything happens.
- Updates show the changelog and any **permission changes**, which need approval.
- Deactivate and uninstall with clear choices about data.

## Users, roles and agents

- **Roles** are lists of lines in plain language, each opening something (D-145). Owner and Manager are fixed. Editor, Writer, Designer, Community, Reviewer and Claude are there to start from. What a person can do is shown as the same lines.
- **A new kind of content** is closed, and Roles lists it under Closed for now, with "the same people as" another kind as the quick way to open it.
- **"View as":** preview the admin as a role to check what someone will see.
- **Invites** by email (or a copyable link when email isn't configured), expiring.
- **Agents** are listed separately (Settings → Agents) with their role, token scopes, expiry, last activity and a link to their audit trail. See [09-ai.md](09-ai.md).
- **Security per user:** passkeys, password, TOTP, active sessions with sign-out.

## Site health

- One overall status with items needing action first.
- **Jobs:** queued, running, failed (with retry and the error), scheduled publishes.
- **Logs:** filterable by source (core, plugin, theme) and level.
- **Backups:** last backup, schedule, download, restore (with a clear warning and an automatic backup of the current state first).
- **Updates:** core, theme and plugins, each with a changelog. Applied updates appear on a timeline with rollback.
- **Performance:** cache hit rate, slowest pages and holes, plugin call times.

## Agent changes review

Until Phase 2's suggestion mode, an agent's changes arrive as drafts. The admin shows them in a **Review** list (Home and Content): who (which agent and on whose behalf), what (a summary and full comparison), why (the agent's stated reason), and buttons to publish, edit or discard.

## Copy and language

| Avoid (WordPress term) | Use |
|---|---|
| Slug | URL (the "slug" label appears as help text) |
| Permalink | Link / URL format |
| Taxonomy | Categories, Tags (or the type's own name) |
| Excerpt | Summary |
| Post status: Pending | In review |
| Trash | Trash (keep; it's understood) |
| Customizer / Site Editor | Design |
| Widgets | Sections / Slots (only shown to developers) |

Tone: direct, friendly, specific. Errors say what happened, why and what to do. Buttons say what they do ("Publish now", not "OK").

## Accessibility

- WCAG 2.2 AA minimum; aim for AAA contrast in admin chrome.
- Built on React Aria Components for focus management, keyboard interaction and ARIA patterns.
- Every screen passes axe-core with zero serious violations in CI; key flows (create, edit, publish, upload, invite) have keyboard-only and screen-reader scripted tests.
- Visible focus, no focus traps, reduced motion respected, text resizable to 200% without loss.
- Live regions announce autosave, publish results and errors.

## Responsive and mobile

- Every screen works at 360 px wide. Lists collapse to cards; the editor hides the side panel behind a button.
- Mobile priority tasks: publish a draft, approve an agent change, moderate submissions, check site health, fix a typo.
- Installable as a PWA for the admin (Phase 2: push notifications for review requests).

## Internationalization of the admin

All strings go through an i18n layer from the first line of code (ICU message format). Dates, numbers and directions follow the user's locale. RTL layouts supported. MVP ships English; translations accepted from the community.

## Design system (`packages/ui`)

- Tokens for the admin: neutral palette with one accent, 4 px spacing grid, type scale based on system fonts (no web font download, V10).
- Components: Button, IconButton, Link, TextField, TextArea, Select, ComboBox, Checkbox, Radio, Switch, DatePicker, Table (sortable, selectable, virtualized), Dialog, Popover, Menu, Tabs, Toast, Tooltip, Badge, EmptyState, Panel, Toolbar, Breadcrumbs, FileDrop, CommandPalette.
- Forms generated from JSON Schema use these components, so plugin settings look native.
- Plugin admin UI in MVP is declarative only (generated from schemas). Custom plugin UI in sandboxed iframes with a message API comes in Phase 2.

## MVP screens

| Area | MVP | Later |
|---|---|---|
| Home | Role-aware modules, first-run checklist | Review workflow modules |
| Content | Lists with filters, saved views, inline and bulk edit | Board, calendar |
| Editor | Rich text, blocks, fields, autosave, locking, preview, publish checks, schedule, history | Collaboration, suggestion mode, comments, change sets |
| Media | Library, folders, tags, focal point, replace, usage, duplicates | AI alt text suggestions by default, video transcoding |
| Design | Tokens, navigation, homepage, theme info, click to edit | Visual theme builder, overrides editor |
| Plugins | Install, permissions, update with permission diff, uninstall | Registry browser |
| Users | Roles, invites, view as, security | Custom role builder UI, SSO |
| Settings | General, SEO, search, email, API tokens, agents | Integrations directory |
| Site health | Status, jobs, logs, backups, updates, performance | Alerts by email/push |
| Global | Command palette, notifications, shortcuts | Client mode, white-labeling |
