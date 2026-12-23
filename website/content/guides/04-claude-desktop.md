---
title: Use it with Claude
section: Work with AI
order: 1
summary: Connect Claude to your site and run it by asking.
---
Ask for what you want:

- "Draft a blog post about our new opening hours."
- "Find every post that mentions the old address and draft fixes."
- "Suggest a description for each image that has none."
- "Make the headings a little darker and show me."

| Your site | How to connect |
|---|---|
| You don't have one yet | [Let Claude build it](/guides/build-with-claude) |
| It's online | [Add it as a connector](#connect-a-site-that-s-online). There's nothing to install |
| It's only on your computer | [Install the extension](#install-the-extension) |

## Connect a site that's online

1. Open [Claude's connectors](https://claude.ai/customize/connectors), press **+** and choose **Add custom connector**.
2. Type a name, and your site's address with `/mcp` after it, such as `https://annas-garden.com/mcp`. Choose **Add**.
3. Choose **Connect**. Your site opens: sign in if it asks, then choose **Allow** and confirm with your passkey.

Claude then works for you, with the roles under **Staff → Claude**, and never does more than you can. Each person on your team connects their own Claude. To stop, choose **End** under **Your account → AI apps**.

**With a key instead:** make one under **Staff → Outside tools**, and in step 3 choose **API key**, paste it, and have it sent as `Authorization: Bearer`. To stop, end the key.

## Install the extension

This runs a site on your own computer, inside the Claude app.

1. **[Download the extension](/downloads/contentflurry.mcpb)** (about 10 MB, for Mac and Windows).
2. Open the file, and install it.
3. Choose a folder for your site. It can be empty.

**Nothing happens when you open it?** In Claude, go to **Settings → Desktop app**, choose **Manage** next to **Extensions**, then **Advanced settings → Install Extension…**

**To update it**, download it again and open it the same way.

### Why Claude warns you

Claude says that the extension gets access to everything on your computer. That's true of any extension, and Claude has no way to let one ask for less. Anthropic hasn't checked this one.

It's made to work only in the folder you choose, read a picture you ask Claude to add, open your browser, and go online for what you use. Nothing on your computer holds it to that, so install it only if you trust us, or [read the code](https://github.com/codingfriend1/contentflurry/tree/main/packages/desktop).

## What Claude can do

With a connector, Claude's roles or the key's roles decide. With the extension, it's this until you change it:

| Claude can | Claude can't |
|---|---|
| Read what's live and what's a draft | Publish, unless you allow it |
| Write and change drafts | Delete anything |
| Add and describe images | Manage people or settings |
| Suggest changes to your theme and plugins | Choose which theme or plugins run |
| | See private data, such as contact messages |

Each draft comes with a private link to look at it. Everything Claude does is in **Site health → Activity**, and you can go back to an earlier version.

## Limit what Claude can reach

Claude is on your staff list with a role, **AI helper** to start with, and does what its role opens, like a person. It can also never do more than whoever is asking, and it never reaches people, plugins, settings or backups.

- **Change it** under **Staff → Claude**, such as to let it publish posts. [How roles work](/guides/roles-and-teams#make-a-role).
- **Stop it at once** with **Pause Claude**.

## Approve a change Claude asks for

Claude can't change your site's settings by itself. Choose **Let Claude ask** under **Staff → Claude**, and it can ask you for one change at a time: adding a webhook, or sending backups off the server.

1. Ask Claude for the change. It tells you what the site will do.
2. Open **Approvals** at `/admin/approvals` and read it. The words are the site's, not Claude's.
3. Type any secret it needs there, such as a storage key, then choose **Approve with a passkey**.

Each one is made once, and ends after an hour if you don't approve it. Claude can ask for at most 3 at a time.

> **Two things are outside these limits**
>
> - **Your browser.** If Claude can control it, it could use the admin as you. Add a passkey, and choose **Stop Claude opening it** under **Staff → Claude**.
> - **Your computer.** If Claude may run commands where your site is, it can reach the files directly.

## The tools it gets

For developers: the extension is an MCP server. What it reads from your site is marked as untrusted.

| For | Tools |
|---|---|
| The site | `site_get`, `admin_open`, `rules_suggest` |
| Reading | `content_find`, `content_get`, `content_search`, `content_versions` |
| Writing | `content_create`, `content_update`, `content_preview`, `content_restore` |
| Going live | `content_publish`, `content_schedule` |
| Images | `media_find`, `media_get`, `media_create`, `media_update`, `media_move`, `media_tag` |
| Themes and plugins | `theme_files`, `theme_propose`, `plugins_files`, `plugins_propose` |
