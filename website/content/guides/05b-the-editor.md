---
title: The editor
section: Write and publish
order: 2
summary: Put pictures beside the text, and add videos, boxes, buttons and forms.
---
Press **Focus** to hide everything but the text. To write in Markdown, choose **Edit as Markdown instead**.

## Images in the text

Choose **Image** above the text. Then click the picture, and a bar says where it goes and how wide it is:

| | |
|---|---|
| **Left**, **Right** | At that side, with the text around it |
| **Center** | In the middle, on its own |
| **Small**, **Medium**, **Large** | A third, a half or two thirds of the text's width |
| **Full width** | All of it |

Drag a picture to move it. On a phone, it goes between the paragraphs.

In Markdown:

```md
![A boat](/media/…){.right .small}
```

## Blocks

Choose **+ Block** above the text, or type `/` on an empty line.

![The list that opens with + Block, with a callout, a button and a banner in it.](../images/add-a-block.png)

| Block | What it's for |
|---|---|
| Callout | A note, a tip or a warning in a box |
| Button | A link that's easy to press |
| Banner | A title, a sentence and a button together |
| Row of features | Short points side by side |
| Video | A YouTube or Vimeo player |

Type in them in place. To leave one, press Enter on an empty line.

In Markdown:

```md
::: callout tip
Water in the morning.
:::

[Sign up](/join){.button}

https://www.youtube.com/watch?v=…
```

`::: callout`, `::: callout warning`, `::: banner` and `::: features` work the same way.

> **Forgot a button's address?** Visitors don't see it until it has one. The **Status** tab tells you.

### Videos

Paste a video's address on an empty line. Visitors see a picture and a play button, and nothing loads from YouTube or Vimeo until they press it.

### Blocks from your theme and plugins

They're in the same list. Your theme may have its own, such as **Key points** in Editorial. If you switch to a theme without it, the words stay.

Each plugin that shows something is there too, such as the contact form. In Markdown, it's a line of its own:

```md
::plugin contact
```
