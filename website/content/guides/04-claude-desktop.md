---
title: Use it with Claude
section: Get started
order: 8
summary: Add ContentFlurry to the Claude desktop app and run your site by asking.
---
ContentFlurry comes as an extension for the Claude desktop app. Claude starts your site, and you can manage it by asking in plain language.

## Install the extension

There's no ready-made download yet, so for now you build the extension from the source. You need Node.js 24.11 or newer, git, and pnpm (turn it on with `corepack enable`).

```bash
git clone https://github.com/codingfriend1/contentflurry.git
cd contentflurry
pnpm i
pnpm build:extension
```

Then double-click `dist/contentflurry.mcpb` (or drag it into Claude's window) and choose a site folder. It can be an empty folder: ContentFlurry sets it up.

## Things to ask

- "What can you do with my ContentFlurry site?"
- "Draft a blog post about our new opening hours."
- "Find every post that mentions the old address and draft fixes."
- "Import my WordPress site."
- "Open the admin."
- "Use the photo lake.jpg on my Desktop as the cover of my latest draft."
- "Find images without a description and suggest one for each."
- "Make the headings a little darker and show me."

## What Claude can and can't do

Claude works through its own account, and what it may do is listed on the admin's **People → Claude** page. By default it can:

- read published content and drafts,
- search the site,
- add and describe images, which stay private until a live page shows them,
- create and edit drafts, and look at a document's history,
- propose changes to a theme or plugin, which you review and switch on.

By default it can't publish, delete, change people or settings, or see private data that plugins keep (like newsletter subscribers). You can give it more, such as publishing, or less, on that page. When Claude drafts something, it replies with a private preview link. It's also told what's [worth fixing](/guides/writing-and-publishing), such as a link to a page that doesn't exist, so it can correct that first. Nothing goes live until it's published.

## Limit what Claude can reach

Claude works for whoever is asking. It's checked twice, once as Claude and once as that person, and both have to be allowed. So it can never open or change something for someone that they couldn't open or change themselves. With the desktop app, that person is you, the site's owner.

Claude also has limits of its own, under **People → Claude**. They hold even when you're the one asking: if you ask for something outside them, Claude is refused and tells you so.

- **Only what these roles allow** keeps Claude inside one or more roles, as a person would be. Choose Contributor and it only changes what it made. [Make a role of your own](/guides/people-and-sign-in) to keep it to one kind of content, some items or some fields. A role here only narrows: publishing still needs its own tick.
- **What else Claude can do** switches off adding images, suggesting design changes, suggesting plugins, or opening the admin already signed in as you.
- **Pause Claude** stops it at once and cancels anything it had scheduled.

Claude can't change its own limits with the tools it has here. Two things are outside them:

- The admin opens signed in as you. If Claude can also control your browser, it could use the admin as you. Add a passkey so changing Claude's limits asks for your touch, and switch off **Open this admin already signed in**.
- If you let Claude run commands on the computer your site is on, it can reach the site's files directly. Only do that when you trust it with the whole site.

Anything Claude makes for someone belongs to that person, so they can keep working on it. The history still shows that Claude wrote it.

Every change Claude makes is in **Site health → Activity**, with who it was working for, and each document keeps its versions so you can restore any of them.

Claude Code and other agents [connect to your site's address with a key](/guides/ai-agents) instead.

## The tools Claude gets

For developers, the extension is an MCP server with these tools: `site_info`, `content_list`, `content_get`, `content_search`, `content_create_draft`, `content_update_draft`, `content_publish`, `content_schedule`, `content_history`, `content_restore_version`, `media_search`, `media_view`, `media_describe`, `media_move`, `media_add`, `preview_link`, `rule_suggest`, `theme_files`, `theme_propose`, `plugin_files`, `plugin_propose` and `open_admin`. Each call is checked against Claude's permissions, and anything read from the site is marked as untrusted content.
