---
title: Count what people do
section: More for plugins
order: 33
summary: Hearts, stars, downloads or sign-ups. No code in the browser, and nothing about who it was.
---
Name each thing you count in `insights`, then record it when it happens. This one asks whether a post helped, and then why:

```tsx plugins/helpful/plugin.tsx
import { definePlugin } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "helpful",
  version: "1.0.0",
  description: "Asks whether a post helped, and why.",
  insights: {
    helped: { label: "People it helped", onePer: "browser", likes: true },
    why: { label: "What did you like?", choices: ["clear", "new"], onePer: "browser" },
  },
  widgets: {
    ask: {
      areas: ["article.end"],
      answers: true,
      render: async ({ doc, insights, actions }) => {
        if (!doc) return null;
        if (!(await insights.recorded("helped", { id: doc.id }))) {
          const { helped } = await insights.get(doc.id);
          return (
            <form action={actions.answer} method="post">
              <button type="submit" name="helped" value="yes">This helped me</button>
              <span> {helped} so far</span>
            </form>
          );
        }
        if (!(await insights.recorded("why", { id: doc.id })))
          return (
            <form action={actions.answer} method="post">
              <p>Thanks! What did you like?</p>
              <button type="submit" name="why" value="clear">It was clear</button>
              <button type="submit" name="why" value="new">I learned something</button>
            </form>
          );
        return <p>Thank you!</p>;
      },
    },
  },
  actions: {
    answer: async ({ req, doc, insights }) => {
      if (!doc) return;
      const { helped, why } = req.form();
      if (helped) await insights.record("helped", { id: doc.id });
      if (why) await insights.record("why", { id: doc.id, choice: why });
    },
  },
});
```

After a button is pressed, only the widget changes, for that visitor. That's what `answers: true` does. Without JavaScript, the same form opens the answer as a page.

## The three words

| | |
|---|---|
| `insights.record("hearts", { id: doc.id })` | Counts it |
| `insights.undo("hearts", { id: doc.id })` | Takes back what this visitor recorded |
| `insights.recorded("hearts", { id: doc.id })` | What this visitor recorded: their choice, `true` when there's none to make, or `null` |

`id` is any item, of any type: a post, a recipe, a type of your own. Leave it out to count for the whole site. To read the totals, see [insights](/docs/insights).

## What an event can say

```ts
insights: {
  hearts: { onePer: "browser", likes: true },
  stars: { choices: ["1", "2", "3", "4", "5"], likes: ["4", "5"], onePer: "browser" },
  downloads: { details: { file: ["guide.pdf", "workbook.pdf"] } },
  signups: { onePer: "member", details: { plan: ["free", "pro"] } },
  minutes: { label: "Minutes listened" },
}
```

| | |
|---|---|
| `label` | What the owner reads. Without it, the name |
| `choices` | What someone can pick. Record it with `choice: "5"` |
| `likes` | That it says someone likes the item, or which choices do. Those are added up in `likes` |
| `details` | Up to 5, each with the values it can have. Record them with `details: { file: "guide.pdf" }` |
| `onePer` | Who it counts once. Without it, every time counts |

To count more than one at once, give a `value`: `insights.record("minutes", { id: doc.id, value: 12 })`. Less than 0 takes away.

## Count each person once

- **`"browser"`** keeps a random number in the visitor's browser once they press something. The site stores it scrambled, differently for each item and event, so nothing shows that two came from the same person.
- **`"member"`** counts members who are signed in, and nobody else. It's the same person on their phone and their computer. What they did is erased with their account, and the totals stay.
- **`"day"`** counts each visitor once a day and puts nothing in their browser. For the rest of that day the site keeps a scrambled mark, made from their internet address and browser. The owner turns this on under **Settings → Readers**, and until then every time counts.
- **`["member", "browser"]`** uses the first one that applies.

Recording it again changes what they said, and never counts them twice.

## Good to know

- **Draw it right for someone who hasn't pressed yet.** In a page everyone gets, `recorded` is always null.
- **Only what you list is stored**, so nothing a visitor types ends up there.
- **Your plugin never sees who.** It gets totals, and what the visitor it's answering chose.
- **A member's other devices** draw the widget as if they haven't pressed yet, until they do. It still counts once.
- **Others see new numbers** within a minute. Set `fresh` to change that.
- **`record` is false when it wasn't counted:** the item isn't live, or it's for members and nobody is signed in.
- **Give each button an `id`**, so someone using a keyboard stays where they were.
- **The owner sees every event** on your plugin's **Settings** page, and only they can clear them.
