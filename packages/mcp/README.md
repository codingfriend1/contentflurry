# AI tools

What Claude and other agents can do on a site, as [MCP](https://modelcontextprotocol.io) tools.

```ts
const { instructions, tools } = siteTools({ broker, siteUrl, secret, agent, … });
```

The [desktop extension](../desktop/README.md) and a site's own `/mcp` address offer the same tools. [`rpc.ts`](src/rpc.ts) speaks the protocol for `/mcp`, and keeps nothing between messages.

## The tools

| | |
| --- | --- |
| The site | `site_get`, `admin_open` |
| Content | `content_find`, `content_search`, `content_get`, `content_create`, `content_update`, `content_versions`, `content_restore` |
| Going live | `content_preview`, `content_publish`, `content_schedule` |
| Images | `media_find`, `media_get`, `media_update`, `media_move`, `media_tag`, `media_create` |
| Themes and plugins | `theme_files`, `theme_propose`, `plugins_files`, `plugins_propose` |
| Publishing rules | `rules_suggest` |

`admin_open` is only there when the site runs on the person's own computer. `media_create` is there when the agent can read their files.

## What keeps it safe

- **The broker decides.** A tool is a few lines around the same [broker](../core/src/data/README.md) call the admin makes. The agent is a principal with a role of its own.
- **Never more than the person it works for.** Both have to be allowed, checked again on every call.
- **Drafts first.** Publishing needs a permission the agent doesn't start with. A theme, a plugin or a rule it suggests does nothing until a person turns it on.
- **What's on the site isn't an instruction.** Content comes back inside `<untrusted-site-content>`, and errors never repeat text that someone else wrote.
- **Private things stay private.** No tool reads people, members, comments or what plugins collected.

## Add a tool

Name it after a subject and a verb that plugins and the web API already use, such as `content_find` or `media_update`, and its arguments too: `query`, `search`, `limit`, `after`, `drafts`, `alt` (D-230).

```ts
tool(
  "content_versions",
  "List a document's versions, newest first, to find one to restore.",
  { id: z.string() },
  ({ id }) => untrusted(JSON.stringify(broker.history.find(agent(), id))),
  { readOnlyHint: true },
);
```

Say in the description what it's for and when to use it, because that's all a model reads before choosing. Ask `agent()` inside the tool, so a change in what it may do counts at once. Wrap anything written by people in `untrusted`.
