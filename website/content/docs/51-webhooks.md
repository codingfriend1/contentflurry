---
title: Webhooks
section: Connect
order: 51
summary: Have your site tell another tool when something happens, such as a post going live.
---
A webhook is a short message your site sends when something happens. Use one to post to your team's chat through an automation service, or rebuild another site.

This page is about messages your site **sends**. For those it **gets**, such as from Stripe, see [Hear from a service](/docs/services#hear-from-a-service).

## Add one

1. In the other tool, find **webhook** or **incoming webhook** in its settings, and copy the address. It has to start with `https://`.
2. In your admin, go to **Staff → Outside tools** and choose **Add a webhook**.
3. Paste the address, and tick what the tool should hear about.
4. You see a signing secret once. Paste it in the tool if it asks for one.
5. Choose **Send a test**.

## What arrives

```json
{
  "type": "content.published",
  "timestamp": "2026-12-15T09:30:00.000Z",
  "site": "https://example.com",
  "data": {
    "id": "019b1f0e-…",
    "type": "posts",
    "locale": "en",
    "path": "/blog/hello"
  }
}
```

It says what happened, never who did it or what's in the text. For more, ask for the item by its `id` with the [web API](/docs/web-api).

| Event | When |
|---|---|
| `content.published` | Something goes live |
| `content.updated` | Changes to something live are published |
| `content.unpublished` | It's taken off the site, or only some people can open it now |
| `content.scheduled` | It gets a time to go live. Wait for `content.published` before acting on it |
| `content.trashed` | It moves to the trash |
| `review.waiting` | A draft is waiting for someone to look at it |
| `media.added` | An image is added |
| `form.received` | A plugin's form is filled in |
| `site.theme_changed` | The theme is switched |
| `site.backup_failed` | The daily backup fails |

## Check that it's from your site

Messages follow [Standard Webhooks](https://www.standardwebhooks.com), so its libraries can check them. Without one, in Node.js:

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

- **Answer first, then work.** Send a 200 straight away. Your site waits 15 seconds.
- **Expect repeats.** `webhook-id` stays the same, so skip one you've handled. Go by `timestamp` for the order.
- **Use the final address.** Redirects aren't followed, and private networks and your own computer are refused. To try one while you build, use a tunnel with a public `https://` address.

## When one doesn't arrive

Your site tries again after 5 seconds, 5 minutes, and then at longer gaps for about a day. If nothing gets through, or the tool answers 410, the webhook stops and your Home page tells you. What happens while it's stopped isn't sent later.

Every message is listed for 30 days, with **Send again** next to one that didn't arrive.

## Good to know

- **If whoever made it loses access**, it stops until someone else who manages the site saves it again.
- **Copies of your site send too.** `site` says which one it came from. Pause webhooks in a test copy.
- **Moving to another server?** Keep `CONTENTFLURRY_SECRET`, or the `data` folder if you never set it. The signing secret comes from it.
