---
title: Build a plugin
section: Build
order: 19
summary: Add forms, your own data and page pieces, with permissions the owner approves.
---
A plugin adds features: a signup form, a contact form, a new kind of data. Plugins are TypeScript files that run in the same WebAssembly sandbox as themes. They can only do what the site owner approved.

## Start one

In your site's folder:

```bash
npx contentflurry new plugin guestbook
```

This makes `plugins/guestbook` with a plugin that already works and a test for it, and adds it to your settings file. Start your site (or restart it), open **Plugins** in the admin and approve it.

From then on, change `plugin.ts` and save. While your site runs with `npx contentflurry dev`, it picks up the change by itself: reload the page to see it. If you save something that can't work, the site keeps using the plugin as it was, and the terminal says what's wrong, with the file and line:

```text
The plugin in guestbook can't be loaded: Expected ',', got ';' (plugin.ts, line 27: return { message: "Thanks" ;)
```

A site that's online doesn't watch its files. Restart it after you change a plugin there.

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

`contentflurry new plugin` adds it to your settings file. If you made the folder yourself, add it there with `plugins: ["./plugins/guestbook"]` and restart.

## The parts

- **`types`**: content the plugin owns. Names start with the plugin's name. They show up in the admin, and they're private: only people who manage the site can read them, and Claude or another plugin can't unless you grant that type by name.
- **`fragments`**: pieces of page for a theme slot, like `footer`. Build them with `el(...)`; the site turns them into safe HTML. Themes place slots with `<Slot name="footer" />`. The handler gets the page's address as `path`, so it can show on some pages only.
- **`routes`**: form handlers, served at `POST /_p/<plugin>/<route>`. The site checks that the form came from itself and limits how often it's sent.
- **`permissions`**: anything beyond its own types, like `content:read:post`. The full list is in [the design document](https://github.com/codingfriend1/contentflurry/blob/main/docs/design/06-plugins.md#permission-vocabulary), which marks what works today.

## Test it

```bash
npx contentflurry plugin test
```

This loads each of your plugins the way a site does, says what it asks to do, and runs its tests. To test just one, add its name: `npx contentflurry plugin test guestbook`.

A test file sits next to `plugin.ts` and ends in `.test.ts`. It uses Node.js's own test tools and `testPlugin`, which runs the plugin in the real sandbox on a small site in memory. Nothing is saved or sent.

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { testPlugin } from "contentflurry/testing";

test("keeps a message", async () => {
  const plugin = await testPlugin(import.meta.dirname);
  await plugin.post("sign", { message: "Hello" });
  assert.deepEqual(plugin.stored("guestbook_entry"), [{ message: "Hello" }]);
});
```

- **`slot(name, path)`**: the HTML the plugin adds to a theme slot, on the page at `path`.
- **`post(route, form)`**: sends a form to one of its routes and returns the answer.
- **`call(handler, input)`**: calls any handler.
- **`add(type, data)`**: puts a published item on the site, such as a post, for the plugin to find.
- **`stored(type)`**: what the plugin stored.
- **`emails()`**: what it sent the owner.

`testPlugin` takes options too: `approved` for the permissions the owner approved (all of them if you leave it out), `types` for content types of the site, and `now` for the time the plugin sees.

## Approving a plugin

A new plugin waits under **Plugins** until the owner approves it. The page lists its permissions in plain words. If a new version asks for more, it waits for approval again. A plugin that fails three times in a row is turned off, and that's in the activity log. With `npx contentflurry dev` it stays on, so you can keep trying.

## Limits

Each call gets a fresh sandbox, one second and 32 MB by default, and no network or file access. A slow or broken plugin can never stop the site from saving, publishing or serving pages.

The [newsletter](https://github.com/codingfriend1/contentflurry/tree/main/plugins/newsletter) and [contact form](https://github.com/codingfriend1/contentflurry/tree/main/plugins/contact) that [come with ContentFlurry](/guides/plugins) are complete ones to learn from.
