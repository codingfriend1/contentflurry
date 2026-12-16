# Access

Everything is closed until a sentence in a role opens it.

```ts
role("Writer", [
  { can: ["see", "write"], on: "post", whose: "shared" },
  { can: ["see", "write"], on: "images" },
]);
```

A role is a list of these, and nothing else. What you write is also what the database keeps, what the admin's form edits, and what the Roles page reads out in words.

## Write a sentence

| Part | Says | Left out, it means |
| --- | --- | --- |
| `can` | what they may do | it's always needed |
| `on` | which kinds of content, or which part of the site | it's always needed |
| `whose` | `"own"`, or `"shared"` for their own and those shared with them | anyone's |
| `where` | only items that match | every item |
| `fields` | only these fields | every field |

```ts
role("Shop helper", [
  { can: "see", on: "order", fields: ["number", "status"] },
  { can: "write", on: "order", where: { status: "packing" }, fields: ["status", "note"] },
  { can: "publish", on: "order", where: { total: between(0, 200) } },
]);
```

`where` takes the same comparisons as a [query](../query/README.md), apart from `not`.

On content, they can `read` what's live, `see` drafts too, `write`, `publish` and `delete`. The parts of the site, such as `images`, `themes` and `comments`, are in `areas` in [`role.ts`](role.ts), with what can be opened on each.

## What always holds

- **Sentences only add.** There's no "except", so their order never matters.
- **A change has to fit before and after.** The helper above can't move an order out of `packing`, because that takes it out of their reach.
- **Publishing doesn't reveal.** Someone who may publish an item still sees only the fields opened to them.
- **A new kind of content is closed** to everyone but the Owner and Managers until a role names it.
- **Some parts are never in a role you can edit**: people, settings, backups and the activity log (`reserved`). So no role can give itself more.
- **Claude never does more than the person it works for**, whatever its own role says.

## Ask before doing something

Every method in the broker starts by saying what's about to happen, in the same words:

```ts
deleteGroup(p: Principal, id: string): void {
  this.allow(p, { can: "manage", on: "people", to: "delete groups", confirm: true });
  // …
  this.change(() => {
    this.db.groups.find({ id }).remove();
    this.audit(p, "group.delete", id, `Deleted the group ${group.name}`);
  });
}
```

`allow` refuses with a message made from `to`, and notes it in the activity log.

| Add | When |
| --- | --- |
| `item: row` | it's about one item, for roles that open only some |
| `confirm: true` | it's about who has access, what code runs, or can't be taken back. They confirm with their passkey |
| `person: true` | only people may, never Claude, a key or a plugin |
| `can: "anyone"` | it's about their own account |

`change` saves all of it or nothing, and refuses to save a change without a line in the activity log. What isn't worth a line, such as a list view someone keeps, and what the site does by itself use `tx`.

The admin, the web API, Claude and plugins all call these methods, so a check can't be missing in only one of them.

## Check it

[Who may do what](../../../testing/test/who-may-what.md) opens every admin page and sends every form as each role. When you change a role or a check, run `pnpm test who-may-what -u` and read what moved.
