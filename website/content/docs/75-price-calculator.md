---
title: Build a price calculator
section: Examples
order: 75
summary: The price changes as visitors type, inside a plugin the owner can put on any page.
---
**You'll use:** an interactive part, and settings.

The part that runs in the browser:

```tsx plugins/price/interactive/calculator.tsx
import { useState } from "preact/hooks";

export default function Calculator({ perGuest, setup }: { perGuest: number; setup: number }) {
  const [guests, setGuests] = useState(20);
  return (
    <div>
      <label for="guests">How many guests?</label>
      <input
        id="guests"
        type="number"
        min={1}
        value={guests}
        onInput={(e) => setGuests(Number(e.currentTarget.value))}
      />
      <p aria-live="polite">
        About <strong>${((setup + guests * perGuest) / 100).toFixed(0)}</strong>
      </p>
    </div>
  );
}
```

The plugin, which gives it the prices the owner set:

```tsx plugins/price/plugin.tsx
import { definePlugin, f, Interactive } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "price",
  version: "1.0.0",
  description: "Lets visitors work out what your catering costs.",

  settings: {
    perGuest: f.money({ label: "For each guest", currency: "USD", default: 3500 }),
    setup: f.money({ label: "To set up", currency: "USD", default: 15000 }),
  },

  widgets: {
    calculator: {
      areas: ["content", "*"],
      render: ({ options, money }) => (
        <Interactive
          part="calculator"
          title="Catering price calculator"
          height={140}
          props={{ perGuest: options.perGuest, setup: options.setup }}
        >
          <p>
            {money(options.setup, "USD")} to set up, and {money(options.perGuest, "USD")} for each
            guest.
          </p>
        </Interactive>
      ),
    },
  },
});
```

Someone without JavaScript reads the prices instead.

**Make it yours:** it runs in a frame of its own, so it can't send anything. Put [a form](/docs/forms-and-actions) next to it for people who want to book.
