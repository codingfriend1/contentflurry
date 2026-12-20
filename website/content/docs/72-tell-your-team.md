---
title: Tell your team's chat
section: Examples
order: 72
summary: Post a message in Discord when something goes live.
---
**You'll use:** an event, and another service.

```ts plugins/chat/plugin.ts
import { definePlugin } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "chat",
  version: "1.0.0",
  description: "Tells your Discord channel when a post goes live.",
  permissions: ["content:read:posts"],

  services: {
    discord: {
      host: "discord.com",
      why: "tell your channel about new posts",
      key: {
        label: "Bot token",
        url: "https://discord.com/developers/applications",
        prefix: "Bot ",
      },
    },
  },

  events: {
    "posts.published": async ({ doc, siteUrl, services }) => {
      const answer = await services.fetch("discord", "/api/v10/channels/CHANNEL_ID/messages", {
        method: "POST",
        body: { content: `New post: ${doc?.title} ${siteUrl}${doc?.url}` },
      });
      // Throwing means the site tries again later.
      if (!answer.ok) throw new Error(`Discord answered ${answer.status}`);
    },
  },
});
```

Put your channel's id where it says `CHANNEL_ID`. In the admin, approve the plugin and paste the bot's token under **Settings**. Your code never sees it.

Nothing really leaves your computer in a test:

```ts plugins/chat/plugin.test.ts
import { assert, test, testPlugin } from "contentflurry/testing";

test("tells the channel", async () => {
  const plugin = await testPlugin(import.meta.dirname, { siteUrl: "https://example.com" });
  await plugin.happen("posts.published", plugin.add("posts", { title: "Soup", slug: "soup" }));

  const [sent] = plugin.requests();
  assert.match(JSON.stringify(sent), /New post: Soup/);
});
```

**Make it yours:** other chats work the same way. Change the `host`, the path and the `body`. If yours gives you an address to send to and needs no code, a [webhook](/docs/webhooks) may be all you need.
