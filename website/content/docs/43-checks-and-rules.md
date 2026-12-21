---
title: Checks and rules
section: More for plugins
order: 43
summary: Warn about something before it's published, or suggest a rule the owner can turn on.
---
## Warn

Return what's wrong, or nothing when it's fine:

```ts plugins/cover-rule/plugin.ts
import { definePlugin } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "cover-rule",
  version: "1.0.0",
  description: "Makes sure every post has a cover picture.",
  before: {
    "publish:posts": ({ doc }) => {
      if (!doc?.cover) return "Add a cover picture.";
    },
  },
});
```

People see your words while they write. When they publish, they choose **Fix it** or **Publish anyway**. It never stops anyone.

- **Say what to do**, not only what's wrong.
- **Return a list** for more than one thing.
- **`publish:*`** is everything with its own page.
- **A check only reads**, and gets one second. If it fails, the post is published anyway.

## Suggest a rule

If something really has to be right, suggest a rule. It's data, not code. When everything in `when` is so, everything in `must` has to be:

```ts
suggests: {
  "short-summary": {
    type: "posts",
    when: [{ field: "featured", op: "is", value: true }],
    must: [{ field: "excerpt", op: "shorter", value: 160 }],
  },
  // Leave out `value` for what only the owner knows, such as which category.
  topic: { type: "posts", must: [{ field: "categories", op: "oneOf" }] },
},
```

The owner reads it in plain words, changes it if they like, and turns it on. From then on it's [their rule](/guides/check-before-publishing#make-it-a-rule), and it stays if they remove your plugin.

| `op` | For |
|---|---|
| `filled`, `empty` | Any field |
| `is`, `oneOf` | Text, choices, numbers, yes or no |
| `more`, `less` | Numbers |
| `before`, `after` | Dates |
| `from`, `upTo`, `between` | Numbers and dates, with the ends included |
| `shorter`, `longer` | The letters in a text |
| `contains`, `lacks`, `starts`, `ends`, `looks` | Text. In `looks`, `#` is a digit, `@` a letter and `*` anything |
| `atLeast`, `atMost` | How many are chosen |

- **Compare two fields** with `than: "startDate"` in place of `value`.
- **Look at a linked item** with `field: "parent.excerpt"`.
- **One of them is enough** with `any: true`.
- **Use a ready-made check** with `{ check: "pictures" }`, for pictures with a description.
