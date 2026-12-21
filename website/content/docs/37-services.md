---
title: Other services
section: More for plugins
order: 37
summary: Call another company's API, and hear back from it. The owner keeps the keys.
---
List the service under a name you choose, such as `mailer`. Your code then calls it by that name, with `get`, `post`, `put`, `patch` or `delete`:

```ts plugins/signup/plugin.ts
import { definePlugin, f } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "signup",
  version: "1.0.0",
  description: "Adds people who sign up to your mailing list.",
  content: {
    person: { titleField: "email", fields: { email: f.email() } },
  },
  services: {
    mailer: {
      host: "api.example.com",
      why: "add people who sign up to your mailing list",
      key: { label: "API key", url: "https://example.com/account/keys" },
    },
  },
  actions: {
    join: async ({ req, content, services, log }) => {
      const { email } = req.form();
      await content.plugins.signup.person.create({ email });
      try {
        const answer = await services.mailer.post("/v1/people", { body: { email } });
        if (!answer.ok) log(`mailer answered ${answer.status}`);
      } catch {
        log("mailer didn't answer");
      }
      return { message: "Thank you!" };
    },
  },
});
```

- **You never see the key.** The owner types it in, and the site adds it to each request. It goes in `Authorization` after `Bearer `, unless you set `header` and `prefix`.
- **The owner approves the address.** There are no wildcards. Leave `host` out when it's different for each owner, and they fill it in.
- **`body`** is sent as JSON. Use `form` for services that want form fields.
- **The answer** has `status`, `ok`, `headers`, `text()` and `json()`.
- **It throws when there's no answer**, so store what matters first, as above.

**A page never waits for another service.** It works in actions, webhooks, events and schedules, not in widgets. Fetch on a schedule, store the result, and show that.

If your plugin is useful without it, say `optional: true`. `services.mailer.connected` tells you whether the owner filled it in.

## Hear from a service

Payment and booking services tell you when something happens, with a message to an address on your site: [a webhook](/docs/how-it-fits-together#what-a-webhook-is). Only your plugin gets it. List each one in `webhooks`:

```ts
services: {
  cards: {
    host: "api.stripe.com",
    why: "take payments",
    key: { label: "Secret key", url: "https://dashboard.stripe.com/apikeys" },
    signs: { style: "stripe", url: "https://dashboard.stripe.com/webhooks" },
  },
},
webhooks: {
  paid: {
    from: "cards",
    run: async ({ req, content }) => {
      const message = req.json();
      if (message?.type !== "checkout.session.completed") return;
      const payment = message.data.object.id;
      // A service may send the same message twice.
      if (await content.plugins.shop.order.get({ query: { payment } })) return;
      await content.plugins.shop.order.create({ payment });
    },
  },
},
```

The address comes from two names you chose:

| Part of `/_hook/shop/paid` | Where it's from |
|---|---|
| `shop` | `name: "shop"`, at the top of your plugin |
| `paid` | The key under `webhooks` |

The owner copies it from your plugin's **Settings** and pastes it into the service.

**`signs`** means the site checks each message with a secret the owner types in, and refuses anything else. Use `stripe`, or `hmac` for GitHub, Shopify and many others:

```ts
signs: { style: "hmac", header: "X-Hub-Signature-256", prefix: "sha256=" },
```

**Without `signs`**, anyone could send there, and `req.signed` is false. Ask the service itself whether it's so before you act on it.

### What to return

A webhook runs on the server, and what it returns goes to the service that called. No visitor's browser sees the code or the answer. The service only wants to know whether its message arrived, so you usually return nothing, and any data you do return is ignored:

| Your code | The service gets | What most services do |
|---|---|---|
| Finishes | 200 | Stop |
| Throws | 500 | Send it again later |
| Returns `{ status: 503 }`, or any status from 400 to 599 | That status | Send it again later |

Return early to ignore a message you don't need, and let errors throw, so you get another try.

To change what visitors see, save something, such as `paid: true` on the order. Pages that show the order have it from then on.

## Keep a picture

Save your own copy, so pages don't send visitors to another site for it. The owner approves that your plugin adds images:

```ts
const { image } = await media.create({ from: "pictures", path: "/vi/abc/hq.jpg", alt: "The video" });
```

Put `image.id` in a `media` field. The same picture saved again is the same image. `image` is null when the service answers that nothing changed (304).

## Limits

A request can take 10 seconds. One call can make 10 of them, and wait 30 seconds in all. An answer can be 1 MB, an image 10 MB, and a message to a webhook 512 KB. A plugin can make 500 requests an hour, and get 120 messages a minute. A message whose signature doesn't match is turned away first, so it doesn't count.

Google's APIs need a sign-in instead of a key. See [Connect to Google](/docs/connect-to-google).
