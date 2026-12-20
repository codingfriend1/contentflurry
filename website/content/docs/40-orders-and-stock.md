---
title: Orders, carts and stock
section: Plugins
order: 40
summary: The building blocks of a shop, a booking or a donation, with privacy rules taken care of.
---
## Stock

Some numbers must never go wrong when two people act at once. Keep them in `counts`, by a name you choose and an id:

```ts
actions: {
  buy: ({ req, counts }) => {
    const left = counts.stock.add(req.form().id, -1);
    if (left === null) return { message: "Sorry, that just sold out." };
    return { message: "It's yours!" };
  },
},
```

Two people can't both get the last one. None goes below 0.

| | |
|---|---|
| `counts.stock.add(id, -1)` | What's left, or null when there's none, and then nothing changed |
| `counts.places.add(id, 1, { max: 20 })` | The same the other way: null when it's full |
| `counts.stock.set(id, 12)` | Sets one |
| `counts.stock.get(id)` | Reads one, or several with `get(ids)`. 0 when never set |
| `counts.add([{ name: "stock", id, by: -1 }, …])` | Several at once, all or nothing, such as a whole cart |

## A cart

Keep something for a visitor who hasn't signed in. Say what, and for how long:

```tsx
remembers: { cart: { what: "what's in their cart", days: 30 } },
widgets: {
  cart: {
    areas: ["top", "*"],
    answers: true,
    render: ({ user }) => <p>{(user.get("cart") ?? []).length} in your cart</p>,
  },
},
actions: {
  add: ({ req, user }) => {
    user.set("cart", [...(user.get("cart") ?? []), req.form().id]);
  },
},
```

It's up to 10,000 characters, for at most 90 days after the last change. Keep ids and amounts, never a name or an address. Show it in a widget that `answers`, since a page everyone gets doesn't know who's looking.

## An order

An order is about one person. `personal` tells the site which of the order's fields say who:

```ts
types: {
  shop_order: type.collection({
    title: "number",
    fields: {
      number: f.text(),
      email: f.text(),
      name: f.text(),
      company: f.text(),
      total: f.money({ currency: "USD" }),
    },
    personal: { emailField: "email", otherFields: ["name", "company"], keepForTax: ["company"], deleteAfterDays: 3650 },
  }),
},
```

The names in `personal` are fields **of the order**, listed in `fields` just above it. It adds nothing to anyone's account and reads nothing from one. Your plugin fills in the fields as usual, and `personal` tells the site what to do with them later:

| Name | What it tells the site |
|---|---|
| `emailField` | The field with their address, so it can find every order about that person |
| `otherFields` | The other fields about them |
| `deleteAfterDays` | Empty all of these this many days after the order last changed. The order itself stays |
| `keepForTax` | Which of these the law needs on the record |

When Ada asks to be erased, or the days have passed, her order goes from the first column to the second:

| Field | Before | After | Why |
|---|---|---|---|
| `number` | 1042 | 1042 | It isn't in `personal` |
| `email` | ada@example.com | empty | It's the `emailField` |
| `name` | Ada | empty | It's in `otherFields` |
| `company` | Ada Ltd | Ada Ltd | It's in `keepForTax` |
| `total` | $24.00 | $24.00 | It isn't in `personal` |

- **What you don't name stays.** If a field can say who someone is, such as a phone number or a delivery address, put it in `otherFields`.
- **`keepForTax` fields are emptied later**, once the law no longer needs them. The owner sets how many years that is under **Site health → Privacy**. Most shops need none.
- **They can download their orders** with their other data, all fields included.

Find someone's own orders with `user.me`, the member who sent the form:

```ts
orders: async ({ user, content }) => {
  if (!user.me) return { message: "Sign in to see your orders." };
  const orders = await content.shop_order.find({ query: { email: user.me.email } });
  return { message: `You have ${orders.length} orders.` };
},
```

Keep addresses in lowercase, as members' are. Then a guest who signs up later sees theirs too.

## Send buyers to pay

Hand them to a payment service's own page, and hear back through a [webhook](/docs/services#hear-from-a-service):

```ts
services: {
  cards: {
    host: "api.cards.example",
    why: "take payments",
    redirects: ["pay.cards.example"],
    signs: { style: "stripe" },
  },
},
emails: { what: "receipts for what you bought" },
actions: {
  buy: async ({ services }) => {
    const session = await services.fetch("cards", "/v1/sessions", { method: "POST" });
    return { redirect: session.json().url }; // https://pay.cards.example/…
  },
},
webhooks: {
  paid: {
    from: "cards",
    run: async ({ req, email }) => {
      const order = req.json();
      await email({
        to: order.email,
        subject: "Your receipt",
        text: `Thank you. We've got your order ${order.id}.`,
      });
    },
  },
},
```

Visitors can only be sent to a host in `redirects`, so a link someone slips into a form can't take them elsewhere.

[Sell with Stripe](/docs/sell-with-stripe) is a whole shop to copy.
