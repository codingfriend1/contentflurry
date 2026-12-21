---
title: Your own fields and content types
section: Manage your site
order: 9
summary: Make types like books and recipes, and add fields to anything you write.
---
Everything here is under **Content → Content types**. Only the owner and managers can change it.

Do you keep your site in Git? [Describe your types in code](/docs/content-types) instead.

## Make a content type

1. Choose **Add a content type**.
2. Say what one is called, such as "Book".
3. [Add its fields](#add-a-field).

You get **Books** under **Content**, a page for each at `/books/my-book`, and a list of them all at `/books`.

- **Another address?** Change it under **Settings → Addresses**.
- **Your own list page?** Publish a page at `/books`, and it shows instead.
- **Another look?** They look like posts until your theme has [a layout for them](/docs/layouts).
- **Someone else to write them?** Choose **Who works with these**. That goes for Claude too.

**Don't need the text, excerpt or cover?** Choose **Remove** next to it. Without formatted text, the whole item is one short form.

## Add a field

1. Choose **Add a field** next to a type, such as Posts.
2. Name it and choose its kind: text, a number, money, yes or no, a choice, a date, a web address, an image, or a link to other content.
3. Save it. It's now in every post, under **Details**.

**To show it on your site**, your theme has to know about it. Ask Claude to put it where you want it, or [do it yourself](/docs/layouts#fields-the-owner-added). The page shows the name a theme uses, such as `in_short`.

You can change its name, hint and choices later, but not its kind.

> **Removed one by mistake?** What was written in it is kept. Choose **Bring back** under **Removed**.

### Keep a field private

A field is public once its post is. For something like a phone number, tick **Sensitive**. Then:

- visitors, themes, search and feeds never get it
- Claude, keys and plugins get it only when you allow that field by name

## Give choices a page of their own

When you want to say something about each choice, open the field and use **Make it a list of its own**. Say what one is called, such as "Genre".

Each choice becomes an item under **Content**, with a page such as `/genres/crime` that lists its posts. Your posts keep what was chosen.

> This can't be turned back. If a role or a publishing rule uses the field, take that out first.

## Call categories something else

Are your categories really books or courses? Choose **Rename** on Categories, and say what one and several are called. Then add fields, such as a cover.

Only the words change. Addresses stay, and themes still call them `categories`. It works for posts, pages and tags too.

## Rename, combine or remove a type

Choose **Rename, move or remove** on a type you made. The site is backed up before a move or a removal.

### Rename it

Its items, links, roles and rules stay. Its address stays too, until you change it under **Settings → Addresses**. A theme or app that uses the old name needs the new one.

### Move everything to another type

Use this when two types should be one, or a plugin brings a better one.

1. Choose the type to move to, then **Choose the fields**.
2. Say where each field goes. What you leave out is gone for good.
3. Move them. If something doesn't fit, nothing moves, and you're told what.

Drafts, history, comments and dates come along, and old addresses redirect.

> **Check who can see them.** Private drafts you move into Posts can be read by everyone who edits posts.

You can move posts and a plugin's items too, but not pages, categories or tags.

### Remove it

This deletes everything in it for good, along with fields that link to it. You see how much that is, and type the type's name to confirm.

## Types from plugins

A plugin's types are listed beside yours. If both have recipes, you have two lists. To have one, [move everything](#move-everything-to-another-type).
