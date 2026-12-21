---
title: Interactive parts
section: Themes
order: 26
summary: Run code in the visitor's browser, for a calculator, a quiz or a list people can sort. For themes and plugins.
---
Pages are plain HTML. When a part has to react at once, write it as a [Preact](https://preactjs.com/guide/v10/hooks) component in `theme/interactive/`:

```tsx theme/interactive/savings.tsx
import { useState } from "preact/hooks";

export default function Savings({ rate }: { rate: number }) {
  const [amount, setAmount] = useState(100);
  return (
    <label>
      Each month
      <input type="number" value={amount} onInput={(e) => setAmount(Number(e.currentTarget.value))} />
      After a year: {Math.round(amount * 12 * (1 + rate / 100))}
    </label>
  );
}
```

Then show it in a layout. `part` is the name of the file:

```tsx
import { Interactive } from "@contentflurry/theme-sdk";

<Interactive part="savings" title="Savings calculator" height={120} props={{ rate: 4 }}>
  <p>At 4%, saving 100 a month makes 1,248 in a year.</p>
</Interactive>
```

- **`title`** says what it is to people using a screen reader.
- **`props`** is all it knows: text, numbers, lists and objects. Anyone can read it.
- **`height`** is about how tall it starts. It then fits its content.
- **What's inside** shows to visitors without JavaScript.

**In a plugin** it's the same: put the file in your plugin's `interactive/` folder, and import `Interactive` from `@contentflurry/plugin-sdk`.

## What it can't do

It runs in a frame of its own, with your theme's styles. It can't see the page around it, read cookies, keep anything after the visitor leaves or load from other websites. That's what makes a stranger's plugin safe to try.

## Do you need it?

Often not:

| You want | Use |
|---|---|
| Something that opens and closes | `<details>` |
| A button that counts, or a question that leads to another | [Count what people do](/docs/count-what-people-do) |
| A form | [Forms and actions](/docs/forms-and-actions) |
| A longer list | [`<ShowMore>`](/docs/lists#show-more) |
| Something that changes by itself | `<Fresh>`, below |

## Parts that change by themselves

Pages are kept until your content changes, so "Open now" would go stale. Put it in `theme/fresh/`:

```tsx theme/fresh/open-now.tsx
export default function OpenNow({ now, from, until }: { now: string; from: number; until: number }) {
  const hour = Number(now.slice(11, 13));
  return <p>{hour >= from && hour < until ? "Open now" : "Closed"}</p>;
}
```

```tsx
import { Fresh } from "@contentflurry/theme-sdk";

<Fresh part="open-now" seconds={60} props={{ from: 9, until: 17 }}>
  <p>Open from 9 to 5</p>
</Fresh>
```

The page stays kept, and this part is drawn again once it's that old. It's drawn on the server, so the page needs no script. `now` is the time in UTC. Everyone sees the same one.

In a plugin, give a widget `fresh: 60` instead.
