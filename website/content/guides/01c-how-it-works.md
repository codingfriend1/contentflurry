---
title: How it works
section: Why ContentFlurry
order: 3
summary: One trusted core, sandboxes for everything else, and content as data.
---
ContentFlurry is built around one idea: **keep the trusted part small, and put everything else in a box.**

## One path to your data

A single component, the *data broker*, is the only code that talks to the database. Every reader and writer goes through it: the admin, Claude, themes, plugins and the importer. Each one is a *principal* with its own permissions, and the broker checks them on every call.

That's why permissions can't be skipped by a plugin, a forgotten admin page or a clever prompt. There's no other door.

## Content as data

Every type of content has named, typed fields. Rich text is stored as a structured document (ProseMirror JSON), not HTML. Every save is a new version, and a live document and its draft are separate versions. That's what makes previews exact, rollback instant, search accurate and imports lossless.

## Themes and plugins in a sandbox

Themes and plugins are TypeScript, compiled and run inside QuickJS, a JavaScript engine compiled to WebAssembly. Inside the sandbox there is no file system, no network, no environment variables and no clock, and every call has a time and memory limit. A fresh sandbox is used for each plugin call, so nothing leaks between requests.

The only things code in the sandbox can do are the functions the site hands it, and each of those goes through the broker with the plugin's own permissions.

## Rendering and caching

A page is rendered by the theme in the sandbox. Every read it makes is recorded as a *cache tag* ("this page used post 12 and the main menu"). When something changes, exactly the pages that used it are cleared. The cached page and a fresh render must always be identical, and the tests check that.

Pages are server-rendered HTML with no JavaScript by default.

## AI through MCP

Claude connects through the Model Context Protocol (MCP) as its own principal. Its tools (list, read, search, draft, schedule, propose a theme change) are thin wrappers over the same broker calls the admin uses. Anything it reads from the site is marked as untrusted, so text on a page can't pose as instructions.

## One folder, one process

A site is a folder: a settings file, a SQLite database, images and backups. It runs as one Node.js process. No database server, no queue, no cache server.

## The stack

TypeScript run directly by Node.js, SQLite (built into Node.js), Hono for the web server, Preact for theme components, QuickJS in WebAssembly for the sandbox, Tiptap for the editor, and `@simplewebauthn/server` for passkeys. Every runtime dependency needs a written reason.
