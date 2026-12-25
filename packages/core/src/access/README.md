# Access

Everything is closed until a permission in a role opens it.

```ts
role("Writer", [
  { can: ["create", "write"], tables: ["posts"], fields: ["all"], whose: "shared", if: true },
]);
```

A role is a list of permissions, and nothing else. The rules themselves are in [`libraries/authorization`](../../../../libraries/authorization/README.md), which knows nothing about ContentFlurry; [`role.ts`](role.ts) adds this site's parts and what no saved role can hold. What you write is also what the database keeps, what the admin's form edits, and what the Roles page reads out in words.

## Write a permission

Every part is always written out, so nobody has to know what leaving one out would mean.

| Part | Says | Can be |
| --- | --- | --- |
| `can` | what they may do | a list of `"see"`, `"create"`, `"write"`, `"delete"` and `"share"` |
| `tables` | where | a list of kinds of content, or parts of the site |
| `fields` | which fields, only with `see` and `write` | a list of names, or `["all"]` |
| `whose` | who made the record | `"own"`, `"shared"`, `"any"`, or a team such as `{ team: "Team A" }` |
| `if` | what has to be so about the record | `true`, or conditions |

```ts
role("Organizer", [
  // Sort any post that isn't live yet.
  {
    can: ["write"],
    tables: ["posts"],
    fields: ["categories", "tags"],
    whose: "any",
    if: { published: false },
  },
  // Publish what the team made, once it's ready.
  {
    can: ["write"],
    tables: ["recipe"],
    fields: ["published"],
    whose: { team: "Kitchen" },
    if: { stage: "ready", servings: { $gte: 2 } },
  },
]);
```

- **Writing a field includes seeing it.** So do deleting and sharing include seeing the record, but only the fields that another permission opens.
- **`published` is a field.** Writing it puts a record live or takes it down. `["all"]` never includes it, so publishing is always named.
- **Creating starts an empty record.** Which fields can be filled in is up to `write`.
- **`shared`** is their own and those shared with them.
- **A team** has a kind: `team`, `region`, or another you type under Staff. `{ team: { $in: ["Team A", "Team B"] } }` is either, and two kinds in one `whose` must both be so. Their own records aren't added by themselves.
- **`if`** takes the same comparisons as a [query](../../../../libraries/query/README.md), apart from `$ne`, which would open what nobody named. Several conditions must all be so. `{ published: true }` opens only what's live, never a change that waits. A field of what it links to has a dot, `{ "book.open": true }`: one step, through a link to one item, as that item is live.
- **Words from outside**, such as a stranger's review, are in a field with `explicit: true`. Anyone sees it once the item is live, but `all` in a role's `fields` doesn't include it: a role names it to see it before then or to change it. The Owner, a Manager and the site itself have it. An AI helper or a plugin needs it named even when it's live, and nobody finds an item by it in search. What names an item always shows, so it can't be explicit.
- **What only the site knows**, such as who sent a message, is in a field with `bySite: true`. Nobody can change it, the Owner included: only the site's own code (`kind: "system"`) and the plugin the type is from (`siteSets` in `access.ts`).
- **`confirm`** can be left out too: `true` asks for a passkey used in the last few minutes before anything the permission opens, and a list of fields asks before changing those. A change asks only when every permission that opens it asks, since permissions only add. What always asks, whatever the role, is in `lockedAsking` in [`collections/asking.ts`](../collections/asking.ts).
- **`asker`** can be left out: what has to be so about whoever asks, in the site's people fields (`people: { fields }` in the settings file), such as `{ plan: "paid" }`. The broker reads them from the database each time, never from the request. Only the Owner and a Manager set them (`broker.people.set`). A field with `self: true` is one people change themselves, such as a date of birth, so a permission can't depend on it, and an agent has no fields of its own, so it never fits one.

The parts of the site, such as `images`, `themes` and `comments`, are in `areas` in [`role.ts`](role.ts), with what can be opened on each.

Before a role is saved, the roles collection checks each permission with `problem` in [`permission-format.ts`](permission-format.ts): every part is there, and the tables, fields, teams, abilities and limits it names exist, so nothing is saved that opens something nobody meant. It runs however the role is saved, through `broker.roles` or straight through `content.roles`. Whether someone may save it is the [authorization library](../../../../libraries/authorization/README.md)'s question. Nobody saves or gives a role that opens more than they hold themselves (`roles.more`, with the library's `beyond`), whether to a person, a team, an invite, Claude or a key.

## Abilities

What the site does that isn't data, such as backing up the site or updating ContentFlurry, is an ability (D-254). A role opens one with limits, and every limit the ability takes is written out:

```ts
{ can: ["do"], abilities: ["backups.make"], limits: { most: [{ count: 1, per: "day", each: "person" }], confirm: "none", tell: [] } }
```

Each ability is described once in [`abilities.ts`](abilities.ts): what it lets someone do, the limits it takes, and whether it's `reserved` to the Owner and Managers or only for a `person`. The broker checks it with `this.able(p, "backups.make")`, which refuses with `CF-AUTH017` and the reason, and keeps the uses that a cap over time counts with [`AbilityUses`](../data/staff/ability-uses.ts). How limits work is in the [authorization library](../../../../libraries/authorization/README.md#abilities).

An ability can sit on top of a data permission. Deleting something in the trash forever (`trash.purge`) needs the permission to delete that thing and the ability, so the Owner can let a role tidy up without letting it erase anything for good. The roles a site starts with that can delete have it.

## What always holds

- **Permissions only add.** There's no "except", so their order never matters.
- **A change has to fit before and after.** The Organizer can't change a post so that it no longer fits, because that takes it out of their reach.
- **Publishing doesn't reveal.** Someone who may publish a record still sees only the fields opened to them.
- **A new kind of content is closed** to everyone but the Owner and Managers until a role names it.
- **Visitors is a role too** (`visitorsRole`), for anyone who opens the site: the public pages are drawn with it, and everyone else may read what it opens. It starts with what's published of every kind, and the owner can narrow it to some kinds (`roles.setVisitors`). It always opens the site's name, menus, design and images (`visitorsAlways`), never a kind that isn't published, and can't be given to anyone or removed.
- **Some parts are never in a role you can edit**: people, settings, how often pages are read, backups, raw HTML, the activity log, and where people sign in with what (`reserved`). So no role can give itself more.
- **An AI helper never does more than the person it works for**, whatever its own role says. Within that its roles decide, trashing, sharing and switching the theme included. It never chooses which plugins run, and never reaches people, settings, backups or the activity log (`never` in `access.ts`).
- **Every person has the locked permissions** in `lockedPermissions`, such as looking after their own passkeys. Nobody can change them, and each says why.
- **An AI helper can ask for one change to settings** when a permission with `needsApproval: true` says so. Its person approves it with a passkey, and the broker opens that one call, never more (`approvals.ts`, D-250).

## Ask before doing something

Every method in the broker starts by saying what's about to happen, by its words in [`checks.ts`](checks.ts):

```ts
remove(p: Principal, id: string): void {
  this.host.allow(p, "delete teams");
  // …
  this.host.change(() => {
    this.db.teams.find({ id }).remove();
    this.host.audit(p, "team.delete", id, `Deleted the team ${team.name}`);
  });
}
```

`checks.ts` lists every check outside content, each with what it needs, so reading it is reading every rule about people, settings, plugins and the rest. A test fails if code writes a permission in place, or if the list has a check nothing asks for. Content names its type, so its checks say it where they're made: `{ can: "publish", table: row.type, to: "publish this post", record: row }`.

`allow` refuses with a message made from the words, and notes it in the activity log. Whether to refuse is worked out in [`decisions.ts`](../data/decisions.ts), which answers every question about what someone's roles let them do, and changes nothing. To review who can do what, read `checks.ts`, then that file.

| In the list | When |
| --- | --- |
| `confirm: true` | it's about who has access, what code runs, or can't be taken back. They confirm with their passkey |
| `person: true` | only people may, never Claude, a key or a plugin |
| `can: "anyone"` | it's about their own account |

`change` saves all of it or nothing, and refuses to save a change without a line in the activity log. What isn't worth a line, such as a list view someone keeps, and what the site does by itself use `tx`.

The admin, the web API, Claude and plugins all call these methods, so a check can't be missing in only one of them.

## Check it

[Who may do what](../../../testing/test/who-may-what.md) opens every admin page and sends every form as each role. When you change a role or a check, run `pnpm test who-may-what -u` and read what moved.
