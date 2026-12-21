---
title: Use it with Claude
section: Get started
order: 9
summary: Add ContentFlurry to the Claude desktop app and run your site by asking.
---
ContentFlurry comes as an extension for the Claude desktop app. Claude starts your site, and you can manage it by asking in plain language.

## Install the extension

Want Claude to build a site for you, and you don't code? [Start here instead](/guides/build-with-claude). It needs no extension.

1. **[Download the extension](/downloads/contentflurry.mcpb)** (about 10 MB, for Mac and Windows).
2. Open the file. Claude shows what it is and asks whether to install it.
3. Choose a folder for your site. It can be an empty one: ContentFlurry sets it up.

If opening the file does nothing, go to **Settings → Desktop app** in Claude, choose **Manage** next to **Extensions**, then **Advanced settings → Install Extension…**, and pick the file.

There's nothing else to install. Claude may say that the extension isn't checked by Anthropic, since it comes from this website. You can also [build it from the source](https://github.com/codingfriend1/contentflurry/tree/main/packages/desktop).

**To update it,** download it again and open it the same way. Your site stays in its folder.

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

Claude works through its own account, and what it may do is listed on the admin's **Staff → Claude** page. By default it can:

- read published content and drafts,
- search the site,
- add and describe images, which stay private until a live page shows them,
- create and edit drafts, and look at a document's history,
- propose changes to a theme or plugin, which you review and switch on.

It can't publish, change people or settings, or see private data that plugins keep (like messages from your contact form). You can change its role so it publishes. It can never delete. When Claude drafts something, it replies with a private preview link. It's also told what's [worth fixing](/guides/check-before-publishing), such as a link to a page that doesn't exist, so it can correct that first. Nothing goes live until it's published.

## Limit what Claude can reach

Claude works for whoever is asking. It's checked twice, once as Claude and once as that person, and both have to be allowed. So it can never open or change something for someone that they couldn't open or change themselves. With the desktop app, that person is you, the site's owner.

What Claude itself can do is a role, like a person's. It holds even when you're the one asking: if you ask for something its role doesn't open, Claude is refused and tells you so.

- **Staff → Claude** shows which roles it has. A new site gives it one called **Claude**, which drafts your usual content, adds images, and suggests changes to your theme and plugins.
- **Change the Claude role** to open more or less. To let it publish posts, add a permission that writes posts with **Published** ticked. To keep it to one kind of content, some items or some fields, see [your own roles](/guides/people-and-sign-in#your-own-roles). A new kind of content is closed to Claude until you open it.
- **Pause Claude** stops it at once and cancels anything it had scheduled.

Whatever its role says, Claude can't delete anything, manage people, choose which theme or plugins run, or do something that asks for a passkey.

Claude can't change its own limits with the tools it has here. Two things are outside them:

- The admin opens signed in as you. If Claude can also control your browser, it could use the admin as you. Add a passkey so changing its role asks for your touch, and choose **Stop Claude opening it** under **Staff → Claude**.
- If you let Claude run commands on the computer your site is on, it can reach the site's files directly. Only do that when you trust it with the whole site.

Anything Claude makes for someone belongs to that person, so they can keep working on it. The history still shows that Claude wrote it.

Every change Claude makes is in **Site health → Activity**, with who it was working for, and each document keeps its versions so you can restore any of them.

Claude Code and other agents [connect to your site's address with a key](/guides/ai-agents) instead.

## The tools Claude gets

This part is for developers. The extension is an MCP server with these tools: `site_get`, `content_find`, `content_get`, `content_search`, `content_create`, `content_update`, `content_publish`, `content_schedule`, `content_versions`, `content_restore`, `media_find`, `media_get`, `media_update`, `media_move`, `media_tag`, `media_create`, `content_preview`, `rules_suggest`, `theme_files`, `theme_propose`, `plugins_files`, `plugins_propose` and `admin_open`. Each call is checked against Claude's roles, and anything read from the site is marked as untrusted content.
