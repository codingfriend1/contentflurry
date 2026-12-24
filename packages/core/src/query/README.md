# The site's tables

Tables are described with the [query library](../../../../libraries/query/README.md). A table of the site's also says two things, so nobody forgets them:

```ts
const sessions = table({
  about: "signIns",
  restore: "never",
  index: ["principalId"],
  columns: { id: text().key(), principalId: text(), lastSeenAt: time() },
});
```

Add it to `tables` in [`data/tables.ts`](../data/tables.ts), and it's `db.sessions`.

`db.sessions` checks nothing, so it's only for the broker's own steps, such as sending what's queued. Code acting for someone asks the [collections](../collections/README.md) instead: `site.asPerson(p).content.sessions`, which their roles check, or `site.asRole("sign-in")` for one of the site's own jobs (D-253).

- `about` says what it keeps about people. It's one of the entries in [`personal-data.ts`](../data/personal-data.ts), which fill the Privacy page, or `"nothing"`. A column that differs from the rest says so itself: `name: text().about("accounts")`.
- `restore` says what restoring a backup does with it.

| `restore` | When a backup is restored | On a new server |
| --- | --- | --- |
| `"replace"` | comes back as it was | comes along |
| `"keep"` | stays as it is now | comes along |
| `"members"` | stays, unless the site never had members | comes along |
| `"never"` | stays as it is now | starts empty |

A collection can say `restore: true` for `"replace"` and `false` for `"keep"`. The fields of settings can each be restored otherwise than the rest, with the same words in `restoreFields` (from the `restore` of a collection's fields): a restore keeps those fields aside and puts them back, or brings only those back from the backup.

`onlyValues` keeps a visitor from bringing a comparison where a value belongs: the web API, AI agents and passkey sign-in use it.

## Change a table

Change the description, which is what new sites start with. Then add a statement with the same change to `upgrades` in [`schema.ts`](../data/schema.ts), so existing sites get it too. One statement is enough for everything between two releases. Tests tell you when you forgot, and when the two aren't the same.
