---
title: How it fits together
section: Learn
order: 3
summary: What the core, your theme and your plugins each do, and what events, services and webhooks are.
---
Your site has one core. Everything else asks it for what it needs.

```text
 Visitors     You and staff    Other apps
    │               │               │
    ▼               ▼               ▼
  Pages           Admin       Web API, MCP
    │               │               │
┌───┴───────────────┴───────────────┴───┐
│               The core                │
│   keeps your content, and checks who  │
│   may see and change it, every time   │
└───────┬───────────────────────┬───────┘
        │                       │
        ▼                       ▼
   Your theme              Your plugins
  how it looks            what it can do
```

- **The core** comes with ContentFlurry. It has the database, the sign-ins, the keys and the network.
- **Your theme** gets content from the core and turns it into pages.
- **Your plugins** add features. Each one runs in a sandbox, so it can't open files, read the database or call another company by itself. It asks the core, which checks what the owner approved.

**All three run on the server.** A visitor's browser gets the finished page, never your code. The one exception is an [interactive part](/docs/interactive-parts), which runs in the browser.

## Who talks to whom

Most features are one side telling another that something happened. Find yours by who speaks first:

| Who speaks first | Who hears it | Use |
|---|---|---|
| A visitor sends a form | Your plugin | [An action](/docs/forms-and-actions) |
| The clock | Your plugin | [A schedule](/docs/events-and-schedules#schedules) |
| Your site: a post went live | Your plugin | [An event](/docs/events-and-schedules) |
| Another plugin | Your plugin | [An event of theirs](/docs/events-and-schedules#talk-to-other-plugins) |
| Your plugin | Another company | [A service](/docs/services) |
| Another company | Your plugin | [A webhook](/docs/services#hear-from-a-service) |
| Your site | Another company's tool | [An outgoing webhook](/docs/webhooks), without code |
| Another app | Your site | [The web API](/docs/web-api) |

## Calling a service

Your plugin asks another company something, and waits for the answer. “Make a payment page for $24” is a call.

```ts
const answer = await services.fetch("stripe", "/v1/checkout/sessions", {
  method: "POST",
  form,
});
```

Your plugin says what to ask. The core adds the owner's secret key and sends it, so your plugin never sees the key.

## What a webhook is

Some answers take a while. A buyer may need five minutes to find their card. Your plugin can't wait that long, and asking “have they paid yet?” every second would be silly.

So you give the company an address on your site, and it sends a message there when something happens. That message is a **webhook**. It's like leaving your phone number instead of staying on the line.

```ts
webhooks: {
  paid: { from: "stripe", run: async ({ req }) => { /* They paid. */ } },
},
```

The word is used in both directions, which confuses everyone:

- **Coming in:** Stripe tells your plugin. You write it under `webhooks` in the plugin.
- **Going out:** your site tells a tool such as a team chat. The owner adds it in the admin, under **Staff → Outside tools**.

## All of it together: paying with Stripe

```text
Visitor     Your plugin     The core      Stripe
   │             │              │            │
   ├─ 1. Buy ───►│              │            │
   │             ├─ 2. fetch ──►├─ + key ───►│
   │             │◄─ 3. page ───┼────────────┤
   │◄─ 4. go ────┤              │            │
   ├─ 5. pays ──────────────────────────────►│
   │             │              │◄─ 6. paid ─┤
   │             │◄─ 7. checked─┤            │
   │◄─ 8. email ─┤              │            │
```

1. The visitor presses **Buy**. That runs your plugin's **action**.
2. The action calls Stripe with `services.fetch`. The core adds the key.
3. Stripe answers with the address of a payment page.
4. Your plugin sends the visitor there.
5. They pay on Stripe's page. Your site never sees the card.
6. Stripe sends a **webhook** to your site.
7. The core checks Stripe's signature, then runs `paid` in your plugin.
8. Your plugin marks the order as paid and emails a receipt.

**Only your plugin hears the webhook.** Its address has your plugin's name in it, `/_hook/shop/paid`, so the core hands it to that one and doesn't announce it to others.

**To tell other plugins, send an event.** Once you know the order is paid, `events.send("order-paid", …)` reaches each plugin that listens, such as one that counts sales. They hear it in your words, and never need to know about Stripe.

[Sell with Stripe](/docs/sell-with-stripe) has the whole plugin to copy.
