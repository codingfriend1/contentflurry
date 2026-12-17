---
title: Import from WordPress
section: Use your site
order: 11
summary: Copy a WordPress site in, keeping every old link working.
---
There are two ways, both under **Settings → Import from WordPress**. You don't need a plugin for either.

| | From its address | From an export file |
| --- | --- | --- |
| What you need | The site's address | A file from your WordPress admin |
| Published posts, pages, images and comments | Yes | Yes |
| Drafts, private and scheduled posts | No | Yes |
| Comments waiting for approval | No | Yes |
| Content types such as books | If the old site shows them to apps | Yes |
| Custom fields | No | Yes |
| Time zone | Yes | Worked out from the times of your posts |
| Logo and browser icon | Yes | No |

You can do both, in either order. Only what's new is added the second time, so start with the address and then bring the file for what visitors couldn't see.

## From its address

Enter the site's address, and choose whether to publish what's imported or keep it as drafts. Or ask Claude to "import my WordPress site".

## From an export file

1. In your WordPress admin, open **Tools → Export** ([WordPress's own steps](https://wordpress.org/documentation/article/tools-export-screen/), or [those for WordPress.com](https://wordpress.com/support/export/)).
2. Leave **All content** chosen and choose **Download Export File**. You get a file ending in `.xml`.
3. In ContentFlurry, choose that file. If yours came in parts, choose them all at once.

The file only says where your images are, so keep the old site online until the import is done. If it's already gone, untick **Copy its images**. Posts made that way keep pointing at the old site's images, also if you import again later.

What wasn't public stays that way:

- Private posts are set to **Only my team**, so they're live but [only people who work on your site can open them](/guides/writing-and-publishing#choose-who-can-open-a-page).
- Drafts and posts waiting for review arrive as drafts.
- So do posts with a password, because pages here don't have passwords. To keep one for [members](/guides/members) or your team, choose that before you publish it.
- A scheduled post is scheduled again if you leave **Publish what's published** ticked. If its time has passed, it's a draft.
- Comments waiting for approval still wait. Once [comments](/guides/comments) are on, approve them under **Content → Comments**. WordPress leaves spam out of the file, and what's in its trash stays behind.

The file also holds the IP address of everyone who commented, and your users' usernames and email addresses. None of that is kept, and neither is the file. You choose whether to keep [commenters' email addresses](#comments). Delete your own copy when you're done.

Files from backup plugins, such as All-in-One WP Migration's `.wpress`, can't be used. Those are copies of the whole server, made for putting back into WordPress.

An uploaded file can be up to 110 MB. Import a larger one from a terminal, or export your posts and your pages separately.

## From a terminal

```bash
npx contentflurry import https://example.com
npx contentflurry import https://example.com --drafts
npx contentflurry import https://example.com --no-comments
npx contentflurry import export.xml
npx contentflurry import export.xml --no-images
npx contentflurry import export.xml --no-addresses
```

A terminal can't ask where your [other content types](#other-content-types) and [custom fields](#custom-fields) go, so it does what the admin suggests and says what that was. Every author becomes you. To choose otherwise, import in the admin.

## What comes across

- Posts, pages, categories and tags, with their dates, addresses and descriptions. When a post was last changed comes too, for a theme that says so.
- Who wrote each post and page. See [Who wrote it](#who-wrote-it).
- [Other content types](#other-content-types), such as books.
- [Custom fields](#custom-fields), where you want them.
- [Comments](#comments), if you leave that ticked.
- [Hearts and likes](#hearts-and-likes), if your old site counted them in a custom field.
- Images, in every size WordPress made, stored in your site.
- The order you gave all posts there by hand, such as with a plugin for that, if you haven't [put them in order](/guides/writing-and-publishing#put-all-your-posts-in-order) here.
- The site's name, tagline, logo, browser icon, time zone and main menu, if you haven't set your own. Every post shows the same day as before.
- Formatting, turned into structured content: headings, lists, quotes, tables, video embeds and footnotes. Posts an old plugin kept as Markdown are recognized and formatted too.
- Sound and video players, question-and-answer boxes, definition lists, and tables with merged cells or pictures. These are kept as **HTML blocks**. Files they play still load from the old site, so copy those before you switch it off.
- Old addresses. A new site takes on your old pattern, so posts at `/articles/my-post` stay at `/articles/my-post`. Anything that does move redirects, including image addresses and links with a trailing slash. WordPress's feed and search addresses keep working too.

Scripts, forms and hidden elements are left out, and the import report lists anything it couldn't bring across. You can run the import again: only what's new is added, and what's already here stays as it is.

A file doesn't say which time zone your site used, so the import works it out from the times of your last posts. If that gives hours from UTC instead of a city, the report says so. Choose your city under **Settings → Site** to follow daylight saving.

## Who wrote it

Before anything is copied, the import lists everyone who wrote on the old site, with how much they wrote. For each one, choose:

- **Me**: their posts are yours.
- **Someone already here**: anyone under **People**. It's chosen for you when the names match.
- **A new account**: made with the Writer role and the name visitors knew them by. Nobody can sign in to it until you open it under **People** and make a sign-in link, so you can also leave it as it is, for someone who no longer writes for you.

Every post then says it's by [that person's public name](/guides/people-and-sign-in#the-name-visitors-see), and they can work on their own posts if they sign in. Many sites hide their authors' names. Then you see how much each one wrote and the title of something they did, to recognize them by.

Usernames, email addresses and descriptions stay behind. An import with the command doesn't ask, and everything is yours.

## Other content types

If you wrote something there besides posts and pages, such as books, events or recipes, the import lists each with how many there are. You don't have to make the type first. For each, choose:

- **A new content type**: say what one of them is called, such as "Book". It's made [like one of your own](/guides/content-types#make-a-content-type), keeps the old addresses, and gets its categories and tags.
- **A content type you have**: such as the one from the [Books](/guides/plugins#write-a-book) plugin, or your posts. If it has no place for the text, the summary or the picture, it gets a new field for that. A type in your settings file gets its fields there, so the report says what stayed behind.
- **Leave them behind**.

If you put them in an order by hand, that's listed with your custom fields as **Order**, a number to sort by.

Do you have a plugin for one of these that waits for your approval? The import says so before you start, so you can turn it on first. If you find the plugin later, [it can take over](/guides/content-types#make-a-content-type) the type the import made.

They look like posts until your theme has [a layout for them](/guides/build-a-theme#a-layout-for-each-type). Only their text, fields and pictures come across: what a plugin did with them, such as selling products, stays behind. What visitors couldn't open there, such as a form, is folded away.

## Custom fields

If what you wrote had custom fields, the import lists each one with how many use it and an example. Fields a plugin or theme added to categories and tags are listed too, if you import a file. For each, choose:

- **A new field**: it's added to whatever had it, with the kind that fits what's in it. Change its name or order later under **Content → Content types**.
- **A list of its own**: a content type that your posts link to. It's there for [what your posts were sorted by](#genres-series-and-other-groups).
- **A field you have**: such as the excerpt. It's only filled in where it's empty.
- **Leave it behind**.

Something is chosen for you, from the name and from what's in it. Fields that look like a plugin's own notes, such as a view counter or a rating plugin's totals, are folded away and stay behind unless you say otherwise. Those WordPress keeps for itself aren't listed.

Fields from Advanced Custom Fields keep their name, kind and choices, if you exported **All content**. Its repeating rows and groups stay behind, and the report names them.

Changed your mind? Import the same file again. It fills in what's still empty and leaves what you wrote alone. Your theme decides [where a field shows](/guides/content-types#add-a-field).

### Genres, series and other groups

WordPress themes and plugins can add their own version of categories, such as genres, series or places. Each is listed with your custom fields, with **A new content type** chosen. Say what one of them is called, such as "Genre", and you get:

- **Genres** under **Content**, where you manage them the way you do there, each with its description. Ones that no post uses come along too.
- A field on your posts to pick them from, filled in as it was.
- A page for each that lists its posts, at its old address. Only the old site knows those addresses, so keep it online until the import is done.

If you have a content type they fit, choose that instead. Then also choose where their descriptions go, such as a field called “Short answer”.

Only the owner and managers can work with them, until you [choose who else](/guides/content-types#make-a-content-type).

If you only need a short list to choose from, without pages, pick the **New: Choice** kind instead. You can [make it a list of its own](/guides/content-types#give-choices-a-page-of-their-own) later.

## Hearts and likes

If your old theme or a plugin counted hearts or likes on each post, the count is in the export file. It's listed with your custom fields, with **Hearts in the Reactions plugin** chosen. They then count like the ones people give here, also in a list of what's liked most.

- **Add the [Reactions](/guides/plugins#hearts-likes-and-stars) plugin** to show them, before or after the import.
- **Import again before you switch over**, and only the hearts people gave since are added.
- **Nobody knows who gave the old ones**, so someone who gave one there can give another here.
- **Ratings and numbers of visits** can't come over this way. A count of ratings doesn't say how good they were, and visits are [counted differently here](/guides/readers).

## Comments

Comments arrive as they showed on the old site: the name each person gave, what they wrote and when, with answers under what they answer. Your own answers get a badge. IP addresses, websites and profile pictures stay behind. A name that was really an email address is left out too.

They're stored, but hidden until you turn on [comments](/guides/comments). Pages that were closed to new comments stay closed.

An export file also has the email address each person gave, and you choose whether to keep it. Nobody sees it. It lets someone who signs in here with the same address edit and delete what they wrote, and [hear about answers](/guides/comments#from-wordpress). An import from your site's address can't have these, because WordPress doesn't show them. Comments without one belong to nobody: if someone asks you to delete theirs, remove it under **Content → Comments**. Importing again won't bring it back.

Already imported your posts with an older version? Run the import again and only the comments are added.

## People who get your posts by email

WordPress's export file has no subscribers. Plugins such as MailPoet keep them in tables of their own, and export them as a separate file. [Bring that list over](/guides/subscribers#bring-over-a-list-you-have) under **People → Subscribers**.

## Check the result

The report ends with **Left to do**: what came over but doesn't show yet, such as comments that are off or hearts without their plugin, and what only you know, such as your public name and time zone. If your theme has a design for a page you don't have, you can [make it there](/guides/design-and-menus) too. Each has a button to where you do it.

**Settings → Compare with old site** shows an old page and its new version side by side, so you can check them quickly.

## Addresses

The importer keeps your old pattern when your site has no posts of its own yet and all your old posts share one. If your old addresses had dates in them, posts go to `/blog/…` and the dated addresses redirect.

To change it yourself, go to **Settings → Addresses** and type what comes first for posts, categories or tags, such as `articles`. Live pages move at once and their old addresses redirect.

## HTML blocks

An HTML block is cleaned every time it's shown: scripts, forms, styles and anything else that could harm a visitor are left out, and a frame from another site becomes a link. To change one, choose **Edit as Markdown instead** and edit the part marked `html-block`. Only the owner and managers can add or change HTML blocks. Everyone else, and Claude, can work on the rest of the page around them.

## Your menu

If your WordPress theme built the menu into its own code, WordPress doesn't expose it, so it isn't imported. Set it up under **Content → Menus** instead.
