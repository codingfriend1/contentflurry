---
title: Votes and polls
section: Plugins
order: 33
summary: Hearts, stars, or a question that leads to another one. No code in the browser, and no tracking.
---
Say what's counted, and give the widget `answers: true`. This one asks whether a post helped, and then why:

```tsx plugins/helpful/plugin.tsx
import { definePlugin } from "@contentflurry/plugin-sdk";

export default definePlugin({
  name: "helpful",
  version: "1.0.0",
  description: "Asks whether a post helped, and why.",
  votes: { helped: { label: "People it helped" } },
  polls: { why: { label: "What did you like?", choices: ["clear", "new"] } },
  widgets: {
    ask: {
      areas: ["article.end"],
      answers: true,
      render: async ({ doc, user, insights, actions }) => {
        if (!doc) return null;
        if (!(await user.voted(doc.id))) {
          const { votes } = await insights.get(doc.id);
          return (
            <form action={actions.answer} method="post">
              <button type="submit" name="helped" value="yes">This helped me</button>
              <span> {votes.helped} so far</span>
            </form>
          );
        }
        if (!(await user.polled(doc.id)))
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
    answer: async ({ req, doc, user }) => {
      if (!doc) return;
      const { helped, why } = req.form();
      if (helped) await user.vote(doc.id);
      if (why) await user.poll(doc.id, why);
    },
  },
});
```

After a button is pressed, only the widget changes, for that visitor. Without JavaScript, the same form opens the answer as a page.

## The words

| | Vote | Poll |
|---|---|---|
| **For** | Something you give once, like a heart | A choice |
| **Give it** | `user.vote(doc.id)` | `user.poll(doc.id, "clear")` |
| **Take it back** | `user.unvote(doc.id)` | `user.unpoll(doc.id)` |
| **What did they do?** | `user.voted(doc.id)` → true or false | `user.polled(doc.id)` → `"clear"` or null |
| **Totals** | `(await insights.get(doc.id)).votes.helped` | `….polls.why` → `{ clear: 9, new: 2 }` |

With more than one of a kind, name it last: `user.vote(doc.id, "hearts")`, `user.poll(doc.id, "clear", "why")`.

## Good to know

- **Draw it right for someone who hasn't pressed yet.** In a page everyone gets, `voted` is false and `polled` is null.
- **Only a poll's `choices` are stored**, so nothing a visitor types ends up there.
- **Nobody knows who pressed**, not even the site. Each page and question gets its own scrambled number.
- **Others see new numbers** within a minute. Set `fresh` to change that.
- **Say what counts as liking it:** `stars: { choices: ["1", "2", "3", "4", "5"], likes: ["4", "5"] }`. Those and every vote count for lists sorted by `insights.likes`.
- **Give each button an `id`**, so someone using a keyboard stays where they were.
- **The owner sees the totals** on your plugin's **Settings** page, and only they can clear them.
