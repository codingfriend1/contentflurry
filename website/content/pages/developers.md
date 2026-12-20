---
title: For developers
summary: A small, typed core with sandboxed plugins, Preact themes and a web API.
---
ContentFlurry is a CMS you can read in an afternoon and extend without fear. It's TypeScript on Node.js with SQLite, and the hard parts (accounts, permissions, caching, backups) are already done.

## How it fits together

- **One path to data.** Only the data broker talks to the database. The admin, Claude, themes, plugins and the importer all go through it, and it checks permissions on every call. There's no other door to forget about.
- **Untrusted code in a sandbox.** Themes and plugins run in QuickJS compiled to WebAssembly: no files, network, environment or clock. They can only call what the site hands them, with the permissions the owner approved.
- **Content as data.** Every type has typed fields, and rich text is ProseMirror JSON, never HTML. Every save is a version.
- **Caching that can't lie.** Every read a page makes is recorded, so a change clears exactly the pages that used it. Tests check that a cached page matches a fresh one.

[How it works](/guides/how-it-works) · [Design choices](/guides/design-choices) · [Security](/guides/security)

## Learn it in 20 minutes

Build a small recipe site and meet content types, themes, plugins and the web API on the way. [Start the tour](/docs/learn-in-20-minutes), or look around [the docs](/docs).

## A plugin is one file

```tsx plugins/guestbook/plugin.tsx
import { definePlugin, f, type } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "guestbook",
  version: "1.0.0",
  description: "A guestbook form under every page.",
  types: {
    guestbook_entry: type.collection({
      title: "message",
      fields: { message: f.text({ required: true, multiline: true }) },
    }),
  },
  widgets: {
    form: {
      areas: ["footer", "*"],
      render: ({ actions }) => (
        <form action={actions.sign} method="post">
          <textarea name="message" required />
          <button type="submit">Sign</button>
        </form>
      ),
    },
  },
  actions: {
    sign: async ({ req, content }) => {
      await content.guestbook_entry.create({ message: req.form().message });
      return { message: "Thanks for signing!" };
    },
  },
});
```

`npx contentflurry new plugin guestbook` makes this with a test. Plugins can add content types, forms, settings, schedules, admin pages with charts, and calls to outside services the owner approves. Sign-in, payments and personal data stay in core, so a plugin, even one an AI wrote, can't leak what it was never given. [Build a plugin](/docs/first-plugin)

## Themes are Preact

Layouts are Preact components drawn on the server, so pages ship HTML and no framework. Start from Editorial or Starter, change only the files you need, and declare settings in `theme.json` for the admin to show with a live preview. [Build a theme](/docs/first-theme)

## Everything has an API

- A **web API** with keys, for content and images. [Web API](/docs/web-api)
- **Signed webhooks** that name what changed. [Webhooks](/docs/webhooks)
- An **MCP server**, so Claude and other AI agents work under the same permissions as people. [AI agents](/guides/ai-agents)
- **npm** is the store: publish a theme or plugin there, and owners add it from the admin, with updates and undo.

## Small on purpose

About 18 runtime libraries, almost all MIT: Hono, Preact, Zod, markdown-it, nodemailer and a few more. No ORM, no Express, no database server. One process and one folder, so a site runs on a small server and backs up by copying.

## Licensed MIT

ContentFlurry, from the core to the built-in themes and plugins, is under the MIT license: use it for anything, including client and paid work. [Contribute](/guides/contribute)

```bash
npx create-contentflurry my-site
```
