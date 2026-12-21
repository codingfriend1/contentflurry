---
title: Who can find your pages
section: Write and publish
order: 16
summary: Keep a page private, choose what search engines show, and let people follow your site.
---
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

## Search on your site

Visitors can search your published pages from the search box, if your theme has one, or at `/search`. Search looks at titles, text and the names of categories, and puts title matches first.

- **Typos are forgiven.** Someone who types “fredom” still finds “freedom”. The words on your own site are the dictionary, so it works in any language, and searches aren't sent anywhere or kept.
- **Something is better than nothing.** When no page has every word, the closest pages are shown, and the page says that's what they are.
- **Show more** adds results below the ones already there.

## Feeds and AI tools

People can follow your site in a feed reader at `/feed.xml`. Each category and tag has its own, at its address plus `/feed.xml`. Your pages point to them, so most readers only need the page's address. The feeds WordPress had for them lead to these.

AI tools can find a short list of your pages and newest posts at `/llms.txt`. It shows only what's public, and leaves out what you've kept out of search engines.
