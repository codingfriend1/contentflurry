# Build plan: Slice 3, "An admin anyone can use"

Status: complete, except email codes and sending mail, which were left for later (D-041). Kept as a record of the plan; [the roadmap](design/14-roadmap.md) has the current state.

## Goal

A non-coder can run the site from the admin without Claude: find things by task, edit menus and colors without JSON or hex codes, manage images, and invite other people with the right role. Sign-in works without the Claude app, with passkeys.

## Where the admin is today

Found by going through every page on an imported site:

- **Navigation is a list of system types.** The top bar has 17 links in one row, named after internal types ("Newsletter subscriber", "Navigation", "Tag"). On a phone it fills the first screen. The design calls for at most seven task-based areas (Content, Design, People, Plugins, Settings, Site health).
- **Lists don't scale.** The posts list shows all 86 posts on one page, newest import first, with no search, filter by status, sort or bulk actions.
- **Menus are edited as raw JSON** in a text box.
- **Colors and fonts are text boxes** expecting hex codes, with no preview. The Design page opens as "New design" when nothing is saved yet.
- **No media library.** Images arrive through the import or Claude. There's no screen to upload, browse or fix alt text, and the editor can't insert an image.
- **One person only.** The owner signs in through a link Claude opens. Roles exist in the permission system (owner, admin, editor, author, contributor, viewer) but nobody else can be invited, and there's no sign-in without the Claude app.
- **Smaller:** the Claude permissions page lists private plugin types (newsletter subscribers) as things Claude could publish; Home is a list of type counts rather than what needs attention.

## Steps

Each step is one pull request against `main`, small enough to review.

| # | Step | Done when |
|---|---|---|
| 1 | **Task-based navigation.** Group the admin into Home, Content, Design, People, Plugins, Settings and Site health, with plain names. A compact menu on phones. Private plugin types appear under the plugin, not as content. | Every current page is reachable in two clicks; the top bar fits one line on desktop; keyboard and screen reader order make sense |
| 2 | **Content lists.** Search, filter by status (draft, scheduled, live, changes pending), sort, pages of 50, and bulk publish, unpublish and trash with a confirmation that names how many. | Finding one post among 1,000 takes one search; bulk actions are audited per document |
| 3 | **Menu editor.** Rows with label and link, choose a page from a list, indent for dropdowns, move up and down. Works without scripts; the visual editor's script adds drag and drop. | The imported menu edits and saves without touching JSON; the result is identical to today's stored format |
| 4 | **Design screen.** Color pickers with a contrast check, a font choice from the fonts the theme ships, and a live preview of the home page and an article beside the form. | Changing the accent color shows in the preview before saving; text that fails WCAG contrast gets a warning |
| 5 | **Media library.** Upload (drag and drop or picker), browse with thumbnails, edit alt text and captions, see where an image is used, and insert images from the visual editor. Uploads go through the existing media checks. | An image uploaded in the library can be inserted into a post and shows on the live page; images without alt text are flagged |
| 6 | **People and roles.** Invite someone by a one-time link you copy and send yourself (no email service needed), choose their role, change or remove it later. Each person's sessions and activity are shown, and "sign out everywhere". | An invited editor can draft and publish but can't change plugins or Claude's permissions; the broker enforces it, not just the UI |
| 7 | **Passkey-first sign-in, with email codes as the backup.** Everyone signs in with a passkey (Face ID, Touch ID, Windows Hello, a phone or a security key). No passwords. A 6-digit code sent by email covers the rest: signing in after losing a passkey (then adding a new one), confirming an email address when accepting an invite, and changing your email (a code to the new address, and a notice to the old one). Codes are single use, expire in 10 minutes, and are rate limited. Email goes out through SMTP settings the owner enters (any provider works, including a personal email account), so no paid service is required. The owner can always get back in through the Claude-opened link. | Sign-in works in Safari, Chrome and Firefox; a stolen session cookie can't add or remove a passkey or change the email without a fresh passkey check or email code; failed attempts are rate limited and audited |
| 8 | **Home and Site health.** Home shows what needs attention: drafts from Claude waiting for review, scheduled posts, plugin problems, the last backup, and the version limit. One "All good" or a short list with a button for each. | A plugin that turned itself off and a backup older than two days both show on Home with a fix |

Accessibility is checked in every step (keyboard, screen reader labels, contrast), with an automated axe check added to the tests in step 1.

## Decisions

- **Passkey-first, with email codes as the backup** (owner, 2026-12-14).
- **Passkey library (step 7).** [`@simplewebauthn/server`](https://github.com/MasterKale/SimpleWebAuthn) 14.2.0, MIT, the most widely used WebAuthn library for Node; about 0.9 MB. Writing WebAuthn verification ourselves isn't worth the security risk.
- **Email library (step 7).** [`nodemailer`](https://github.com/nodemailer/nodemailer) 10.6.7, MIT-0, no dependencies, about 1.9 MB, the standard SMTP client for Node. Needed to send codes and invites. Both libraries approved by the owner over Better Auth, which would bring its own user and session tables outside the broker.
- **Invites** are links the owner can copy and send themselves, or emailed once SMTP is set up.
- **Until SMTP is set up**, email codes can't be sent: the settings page says so, and people without a passkey need a new invite from the owner.

## Out of scope

Comments and review workflows, calendar and board views, the command palette, the video feed plugin, and hosting. They come after this slice.
