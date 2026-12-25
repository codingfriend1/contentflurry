# Roadmap

What ContentFlurry does since **0.35.0**, and what comes next.

## Done

**Writing**
- A visual editor with autosave, callouts, banners, buttons, tables, footnotes and videos
- Drafts of live pages, previews, scheduling, history, comparing and undoing
- Checks before publishing, and rules of your own
- Pages for everyone, for members, or only for the team
- Content types of your own, such as books, with only the fields they need, which you can rename, combine and remove, and fields of your own on anything
- Your own words for posts, pages, categories and tags, such as Books for categories
- Filters, saved views, bulk changes, quick edits in the list and a trash
- All posts, which categories and tags follow, or all of any other type, in an order of your own, by dragging, or with `content.posts.reorder()` in a plugin

**Images**
- Beside the text or in the middle, in three sizes or the full width
- A library with folders and tags, replacing and deleting everywhere at once
- Smaller copies for phones, and the part that matters kept in view
- Private until a live page uses them, with the place a photo was taken removed

**Design**
- Two themes, Editorial and Starter, with settings and a live preview
- Themes of your own or from npm, with their own blocks, interactive parts and parts that stay fresh
- A theme made of another one and the parts you change, and a check of every kind of page
- Menus, and places for plugins you choose

**Plugins**
- A sandbox the site can always stop, and permissions worked out from the code, that you approve in plain words, each with how risky it is and why
- Their own content, pages, forms, settings, events, schedules and outside services, including Google with a service account
- Pages of their own in the admin, with charts the admin draws, and how often pages are read to chart
- Interactive parts, such as a calculator, in a locked frame
- Buttons visitors press, such as hearts and questions, counted without knowing who
- Notes on words in the text, such as what a term means
- What shops, memberships, donations and bookings need, without a shop in core: signed webhooks from a payment service, sending buyers to its page to pay, receipts by email, counts such as stock, a visitor's cart, money fields, orders kept by the rules for personal data, and member levels
- Five to start with: contact form, related posts, reactions, insights with Google search, and Mailchimp
- More from npm, if npm signed it, with updates and undo

**Staff and members**
- Passkeys, sign-in links, and signing in by email if you want it
- Roles made of permissions, down to single fields, and for a team or region
- Sensitive fields, which visitors, themes and search never get, and code only when the owner allows that field
- Teams, sharing, access that ends, and an activity log that shows when something else changed it
- Members and comments, with email about answers, under a menu of their own
- Member levels, such as Supporter, that plugins give and pages can be kept for
- Subscribers who get new posts by email, through the site's own mail account: after each post or once a day, in the owner's or the theme's design, with a list brought over from another service

**AI and other tools**
- Claude in its desktop app, and other agents over the web, with drafts you approve
- Changes to settings an AI helper asks for, one at a time, which you approve with a passkey
- Claude on the web and other AI apps connecting by signing in (OAuth), each working for the person who let it in
- A web API with keys, a page in the admin to read about it and try it, and signed webhooks

**Readers**
- Counting what's really read and where readers come from, with nothing on their devices and nobody recognized
- Lists of what's read and liked most

**Running it**
- One command to install, on a computer or a server
- WordPress import from an address or an export file, with drafts, private posts, comments and hearts, each old author matched with someone here, other content types, ways of sorting and custom fields put where you choose (also those of categories and tags), the order of all posts, the same choices from a terminal, and a list of what's left to do
- Export to WordPress, with drafts, images, comments, menus, custom fields and a plugin for the site's own content types
- Daily backups, also sent elsewhere and locked
- Updates from the admin that go back by themselves when a page, a plugin or the theme stops working, each tried on a site from the version before
- Email, feeds, sitemap, search, `llms.txt`, Cloudflare in front, and export as plain files
- Pages kept in memory until what they show changes, sent compressed, and sent while other pages are still being drawn
- A list of everything kept about people, with copies and erasing
- What a plugin collects, such as a form's messages, in a table of its own for each kind, with a trash and no versions (D-255)
- One API for themes, plugins and the admin: `content.posts.find(…)`, people and groups, and one object in each layout and function

## Next

- **One system for everything the site keeps** (D-253): every table a collection asked through roles, the site's own checks as locked permissions the Roles page shows, and admin forms built from the fields. Passkeys are the first. What isn't data is an ability with limits (D-254): backups, updates, the activity log, imports, exports, erasing someone and npm use them
- **Try it for real**: Cloudflare with a live account, Mailchimp, and a large WordPress export
- **The admin in other languages**
- **Docker**
- **An outside security review** of the sandbox, backup encryption, request signing and the permission checks, before many sites depend on them
- **Less memory**: a site takes 150 to 170 MB in [our comparison](../scripts/compare-wordpress/README.md). Keeping drawn pages compressed and loading the admin when someone signs in could save more
- **Versions in the web API**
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

Writing together at the same time, translations of content, a form builder, Postgres for very large sites, and a shop plugin built on what core now has.

## Not planned

- **Running WordPress plugins or themes.** Content moves over; PHP doesn't.
- **Placing things anywhere on a page.** Layout comes from the theme, so every page works on a phone and with a screen reader.
- **Anything that needs our servers.** You can always run all of it yourself.
