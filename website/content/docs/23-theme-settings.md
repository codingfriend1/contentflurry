---
title: Theme settings
section: Themes
order: 23
summary: Let the owner change colors, fonts and choices without code, with a live preview.
---
Describe what they can change in `theme.json`. Each entry becomes a control under **Design → Customize**:

```json theme/theme.json
{
  "extends": "starter",
  "options": {
    "accent": {
      "kind": "color",
      "label": "Links",
      "cssVar": "--cf-color-accent",
      "default": "#1f5fbf"
    },
    "header": {
      "kind": "choice",
      "label": "Header",
      "choices": { "split": "Name left, menu right", "centered": "Centered" },
      "default": "split"
    },
    "showReadingTime": { "kind": "boolean", "label": "Show reading time", "default": true }
  }
}
```

Read them in a layout. A value is always one you declared, or its default:

```tsx
{options.showReadingTime && <p>{readingTime(doc.body)} min read</p>}
```

A `color`, `font` or `palette` sets a CSS variable, so there's nothing to read:

```css
a {
  color: var(--cf-color-accent);
}
```

## Kinds

| Kind | What the owner gets |
|---|---|
| `text` | A line of text, or a few with `"multiline": true` |
| `number` | A number between `min` and `max`, in steps of `step` |
| `boolean` | A switch |
| `choice` | One of a few `choices`, or several with `"many": true` |
| `media` | An image. Your layout gets its id, for `content.media.get(id)` |
| `color` | A color for a CSS variable. `contrastWith` another color shows whether it's readable |
| `font` | One of a few fonts for a CSS variable |
| `palette` | A whole set of CSS variables picked as one, such as three tested color sets |

Every option takes a `label`, a `help` text and a `default`.

> **Building on another theme?** Yours join its settings. One with the same name takes its place, and `null` takes one away.

## Fonts

Put `.woff2` files in `theme/fonts/`, and name them in your styles as `/_theme/fonts/name.woff2`. They're served from your site, so no other company sees your visitors.

## Dark colors

Both built-in themes have a switch, `darkToo`, which adds a class to `<body>`. Swap the colors in one place:

```css
@media (prefers-color-scheme: dark) {
  .opt-dark-too {
    color-scheme: dark;
    --cf-color-text: #ecebe7;
    --cf-color-background: #161513;
  }
}
```

## Good to know

- Settings are kept under the theme's `id`, so they survive switching away and back. Give a whole theme one, such as `"id": "harbor"`.
- Offer what suits your theme. Three color sets that always look right are often better than a picker for each color.
