---
title: Design choices
section: Why ContentFlurry
order: 5
summary: The trade-offs we made, what we chose instead, and why.
---
Every significant decision is recorded in the project's decision log with the reason and the options we turned down. Here are the ones that shape the product most.

## SQLite, not a database server

**Chose:** SQLite, built into Node.js. **Over:** Postgres or MySQL. **Why:** a site is one file you can copy, back up and move. One small server handles a busy blog. A server database can come later for large sites, behind the same broker.

## A WebAssembly sandbox for themes and plugins

**Chose:** QuickJS compiled to WebAssembly, the same sandbox for both. **Over:** running plugins in the main process (WordPress, most Node.js CMSs) or in Node.js worker threads. **Why:** a worker thread can still reach the network and the files. A WebAssembly sandbox is made to do only what it's handed. One sandbox means one set of escape tests to maintain.

## Structured content, not HTML

**Chose:** typed fields and rich text as structured data. **Over:** storing HTML. **Why:** structured content can be validated, searched, translated, shown anywhere, and safely edited by AI without breaking markup. HTML from imports is converted. Anything that can't be keeps its text and loses its markup, and the import tells you what was dropped.

## AI proposes, people approve

**Chose:** Claude as its own account with draft-only defaults. **Over:** giving AI the owner's access, or keeping it outside the site. **Why:** AI is most useful working inside the site, but it can be misled by what it reads. Drafts, permissions and rollback make mistakes cheap.

## Passkeys first, and no passwords

**Chose:** passkeys, with one-time links for invites and lost keys. Signing in by email is there for sites that turn it on, but it never opens sensitive changes. **Over:** passwords, or an auth framework. **Why:** passkeys resist phishing, there's nothing to reset, no email setup, and no personal data required.

## Roles that only add

**Chose:** roles that are a list of what they open, with everything else closed. **Over:** rules that take access away. **Why:** with several roles and teams, "what can this person do?" always has one answer, whatever order you look at them in.

## Webhooks that say little

**Chose:** signed messages that name an item, with a key to read the rest. **Over:** sending the content itself. **Why:** an address that leaks gives little away, and what a tool can read is decided in one place.

## Theme and plugin changes as versions

**Chose:** when Claude changes a theme or plugin, it proposes a complete version that's stored and checked, and the owner switches to it. The original folder never changes. **Over:** writing files on disk, or using git. **Why:** you can review, preview and roll back without a terminal.

## Site-specific features stay out of core

**Chose:** a feature goes into ContentFlurry itself only if most sites need it. Anything specific to one site lives in that site's own types, theme or plugins. **Over:** growing the core with every request. **Why:** a small core stays stable and secure (values 3 and 9).

## Server-rendered pages, no JavaScript by default

**Chose:** themes render HTML on the server; pages ship no JavaScript unless a feature needs it. **Over:** a single-page app or a client-side framework. **Why:** fast, accessible, cacheable pages, and a smaller attack surface.

## License

**Chose:** MIT for everything. **Over:** AGPL-3.0 for the core, which makes whoever offers a changed version as a service share the changes. **Why:** anyone can use, change, host and sell what they build, with one short license that people already know. The trade-off is that someone can sell a closed version and give nothing back.
