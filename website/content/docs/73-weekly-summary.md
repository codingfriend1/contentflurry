---
title: Email yourself a weekly summary
section: Examples
order: 73
summary: Every Monday, what you published and what's still a draft.
---
**You'll use:** a schedule, finding content, and an email to the owner.

```ts plugins/weekly/plugin.ts
import { definePlugin } from "@contentflurry/plugin-sdk";

const week = 7 * 24 * 60 * 60 * 1000;

export default definePlugin({
  name: "weekly",
  version: "1.0.0",
  description: "Emails you every Monday about what you published and what's still a draft.",
  permissions: ["content:readDrafts:posts", "people:email:owner"],

  schedules: {
    summary: {
      every: "week",
      on: "monday",
      at: "08:00",
      run: async ({ now, content, people }) => {
        const since = new Date(Date.parse(now) - week).toISOString();
        const live = await content.posts.find({ query: { publishedAt: { $gte: since } } });
        const drafts = await content.posts.find({ query: { status: "draft" } }).count();

        await people.staff.find({ query: { role: "owner" } }).email({
          subject: `${live.length} new posts this week`,
          text: [
            ...live.map((post) => `• ${post.title}`),
            "",
            `${drafts} drafts are waiting for you.`,
          ].join("\n"),
        });
      },
    },
  },
});
```

You don't have to wait for Monday to see it work:

```ts plugins/weekly/plugin.test.ts
import { assert, test, testPlugin } from "contentflurry/testing";

test("sums up the week", async () => {
  const plugin = await testPlugin(import.meta.dirname);
  plugin.add("posts", { title: "Soup", slug: "soup" });

  await plugin.run("summary");

  const [email] = plugin.emails();
  assert.equal(email?.subject, "1 new posts this week");
  assert.match(String(email?.text), /Soup/);
});
```

**Make it yours:** add what was read most. Ask for `readers:read`, then use `content.posts.find({ sort: { "insights.reads": -1 }, limit: 3 })`.
