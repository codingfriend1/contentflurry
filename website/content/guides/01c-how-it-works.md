---
title: How it works
section: Concepts
order: 7
summary: A small core you can trust, and everything else in a sandbox.
---
```text
 Visitors     You and staff    Claude, apps
    │               │               │
┌───┴───────────────┴───────────────┴───┐
│   The core: content and permissions   │
└───────┬───────────────────────┬───────┘
        │                       │
   Your theme              Your plugins
  (in a sandbox)          (in a sandbox)
```

## One way to your content

Only one part of the core, the *data broker*, talks to the database. Everyone goes through it, and it checks permissions on every call.

## Content is data

Text is kept as a structured document, not HTML. That makes it safe to search, move and change, for people and for AI.

```json
{ "title": "Tomato soup", "minutes": 20, "body": { "type": "doc", "content": [] } }
```

## Code in a sandbox

Themes and plugins are TypeScript, run by QuickJS in WebAssembly. They have no files, network or clock, and limits on time and memory. All they can use is what the core hands them.

## Pages kept ready

The core remembers what each page used. Change a post, and it clears the pages that show that post.

## Claude

Claude connects through MCP, an open standard for AI tools, with an account of its own. Its tools make the same calls as the admin.

## One folder, one process

```text
my-site/
  contentflurry.config.ts   what your site holds
  theme/                    how it looks
  plugins/                  what it can do
  data/                     the database, pictures and backups
```

There's no database server, queue or cloud account. For how the code fits together, see [How it fits together](/docs/how-it-fits-together).
