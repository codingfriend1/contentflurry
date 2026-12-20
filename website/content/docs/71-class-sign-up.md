---
title: Take sign-ups for a class
section: Examples
order: 71
summary: A form with limited places, a confirmation email, and a guest list in the admin.
---
**You'll use:** a widget, an action, a count that can't go wrong, and an email.

```tsx plugins/class/plugin.tsx
import { definePlugin, f, type } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "class",
  version: "1.0.0",
  description: "Takes sign-ups for your class, until it's full.",
  emails: { what: "you signed up for a class" },

  settings: {
    title: f.text({ label: "Class", default: "Bread for beginners", required: true }),
    places: f.int({ label: "How many places", default: 12, min: 1 }),
  },

  // The guest list. Each guest is erased when they ask, or a year after the last change.
  types: {
    class_guest: type.collection({
      title: "name",
      fields: {
        name: f.text({ required: true, eraseOnRequest: { preserveDays: 0 }, autoEraseAfterDays: 365 }),
        email: f.email({ indexed: true, eraseOnRequest: { preserveDays: 0 }, autoEraseAfterDays: 365 }),
      },
    }),
  },

  widgets: {
    form: {
      areas: ["content", "*"],
      answers: true,
      render: ({ options, counts, actions }) => {
        const left = options.places - counts.taken.get("class");
        if (left <= 0) return <p>{options.title} is full.</p>;
        return (
          <form action={actions.join} method="post">
            <h2>{options.title}</h2>
            <p>{left} places left</p>
            <label for="class-name">Name</label>
            <input id="class-name" name="name" required />
            <label for="class-email">Email</label>
            <input id="class-email" name="email" type="email" required />
            <button type="submit">Save my place</button>
          </form>
        );
      },
    },
  },

  actions: {
    join: async ({ req, options, content, counts, email }) => {
      const form = req.form();
      const name = (form.name ?? "").trim().slice(0, 100);
      const address = (form.email ?? "").trim().toLowerCase();
      if (!name || !address.includes("@"))
        return { show: <p>Please fill in your name and email.</p> };
      if (await content.class_guest.get({ query: { email: address } }))
        return { show: <p>You're already on the list.</p> };

      // Null when the class is full. Two people can't both get the last place.
      if (counts.taken.add("class", 1, { max: options.places }) === null)
        return { show: <p>Sorry, the last place just went.</p> };

      await content.class_guest.create({ name, email: address });
      await email({
        to: address,
        subject: `See you at ${options.title}`,
        text: `Hello ${name}, your place is saved.`,
      });
      return { show: <p>Your place is saved, {name}!</p> };
    },
  },
});
```

The owner puts it in a page with **+ Block**, and finds the guests under **Plugins**.

Prove that a full class stays full:

```ts plugins/class/plugin.test.ts
import { assert, test, testPlugin } from "contentflurry/testing";

test("stops when the class is full", async () => {
  const plugin = await testPlugin(import.meta.dirname, { settings: { places: 1 } });

  await plugin.action("join", { name: "Ada", email: "ada@example.com" });
  await plugin.action("join", { name: "Sam", email: "sam@example.com" });

  assert.equal(plugin.stored("class_guest").length, 1);
  assert.equal(plugin.emails().length, 1);
  assert.match(await plugin.widget("form"), /is full/);
});
```

**Make it yours:** for a class that costs money, send people to pay first, and save their place in the [webhook](/docs/orders-and-stock#send-buyers-to-pay).
