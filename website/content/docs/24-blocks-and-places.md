---
title: Blocks and plugin places
section: Themes
order: 24
summary: Style what people add while writing, make blocks of your own, and leave room for plugins.
---
## Leave a place for plugins

```tsx
<Slot name="article.end" />
```

The owner chooses what goes in it, under **Design → Plugin places**. An empty one leaves nothing behind, so don't put it in a box with a border.

All themes share four names, so an owner's choices still work when they switch to yours:

| Name | Where it goes |
|---|---|
| `top` | Under the header, on every page |
| `article.start` | Between an article's title and its words |
| `article.end` | After an article |
| `footer` | Above the footer, on every page |

For a place of your own, name it in `theme.json` as `"places": { "sidebar": "Beside every article" }`. Write the name out in the tag, since the admin finds your places by reading your files.

## Make a block

Add a testimonial to the editor's **+ Block** list:

```json theme/theme.json
{
  "extends": "starter",
  "blocks": {
    "testimonial": {
      "label": "Testimonial",
      "hint": "What someone said, and who",
      "start": ["text", "text"]
    }
  }
}
```

`start` is what a new one has in it: any of `heading`, `text`, `list` and `button`. Give it a look as `.block-testimonial`:

```css theme/styles.css
.block-testimonial {
  padding: 1.5rem;
  border-left: 4px solid var(--cf-color-accent);
}
```

That's enough for most. If it needs other HTML, draw it yourself. `children` has one entry for each thing in the block:

```tsx theme/index.tsx
import { defineTheme } from "@contentflurry/theme-sdk";
import starter from "./index.original.tsx";

export default defineTheme({
  ...starter,
  blocks: {
    testimonial: ({ children }) => (
      <figure class="testimonial">
        <blockquote>{children.slice(0, -1)}</blockquote>
        <figcaption>{children.at(-1)}</figcaption>
      </figure>
    ),
  },
});
```

In Markdown, and for AI agents, it's `::: testimonial`, the text, then `:::`.

What people type stays ordinary text. Search finds it, and if the owner switches to a theme without your block, the words stay and only the look goes.

## Style the built-in blocks

`RichText` draws them all. If you write a whole theme, give these classes a look:

| Class | What it is |
|---|---|
| `.callout`, `.callout-tip`, `.callout-warning` | A box. The last two start with `.callout-label` |
| `.banner` | Usually a heading, a sentence and a button |
| `.features`, `.feature` | A row, and each one in it |
| `.button` | The link in a button, inside `.button-row` |
| `.image-left`, `.image-right`, `.image-center` | Where an image sits |
| `.image-small`, `.image-medium`, `.image-large` | How wide it is |
| `.code-keyword`, `.code-string`, `.code-comment` … | Words in code, when it says its language. Also `-number`, `-function`, `-property` and `-tag` |
| `.cf-note`, `.cf-note-card` | Words that open a note, and the note |
| `.cf-piece` | Around what a plugin shows in the text |

## Style plugins

Each has a class, such as `.cf-contact`. It can end up in any place, so make it look right in all of them.

A widget with buttons that change it is inside `.cf-answers`, and a pressed button has `aria-pressed="true"`.

## Suggest what goes with it

A theme can't install anything, but it can say what it works best with. The owner sees each one, and what they already have:

```json
"recommends": {
  "types": [{ "id": "books", "label": "Books", "why": "The home page shows a shelf of books" }],
  "pages": [{ "id": "books", "label": "Books", "why": "Every book, with its cover" }],
  "plugins": [{ "id": "related-posts", "label": "Related posts" }]
}
```

Write the theme so it still works without them.
