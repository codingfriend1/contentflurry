---
title: Plugin settings
section: Plugins
order: 35
summary: Let the owner change words, numbers and switches. You describe them, and ContentFlurry makes the form.
---
```tsx plugins/hello/plugin.tsx
import { definePlugin, f } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "hello",
  version: "1.0.0",
  description: "Says hello at the bottom of every page.",
  settings: {
    greeting: f.text({ label: "Greeting", default: "Hello!", required: true }),
    big: f.boolean({ label: "Show it large", default: false }),
  },
  widgets: {
    hello: {
      areas: ["footer", "*"],
      render: ({ options }) =>
        options.big ? <h2>{options.greeting}</h2> : <p>{options.greeting}</p>,
    },
  },
});
```

The form is under **Plugins**. What the owner typed is checked, and arrives as `options`.

## Kinds

The same [fields](/docs/fields) as content, each with a `label`:

| Setting | What the owner gets |
|---|---|
| `f.text` | A line of text. `multiline` makes the box larger, and `maxLength` limits it |
| `f.number`, `f.int` | A number, with `min`, `max` and `step` |
| `f.money` | An amount in a currency. You get cents, and `money(2500, "USD")` writes `$25` |
| `f.boolean` | A switch |
| `f.choice` | One of a few, or several with `many: true` |
| `f.media` | An image. You get its id |

## Good to know

- **There's always a value**: what the owner chose, or your `default`.
- **Only changes are stored.** If a new version has a better default, everyone who kept the old one gets it.
- **Never ask for a password or key here.** Everyone who manages the site can read settings. Use [a service's `key`](/docs/services).
- **For a choice in each place a widget shows**, use [widget options](/docs/widgets#let-the-owner-choose-for-each-place).
