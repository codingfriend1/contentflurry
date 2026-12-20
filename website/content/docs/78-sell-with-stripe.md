---
title: Sell with Stripe
section: Examples
order: 78
summary: A small shop with a cart, Stripe's own payment page, and a receipt by email.
---
**You'll use:** a cart, an action, a service, a webhook, an email and an event for other plugins. [How it fits together](/docs/how-it-fits-together#all-of-it-together-paying-with-stripe) has a picture of who talks to whom.

```tsx plugins/shop/plugin.tsx
import { definePlugin, f, type } from "@contentflurry/plugin-sdk";

// Prices are in cents, and live here. A price in the form could be changed by whoever sends it.
const products: Record<string, { name: string; price: number }> = {
  mug: { name: "Mug", price: 1200 },
  bowl: { name: "Bowl", price: 1800 },
};

export default definePlugin({
  name: "shop",
  version: "1.0.0",
  description: "Sells mugs and bowls, paid with Stripe.",
  emails: { what: "you bought something in our shop" },
  remembers: { cart: { what: "what's in their cart", days: 30 } },

  services: {
    stripe: {
      host: "api.stripe.com",
      why: "take payments",
      key: { label: "Secret key", url: "https://dashboard.stripe.com/apikeys" },
      redirects: ["checkout.stripe.com"],
      signs: { style: "stripe", url: "https://dashboard.stripe.com/webhooks" },
    },
  },

  types: {
    shop_order: type.collection({
      title: "what",
      fields: {
        what: f.text(),
        total: f.money({ currency: "USD" }),
        // Emptied when the buyer asks. The sale itself stays.
        email: f.email({ eraseOnRequest: { preserveDays: 0 }, autoEraseAfterDays: 3650 }),
        paid: f.boolean({ indexed: true }),
      },
    }),
  },

  sends: {
    "order-paid": { when: "an order is paid", data: { total: "what they paid" } },
  },

  widgets: {
    shop: {
      areas: ["content", "*"],
      answers: true,
      render: ({ user, actions, money }) => {
        const cart: string[] = user.get("cart") ?? [];
        return (
          <section>
            {Object.entries(products).map(([id, { name, price }]) => (
              <form action={actions.add} method="post">
                <input type="hidden" name="id" value={id} />
                <button type="submit">
                  Add {name}, {money(price, "USD")}
                </button>
              </form>
            ))}
            <p>In your cart: {cart.map((id) => products[id]?.name).join(", ") || "nothing yet"}</p>
            {cart.length > 0 && (
              <form action={actions.buy} method="post">
                <button type="submit">Buy</button>
              </form>
            )}
          </section>
        );
      },
    },
  },

  actions: {
    add: ({ req, user }) => {
      const { id } = req.form();
      const cart: string[] = user.get("cart") ?? [];
      if (Object.hasOwn(products, id) && cart.length < 20) user.set("cart", [...cart, id]);
    },

    buy: async ({ user, content, services, siteUrl }) => {
      const cart: string[] = user.get("cart") ?? [];
      const items = cart.flatMap((id) => products[id] ?? []);
      if (!items.length || !siteUrl) return { message: "Your cart is empty." };

      // Keep the order first, so the webhook can find it.
      const order = await content.shop_order.create({
        what: items.map((item) => item.name).join(", "),
        total: items.reduce((sum, item) => sum + item.price, 0),
        paid: false,
      });

      const form: Record<string, string | number> = {
        mode: "payment",
        client_reference_id: order.id,
        success_url: `${siteUrl}/thank-you`,
        cancel_url: siteUrl,
      };
      items.forEach((item, i) => {
        form[`line_items[${i}][quantity]`] = 1;
        form[`line_items[${i}][price_data][currency]`] = "usd";
        form[`line_items[${i}][price_data][unit_amount]`] = item.price;
        form[`line_items[${i}][price_data][product_data][name]`] = item.name;
      });
      const session = await services.fetch("stripe", "/v1/checkout/sessions", {
        method: "POST",
        form,
      });
      if (!session.ok) return { message: "We can't take payments right now. Try again later." };
      return { redirect: session.json().url };
    },
  },

  webhooks: {
    paid: {
      from: "stripe",
      run: async ({ req, content, email, events, money }) => {
        const message = req.json();
        const session = message?.data?.object;
        if (!/^checkout\.session\.(completed|async_payment_succeeded)$/.test(message?.type)) return;
        // Some ways to pay take days. Stripe sends another message when the money is there.
        if (session.payment_status === "unpaid") return;
        // You may sell other things with the same Stripe account.
        if (!session.client_reference_id) return;

        // Stripe may send the same message twice.
        const order = await content.shop_order.get(session.client_reference_id);
        if (!order || order.paid) return;

        const to = String(session.customer_details?.email ?? "").toLowerCase();
        await content.shop_order.update(order.id, { paid: true, email: to });
        await events.send("order-paid", { total: order.total });
        if (to)
          await email({
            to,
            subject: "Your receipt",
            text: `Thank you! You bought: ${order.what}, for ${money(order.total ?? 0, "USD")}.`,
          });
      },
    },
  },
});
```

Prove that an order is paid once, and only when Stripe says so:

```ts plugins/shop/plugin.test.ts
import { assert, test, testPlugin } from "contentflurry/testing";

test("sends people to pay, and marks the order as paid once", async () => {
  const url = "https://checkout.stripe.com/c/pay/test";
  const shop = await testPlugin(import.meta.dirname, {
    answer: () => ({ status: 200, body: { url } }),
  });
  await shop.action("add", { id: "mug" });
  assert.deepEqual(await shop.action("buy"), { redirect: url });

  assert.equal(shop.stored("shop_order")[0]?.paid, false);

  // The order's id, as the shop gave it to Stripe.
  const asked = new URLSearchParams(shop.requests()[0]?.body);

  const message = {
    type: "checkout.session.completed",
    data: {
      object: {
        client_reference_id: asked.get("client_reference_id"),
        payment_status: "paid",
        customer_details: { email: "ada@example.com" },
      },
    },
  };
  await shop.webhook("paid", message);
  await shop.webhook("paid", message);

  assert.equal(shop.stored("shop_order")[0]?.paid, true);
  assert.equal(shop.emails().length, 1);
});
```

## Connect it to Stripe

Start with Stripe's test mode, where no money moves. Use the same mode for all of these steps.

1. Copy the secret key from [Stripe's API keys](https://dashboard.stripe.com/test/apikeys). In your admin, open the plugin's **Settings** and paste it.
2. Copy the webhook address there. It looks like `https://example.com/_hook/shop/paid`.
3. Add it in [Stripe's webhooks](https://dashboard.stripe.com/test/webhooks), for `checkout.session.completed` and `checkout.session.async_payment_succeeded`.
4. Stripe shows a signing secret that starts with `whsec_`. Paste it in the plugin's **Settings** too.
5. Make a page with the address `/thank-you`, where buyers arrive after they pay.
6. Buy something with Stripe's test card, `4242 4242 4242 4242`, with any future date and any code.

**On your own computer**, Stripe can't reach your site. [Stripe's command line tool](https://docs.stripe.com/stripe-cli) passes the messages on, and shows a signing secret to use while it runs:

```bash
stripe listen --forward-to localhost:4321/_hook/shop/paid
```

## Good to know

- **Never mark an order as paid on the thank-you page.** Anyone can open its address. Only the signed webhook proves it.
- **The cart stays full after paying**, since a webhook comes from Stripe and not from the buyer. To empty it when they go to pay, put `user.set("cart", [])` before the `redirect`.

**Make it yours:** keep the products as a content type, so the owner can change them, and count what's left with [stock](/docs/orders-and-stock#stock).
