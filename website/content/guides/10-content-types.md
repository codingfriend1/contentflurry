---
title: Your own fields and content types
section: Build
order: 21
summary: Make types like books and recipes, and add fields to anything you write.
---
## Make a content type

Besides posts and pages, you can write anything that deserves a list of its own, such as books, recipes or case studies. Under **Content → Content types**:

1. Choose **Add a content type**.
2. Say what one of them is called, such as "Book". If several of them have a word of their own, such as "Children", fill that in too.
3. [Add its fields](#add-a-field).

**Books** is now under **Content**, with a title, text, excerpt, picture and date to start from. Each gets a page at `/books/my-book`, and `/books` lists them all, newest first. Change `books` to something else under **Settings → Addresses**. If you'd rather make the list yourself, publish a page at `/books` and it shows instead.

Books look like your posts until your theme has [a layout for them](/guides/build-a-theme#a-layout-for-each-type). Only the owner and managers can work with them, until you choose **Who works with these**. That goes for Claude's role too.

You can [rename it, move what's in it to another type, or remove it](#rename-combine-or-remove-a-type) later.

### Remove what it doesn't need

A type you made can do without its text, excerpt or cover. Choose **Remove** next to the field under **Content → Content types**. Without any formatted text, the editor has no **Write** and **Details** tabs: everything is in one form, as it is for categories and tags. That suits a list of short things, such as questions with a one-line answer.

What was written in a removed field is kept, and **Bring back** under **Removed** shows it again. The title, address and date stay, since lists and links go by them.

## Add a field

Posts and pages come with a title, a text, a cover and a few more. Categories and tags start with only a name. Add your own under **Content → Content types**, such as a subtitle, a reading level or an event date:

1. Choose **Add a field** next to the type, such as Posts.
2. Give it a name and choose its kind: short, long or formatted text, a number, money, yes or no, a choice, a date, a web address, an image, or a link to other content. Money asks which currency, such as USD, and you type amounts the usual way, such as 12.50.
3. Save it. It's now in every post, under **Details**. Formatted text is next to the main text. Categories and tags have no tabs, so it's with the rest.

It's a field like any other from then on: it has drafts and history, Claude and the [web API](/guides/web-api) can read it, and a [rule](/guides/writing-and-publishing#make-it-a-rule) can ask for it before publishing. What's in it is public once the post is, like its title. Only the owner and managers add and change fields.

**For something like a phone number, tick Sensitive.** It's then only for people whose role opens the item. Visitors, your theme, search and feeds never get it, and an image in it doesn't open to anyone. Claude, keys and plugins get it only when you allow that one field by name: in a role for Claude or a key, and on the **Plugins** page for a plugin. You can tick or clear it later. The title and the address can't be sensitive, because they're how people tell items apart.

**To show a field on your site, your theme needs to know about it.** The Content types page shows the name a theme uses, such as `in_short`. Ask Claude to put it where you want it, or [do it yourself](/guides/build-a-theme#fields-the-owner-added).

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

## Describe a type in code

The admin is the easy way. If you keep your site's files in Git, or want full control over a type's fields and address, describe it under `content` in `contentflurry.config.ts`. Each key is what code calls several of them, such as `events`:

```ts
import { f } from "@contentflurry/schema";

export default {
  site: { defaultLocale: "en", locales: ["en"] },
  theme: "./theme",
  plugins: [],
  content: {
    events: {
      label: "Events",
      one: "Event",
      url: "/events/:slug",
      titleField: "title",
      fields: {
        title: f.text({ required: true }),
        slug: f.slug({ from: "title", unique: true, required: true }),
        startsAt: f.datetime({ indexed: true }),
        place: f.text(),
        cover: f.media({ accept: ["image/*"] }),
        description: f.richText(),
      },
    },
  },
};
```

Restart the site and **Events** appears under **Content**, with a form built from its fields. Change its fields in this file, not in the admin.

A plugin can bring types too. If you already made a type with the same name in the admin, and the plugin's has pages, the plugin takes it over: everything you wrote stays, at the same address, and fields the plugin doesn't have stay as your own. You're told before you turn it on.

## What a type can say

| | What it does |
|---|---|
| `label`, `one` | What the admin calls several and one, such as "Events" and "Event". Left out, they're made from the key |
| `titleField` | The field that names an item in lists and search |
| *(nothing)* | Private: only people who manage the site can read them, such as messages from a form |
| `public: true` | Anyone can read the live ones, and themes can show them, though they have no pages of their own |
| `url: "/events/:slug"` | Each one has a page at that address, so they're public too |
| `single: true` | There's only one, such as a footer. It has no `url` |
| `fields` | Its fields, below. `indexed: true` lets a theme or plugin filter and sort by one |
| `personal` | Each item is about one person, such as an order: `{ emailField, otherFields, deleteAfterDays, keepForTax }`. Those fields go when the person asks to be erased, or `deleteAfterDays` after the item last changed. `keepForTax` names fields the law needs kept longer |

## Field kinds

| Field | For |
|---|---|
| `f.text()` | A line of text, or many with `{ multiline: true }` |
| `f.richText()` | Formatted text with the visual editor |
| `f.slug()` | The address part, filled from another field with `{ from: "title" }` |
| `f.number()`, `f.int()`, `f.boolean()` | Numbers and yes/no |
| `f.money({ currency: "USD" })` | An amount, such as a price. It's saved in cents (or the currency's smallest unit), so 12.50 is `1250`, and people type and see 12.50. Show it with `formatMoney(doc.price, "USD")` |
| `f.choice({ draft: "Draft", final: "Final" })` | One of a few, with the words people see. `f.choice(["S", "M"])` works when those are the same. Add `many: true` for any number of them |
| `f.datetime()` | A date and time |
| `f.url()` | A checked web address |
| `f.media()` | An image or file from the media library |
| `f.reference("categories", { many: true })` | Links to other items |

Every field takes a `label` and a `help` text for the form. Text, numbers, yes/no and choices take a `default`, which new items start with. [Plugins](/guides/build-a-plugin#let-the-owner-change-things) and [themes](/guides/build-a-theme) describe their settings with the same fields.

Add `{ indexed: true }` to fields you sort or filter by, and `{ required: true }` or `{ unique: true }` where needed.

Add `{ sensitive: true }` to what visitors must never see, such as `phone: f.text({ sensitive: true })`. A theme doesn't get it, so a page can't show it by mistake. A plugin needs [a permission for that field](/guides/build-a-plugin#sensitive-fields).

## Change a type later

Change the fields in the settings file and restart the site. What people already wrote is never thrown away.

**Give a field a new name.** Say what it was called before, or the site takes it for a new, empty field:

```ts
venue: f.text({ renamedFrom: "place" }),
```

At the next start, everything under `place` moves to `venue`: what's live, drafts and the history. Roles, publishing rules and saved views that name the field follow. ContentFlurry makes a backup first. Your theme's files still say the old name, so change it there too. You can leave `renamedFrom` in or take it out once every copy of your site has started with it.

**Give a field another shape.** These changes lose nothing, so they happen by themselves, also after a backup:

| From | To |
|---|---|
| One reference or image | Several, with `many: true` |
| Several, when an item has no more than one | One |
| `f.text()` | `f.richText()` |
| `f.number()` | `f.text()` |
| `f.text()`, when it's only a number | `f.number()` |

**Take a field or a type out, or make any other change.** What was there stays saved, but it no longer shows. **Site health** lists it, with how many items have it and how to get it back: put the field back, or add `renamedFrom` to the one that replaced it.

**Make a field required.** What's live stays live. The next time someone publishes an item without it, they're asked to fill it in.

`renamedFrom` is for types in your settings file. It does nothing in a plugin's types yet.

To show your type on the site, give it [a layout in your theme](/guides/build-a-theme#a-layout-for-each-type).
