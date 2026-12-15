---
title: Build a plugin
section: Build
order: 19
summary: Add forms, your own data and page pieces, with permissions the owner approves.
---
A plugin adds features: a signup form, a contact form, a new kind of data. Plugins are TypeScript files that run in the same WebAssembly sandbox as themes. They can only do what the site owner approved.

## A small plugin

`~/my-site/plugins/guestbook/plugin.ts`:

```ts
import { definePlugin, el, f, type PluginContext, type RouteRequest, type } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "guestbook",
  version: "1.0.0",
  description: "Adds a guestbook form to the bottom of every page and keeps the entries on your site.",
  types: {
    guestbook_entry: type.collection({
      title: "message",
      fields: { message: f.text({ required: true, multiline: true }) },
    }),
  },
  fragments: { footer: "form" },
  routes: { sign: "sign" },
  handlers: {
    form: () =>
      el("form", { action: "/_p/guestbook/sign", method: "post" },
        el("label", { for: "gb" }, "Leave a note"),
        el("textarea", { id: "gb", name: "message", required: true }),
        el("button", { type: "submit" }, "Sign"),
      ),
    sign: (input: unknown, ctx: PluginContext) => {
      const { form } = input as RouteRequest;
      const message = String(form.message ?? "").trim().slice(0, 1000);
      if (message) ctx.create("guestbook_entry", { message });
      return { message: "Thanks for signing!" };
    },
  },
});
```

Add it to your settings file with `plugins: ["./plugins/guestbook"]` and restart.

## The parts

- **`types`**: content the plugin owns. Names start with the plugin's name. They show up in the admin, and they're private: only people who manage the site can read them, and Claude or another plugin can't unless you grant that type by name.
- **`fragments`**: pieces of page for a theme slot, like `footer`. Build them with `el(...)`; the site turns them into safe HTML. Themes place slots with `<Slot name="footer" />`. The handler gets the page's address as `path`, so it can show on some pages only.
- **`routes`**: form handlers, served at `POST /_p/<plugin>/<route>`. The site checks that the form came from itself and limits how often it's sent.
- **`permissions`**: anything beyond its own types, like `content:read:post`. The full list is in [the design document](https://github.com/codingfriend1/contentflurry/blob/main/docs/design/06-plugins.md#permission-vocabulary), which marks what works today.

## Approving a plugin

A new plugin waits under **Plugins** until the owner approves it. The page lists its permissions in plain words. If a new version asks for more, it waits for approval again. A plugin that fails three times in a row is turned off, and that's in the activity log.

## Limits

Each call gets a fresh sandbox, one second and 32 MB by default, and no network or file access. A slow or broken plugin can never stop the site from saving, publishing or serving pages.

The [newsletter](https://github.com/codingfriend1/contentflurry/tree/main/plugins/newsletter) and [contact form](https://github.com/codingfriend1/contentflurry/tree/main/plugins/contact) that [come with ContentFlurry](/guides/plugins) are complete ones to learn from.
