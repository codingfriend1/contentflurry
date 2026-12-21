---
title: The editor
section: Write and publish
order: 12
summary: Put pictures beside the text, and add videos, boxes, buttons and forms.
---
Press **Focus** next to the text to hide everything else while you write. Prefer Markdown? Choose **Edit as Markdown instead** below the text.

## Images in the text

Choose **Image** above the body to add one. It goes before the paragraph the cursor is in, or after it when you're at its end. Then click it, and a bar above the text says where it goes and how wide it is:

- **Left** or **Right** puts it at that side with the text around it, and some space in between. **Center** puts it in the middle, on its own.
- **Small**, **Medium** and **Large** are about a third, a half and two thirds of the text's width. **Full width** is the whole of it, so there's no room for text beside it.

On a phone there's no room for text beside an image, so it goes between the paragraphs. Drag an image to move it to another paragraph.

In Markdown, it's after the image, alone on its line: `![A boat](/media/…){.right .small}`. Use `.left` or `.right`, and `.small`, `.medium` or `.large`.

## Blocks

Choose **+ Block** above the body, or type `/` on an empty line, for everything you can add.

![The list that opens with + Block, with a callout, a button and a banner in it.](../images/add-a-block.png)

Four blocks make part of a page stand out:

| Block | What it's for | In Markdown |
|---|---|---|
| Callout | A box for a note, a tip or a warning | `::: callout`, `::: callout tip` or `::: callout warning`, then the text, then `:::` |
| Button | A link that's easy to press | `[Sign up](/join){.button}` alone on its line |
| Banner | A title, a sentence and a button together | `::: banner`, then what goes in it, then `:::` |
| Row of features | Short points side by side, one under another on a phone | `::: features`, then a heading and a sentence for each, then `:::` |

You type into them in place. When the cursor is in one, a bar above the text changes it: the kind of callout, where a button goes, or how many features are in the row. Press Enter on an empty line to leave a block.

### Videos

**Video** shows a YouTube or Vimeo player. Choose it and paste the video's address, or paste the address on an empty line. Any form of it works, also a Short, a live stream, or one shared from a certain minute. In Markdown, it's the address alone on its line. Visitors see a picture with the video's title and a play button, and the player loads from YouTube or Vimeo only when they press it. Until then, neither company learns that someone opened the page. The player is YouTube's private one, which sets no tracking cookies.

### Blocks from your theme and plugins

Your theme may have blocks of its own in the same list, such as **Key points** in Editorial. In Markdown, that one is `::: key-points`. If you switch to a theme without it, the words stay and look like the rest of the text.

You can also put **what a plugin shows** in the text, such as the contact form. Each plugin that's turned on has its own line in the same list. In Markdown, it's `::plugin contact` alone on its line. It shows once on a page, so it won't come again at the bottom. If the plugin is turned off, visitors see nothing there, and the editor keeps its spot for when it's back.

Your theme decides how they look. They belong to your content, so they stay when you switch themes.

A button without an address doesn't show to visitors. The **Status** tab tells you if you forgot one.
