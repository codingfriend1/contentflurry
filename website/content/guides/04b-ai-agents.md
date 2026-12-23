---
title: Connect other AI agents
section: Work with AI
order: 2
summary: Let Claude, Codex, Cursor or VS Code work on your site over the web, with a key that has its own limits.
---
Every ContentFlurry site has an address for AI agents: its own, followed by `/mcp`. It speaks [MCP](https://modelcontextprotocol.io), the standard way for agents to use tools.

## 1. Make a key

In the admin, go to **Staff → Outside tools** and choose **Make a key**. With the **Writer** role, the agent writes drafts and you publish them. Copy the key, since you see it once.

## 2. Connect the agent

Put in your own address and key. Keep the key out of a project's files, so it isn't shared with the code.

### Claude Code

Run this in your terminal ([its guide](https://code.claude.com/docs/en/mcp)):

```bash
claude mcp add --transport http my-site https://example.com/mcp --header "Authorization: Bearer YOUR_KEY"
```

### Codex

Add this to `~/.codex/config.toml`, and put the key in an environment variable called `MY_SITE_KEY` ([its guide](https://developers.openai.com/codex/mcp)):

```toml
[mcp_servers.my-site]
url = "https://example.com/mcp"
bearer_token_env_var = "MY_SITE_KEY"
```

### Cursor

Add this to `~/.cursor/mcp.json` ([its guide](https://cursor.com/docs/context/mcp)):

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

### VS Code

Run **MCP: Open User Configuration** from the command palette and add this ([its guide](https://code.visualstudio.com/docs/copilot/customization/mcp-servers)):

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

### Claude, in the app or at claude.ai

[Add your site as a connector](/guides/claude-desktop#connect-a-site-that-s-online).

An agent that connects by signing in, rather than with a key, works too: it opens your site, and you choose **Allow**. It then works as Claude, for you, and you end it under **Your account → AI apps**.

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

It does what its roles open and nothing more, and it can never reach people, plugins, settings or backups.

- **To add an image**, the agent sends the file to the [web API](/docs/web-api) with the same key.
- **To describe an image on a live page**, the key has to be allowed to publish, since that shows at once.
- **To stop it**, choose **End key**. What it did is in **Site health → Activity**.

> **Give the key no more than it needs.** What the agent reads from your site is marked as untrusted, so it knows not to follow instructions hidden in a page. That helps, but no agent is proof against it.
