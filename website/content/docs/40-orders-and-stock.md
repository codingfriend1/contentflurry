---
title: Orders, carts and stock
section: More for plugins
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
| `counts.change([{ name: "stock", id, by: -1 }, …])` | Several at once, all or nothing, such as a whole cart |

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

- **Up to 10,000 characters**, for at most 90 days after the last change.
- **Ids and amounts only**, never a name or an address.
- **Show it in a widget that `answers`.** A page everyone gets doesn't know who's looking.

## An order

An order says who bought something. Say on each field that tells who it is when to erase it:

```ts
content: {
  order: {
    managedBy: "plugin",
    titleField: "number",
    fields: {
      number: f.text(),
      email: f.email({ eraseOnRequest: true, autoEraseAfterDays: 3650 }),
      name: f.text({ eraseOnRequest: true, autoEraseAfterDays: 3650 }),
      company: f.text({
        eraseOnRequest: true,
        requiredPreservationDays: settings.taxRecordPreservationDays,
        autoEraseAfterDays: 3650,
      }),
      total: f.money({ currency: "USD" }),
    },
  },
},
```

Then save an order as you save anything else:

```ts
order: async ({ req, content }) => {
  const { email, name, company } = req.form();
  await content.plugins.shop.order.create({ number: "1042", email, name, company, total: 2400 });
},
```

The site does the rest. When Ada asks to be erased, her order changes like this:

| Field | Before | After | Why |
|---|---|---|---|
| `number` | 1042 | 1042 | Not about who she is |
| `email` | ada@example.com | empty | `eraseOnRequest` |
| `name` | Ada | empty | `eraseOnRequest` |
| `company` | Ada Ltd | Ada Ltd | Preserved as tax law requires |
| `total` | $24.00 | $24.00 | Not about who she is |

[Erase what says who someone is](/docs/fields#erase-what-says-who-someone-is) has all the options.

- **`company` goes later by itself**, once tax law no longer needs it. The owner sets how many years that is under **Site health → Privacy**. Most shops need none.
- **They can download their orders** with their other data, all fields included.

Find someone's own orders with `user.me`, the member who sent the form:

```ts
orders: async ({ user, content }) => {
  if (!user.me) return { message: "Sign in to see your orders." };
  const orders = await content.plugins.shop.order.find({ query: { email: user.me.email } });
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
    const session = await services.cards.post("/v1/sessions");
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
