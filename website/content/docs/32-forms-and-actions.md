---
title: Forms and actions
section: Plugins
order: 32
summary: Let visitors send something, and decide what happens next.
---
A widget shows the form. An action gets what was sent:

```tsx
widgets: {
  form: {
    areas: ["footer", "*"],
    render: ({ actions }) => (
      <form action={actions.join} method="post">
        <label for="join-email">Your email</label>
        <input id="join-email" name="email" type="email" required />
        <button type="submit">Join</button>
      </form>
    ),
  },
},
actions: {
  join: async ({ req, content }) => {
    const { email } = req.form();
    if (!email?.includes("@")) return { message: "That doesn't look like an email address." };
    await content.plugins.club.person.create({ email });
    return { message: "Welcome to the club!" };
  },
},
```

The site does the tiresome part: it checks that the form came from itself, and limits how often it's sent. You check what's in it, since anyone can type anything.

## What an action can return

| Return | What the visitor sees |
|---|---|
| `{ message: "Thanks!" }` | A page with your words, and a link back |
| `{ redirect: "/thank-you" }` | Another page of your site |
| `{ redirect: "https://pay.example.com/…" }` | A page of a service, if it's in your [`redirects`](/docs/orders-and-stock#send-buyers-to-pay) |
| `{ show: <p>Well done!</p> }` | These words in the widget, when it has `answers: true` |
| nothing | The page they were on, or the widget drawn again |

## Know the page

`doc` in an action is the page the form was on. The site works it out, so a visitor can't make one up:

```ts
ask: async ({ doc, req, content }) => {
  await content.plugins.questions.note.create({ about: doc?.title, text: req.form().text });
},
```

## Know the person

- `user.isSignedIn` says whether they're a member who signed in.
- `user.me` is that member, with their `email`. It's only for plugins that [keep things about people](/docs/orders-and-stock#an-order).
- `await user.subscribe(email)` signs them up for new posts. They get an email to confirm.

Next: [count what people do](/docs/count-what-people-do), or [email people](/docs/people-and-email).
