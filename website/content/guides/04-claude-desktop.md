---
title: Use it with Claude
section: Get started
order: 4
summary: Add ContentFlurry to the Claude desktop app and run your site by asking.
---
ContentFlurry comes as an extension for the Claude desktop app. Claude starts your site, and you can manage it by asking in plain language.

## Install the extension

```bash
pnpm build:extension
```

Then double-click `dist/contentflurry.mcpb` (or drag it into Claude's window) and choose a site folder. It can be an empty folder: ContentFlurry sets it up.

## Things to ask

- "What can you do with my ContentFlurry site?"
- "Draft a blog post about our new opening hours."
- "Find every post that mentions the old address and draft fixes."
- "Import my WordPress site."
- "Open the admin."
- "Make the headings a little darker and show me."

## What Claude can and can't do

Claude works through its own account, and what it may do is listed on the admin's **People → Claude** page. By default it can:

- read published content and drafts,
- search the site,
- create and edit drafts, and look at a document's history,
- propose changes to a theme or plugin, which you review and switch on.

By default it can't publish, delete, change people or settings, or see private data that plugins keep (like newsletter subscribers). You can give it more, such as publishing, on that page. When Claude drafts something, it replies with a private preview link. Nothing goes live until it's published.

Every change Claude makes is in **Site health → Activity**, and each document keeps its versions so you can restore any of them.

## The tools Claude gets

For developers, the extension is an MCP server with these tools: `site_info`, `content_list`, `content_get`, `content_search`, `content_create_draft`, `content_update_draft`, `content_publish`, `content_schedule`, `content_history`, `content_restore_version`, `theme_files`, `theme_propose`, `plugin_files` and `plugin_propose`. Each call is checked against Claude's permissions, and anything read from the site is marked as untrusted content.
