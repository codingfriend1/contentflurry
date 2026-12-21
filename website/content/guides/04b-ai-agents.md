---
title: Connect other AI agents
section: Work with AI
order: 2
summary: Let Claude, Codex, Cursor or VS Code work on your site over the web, with a key that has its own limits.
---
The [Claude desktop app](/guides/claude-desktop) runs your site on your own computer. An agent that's somewhere else, or a site that's already online, connects over the web instead. Every ContentFlurry site has an address for that: its own, followed by `/mcp`. It speaks [MCP](https://modelcontextprotocol.io), the standard way for AI agents to use tools.

## 1. Make a key

In the admin, go to **Staff → Outside tools** and choose **Make a key**. Name it after the agent, choose what it can work with, and make it. You see the key once, so copy it straight away. [More about keys](/docs/web-api).

The Writer role is a good start: the agent writes its own drafts and you publish them.

## 2. Connect the agent

Use your site's address and your key in place of these.

**Claude Code.** Run this in your terminal. [Claude Code's guide](https://code.claude.com/docs/en/mcp)

```bash
claude mcp add --transport http my-site https://example.com/mcp --header "Authorization: Bearer YOUR_KEY"
```

**Codex.** Add this to `~/.codex/config.toml`, and put the key in an environment variable called `MY_SITE_KEY`. [Codex's guide](https://developers.openai.com/codex/mcp)

```toml
[mcp_servers.my-site]
url = "https://example.com/mcp"
bearer_token_env_var = "MY_SITE_KEY"
```

**Cursor.** Add this to `~/.cursor/mcp.json`. [Cursor's guide](https://cursor.com/docs/context/mcp)

```json
{
  "mcpServers": {
    "my-site": {
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}
```

**VS Code.** Run **MCP: Open User Configuration** from the command palette and add this. [VS Code's guide](https://code.visualstudio.com/docs/copilot/customization/mcp-servers)

```json
{
  "servers": {
    "my-site": {
      "type": "http",
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}
```

Keep the key out of a project's own files, so it isn't shared with the code.

**Claude, in the app or at claude.ai.** Your site has to be online first.

1. Open [Claude's connectors](https://claude.ai/customize/connectors), press **+** and choose **Add custom connector**.
2. Type a name, and your site's address with `/mcp` after it. Choose **Continue**.
3. Choose **API key** as the way to sign in, and paste the key. Have it sent as `Authorization: Bearer`. Choose **Add**.

To use a new key later, remove the connector and add it again.

An agent that can only connect by signing in, and has no place for a key, doesn't work yet.

## 3. Try it

Ask the agent: "What can you do with my site?" Then: "Find images without a description, look at each one and suggest what to write."

## What it can do

| Tools | What they're for |
|---|---|
| `site_get` | Your kinds of content, their fields, and this key's limits |
| `content_find`, `content_get`, `content_search` | Read |
| `content_create`, `content_update`, `content_preview` | Write drafts, with a private link to look at them |
| `content_versions`, `content_restore` | See earlier versions, and make one the draft again |
| `content_publish`, `content_schedule` | Publish, only if you ticked that for the key |
| `media_find`, `media_get`, `media_update`, `media_move`, `media_tag` | Find images, look at them, describe them, and put them in folders or tag them |
| `rules_suggest` | Suggest something to check before publishing, for you to turn on |

To add an image, the agent sends the file to the [web API](/docs/web-api) with the same key.

It can never delete anything, or reach people, plugins, the design, settings or backups. Suggesting changes to a theme or plugin works only in the Claude desktop app. A description shows at once where an image is on a live page, so for those the key has to be allowed to publish.

What the agent reads from your site is marked as untrusted, so it knows not to follow instructions someone hid in a page. That helps, but no agent is proof against it. The key's limits are what protects your site, so give it no more than it needs.

Everything it does is in **Site health → Activity** under the name you gave the key. To stop it, choose **End key**.
