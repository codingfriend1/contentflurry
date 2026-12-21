---
title: Features
section: Concepts
order: 2
summary: What you get, before you add anything.
---
## Write

![The editor with a post about planting garlic, and buttons to preview, save and update it.](../images/write-a-post.png)

- **Drafts of live pages.** Readers see a change only when you publish it.
- **Previews** on your real site, and publishing at a time you pick.
- **The last 30 versions** of each page, to compare and bring back.

[Writing and publishing](/guides/writing-and-publishing)

## Find anything

![The posts of a garden blog in the admin, with search and filters by category and tag.](../images/admin-posts.png)

Search, filter and sort, also with hundreds of posts. [Find and order your posts](/guides/find-and-order)

## Make it yours

- **Two themes** with settings and a live preview, or one of your own.
- **Plugins** for a contact form, hearts, insights, Mailchimp and more.
- **Your own kinds of content**, such as recipes or events.

[Design and menus](/guides/design-and-menus) · [Plugins](/guides/plugins) · [Content types](/guides/content-types)

## Look after people

- **Comments and members** without passwords.
- **New posts by email**, from your own mail account.
- **Little personal data**, no tracking unless you add it, and tools to download or erase someone's details.

[Members](/guides/members) · [Comments](/guides/comments) · [Subscribers](/guides/subscribers)

## Work with Claude

Claude gets its own account, and starts out writing drafts that you publish. [Use it with Claude](/guides/claude-desktop)

## Build on it

```ts
const quick = await content.recipes.find({
  query: { minutes: { $lte: 20 } },
  limit: 3,
});
```

The same calls work in themes and plugins, and other apps have a [web API](/docs/web-api). [Building blocks](/docs/building-blocks)

## Keep it yours

- **One folder** has the whole site: settings, a database file and your pictures.
- **Daily backups**, and one click to go back.
- **A file for WordPress**, or plain files, whenever you want to leave. [How](/guides/export-to-wordpress)

[Backups and restore](/guides/backups)
