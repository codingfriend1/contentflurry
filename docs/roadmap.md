# Roadmap

What ContentFlurry does, and what comes next. The next release is **0.6.0**.

## Done

**Writing**
- A visual editor with autosave, callouts, banners, buttons, tables, footnotes and videos
- Drafts of live pages, previews, scheduling, history, comparing and undoing
- Checks before publishing, and rules of your own
- Pages for everyone, for members, or only for the team
- Content types of your own, such as books, and fields of your own on anything
- Filters, saved views, bulk changes and a trash

**Images**
- A library with folders, replacing and deleting everywhere at once
- Smaller copies for phones, and the part that matters kept in view
- Private until a live page uses them, with the place a photo was taken removed

**Design**
- Two themes, Editorial and Starter, with settings and a live preview
- Themes of your own or from npm, with their own blocks, interactive parts and parts that stay fresh
- Menus, and places for plugins you choose

**Plugins**
- A sandbox, and permissions you approve in plain words
- Their own content, pages, forms, settings, events, schedules and outside services
- Interactive parts, such as a calculator, in a locked frame
- Buttons visitors press, such as hearts and questions, counted without knowing who
- Eight to start with: newsletter, MailerLite, contact form, related posts, reactions, books, weekly summary and Slack
- More from npm, with updates and undo

**People**
- Passkeys, sign-in links, and signing in by email if you want it
- Roles made of permissions, down to single fields, and for a team or region
- Groups, sharing, access that ends, and an activity log
- Members and comments, with email about answers

**AI and other tools**
- Claude in its desktop app, and other agents over the web, with drafts you approve
- A web API with keys, and signed webhooks

**Running it**
- One command to install, on a computer or a server
- WordPress import from an address or an export file, with drafts, private posts and comments, each old author matched with someone here, and other content types and custom fields put where you choose
- Daily backups, also sent elsewhere and locked
- Updates from the admin that go back by themselves when something breaks
- Email, feeds, sitemap, search, `llms.txt`, Cloudflare in front, and export as plain files
- A list of everything kept about people, with copies and erasing

## Next

- **Try it for real**: Cloudflare with a live account, Slack, and a large WordPress export
- **Security**: a published policy and a private way to report problems, an activity log that shows tampering, more tests that try to escape the sandbox, and checking npm's signatures
- **Signing in for agents that can't use a key**
- **The admin in other languages**
- **Docker**
- **Versions in the web API**
- **Smaller things**: editing inside lists, tags for images, changing one part of a theme without copying it, checks for theme makers
- **Tests**: other browsers, comparing how pages look, and limits on speed

## Ideas

None is started, and each gets its own decision first.

- Undo in the message that says “Published”
- What a plugin or theme adds to a page, before you approve it
- The slowest pages and plugins, in Site health
- More to judge a plugin by: who made it, and for how long
- Common definitions for things like products and events, shared by themes and plugins
- What's typed while offline, saved once the connection is back
- Claude looking for broken links and old posts, and proposing fixes
- “My team” in a permission, so one role fits every team

## Later

Writing together at the same time, translations of content, a form builder, kinds of content made in the admin, Postgres for very large sites, and shops.

## Not planned

- **Running WordPress plugins or themes.** Content moves over; PHP doesn't.
- **Placing things anywhere on a page.** Layout comes from the theme, so every page works on a phone and with a screen reader.
- **Anything that needs our servers.** You can always run all of it yourself.
