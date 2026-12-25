# Collections

Everything the site keeps is described the same way, with the fields content uses, and asked the same way, through roles.

```ts
export const passkeys = collection({
  one: "Passkey",
  label: "Passkeys",
  whose: "personId",
  managedBy: "internal",
  about: "passkeys",
  restore: "keep",
  index: ["personId"],
  fields: {
    personId: f.reference("people", { required: true }),
    name: f.text({ required: true }),
    // …
  },
});

broker.asPerson(p).content.passkeys.find({ query: { personId: p.id }, sort: { createdAt: 1 } });
broker.asRole("sign-in").content.passkeys.update({ id }, { counter });
```

- **`find({ query, sort, limit, fields })`, `get`, `create`, `update` and `remove`** are the same words themes and plugins use for content. Each request is checked with the asker's roles before it reaches the table (`asking.ts`): which records, which fields come back, and which fields a change may touch. Creating a record takes all its fields.
- **`whose`** names the field that says whose a record is, so a role can open “their own”. It's not a permission.
- **`managedBy`** says who looks after it: `admin` (the default) gives it a form made from its fields, `plugin` leaves it to a plugin's own pages, and `internal` to the site's own code, so the admin never lists it. It says nothing about who may read it: only roles do.
- **`single: true`** is for something there's only one of, such as settings. It's asked with `get()` and `set()`, checked like the rest: `set` the first time is adding it, after that changing it.
- **`restore`** says what restoring a backup does with it: `true` brings it back as it was, `false` leaves it as it is now. A field of a one-of-a-kind collection can say it too, to be treated the other way: `f.json({ restore: true })`. The site's own tables also say `never`, which a new server starts without, or `members` (see the query README).
- **`about`** says what it keeps about people, from the Privacy page. A field that keeps something else says it too, such as `f.datetime({ about: "nothing" })`. Fields about one person in an item, such as a buyer's address, say `eraseOnRequest`, and how long they're kept with `requiredPreservationDays` and `autoEraseAfterDays`, as in content.
- **`table`** names the table it's kept in, when that's called something else, such as the activity log, kept in `auditLog` since before it was a collection.
- **Without `drafts` or `languages`** a collection is a plain table, made by `tableOf` from its fields. The SQL is what the query library writes, so a collection that moves here needs no upgrade when its columns stay the same.
- **`asPerson(p)`** asks as someone, with their roles and the locked permissions every person has. On the broker it also has every kind of content, with the calls a plugin or theme makes: `await broker.asPerson(p).content.posts.create({ title: "Hello" })`. **`asPlugin(name)`** asks as a plugin does, with what the owner approved for it and its own kinds; inside a plugin, `content` is already this. **`asRole(name)`** asks as one of the site's own jobs, such as `sign-in`, which can do only what its role in `siteRoles` opens. No code can do everything.
- **Locked permissions** (`lockedPermissions`) and **what always asks for a passkey** (`lockedAsking`) are data, each with a `why`, so the Roles page can show what's fixed instead of it being only in code.

Old addresses and where they lead now are the collection [`redirects`](site.ts), and the views people keep of lists are [`savedViews`](site.ts): their own, and the ones shared with everyone, which a locked permission opens. A permission's conditions about a collection's fields, such as `{ shared: true }`, are checked against its definition (`collectionDef`).

How the site is set up is one record, [`settings`](settings.ts): mail, the CDN, backups off the server, members, comments, emails to subscribers and business records, each a part that's empty until it's turned on. Ask a part as someone with `part(site.asPerson(p).content.settings, "mail")`, which their roles check (`checkChange()` checks first, before any other step, so someone who may not learns nothing from the answer); the site's own work, such as sending, asks `part(db, "mail")`. Only a person may ask the settings, saved views and groups (`forPeopleOnly`), whatever an AI helper, a key or a plugin was allowed. Setting up email, Cloudflare or backups off the server asks for a passkey; turning email or Cloudflare off doesn't, because stopping trouble never asks, but stopping backups does. What visitors see about the site is the content type `branding`.

Kinds of content are asked the same way: `broker.asKind(p, "posts")` gives what's live, and `broker.asKind(p, "posts", "drafts")` what people work on, with the same `find`, `get`, `count` and `search` ([`kinds.ts`](kinds.ts)). Every list and count of content, `broker.find` and `broker.count`, is asked this way. Besides its fields, each item has columns for where it stands: `published`, `hasDraft`, `scheduled`, its `place` in the site's order and the date it goes by (`dated`). Each kind is read through a temporary view with a column for each field, made again when its fields change, so nothing new is kept on the disk. Each item is checked by the permissions the rest of the broker uses, and what's only for members, a team or a group stays out for everyone else. A permission is a condition on the records where it can be one, so a page counts only what someone may see; one about a linked item, or a list, is checked item by item. Changes still go through the broker's own methods. A kind that's never published, such as a form's messages, has a table of its own instead, `kind_<name>` with a column for each field ([`plain-kinds.ts`](../data/plain-kinds.ts), D-255).

How a collection becomes a table, and how each request is checked, is the [collections library](../../../../libraries/collections/README.md). What's here is ContentFlurry's own: the collections, what each keeps about people and how a backup treats it, the locked permissions, and the site's own jobs.

Sign-ins, passkeys, codes by email, keys for outside tools and AI apps, for the team and for members, are in [`sign-ins.ts`](sign-ins.ts).

People, invites, roles, teams, groups and shares are described in [`people.ts`](people.ts), and their tables are made from them; teams, groups, roles and invites are asked through roles, and the others move there one at a time.

A collection without an `id` names the fields that find a record together with `key`, such as a team and a person in it. The authentication library reads them through `asRole("sign-in")` and `asRole("members")`.

A request that changes something asks for a passkey used in the last few minutes when every permission that opens it says `confirm`, or when `lockedAsking` says so (D-253). An entry with `fields` asks only when one of them is set, not when it's emptied.
