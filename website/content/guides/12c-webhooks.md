---
title: Webhooks
section: Build
order: 20
summary: Have your site tell another tool when something happens, such as a post going live.
---
A webhook is a short message your site sends to another tool when something happens. Use one to post to your team's chat through an automation service, rebuild another site, or start anything else that should follow from publishing.

> Webhooks are newer than version 0.1.0 on npm. If **People → Outside tools** has no **Add a webhook** button, they'll arrive with the next release.

## Add a webhook

1. In the other tool, look for **webhook** or **incoming webhook** in its settings and copy the address it gives you. It has to start with `https://`.
2. In your site's admin, go to **People → Outside tools** and choose **Add a webhook**.
3. Give it a name, paste the address, and tick what the tool should hear about.
4. Your site shows a signing secret once. If the tool asks for one, paste it there. If it doesn't ask, you don't need it.
5. Choose **Send a test**. The page tells you if it arrived.

Only people who manage the site can set one up, and it asks for your passkey. If that person later loses access, the webhook stops until someone else who manages the site checks it and saves it.

## What it can tell

| Event | When |
| --- | --- |
| `content.published` | Something goes live |
| `content.updated` | Changes to something live are published |
| `content.unpublished` | Something is taken off the site, or only members can open it now |
| `content.scheduled` | Something gets a time to go live. The time can change or be cancelled, so wait for `content.published` before acting on it |
| `content.trashed` | Something moves to the trash |
| `review.waiting` | A draft is waiting for someone to look at it |
| `media.added` | An image is added |
| `form.received` | A plugin's form is filled in, such as a newsletter sign-up |
| `site.theme_changed` | The theme is switched |
| `site.backup_failed` | The daily backup fails |

## What's in a message

```json
{
  "type": "content.published",
  "timestamp": "2026-12-15T09:30:00.000Z",
  "site": "https://example.com",
  "data": {
    "id": "019b1f0e-…",
    "type": "post",
    "locale": "en",
    "path": "/blog/hello"
  }
}
```

A message says what happened and to which item. It never says who did it, what you wrote or what someone typed into a form, so an address that leaks gives little away. `path` is there only for things that are, or just were, on your public site.

If the tool needs more, give it a key and let it ask for the item with the [web API](/guides/web-api). It then sees only what that key allows.

Sign-ins and changes to people are never sent.

## When a message doesn't arrive

Any answer from 200 to 299 counts as arrived. The tool has 15 seconds to answer. Otherwise your site tries again after 5 seconds, then 5 minutes, then at longer gaps for about a day. If nothing gets through by then, or the tool answers 410 (gone), the webhook stops and your Home page tells you. Open it to see what went wrong, send a test, and start it again. What happens while it's stopped isn't sent later.

Every message is listed there for 30 days, and one that didn't arrive has a **Send again** button.

## For developers

Messages follow the [Standard Webhooks](https://www.standardwebhooks.com) format, so you can check them with its libraries. Without one, in Node:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

// `body` is the text exactly as it arrived, before parsing it.
export function isFromMySite(headers, body, secret) {
  const id = headers["webhook-id"];
  const time = headers["webhook-timestamp"];
  // Refuse anything more than five minutes old. Written this way round, a missing time fails too.
  if (!(Math.abs(Date.now() / 1000 - Number(time)) <= 300)) return false;
  const key = Buffer.from(secret.replace("whsec_", ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${time}.${body}`).digest();
  return String(headers["webhook-signature"])
    .split(" ")
    .some((s) => {
      const given = Buffer.from(s.replace("v1,", ""), "base64");
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
}
```

- **Answer first, then work.** Send a 200 straight away and do anything slow afterwards.
- **Expect repeats.** A message can arrive twice. `webhook-id` stays the same, so skip ones you've already handled. They can also arrive out of order: go by `timestamp`.
- **Use the final address.** Redirects aren't followed, and addresses on a private network or your own computer are refused. To try one out while you build, use a tunnel that gives your computer a public `https://` address.
- **Copies of your site send too.** `site` says which one a message came from. Pause the webhooks in a test copy.
- **Moving to another server?** The signing secret comes from your site's own secret. Keep `CONTENTFLURRY_SECRET`, or the `data` folder if you haven't set it. Otherwise, remove the webhook and add it again to get a new one.
