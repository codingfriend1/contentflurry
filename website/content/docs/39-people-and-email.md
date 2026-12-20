---
title: People, groups and email
section: Plugins
order: 39
summary: Email someone, open pages to a group, and keep a list of your own, such as customers.
---
## Send an email

Say why people hear from you. The owner approves it, and every email ends with it:

```ts
emails: { what: "you bought something in our shop" },
```

Then, in an action, a webhook, an event or a schedule:

```ts
await user.email({ subject: "Your receipt", text }); // whoever sent the form
await email({ to: order.email, subject: "Your receipt", text }); // an address you were given
await people.customers.find({ query: { group: "vip" } }).email({ subject: "New mugs", text });
await people.staff.find({ query: { role: "owner" } }).email({ subject: "New order", text });
```

It's plain text. Nothing is sent while the site's email is off.

| Who | You need | Good to know |
|---|---|---|
| Whoever sent the form, or an address you have | `emails` | 100 an hour, and 5 to one address |
| People of your own kind | `emails` | Up to 1,000 at a time, sent 100 an hour, each with a link that stops them |
| Members | `emails` and `people:email:members` | The same |
| The owner | `people:email:owner` | If they want those from plugins |
| Others on staff | `people:email:staff` | Only who added an address |
| Subscribers | `people:email:subscribers` | Only about a live page: `people.subscribers.find().email({ doc: doc.id })` |

## Put someone in a group

A group opens pages the owner keeps for it, such as letters for people who give each month:

```ts
groups: {
  supporters: { label: "Supporters", what: "people who give each month", join: "/give" },
},
webhooks: {
  paid: {
    from: "cards",
    run: async ({ req, groups }) => {
      const { type, email, paidUntil } = req.json();
      const supporters = groups.get("supporters");
      if (type === "renewed") await supporters.addMembers([{ email, until: paidUntil }]);
      if (type === "cancelled") await supporters.removeMembers([{ email }]);
    },
  },
},
```

- **It goes by address**, so a guest who gives before they join is in the group once they do.
- **`until`** is when it ends. Leave it out for someone who stays. Add them again at each payment to move it.
- **`join`** is where a member who isn't in it yet is sent.
- **Whoever sent the form** can go in or out: `await user.joinGroup("supporters", { until })` and `await user.leaveGroup("supporters")`.
- **Only your own groups.** You can't see the owner's or another plugin's.

Need groups you can't name ahead, such as one for each course? Ask for `groups:create`, then use `groups.create({ name: "autumn", label: "Autumn course" })`.

## Keep a list of your own

```ts
people: { customers: { label: "Customers", one: "Customer", days: 730 } },
```

```ts
const customer = await people.customers.create({ email });
await customer.joinGroups(["vip"]);
```

It's a list of addresses, and nothing more. Someone is forgotten `days` after you last called `create` for them. The owner sees the list under **Audience**, and can erase anyone there. Keep what they bought in [an order](/docs/orders-and-stock#an-order).

## Find people

`people.members` sign in on your site, `people.staff` work on it, and `people.subscribers` get new posts by email. Find them as you find content:

```ts
const sam = await people.customers.get({ query: { email: "sam@example.com" } });
const vips = await people.customers.find({ query: { group: "vip" }, limit: 50 });
const banned = await people.members.find({ query: { banned: true } }).count();
```

| What you can do | What it does |
|---|---|
| `.joinGroups(names, { until })`, `.leaveGroups(names)`, `.getGroups()` | Your own groups |
| `.email({ subject, text })` | Emails each of them, without telling you their addresses |
| `.ban()`, `.unban()` | Stops a member from signing in and commenting |
| `.unsubscribe()` | Takes them off the email list |
| `.remove()` | Erases them for good |

- **Your own kinds need no permission.** For the site's people, ask for what you do: `people:read:members`, `people:ban:members` and [so on](/docs/permissions-and-limits).
- **Staff have names and roles, never addresses.** They can only be changed in the admin.
- **The last three rows need a `query`** after `find`, so a mistake is never about everyone.

Nothing on this page works in a widget, and a check before publishing can only read.
