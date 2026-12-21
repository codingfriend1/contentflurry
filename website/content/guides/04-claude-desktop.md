---
title: Use it with Claude
section: Work with AI
order: 1
summary: Connect Claude to your site and run it by asking.
---
Claude can write drafts, find things and suggest changes on your site when you ask. How you connect it depends on where your site is:

| Your site | How to connect |
|---|---|
| You don't have one yet, and don't code | [Let Claude build it](/guides/build-with-claude) |
| It's online | [Add it as a connector](#connect-a-site-that-s-online). There's nothing to install |
| It's only on your computer | [Install the extension](#install-the-extension) |

## Connect a site that's online

This is the way we'd choose. The connector reaches your site and nothing on your computer, and the key's role decides what Claude can do there.

1. In your admin, open **Staff → Outside tools** and choose **Make a key**. The **Writer** role is a good start: Claude writes drafts and you publish them. Copy the key, since you see it once.
2. Open [Claude's connectors](https://claude.ai/customize/connectors), press **+** and choose **Add custom connector**.
3. Type a name, and your site's address with `/mcp` after it, such as `https://annas-garden.com/mcp`. Choose **Continue**.
4. Choose **API key**, paste the key, and have it sent as `Authorization: Bearer`. Choose **Add**.

End the key under **Outside tools** at any time, and Claude is out.

## Install the extension

The extension runs a site on your own computer, inside the Claude app. You only need it for a site that isn't online.

1. **[Download the extension](/downloads/contentflurry.mcpb)** (about 10 MB, for Mac and Windows).
2. Open the file. Claude shows what it is and asks whether to install it.
3. Choose a folder for your site. It can be an empty one: ContentFlurry sets it up.

If opening the file does nothing, go to **Settings → Desktop app** in Claude, choose **Manage** next to **Extensions**, then **Advanced settings → Install Extension…**, and pick the file.

You can also [build it from the source](https://github.com/codingfriend1/contentflurry/tree/main/packages/desktop).

**To update it,** download it again and open it the same way. Your site stays in its folder.

### Why Claude warns you

Claude says that the extension gets access to everything on your computer. That's true of any extension: it's a program that runs as you, and Claude has no way to let one ask for less. Anthropic hasn't checked this one either, since it comes from this website.

Here's what it's made to do. Nothing on your computer holds it to that, so install it only if you trust us, or [read the code](https://github.com/codingfriend1/contentflurry/tree/main/packages/desktop).

- It keeps your site in the folder you choose, and works there.
- It reads a picture somewhere else when Claude is asked to add it.
- It opens your browser, for the admin.
- It goes online for what you use, such as looking up a plugin or importing a WordPress site.
- Themes and plugins run in a sandbox, so they can't reach your files.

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

This part is about the extension. With a connector, the key's role decides instead.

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
