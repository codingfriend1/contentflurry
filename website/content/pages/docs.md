---
title: Docs for developers
summary: Learn to build themes, plugins and apps with ContentFlurry in 20 minutes, with real examples to copy.
---
```tsx plugins/welcome/plugin.tsx
export default definePlugin({
  name: "welcome",
  version: "1.0.0",
  description: "Welcomes people to each post.",

  widgets: {
    hello: {
      areas: ["article.start"],
      render: ({ doc }) => <p>Enjoy “{doc?.title}”!</p>,
    },
  },
});
```
