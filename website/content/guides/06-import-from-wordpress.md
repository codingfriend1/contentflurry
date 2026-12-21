---
title: Import from WordPress
section: Getting started
order: 5
summary: Copy a WordPress site in, with its old addresses.
---
Go to **Settings → Import from WordPress**. You don't need a plugin. You can also [go back](/guides/export-to-wordpress).

## Two ways

Start with the address. Then bring the file, for what visitors can't see.

| | From its address | From an export file |
|---|---|---|
| Published posts, pages, images and comments | Yes | Yes |
| Drafts, private and scheduled posts | No | Yes |
| Comments waiting for approval | No | Yes |
| Custom fields | No | Yes |
| Content types such as books | If the old site shows them | Yes |
| Logo and browser icon | Yes | No |

You can run either again. Only what's new is added.

### From its address

Enter the address, and choose whether to publish or keep everything as drafts. Or ask Claude to "import my WordPress site".

### From an export file

1. In WordPress, open **Tools → Export** ([steps](https://wordpress.org/documentation/article/tools-export-screen/), or [for WordPress.com](https://wordpress.com/support/export/)).
2. Leave **All content** chosen, and choose **Download Export File**.
3. In ContentFlurry, choose that `.xml` file. If it came in parts, choose them all.

> **Keep the old site online until you're done.** The file only says where your images are.

The file holds email and IP addresses, so delete your copy afterward. ContentFlurry doesn't keep it.

- **Over 110 MB?** Import it from a terminal.
- **A backup file**, such as `.wpress`, can't be used.

### From a terminal

```bash
npx contentflurry import https://example.com   # from its address
npx contentflurry import export.xml            # or from a file
```

| Add | To |
|---|---|
| `--drafts` | Keep everything as drafts |
| `--no-comments` | Leave out comments |
| `--no-images` | Leave a file's images on the old site |
| `--no-addresses` | Leave out commenters' email addresses |

It makes the choices the admin suggests, says what they were, and makes you the author of everything.

## What comes across

- **Posts, pages, categories and tags**, with dates and descriptions
- **Images**, in every size WordPress made
- **Formatting**: headings, lists, tables, video embeds and footnotes
- **Old addresses.** What moves redirects
- **Your site's name**, tagline, logo, time zone and main menu, if you haven't set your own
- [Authors](#who-wrote-it), [content types](#other-content-types), [custom fields](#custom-fields), [comments](#comments) and [hearts](#hearts-and-likes)

Scripts and forms are left out. The report lists anything it couldn't bring.

**What wasn't public stays that way:**

| In WordPress | Here |
|---|---|
| Private | Live, but [only for your team](/guides/who-can-find-it#choose-who-can-open-a-page) |
| Draft, waiting for review, or with a password | A draft |
| Scheduled | Scheduled again, or a draft if its time has passed |
| Comment waiting for approval | Still waiting, under **Content → Comments** |

## Who wrote it

The import lists everyone who wrote on the old site. For each, choose:

- **Me**: their posts are yours.
- **Someone already here**: anyone under **Staff**.
- **A new account**: a writer with the name visitors knew. Nobody can sign in to it until you make a link for them.

Posts then show [that person's public name](/guides/people-and-sign-in#the-name-visitors-see).

## Other content types

Did you have books, events or recipes? Each is listed with how many there are. Choose:

- **A new content type**: say what one is called, such as "Book". It keeps its addresses.
- **A content type you have**, also one from a plugin.
- **Leave them behind**.

They look like posts until your theme has [a layout for them](/docs/layouts). What a plugin did with them, such as selling, stays behind.

> **Is there a plugin for one of these?** Turn it on before you import. If you find it later, you can [move everything](/guides/content-types#rename-combine-or-remove-a-type) into it.

## Custom fields

Each is listed with an example. Something is already chosen, so change only what you want:

- **A new field**, with the kind that fits.
- **A list of its own**, for [groups like genres](#genres-series-and-other-groups).
- **A field you have**, filled in only where it's empty.
- **Leave it behind**.

Fields from Advanced Custom Fields keep their name, kind and choices. Its repeating rows and groups stay behind, and the report names them.

Changed your mind? Import the same file again. It fills in what's still empty.

### Genres, series and other groups

These are your old site's own kinds of categories. Choose **A new content type** and say what one is called, such as "Genre". You get:

- a list of genres under **Content**
- a field on your posts to pick them from
- a page for each, with its posts, at its old address

Do you only need a short list to choose from? Pick **New: Choice**. You can [give it pages](/guides/content-types#give-choices-a-page-of-their-own) later.

## Hearts and likes

If your old site counted them in a custom field, choose **Hearts in the Reactions plugin**. Then [add that plugin](/guides/hearts-and-related-posts#hearts-likes-and-stars) to show them.

Import again just before you switch over, and the newest hearts are added. Star ratings and visits can't come over.

## Comments

They keep their names, dates and answers. IP addresses, websites and profile pictures stay behind.

**You won't see them until you turn on [comments](/guides/comments).**

With a file, you choose whether to keep the commenters' email addresses. Your site never shows them. They let someone who signs in with the same address edit what they wrote, and [hear about answers](/guides/comments#from-wordpress).

## Email subscribers

They aren't in WordPress's file. Export them from your newsletter plugin, and [bring that list over](/guides/subscribers#bring-over-a-list-you-have).

## Check the result

1. Read **Left to do** at the end of the report. Each line has a button to where you do it.
2. Open **Settings → Compare with old site** to see an old page beside its new one.
3. If the report says your time zone is a number of hours, choose your city under **Settings → Site**.
4. If your menu isn't there, your old theme had it in its code. Make it under **Content → Menus**.

## Addresses

A new site takes on your old pattern, so `/articles/my-post` stays `/articles/my-post`. If your addresses had dates in them, posts go to `/blog/…` and the old ones redirect.

To change it, go to **Settings → Addresses**. Old addresses redirect.

## HTML blocks

Some things have no block of their own here, such as audio players and tables with merged cells. They're kept as **HTML blocks**, and anything that could harm a visitor is left out each time they're shown.

To change one, choose **Edit as Markdown instead**. Only the owner and managers can.

> Sound and video in them still loads from the old site. Copy those files before you switch it off.
