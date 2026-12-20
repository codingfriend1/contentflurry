---
title: Test a plugin
section: Plugins
order: 45
summary: Run your plugin in the real sandbox, on a small site in memory. Nothing is saved or sent.
---
```ts plugins/guestbook/plugin.test.ts
import { assert, test, testPlugin } from "contentflurry/testing";

test("keeps a message", async () => {
  const plugin = await testPlugin(import.meta.dirname);
  await plugin.action("sign", { message: "Hello" });
  assert.deepEqual(plugin.stored("guestbook_entry"), [{ message: "Hello" }]);
});
```

```bash
npx contentflurry plugin test
```

It loads each plugin the way a site does, says what it asks to do, and runs its tests. Add a name to test just one. The content types in your settings file are there too.

## Do something

| | |
|---|---|
| `await plugin.widget("form")` | Draws a widget and gives its HTML |
| `await plugin.action("sign", { message: "Hi" })` | Sends a form, and gives what the action returned |
| `await plugin.happen("posts.published", post)` | Tells it something happened |
| `await plugin.run("digest")` | Runs a schedule now |
| `await plugin.webhook("paid", { id: 1 })` | Sends a message as its service would, signed |
| `plugin.check("posts", { title: "Hi" })` | Asks it about something before it's published |
| `await plugin.adminPage("counts", { only: "featured" })` | Draws an admin page |
| `await plugin.call("notes/find", { texts: ["A roux"] })` | Calls any function, by where it is |

## Set the scene

```ts
const post = plugin.add("posts", { title: "Hi" });
await plugin.widget("ask", { page: post, name: "ada" });
```

- **`plugin.add(type, data)`** puts a published item on the site.
- **`page`** is where a widget or form is, **`name`** who's looking, and **`email`** a member who's signed in.
- **`plugin.views({ documentId: post.id, depth: 90 })`** counts a view, for `insights`.

## See what it did

| | |
|---|---|
| `plugin.stored("guestbook_entry")` | What it kept |
| `plugin.emails()` | What it emailed |
| `plugin.requests()` | What it asked other services |
| `plugin.sent()` | What it told other plugins |

## Options

`testPlugin(dir, options)` takes these:

| Option | What it sets |
|---|---|
| `settings` | What the owner chose |
| `answer` | What other services answer: `({ path }) => ({ status: 200, body: { ok: true } })` |
| `approved` | The permissions the owner approved. All, unless you say |
| `connected` | Which services the owner filled in. All, unless you say |
| `now`, `siteUrl` | The time and the address the plugin sees |
| `content` | More content types, described as in `contentflurry.config.ts` |
