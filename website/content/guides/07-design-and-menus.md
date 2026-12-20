---
title: Design and menus
section: Use your site
order: 12
summary: Your theme's settings, menus and switching themes, with no code.
---
## Customizing your theme

**Design** opens your current theme, with a preview of your home page. **Customize** shows the settings your theme offers, and each theme chooses its own. Editorial offers three color sets made for it and checked for readability, plus layout choices such as a centered header, topics on the home page and the article width. It can also switch to dark colors for visitors whose phone or computer is set to dark. That's off until you turn it on, so check that your logo shows on both first. Starter lets you pick each color, with a readability check, and a body font. The preview beside the settings shows your home page as you change them. Fonts are hosted with your site, so visitors' browsers never contact another company.

Each theme keeps its own settings. Switch to another theme and back, and your settings for it come back. A theme you've customized shows "Your settings are saved", with **Erase settings** to start it from its defaults again. **Reset to defaults** on the Customize page does the same for the theme in use. Old settings stay in the design's history, so you can restore them.

## Plugin places

Your theme has a few named places where plugins can show. Both built-in themes have four: the top of every page, the start of every article, the end of every article and the bottom of every page. Each plugin starts in a place that suits it, so there's nothing to set up.

To change that, open **Design → Plugin places**. It lists each place and what's in it, beside a preview of your site.

- **Drag** a plugin by its dots to another place, or above or below another plugin. It changes on every page as soon as you let go. Places it doesn't fit are dimmed, and Escape puts it back.
- **Or use its menu and arrows**, which do the same from a keyboard.
- **Options** shows for plugins that let you choose something for each place, such as how many posts a list has.
- **Show once more** puts a plugin with options in another place too, with other choices. Pick **Nowhere** to take that one away again.
- **Hide** a plugin by dragging it to **Not showing** or picking **Nowhere**. It waits under **Not showing** and nothing it collected is lost.

Some plugins only offer the places they fit. Related posts needs an article, and the contact form shows only on your contact page.

To show a plugin on one page only, hide it here, then put it in the text of that page with [**+ Block**](/guides/writing-and-publishing#blocks).

Your choices stay when you switch themes. If the new theme doesn't have a place, its plugins wait under **Not showing**, and **Home** and **Design** tell you so you can pick another. If you switch back, they return to where they were.

## Menus

**Content → Menus** edits your site's main menu. Each link has a label and an address, and you can pick a page from a list. Drag a link by its handle to move it (a link moves with its dropdown items), or use the arrow keys. Indent a link to put it in a dropdown under the one above. **Preview draft** shows the draft menu on your real site before you publish it.

## Themes

Below your current theme, **Design** shows your site's own theme and the themes that come with ContentFlurry, each with a live preview of your home page, plus any versions Claude has proposed. Switching keeps all your content. You can preview a version, switch to it, and switch back at any time. Your theme's own folder always stays as the original, so there's always a way back.

ContentFlurry comes with two themes:

- **Editorial**: a magazine-style home page with a lead story, topics and your latest articles, with older ones behind **Show more**. Articles have large pictures, and long ones get a table of contents.
- **Starter**: a plain blog that puts the words first, with dates in the margin and small pictures. You choose each color yourself. It's also a good starting point for your own theme.

### Get a theme from npm

npm is a public library of code where anyone can publish a theme.

1. Open the [ContentFlurry themes on npm](https://www.npmjs.com/search?q=keywords:contentflurry-theme) and copy the name of the one you want.
2. Open **Design**, paste it under **Get a theme from npm** and choose **Look it up**. Nothing changes on your site yet.
3. Look at your own site in it, and read who made it and what it can do. If you trust them, choose **Use this theme**. ContentFlurry asks for your passkey first, unless you used it in the last five minutes.

You need to be someone who manages the site. ContentFlurry doesn't check these themes. They can't see drafts, files, passwords or who your visitors are. But a theme decides everything visitors see, and it can show pictures from other sites, which then see your visitors' addresses. So use only ones from people you trust.

The theme stays on the Design page when you switch to another one. **Remove** takes it off the list, and keeps your settings for it in case you add it again.

### Updating your theme

New versions of these themes arrive when you update ContentFlurry. If your site uses an older copy, **Home** and **Design** say so. Choose **See the update** to read what's new and preview your site with it. Visitors see nothing until you choose **Update theme**. Your content, menus and theme settings stay as they are, and **Go back** on the Design page returns to the version before.

For a theme from npm, choose **Check for a new version**. If **Check for new versions** is on under **Site health → Updates**, your site also looks once a day. Nothing changes until you say so.

If Claude changed your theme, those changes come along. When Claude and the new version changed the same lines, ContentFlurry doesn't guess which to keep. You can ask Claude to combine them, with words to copy on the page, or use the new version without Claude's changes.

If your site has used the same theme since the start and Claude hasn't changed it, there's nothing to do: it always uses the newest version.

To build your own, see [Build a theme](/docs/first-theme).
