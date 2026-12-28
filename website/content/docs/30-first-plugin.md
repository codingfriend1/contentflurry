---
title: Your first plugin
section: Plugins
order: 30
summary: A form, a place to keep what people send, and a thank-you, in one file.
---
```bash
npx contentflurry new plugin guestbook
```

This makes `plugins/guestbook` with a plugin that works and a test for it. Start your site, open **Plugins** in the admin and approve it.

Here's a small one, whole:

```tsx plugins/guestbook/plugin.tsx
import { definePlugin, f } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "guestbook",
  version: "1.0.0",
  description: "Adds a guestbook form to the bottom of every page and keeps the entries on your site.",

  // What it keeps: a new content type, which stays when the plugin is removed.
  content: {
    entry: {
      managedBy: "plugin",
      titleField: "message",
      fields: { message: f.text({ required: true, multiline: true }) },
    },
  },

  // What it shows.
  widgets: {
    form: {
      areas: ["footer", "*"],
      render: ({ actions }) => (
        <form action={actions.sign} method="post">
          <label for="gb">Leave a note</label>
          <textarea id="gb" name="message" required />
          <button type="submit">Sign</button>
        </form>
      ),
    },
  },

  // What it does.
  actions: {
    sign: async ({ req, content }) => {
      const message = (req.form().message ?? "").trim().slice(0, 1000);
      if (message) await content.plugins.guestbook.entry.create({ message });
      return { message: "Thanks for signing!" };
    },
  },
});
```

Most plugins are those three parts: something it **[keeps](/docs/plugin-content)**, something it **shows**, and something it **does**.

## Every function gets one object

Take out what you need:

```ts
sign: async ({ req, content, user, options }) => { /* … */ }
```

The ones you'll use most:

| Name | What it is |
|---|---|
| `doc` | The page it's about, with its fields: `doc.title` |
| `content` | [The site's content](/docs/reading-and-writing), and what your plugin keeps |
| `req` | What was sent: `req.form()` |
| `actions` | The address of each action, for a form |
| `options` | What the owner chose in [your settings](/docs/plugin-settings) |
| `user` | Whoever is using the site: `user.isSignedIn` |
| `now`, `today` | The time, and the day where the site is |
| `log` | Writes a line to the site's log |

The [plugin reference](/docs/plugin-api) has all of them.

## Work on it

Change `plugin.tsx`, save and reload the page. If you save something that can't work, the site keeps using the plugin as it was, and the terminal says where the mistake is:

```text
The plugin in guestbook can't be loaded: Expected ',', got ';' (plugin.tsx, line 27: return { message: "Thanks" ;)
```

A site that's online doesn't watch its files. Restart it after you change a plugin there.

## The owner is in charge

A plugin does nothing until the owner approves it. ContentFlurry reads your code to see what it needs, and the **Plugins** page says that in plain words. So you don't write a list:

```ts
content.posts.find({ fields: { title: true } });
// “Read the title of your posts (published)”
```

If a new version needs more, it waits for approval again. See [permissions](/docs/permissions-and-limits).

## Start from one like yours

Copy the folder of the one nearest to your idea:

| To build | Look at |
|---|---|
| A widget that shows your content | [Related posts](https://github.com/codingfriend1/contentflurry/tree/main/plugins/related-posts) |
| Buttons visitors press, and counting them | [Reactions](https://github.com/codingfriend1/contentflurry/tree/main/plugins/reactions) |
| A form, and a list of what people send | [Contact form](https://github.com/codingfriend1/contentflurry/tree/main/plugins/contact) |
| Something that works with another service | [Mailchimp](https://github.com/codingfriend1/contentflurry/tree/main/plugins/mailchimp) |
| Something that runs by itself, with charts | [Insights](https://github.com/codingfriend1/contentflurry/tree/main/plugins/insights) |

Next: [widgets](/docs/widgets).
