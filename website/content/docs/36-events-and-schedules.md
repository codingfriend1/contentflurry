---
title: Events and schedules
section: Plugins
order: 36
summary: Do something when a post goes live, or every Monday at eight.
---
```ts plugins/announcer/plugin.ts
import { definePlugin } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "announcer",
  version: "1.0.0",
  description: "Emails you when a post goes live.",
  permissions: ["content:read:posts", "people:email:owner"],
  events: {
    "posts.published": async ({ doc, siteUrl, people }) => {
      const owners = people.staff.find({ query: { role: "owner" } });
      await owners.email({
        subject: "A post is live",
        text: `${doc?.title} is at ${siteUrl}${doc?.url}`,
      });
    },
  },
});
```

## Events

| Event | When |
|---|---|
| `posts.published` | Something goes live, the first time or again |
| `posts.updated` | New changes to something live are published |
| `posts.unpublished` | It's taken off the site |
| `posts.trashed` | It moves to the trash |
| `media.added` | An image is added |

Use any type in place of `posts`, or `*.published` for all of them.

- **`doc`** is the item as it is now, with its fields if you may read them. Once it's off the site, there's only its `id`, `type` and `status`.
- **It runs a few seconds later**, so a broken plugin never keeps anyone from publishing.
- **It doesn't hear its own changes.**

## Schedules

```ts
schedules: {
  tidy: { every: "hour", run: tidyUp },
  morning: { every: "day", at: "08:00", run: sendDigest },
  report: { every: "week", on: "monday", at: "09:30", run: sendReport },
},
```

Times are 24-hour, where the site is. If the site was off at that time, it runs once when it's back.

## When one fails

It's tried again after 1 minute, 5 minutes and 30 minutes. If that doesn't help, the owner sees what went wrong on **Home**, and can try again.

A try can fail halfway, so the next one may repeat what already worked. `event.id` stays the same each time. Store it with what you make, if doing something twice would matter.

## Talk to other plugins

Say what you tell them in `sends`, then send it:

```ts
sends: {
  "order-paid": {
    when: "an order is paid",
    data: { email: "the buyer's email address", total: "what they paid" },
  },
},
webhooks: {
  paid: {
    from: "cards",
    run: async ({ req, events }) => {
      const { email, total } = req.json();
      await events.send("order-paid", { email, total });
    },
  },
},
```

Another plugin hears it under your plugin's name:

```ts
events: {
  "shop:order-paid": ({ event, log }) => log(`Paid: ${event.data.total}`),
},
```

The owner approves both sides, in your words. Nobody has to be listening, and you aren't told who is. Check what you receive, as you would a form.
