---
title: Your own fields and content types
section: Manage your site
order: 8
summary: Make types like books and recipes, and add fields to anything you write.
---
## Make a content type

Besides posts and pages, you can write anything that deserves a list of its own, such as books, recipes or case studies. Under **Content → Content types**:

1. Choose **Add a content type**.
2. Say what one of them is called, such as "Book". If several of them have a word of their own, such as "Children", fill that in too.
3. [Add its fields](#add-a-field).

**Books** is now under **Content**, with a title, text, excerpt, picture and date to start from. Each gets a page at `/books/my-book`, and `/books` lists them all, newest first. Change `books` to something else under **Settings → Addresses**. If you'd rather make the list yourself, publish a page at `/books` and it shows instead.

Books look like your posts until your theme has [a layout for them](/docs/layouts). Only the owner and managers can work with them, until you choose **Who works with these**. That goes for Claude's role too.

You can [rename it, move what's in it to another type, or remove it](#rename-combine-or-remove-a-type) later.

### Remove what it doesn't need

A type you made can do without its text, excerpt or cover. Choose **Remove** next to the field under **Content → Content types**. Without any formatted text, the editor has no **Write** and **Details** tabs: everything is in one form, as it is for categories and tags. That suits a list of short things, such as questions with a one-line answer.

What was written in a removed field is kept, and **Bring back** under **Removed** shows it again. The title, address and date stay, since lists and links go by them.

## Add a field

Posts and pages come with a title, a text, a cover and a few more. Categories and tags start with only a name. Add your own under **Content → Content types**, such as a subtitle, a reading level or an event date:

1. Choose **Add a field** next to the type, such as Posts.
2. Give it a name and choose its kind: short, long or formatted text, a number, money, yes or no, a choice, a date, a web address, an image, or a link to other content. Money asks which currency, such as USD, and you type amounts the usual way, such as 12.50.
3. Save it. It's now in every post, under **Details**. Formatted text is next to the main text. Categories and tags have no tabs, so it's with the rest.

It's a field like any other from then on: it has drafts and history, Claude and the [web API](/docs/web-api) can read it, and a [rule](/guides/check-before-publishing#make-it-a-rule) can ask for it before publishing. What's in it is public once the post is, like its title. Only the owner and managers add and change fields.

**For something like a phone number, tick Sensitive.** It's then only for people whose role opens the item. Visitors, your theme, search and feeds never get it, and an image in it doesn't open to anyone. Claude, keys and plugins get it only when you allow that one field by name: in a role for Claude or a key, and on the **Plugins** page for a plugin. You can tick or clear it later. The title and the address can't be sensitive, because they're how people tell items apart.

**To show a field on your site, your theme needs to know about it.** The Content types page shows the name a theme uses, such as `in_short`. Ask Claude to put it where you want it, or [do it yourself](/docs/layouts#fields-the-owner-added).

You can change a field's name, hint and choices later, but not its kind. If you remove one, it leaves the editor and your site, and what was written in it is kept. **Bring back** under **Removed** shows it again.

## Give choices a page of their own

A field with choices is good for a short list, such as a level. Once you want to say something about each choice, or show everything that has it, make it a list of its own. Open the field under **Content → Content types** and, under **Make it a list of its own**, say what one of them is called, such as "Genre".

- Each choice becomes an item under **Content**, where you add to them and describe them, the way you do with categories.
- Each gets a page, such as `/genres/crime`, that shows what you wrote about it and then its posts.
- Your posts keep what was chosen, also in drafts and older versions.

You can also use a type you already have. Anything there with the same title is used as it is.

This can't be turned back. It also doesn't work while a role or a publishing rule goes by what's chosen in the field, so take that out first. The message says which one.

## Call categories something else

If your categories are books, courses or albums, let them be that. Under **Content → Content types**, choose **Rename** on Categories, and say what one and several are called, such as "Book" and "Books". Everyone who works on the site sees those words from then on. Then [add fields](#add-a-field) to them, such as a cover and a link to buy it, so everything about a book is in one place, with its posts.

Only the words change: addresses stay as they are, and a theme still calls them `categories`. It works for posts, pages and tags too, and you can go back any time.

## Rename, combine or remove a type

Under **Content → Content types**, choose **Rename, move or remove** on a type you made. Only the owner and managers can.

**Rename it.** Everything in it stays, and so do the links to it and the roles and rules about it. Its pages keep their address, such as `/books/…`, until you change that under **Settings → Addresses**. A theme layout or an app that uses the old name, such as `books`, needs the new one.

**Move everything to another type.** Use this when you have two that should be one, or when a plugin brings a better one than you imported into.

1. Choose the type to move to, then **Choose the fields**.
2. Say where each field goes: a field there, a new one like it, or nowhere. What you leave out is gone for good.
3. Move them. If something doesn't fit the field you chose, you're told which, and nothing has moved.

Drafts, history, comments, authors and dates come along. What's live stays live, and old addresses redirect. If something there already has the same address, the one you move gets a number after it, such as `/books/dune-2`. Fields that link to the old type link to the new one.

Who can work with them follows the type they're in now. Moving private drafts into Posts, for example, lets everyone who edits posts see them.

You can also move all your posts this way, or the items of a plugin's type. Pages, categories and tags can't move, because other parts of the site count on them. To move only some items, add them to the other type by hand for now.

**Remove it.** This deletes everything in it for good, also what's in the trash, along with any field that links to it. You see how much that is, and type the name of the type to confirm.

The site is backed up before a move or a removal. Bringing that backup back undoes it, with everything else since.

## Plugins and code can bring types too

A plugin's types are its own, beside yours. If it brings recipes and you have some already, there are two lists. The plugin can still work with yours if you allow it, and you stay the one who decides what fields they have. To have one list, [move everything](#rename-combine-or-remove-a-type) from one to the other.

Do you keep your site's files in Git? Then [describe your types in code](/docs/content-types). Change those in the file, not in the admin.
