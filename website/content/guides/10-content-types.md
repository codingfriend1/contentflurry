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

## Call categories something else

Are your categories really books or courses? Choose **Rename** on Categories, and say what one and several are called. Then add fields, such as a cover.

Only the words change. Addresses stay, and themes still call them `categories`. It works for posts, pages and tags too.

## Rename or remove a type

Choose **Rename or remove** on a type you made. The site is backed up before a removal.

### Rename it

Its items, links, roles and rules stay. Its address stays too, until you change it under **Settings → Addresses**. A theme or app that uses the old name needs the new one.

### Remove it

This deletes everything in it for good, along with fields that link to it. You see how much that is, and type the type's name to confirm.

## Types from plugins

A plugin's types are listed beside yours. If both have recipes, you have two lists.
