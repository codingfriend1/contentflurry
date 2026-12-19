# Pages of the admin

Each file here holds the pages for one part of the admin. A page says what it's called and what it shows, and `page` draws everything around it.

```ts
app.get("/admin/teams", async (c) =>
  page(c, {
    title: "Teams",
    lede: "Give people who do the same work the same roles.",
    actions: html`<a class="button primary" href="/admin/teams?new">Make a team</a>`,
    body: list(await teams.find()),
  }),
);
```

Only `title` and `body` are needed. Everything else is in `Page`, in [`frame.ts`](../frame.ts):

| | |
| --- | --- |
| `heading` | When the heading should say more than the tab. `false` when the body is one card with a heading of its own |
| `lede` | A sentence or two under the heading |
| `back` | Where this page came from: `["Teams", "/admin/teams"]` |
| `actions` | Buttons next to the heading |
| `avatar` | Letters in a circle, on a page about one person |
| `status` | When something went wrong, such as `422` for a form to correct |
| `script`, `frames` | What the page needs besides the usual: the editor, passkeys, or a preview in a frame |
| `menu` | `false` for a page outside the admin, such as signing in |

## Changing something

A form changes something, then goes to a page that shows the result:

```ts
app.post("/admin/teams/delete", async (c) => {
  await teams.remove(c.req.query("name") ?? "");
  return c.redirect("/admin/teams", 303);
});
```

Change people, groups and teams with `people`, `groups` and `teams` from [`services.ts`](../services.ts), in the words plugins use. Everything else goes to the broker.

A page never checks what someone may do. The broker does, and refuses with an error that says what to do about it. That error becomes a page by itself, and "confirm it's you" does too.

Use `button` for a form that's only a button, and `hidden(c)` inside any other form. Without it, the form is refused.

## Long lists

Show the first ones, with `loadMore` under them. It draws nothing when there are no more.

```ts
loadMore(`/admin/trash?shown=${shown + step}`, step, total - items.length);
```

## A new page

Add it to the menu in [`areas.ts`](../areas.ts), with who it's for. Then run `pnpm test who-may-what -u`, and read in `packages/testing/test/who-may-what.md` who can open it.
