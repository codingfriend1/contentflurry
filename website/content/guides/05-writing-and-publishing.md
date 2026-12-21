---
title: Writing and publishing
section: Use your site
order: 11
summary: Drafts, previews, scheduling, versions and the editor.
---
Open **Content** in the admin to see your posts, pages, categories and any types you've added. Search a list, filter it by status, author, category or tag (or find items with no category or tag), tick several items (or the box at the top for everything shown) to publish, unpublish, add or remove a category or tag, or move them to the trash at once, and use **Load more** to see older items. Lists show the categories and tags each item has, so you can see what a change did; choose one to show only the items that have it.

**Quick edit**, beside a title, changes that item right there in the list: its title, what it's filed under, and choices such as **Featured**. If it's live, the button says **Save and publish**, and visitors see the change straight away. If it has changes that aren't live yet, yours waits with them.

When a search or filter is one you need often, choose **Save this view** and give it a name. It stays above the list, for you or for everyone who works on the site.

## Put a series in order

Posts in a category or with a tag go by date. When they're parts of something, such as a course or the chapters of a book, give them an order of your own:

1. Open the category or tag under **Content**. Or choose it above your list of posts, then **Put these in order**.
2. Under **Order of its posts**, drag each post to its place by its handle. With a keyboard, go to the handle and press the up and down arrows.
3. Choose **Save and publish**.

Its page then lists them in your order. Each category and tag has an order of its own, so a post can be third in one and first in another. A post you add later goes at the end. To go by date again, turn off **Use my own order**.

Drafts are in the list too, so you can plan where they go. Your feeds still start with the newest.

## Put all your posts in order

Your home page starts with the newest post. To choose which comes first, and the order of the rest:

1. Under **Content → Posts**, choose **Put all posts in order**.
2. Drag each post to its place by its handle, or use the up and down arrows on it.
3. Choose **Save**. It's live at once.

The built-in themes list them in this order on your home page. A post you add later comes first, until you give it a place. To go by date again, turn off **Use my own order**. It's kept with your site's settings, so you can bring an earlier order back from their history.

## Bring back something you deleted

What you move to the trash comes off the site at once and stays under **Content → Trash** for 30 days. Choose **Restore** there to bring it back as a draft, with its whole history. It isn't put on the site until you publish it. If its address was taken in the meantime, it gets a new one, such as `my-post-2`, and you're told.

**Delete forever** removes it and all its versions before the 30 days are over, and can't be undone. Its images stay in your library, and backups made earlier still have it until they're cleared out.

You see only what you're allowed to delete. Claude and other tools can't delete anything forever.

## The editor

Posts and pages open in a three-tab editor:

- **Write**: the title, the address and the body. The body is a visual editor with headings, lists, quotes, links, images, tables, embeds and footnotes. Press **Focus** next to the body to hide everything else.
- **Details**: the excerpt, cover image, categories, tags and any other fields.
- **Status**: who can open it, publishing now or on a schedule, and the version history.

The address makes itself from the title as you type. Change it if you like: any words work, and they're made into a valid one. If something else has the same address, yours gets a number. Once it's live, a new title leaves the address alone, so links keep working.

When you're ready, press **Publish** at the top. You see the address and who can open it, and then **Publish now** puts it on your site. For something that's live already, the button is **Update** and does it at once.

Prefer Markdown? Choose **Edit as Markdown instead** under the body.

### Images in the text

Choose **Image** above the body to add one. It goes before the paragraph the cursor is in, or after it when you're at its end. Then click it, and a bar above the text says where it goes and how wide it is:

- **Left** or **Right** puts it at that side with the text around it, and some space in between. **Center** puts it in the middle, on its own.
- **Small**, **Medium** and **Large** are about a third, a half and two thirds of the text's width. **Full width** is the whole of it, so there's no room for text beside it.

On a phone there's no room for text beside an image, so it goes between the paragraphs. Drag an image to move it to another paragraph.

In Markdown, it's after the image, alone on its line: `![A boat](/media/…){.right .small}`. Use `.left` or `.right`, and `.small`, `.medium` or `.large`.

### Blocks

Choose **+ Block** above the body, or type `/` on an empty line, for everything you can add. Four blocks make part of a page stand out:

| Block | What it's for | In Markdown |
|---|---|---|
| Callout | A box for a note, a tip or a warning | `::: callout`, `::: callout tip` or `::: callout warning`, then the text, then `:::` |
| Button | A link that's easy to press | `[Sign up](/join){.button}` alone on its line |
| Banner | A title, a sentence and a button together | `::: banner`, then what goes in it, then `:::` |
| Row of features | Short points side by side, one under another on a phone | `::: features`, then a heading and a sentence for each, then `:::` |

You type into them in place. When the cursor is in one, a bar above the text changes it: the kind of callout, where a button goes, or how many features are in the row. Press Enter on an empty line to leave a block.

**Video** shows a YouTube or Vimeo player. Choose it and paste the video's address, or paste the address on an empty line. Any form of it works, also a Short, a live stream, or one shared from a certain minute. In Markdown, it's the address alone on its line. Visitors see a picture with the video's title and a play button, and the player loads from YouTube or Vimeo only when they press it. Until then, neither company learns that someone opened the page. The player is YouTube's private one, which sets no tracking cookies.

Your theme may have blocks of its own in the same list, such as **Key points** in Editorial. In Markdown, that one is `::: key-points`. If you switch to a theme without it, the words stay and look like the rest of the text.

You can also put **what a plugin shows** in the text, such as the contact form. Each plugin that's turned on has its own line in the same list. In Markdown, it's `::plugin contact` alone on its line. It shows once on a page, so it won't come again at the bottom. If the plugin is turned off, visitors see nothing there, and the editor keeps its spot for when it's back.

Your theme decides how they look. They belong to your content, so they stay when you switch themes.

A button without an address doesn't show to visitors. The **Status** tab tells you if you forgot one.

## Drafts and previews

Saving never changes the live site. Each save makes a new draft version. **Preview** opens the real site with your draft in place, and you can click around it: every page shows the draft until you choose **Leave preview**. That also works for things that aren't a page of their own, like a menu.

A preview link works for a day for anyone you send it to, as long as you can still open the draft yourself. If you lose access, so does the link. You can't cancel one link early yet.

## Images

**Content → Images** shows every picture, newest first. Drop files anywhere on that page, paste one, or choose **Add images**. Each can be up to 25 MB. If one can't be added, it says why and the others still arrive.

Choose a picture to see its details beside the others: its description, caption, address, and the pages that use it. **Save and next** is the quick way through many pictures, and the left and right arrow keys move between them. On a phone, a picture opens on a page of its own.

The editor's **Image** button and image fields such as the cover open the same pictures in a window, where you can search, or add a new one without leaving your post.

### Folders, and changing several at once

Point at a picture and tick its corner. Tick more, or hold Shift to take everything in between. Then type a name and choose **Move to folder** or **Add tag**, or choose **Delete**.

A folder is made when its first picture arrives, and it's gone when it's empty. Your folders are above the pictures. Pictures you add while you look at a folder go in it. A picture is in one folder at most, and moving it never changes a page: folders are only for finding things again.

For what cuts across folders, such as a season or a person, use tags. A picture can have up to 30, and you can also type them in its details, with commas between them. Choose a tag above the pictures to see only those, and again to see all. Search looks in tags too. Visitors never see folders or tags.

**Not on any page** shows pictures that no page or draft uses, which is a quick way to tidy up. Look before you delete, because an email or another site can still link to one. Deleting several never takes a picture off a page: those stay, and you see which.

### Choose what stays in view

Designs crop pictures so a list of posts looks tidy, which can cut off a face near the edge. Open the picture and, under **What stays in view**, click the part that matters most. Below it you see the picture cropped wide, square and tall. After you save, it holds everywhere the picture is used.

### Replace or delete an image

Open the picture and choose **Replace or delete**. It lists everywhere the picture is used.

- **Replace everywhere** puts another picture in its place: one you have, or a new one. Live pages change straight away. Changes you haven't published yet stay unpublished. The new picture brings its own description.
- **Remove everywhere and delete** takes it out of every page, then moves it to the trash.

If it's on a page you can't change, that page is left alone and listed, and the picture stays. The same goes for a page that can't be without a picture.

A deleted picture waits under **Content → Trash** for 30 days. Bringing it back puts it in your library, not back on the pages. For that, open a page's history and restore the version from before.

You can delete pictures you added. The owner, managers and editors can delete any. Claude can't replace pictures everywhere or delete them.

### Who can open an image

A new image is private. People who work on your site can see it, and it opens to everyone when a live page uses it. If no live page uses it anymore, it's private again, though a copy someone already loaded can stay in their browser and in shared caches for up to an hour.

To link to an image from an email, another site or your theme's code, open it under **Images** and set **Who can open it** to **Anyone with its address**. The owner, managers and editors can do that.

Everyone whose role opens images can see every image in the library, including ones used only in drafts they can't open. Images from before this worked this way stay open if nothing uses them, because something outside your site may link to them.

## Check it before you publish

**Status → Worth a look** lists what could get in a reader's way, and updates as you write:

- **Pictures with no description.** Type what the picture shows right there, and it's saved with the page. People who can't see the picture hear it read out.
- **Links to pages that don't exist** on your site, or that aren't published yet. Links to other sites aren't tested, because that would mean contacting them.
- **Headings that skip a level**, which makes a page hard to follow with a screen reader.

Below those are ideas that help a page do better: a missing summary or cover picture, or a title too long for search results.

It's all advice, unless you make a rule of it.

### Make it a rule

Under **Settings → Before publishing**, choose what has to be right before something goes live, for each kind of page. Pictures with a description, working links, a summary and a few more are ready to turn on. Set each one to:

- **Off**: it's only advice while someone writes.
- **Warn**: whoever publishes reads it first, and can go on.
- **Stop**: nobody can publish until it's right. That counts for you, people who work on your site, Claude, and scheduled posts.

What's live now stays live. A rule counts from the next time something is published, also when you update an old page. If you manage the site, you can always change a rule, and the activity log shows who did.

For anything else, choose **Make a rule**. Say what must be right and when it counts, and you read it back in plain words before you save it, such as "When “Categories” is Reviews, “Cover” must be filled in." It works with [your own content types](/guides/content-types) and all of their fields.

A rule can ask for more than a filled-in field:

- **Compare**: "Rating" must be between 1 and 5, or "End" must be after "Start".
- **Match text**: it contains, doesn't contain, starts with, ends with or looks like something. In a pattern, `#` is a digit, `@` a letter and `*` anything, so `ABC-###` fits ABC-123. Capitals don't matter.
- **Count**: "Tags" must have at least 2.
- **Look at a related item**: the "Excerpt" of a page's "Parent". It goes by what's live when you publish, and changing the parent later doesn't take the page down.
- **Take either**: tick **One of these is enough**.

You don't have to build it yourself. Ask Claude for "a rule that every review needs a rating", and it suggests one. Plugins can suggest rules too. A suggestion counts for nothing until you turn it on under **Settings → Before publishing**, and you can change it first.

If a field a rule needs is gone, the rule stops counting and says so on that page. It never holds up your whole site.

To find the same problems on pages that are already live, open **Content → Worth fixing**. That's handy after an import from another site.

## Publish or schedule

**Publish** makes the draft live. To pick a date and time instead, save it and use **Status → Publish later**. The time goes by your site's time zone (**Settings → Site**). If you edit a scheduled item before then, your changes go live with it. If someone without publishing rights (like Claude, by default) edits it, the schedule is cancelled, so nothing goes live unreviewed.

A post gets its date when it goes live, and keeps it when you change the post later. To show another date, such as for something you wrote years ago, choose it under **Status → Publish date**.

## Choose who can open a page

In the editor, go to **Status** and look under **Who can open it**:

- **Everyone.** Anyone who visits your site.
- **Only members.** Visitors are asked to sign in. You see this choice once your site has [members](/guides/members).
- **Only my team.** People who work on your site and whose role lets them read it. Use it for notes to each other, or a page you want to see live before anyone else does. This is what WordPress calls a private post.

Everyone else who opens a page for your team sees the ordinary “page not found”, so they can't tell it's there. It's left out of lists, search, the sitemap, the feed and an exported copy of your site, and its images stay private too. It doesn't take comments. A menu you made by hand stays as you made it, so don't name the page there.

A page everyone could open may be kept for up to a minute by a network your host puts in front of your site, such as Hostinger's. So after you make a page private or unpublish it, it can take a minute before it's gone for everyone. Pages for members or your team are never kept.

Once the page is live, the same place has buttons to change it. That counts at once, even with changes waiting to be published. Claude can read these pages to help you, but can't change who opens one.

## Search engines

Under **Details → Search engines** you can give a post or page its own title and description for search results, or ask search engines not to list it. That also takes it out of your sitemap. Leave these empty and your site uses the page's title and its excerpt or first lines, cut at a word near 155 characters, where search results cut it. A category or tag without a description says "Everything about" its name. Search engines also get the dates of each post, the trail to it (your home page, its first category, the post), and on the home page, where your search is. A theme that writes its own description keeps it.

Hiding a page only asks search engines to leave it out. Anyone with the address can still open it. To keep a page private, [choose who can open it](#choose-who-can-open-a-page) or leave it as a draft.

## Feeds and AI tools

People can follow your site in a feed reader at `/feed.xml`. Each category and tag has its own, at its address plus `/feed.xml`. Your pages point to them, so most readers only need the page's address. The feeds WordPress had for them lead to these.

AI tools can find a short list of your pages and newest posts at `/llms.txt`. It shows only what's public, and leaves out what you've kept out of search engines.

## Versions

Every save is a version. **Status → History** lists them with who made each one. Restore any version as a new draft, then publish it. The site keeps the last 30 versions of each document, and never deletes the live one, the current draft, or a scheduled one.

## Search on your site

Visitors can search your published pages from the search box, if your theme has one, or at `/search`. Search looks at titles, text and the names of categories, and puts title matches first.

- **Typos are forgiven.** Someone who types “fredom” still finds “freedom”. The words on your own site are the dictionary, so it works in any language, and searches aren't sent anywhere or kept.
- **Something is better than nothing.** When no page has every word, the closest pages are shown, and the page says that's what they are.
- **Show more** adds results below the ones already there.

In the admin, press ⌘K (Ctrl+K on Windows) to find a page by its title, or by words in its text once it's published.
