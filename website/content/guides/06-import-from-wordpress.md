---
title: Import from WordPress
section: Use your site
order: 11
summary: Copy a WordPress site in, keeping every old link working.
---
The importer reads any WordPress site's public API, so you don't need a plugin or a WordPress login.

## In the admin

Go to **Settings → Import from WordPress**, enter the site's address, and choose whether to publish what's imported or keep it as drafts. Or ask Claude to "import my WordPress site".

## From a terminal

```bash
npx contentflurry import https://example.com
npx contentflurry import https://example.com --drafts
npx contentflurry import https://example.com --no-comments
```

## What comes across

- Posts, pages, categories and tags, with their dates and addresses.
- Authors: the name your old site shows and what it says about them, if it shares that. Many sites hide it, and then the report says so. Usernames and accounts stay behind.
- [Comments](#comments), if you leave that ticked.
- Images, in every size WordPress made, stored in your site.
- The site's name, tagline, logo, browser icon, time zone and main menu, if you haven't set your own. Every post shows the same day as before.
- Formatting, turned into structured content: headings, lists, quotes, tables, video embeds and footnotes.
- Sound and video players, question-and-answer boxes, definition lists, and tables with merged cells or pictures. These are kept as **HTML blocks**. Files they play still load from the old site, so copy those before you switch it off.
- Old addresses. A new site takes on your old pattern, so posts at `/articles/my-post` stay at `/articles/my-post`. Anything that does move redirects, including image addresses and links with a trailing slash. WordPress's feed and search addresses keep working too.

Scripts, forms and hidden elements are left out, and the import report lists anything it couldn't bring across. You can run the import again: only what's new is added, and what's already here stays as it is.

If the old site's clock was set as hours from UTC instead of a city, the report says so. Choose your city under **Settings → Site** to follow daylight saving.

## Comments

Comments arrive as they showed on the old site: the name each person gave, what they wrote and when, with answers under what they answer. Your own answers get a badge. WordPress never gives email addresses to the importer, and we leave behind the rest it offers: websites and profile pictures. A name that was really an email address is left out too.

They're stored, but hidden until you turn on [comments](/guides/comments). Pages that were closed to new comments stay closed.

Nobody's account is attached to an imported comment, so its writer can't delete it here. If someone asks you to, remove it under **Content → Comments**. Importing again won't bring it back.

Already imported your posts with an older version? Run the import again and only the comments are added.

## Check the result

**Settings → Compare with old site** shows an old page and its new version side by side, so you can check them quickly.

## Addresses

The importer keeps your old pattern when your site has no posts of its own yet and all your old posts share one. If your old addresses had dates in them, posts go to `/blog/…` and the dated addresses redirect.

To change it yourself, go to **Settings → Addresses** and type what comes first for posts, categories or tags, such as `articles`. Live pages move at once and their old addresses redirect.

## HTML blocks

An HTML block is cleaned every time it's shown: scripts, forms, styles and anything else that could harm a visitor are left out, and a frame from another site becomes a link. To change one, choose **Edit as Markdown instead** and edit the part marked `html-block`. The owner and managers can add or change HTML blocks, and so can a role with **Use raw HTML blocks** ticked. Everyone else, and Claude, can work on the rest of the page around them.

## Your menu

If your WordPress theme built the menu into its own code, WordPress doesn't expose it, so it isn't imported. Set it up under **Content → Menus** instead.
