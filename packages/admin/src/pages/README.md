# Pages of the admin

Each file here holds the pages for one part of the admin. A page says what it's called and what it shows, and `page` draws everything around it.

The folders follow the admin's menu: `content/`, `audience/` (members, groups, subscribers), `design/`, `staff/` (people, roles, keys, signing in), `settings/` and `health/`. Home and plugins are their own areas, so they're at the top.

A section is its own Hono app, as in [Hono's docs](https://hono.dev/docs/guides/best-practices), and [`admin.ts`](../admin.ts) mounts it at its address. What it needs is on `c.var`, typed in [`env.ts`](../env.ts):

```ts
/** At /admin/webhooks. */
export const webhooks = new Hono<AdminEnv>();

webhooks.get("/new", (c) => {
  const { broker, me, page } = c.var;
  broker.webhooks.find(me);
  return page(c, { title: "Add a webhook", body: hookForm(c) });
});
```

```ts
pages.route("/admin/webhooks", webhooks); // in admin.ts
```

A form that saves something is described once, with `f.*`, and the same description draws the form and checks what's sent. A mistake is refused in a plain sentence, never cut short or dropped:

```ts
const checked = validate(webhook, (c, problems) => { throw … });

webhooks.post("/", checked, (c) => {
  const { broker, me } = c.var;
  broker.webhooks.create(me, c.req.valid("form"));
  …
});
```

```ts
formFor(webhook, saved); // the form's fields, filled with what's saved
```

Keep nothing at the top of the file that belongs to one site, such as a list or a count: one process can run several sites, as the demo does, and a test checks it. Something a site keeps between requests belongs to its broker, such as `broker.activity.changedLately(p, now)`.

Every section is written this way except signing in ([`sign-in.ts`](staff/sign-in.ts)), which adds the check that every other page goes through, so it's added to the app first.

A page:

```ts
peoplePages.get("/teams", (c) => {
  const { broker, me, page } = c.var;
  return page(c, {
    title: "Teams",
    lede: "Give people who do the same work the same roles.",
    actions: html`<a class="button primary" href="/admin/teams?new">Make a team</a>`,
    body: list(broker.teams.find(me)),
  });
});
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

Use `content`, `people`, `groups` and `teams` from [`services.ts`](../services.ts) for what plugins and themes have too. They're the same words, so what you know from a plugin works here:

```ts
const about = await content.pages.get({ query: { slug: "about" } });
await content.posts.update(post.id, { title: "Soup" }, { version: post.version, message: "Edited in the list" });
await content.of(type).publish(id);
const drafts = await content.of(type).find({ search: "soup", state: "draft", sort: { updatedAt: -1 } });
```

The admin can do a few things more, which a plugin is refused: `unpublish`, `versions`, a `message` for the history, and `version`, the one the form was filled in from. When someone else saved after that, theirs isn't overwritten. Lists can also ask for a `search`, an `author` and a `state`, and each item says in `saved` who made it, when it changed and whether it's live.

Everything that only the admin has goes to the broker: settings, roles, backups, images, and the editor's form and autosave. So does a small read in the middle of a template, since `broker.find` answers at once. It takes the same `query`, `sort`, `limit` and `drafts`.

A page never checks what someone may do. The broker does, and refuses with an error that says what to do about it. That error becomes a page by itself, and "confirm it's you" does too.

Use `button` for a form that's only a button, and `hidden(c)` inside any other form. Without it, the form is refused.

## Filtering and sorting a list

A content list's **Filter and sort** panel is worked out from each field's kind, so a type says nothing about lists: a yes or no field, a single choice or a single link is picked from its options (`is_<field>` in the address), and a number or a date is between two values (`from_<field>`, `to_<field>`). Fields that hold text, several links or JSON are left out: text is found with the search, and several links have their own filters. A value that doesn't fit is ignored, not an error. The code is in `content/content.ts`.

## Long lists

Show the first ones, with `loadMore` under them. It draws nothing when there are no more.

```ts
loadMore(`/admin/trash?shown=${shown + step}`, step, total - items.length);
```

## A new page

Add it to the menu in [`areas.ts`](../areas.ts), with who it's for. Then run `pnpm test who-may-what -u`, and read in `packages/testing/test/who-may-what.md` who can open it.
