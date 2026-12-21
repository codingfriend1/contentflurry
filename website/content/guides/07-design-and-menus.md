---
title: Design and menus
section: Manage your site
order: 1
summary: Change how your site looks, with no code.
---
## Customize your theme

Open **Design → Customize**. A preview shows your home page as you change things. Each theme has its own settings:

| Theme | What it's like | What you can change |
|---|---|---|
| **Editorial** | A magazine, with a lead story and topics | Three color sets, the header, the home page and the article width |
| **Starter** | A plain blog that puts words first | Every color, checked for readability, and the font |

Both can turn dark for visitors whose device is. Check first that your logo shows on both.

Settings stay with their theme, so they're back when you switch back. **Reset to defaults** starts over.

## Plugin places

Your theme has places where plugins show. The built-in themes have four: the top and bottom of every page, and the start and end of every article.

Open **Design → Plugin places** to change them:

- **Move** a plugin by its dots, or with its menu and arrows. It changes right away.
- **Hide** it by picking **Nowhere**. Nothing it collected is lost.
- **Choose its options**, such as how many posts a list has.
- **Show once more** puts it in a second place, with other options.

**Only on one page?** Hide it here, and add it to that page's text with [**+ Block**](/guides/the-editor#blocks).

If you switch to a theme without one of your places, its plugins wait under **Not showing**, and **Home** tells you.

## Menus

Open **Content → Menus**:

1. Add a link, with a label and an address or a page from the list.
2. Drag it where you want it. Indent it to make a dropdown.
3. **Preview** it on your real site, then publish.

## Switch themes

**Design** shows every theme you have, each with your own home page. Preview one, switch, and switch back any time. Your content stays.

## Get a theme from npm

Anyone can publish a theme on npm, a public library of code.

1. Find one among the [ContentFlurry themes on npm](https://www.npmjs.com/search?q=keywords:contentflurry-theme), and copy its name.
2. Paste it under **Design → Get a theme from npm**, and choose **Look it up**. Nothing changes yet.
3. See your site in it, and who made it. Then choose **Use this theme**.

> **Use only themes from people you trust.** ContentFlurry doesn't check them. A theme can't see drafts, files, passwords or who your visitors are, but it decides everything visitors see. It can also show pictures from other sites, which then see your visitors' addresses.

## Update your theme

The built-in themes update with ContentFlurry. If yours is older, **Home** says so:

1. Choose **See the update** to read what's new and preview it.
2. Choose **Update theme**. Your content, menus and settings stay.
3. Changed your mind? Choose **Go back**.

For a theme from npm, choose **Check for a new version**.

**Did Claude change your theme?** Those changes come along. If both changed the same lines, you choose: ask Claude to combine them, or use the new version without its changes.

To make your own, [build a theme](/docs/first-theme).
