---
title: Widgets
section: Plugins
order: 31
summary: Show something on the site's pages. The owner can move it, hide it or put it in a text.
---
This lists the three newest posts, with their pictures:

```tsx plugins/newest/plugin.tsx
import { definePlugin, Picture } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "newest",
  version: "1.0.0",
  description: "Lists the newest posts at the bottom of every page.",
  permissions: ["content:read:posts"],
  widgets: {
    list: {
      areas: ["footer", "*"],
      render: async ({ content }) => {
        const posts = await content.posts.find({
          sort: { publishedAt: -1 },
          limit: 3,
          fields: { title: true, cover: true },
        });
        return (
          <ul class="cf-newest">
            {posts.map((post) => (
              <li key={post.id}>
                <Picture media={post.cover} alt="" />
                <a href={post.url}>{post.title}</a>
              </li>
            ))}
          </ul>
        );
      },
    },
  },
});
```

- **`render`** returns JSX, text or nothing. It can be `async`.
- **`<Picture>`** takes the id from an image field, and adds the address, size and description.
- **Looks** are the theme's job. Give it a class, such as `cf-newest`, and say in your description how to style it.

## Where it shows

`areas` says where it fits. It starts in the first one, and the owner can move it under **Design → Plugin places**:

| Area | Where |
|---|---|
| `top`, `footer` | Every page |
| `article.start`, `article.end` | Before and after an article's words |
| `content` | In the text of a page, where whoever writes it puts it |
| `"*"` | Anywhere else a theme has a place |

## Only on some pages

Your widget is asked about every page. Return nothing where it doesn't belong:

```tsx
render: ({ doc }) => {
  if (doc?.type !== "posts") return null;
  return <p>Thanks for reading {doc.title}!</p>;
},
```

## Let the owner choose for each place

With `options`, the owner can show it more than once: five posts with pictures at the end of an article, and ten without in the footer.

```tsx
widgets: {
  recent: {
    areas: ["footer", "*"],
    options: {
      count: f.number({ label: "How many posts", default: 5, min: 1, max: 20 }),
      showImages: f.boolean({ label: "Show their pictures", default: true }),
    },
    render: async ({ widget, content }) => {
      const posts = await content.posts.find({ limit: widget.count });
      return <p>{posts.length} posts</p>;
    },
  },
},
```

They use the same [fields](/docs/fields) as content, up to 10, and each needs a `label`. Read them from `widget`. Since it can be on a page twice, don't give what's in it an `id`.

For choices that are the same everywhere, use [settings](/docs/plugin-settings).

## More options

| Option | What it does |
|---|---|
| `label` | What the owner calls it, when your plugin has more than one |
| `fresh: 60` | Draws it again once it's that many seconds old, for something like "Open now". Pages are otherwise kept until your content changes |
| `answers: true` | Its forms change the widget, not the page. See [votes and polls](/docs/votes-and-polls) |
| `instead: true` | Shows it in place of what the theme puts there itself |

## Good to know

- **It's drawn on the server**, and only safe HTML comes through: no scripts, styles or frames. So `onClick` does nothing, and you're told so. Use [a form](/docs/forms-and-actions) or [an interactive part](/docs/interactive-parts).
- **What a visitor typed can't become HTML.** Text is only ever text.
- **A widget only reads.** It can't save, send or wait for another service.
- **Keep its name** once people use your plugin. The owner's choice of place goes by it.
