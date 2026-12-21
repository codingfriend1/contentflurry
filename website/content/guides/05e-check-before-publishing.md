---
title: Check before you publish
section: Write and publish
order: 15
summary: See what could get in a reader's way, and stop it from going live.
---
## See what's worth a look

**Status → Worth a look** lists what could get in a reader's way, and updates as you write:

- **Pictures with no description.** Type what the picture shows right there, and it's saved with the page. People who can't see the picture hear it read out.
- **Links to pages that don't exist** on your site, or that aren't published yet. Links to other sites aren't tested, because that would mean contacting them.
- **Headings that skip a level**, which makes a page hard to follow with a screen reader.

Below those are ideas that help a page do better: a missing summary or cover picture, or a title too long for search results.

It's all advice, unless you make a rule of it.

## Make it a rule

Under **Settings → Before publishing**, choose what has to be right before something goes live, for each kind of page. Pictures with a description, working links, a summary and a few more are ready to turn on. Set each one to:

- **Off**: it's only advice while someone writes.
- **Warn**: whoever publishes reads it first, and can go on.
- **Stop**: nobody can publish until it's right. That counts for you, people who work on your site, Claude, and scheduled posts.

What's live now stays live. A rule counts from the next time something is published, also when you update an old page. If you manage the site, you can always change a rule, and the activity log shows who did.

### A rule of your own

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
