---
title: Add an “Open now” sign
section: Examples
order: 74
summary: A sign that's right at any time of the day, with hours the owner sets.
---
**You'll use:** settings, and a widget that stays fresh.

```tsx plugins/open/plugin.tsx
import { definePlugin, f } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "open",
  version: "1.0.0",
  description: "Says whether you're open right now.",

  settings: {
    from: f.int({ label: "Opens at (hour, UTC)", default: 9, min: 0, max: 23 }),
    until: f.int({ label: "Closes at (hour, UTC)", default: 17, min: 1, max: 24 }),
  },

  widgets: {
    sign: {
      areas: ["top", "*"],
      fresh: 60, // drawn again every minute
      render: ({ now, options }) => {
        const hour = Number(now.slice(11, 13));
        const open = hour >= options.from && hour < options.until;
        return <p class={open ? "cf-open" : "cf-closed"}>{open ? "Open now" : "Closed"}</p>;
      },
    },
  },
});
```

The page around it stays ready-made and fast. Only this line is drawn again.

A test can say what time it is:

```ts plugins/open/plugin.test.ts
import { assert, test, testPlugin } from "contentflurry/testing";

test("knows when it's closed", async () => {
  const noon = await testPlugin(import.meta.dirname, { now: "2026-12-01T12:00:00Z" });
  const night = await testPlugin(import.meta.dirname, { now: "2026-12-01T23:00:00Z" });

  assert.match(await noon.widget("sign"), /Open now/);
  assert.match(await night.widget("sign"), /Closed/);
});
```

**Make it yours:** close on some days. `new Date(today).getUTCDay()` is 0 on Sunday, and `today` goes by the site's own clock.
