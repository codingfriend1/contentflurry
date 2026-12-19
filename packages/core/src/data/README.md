# The broker

The only code that talks to the database. The admin, the web API, Claude, themes, plugins and the importer all come through it, and every method starts with who is asking.

```ts
const draft = broker.createDraft(me, "posts", { title: "Opening hours", slug: "hours" });
broker.updateDraft(me, draft.id, { title: "New opening hours" }, { baseVersionId: draft.versionId });
broker.publish(me, draft.id);
```

`me` is a [principal](../access/principal.ts): a person, an agent, a plugin or the site itself. Permissions are checked here and nowhere else, so a new page or tool can't forget them. What opens things is in [Access](../access/README.md).

## Read

```ts
broker.get(me, id, { draft: true });                  // one item
broker.bySlug(me, "posts", "hours");
broker.query(me, "posts", {                            // many
  where: { categories: { slug: "news" } },
  orderBy: ["publishedAt", "desc"],
  limit: 10,
  fields: ["title"],                                  // only these, so the texts aren't read
});
broker.resolvePath(visitor, "/blog/hours");           // a document, a redirect, private or none
broker.may(me, "publish", { id });                    // whether to show the button
```

Themes and plugins ask through [`content.posts.find(…)`](../services/content.ts) (D-216), which turns their words into these calls.

`broker.together(() => { … })` makes several changes as one: all of them, or none when one fails.

What leaves the broker holds only the fields that person can see.

## Drafts and versions

Every save is a version. An item points to the one that's live and the one that's a draft, so a live page can be edited without changing it.

| `status` | |
| --- | --- |
| `draft` | Never live |
| `published` | Live, with nothing waiting |
| `published_with_changes` | Live, with a draft beside it |
| `archived` | Was live, and was taken down |

- **`updateDraft`** needs the version the change was made from. When someone saved in between, it refuses with `CF-DOC003`, so nobody's work is overwritten. With `keepEditedAt: true`, a change that doesn't change what it says, such as a script tidying titles, keeps the item's `editedAt`, a theme's “Updated” date.
- **Autosave** rewrites the writer's own version for up to 30 minutes, so the history has one version per sitting.
- **`publish`** checks every field, gives a post its date, asks the [checks](../checks/README.md) and plugins, and moves the address. The old address redirects, always in one step.
- **`schedulePublish`** follows later edits by someone who may publish. An edit by anyone else cancels it, so nothing unreviewed goes live on a timer.

`audience` says who can open a live page: `everyone`, `members` or `team`. Each principal is given the audiences it can open, so lists, search, feeds and exports leave the rest out by themselves.

## Make a change

Every method that changes something has the same shape:

```ts
setAddresses(p: Principal, prefixes: Record<string, string>) {
  this.allow(p, { can: "write", table: "settings", to: "change where pages live" });
  this.change(() => {
    this.db.addresses.put({ … });
    this.audit(p, "addresses.set", "type:posts", "Moved every post to /articles/…");
  });
  this.emitTags(["routes"]);
}
```

| | |
| --- | --- |
| `allow` | Refuses unless a permission opens it. `to` finishes the sentence “not allowed to …” |
| `change` | Saves all of it or nothing, and refuses a change without a line in the activity log |
| `audit` | That line |
| `tx` | The same as `change` for what isn't worth a line |
| `emitTags` | Says what changed, once it's saved, so [pages](../../../render/README.md#the-cache) are drawn again |

Each line has a seal that only fits if nothing else changed the log. [`activity-seal.ts`](activity-seal.ts) makes and checks them. To change lines yourself, such as to take out a name, do it inside `rewrite`.

In `allow`, `record` names the item, `confirm` asks for a passkey used in the last five minutes, and `person` keeps agents, keys and plugins out whatever they were given.

## Where things are

`Broker` is one class written in layers. Each file in [`broker/`](broker/) builds on the ones above it in this table, and a method goes in the first layer that has what it needs.

| Layer | What's in it |
| --- | --- |
| [`store`](broker/store.ts) | Transactions, the activity log, checking fields, telling others about changes |
| [`access`](broker/access.ts) | Who is asking, `allow`, `may`, fields, actions that ask for a passkey |
| [`notices`](broker/notices.ts) | Email settings, webhooks, events and jobs for plugins |
| [`accounts`](broker/accounts.ts) | Invites, sign-ins, passkeys, keys, names visitors see, what Claude is kept to |
| [`email-sign-in`](broker/email-sign-in.ts) | Signing in by email |
| [`people`](broker/people.ts) | Roles, groups, the access summary, saved list views |
| [`images`](broker/images.ts) | The image library |
| [`reading`](broker/reading.ts) | Getting, finding and listing content, history, sharing |
| [`search`](broker/search.ts) | Full-text search |
| [`rules`](broker/rules.ts) | What has to be right before publishing |
| [`custom-types`](broker/custom-types.ts) | Kinds of content the site makes, such as books |
| [`custom-fields`](broker/custom-fields.ts) | Fields the site adds to its content |
| [`documents`](broker/documents.ts) | Drafts, publishing, scheduling, the trash |
| [`linked-choices`](broker/linked-choices.ts) | Turning the choices of a field into items of their own |
| [`image-changes`](broker/image-changes.ts) | Replacing or removing an image everywhere |
| [`leaving`](broker/leaving.ts) | A copy of someone's data, and erasing them |
| [`extensions`](broker/extensions.ts) | Versions of themes and plugins, what plugins may do |
| [`backups`](broker/backups.ts) | Backing up, restoring, changed content types |
| [`moving-types`](broker/moving-types.ts) | Renaming a kind of content, moving what's in it to another one, and removing it |
| [`services`](broker/services.ts) | Cloudflare, and where backups are sent |

[`members.ts`](members.ts), [`comments.ts`](comments.ts), [`subscribers.ts`](subscribers.ts), [`votes.ts`](votes.ts) and [`views.ts`](views.ts) stand on their own, as `broker.members`, `broker.comments`, `broker.subscribers`, `broker.votes` and `broker.views`. They're given only what they need.

## The database

Every table is described once in [`tables.ts`](tables.ts), with what it keeps about people and what a restore does with it. [Queries](../query/README.md) explains how to ask one something. Only [`database.ts`](database.ts) imports SQLite.

What's in an item is JSON in `versions`, so a new content type needs no new table. When a type changes, [`fit-content.ts`](fit-content.ts) moves what's saved to the new shape at the next start, after a backup. Nothing is thrown away: what doesn't fit stays saved and is listed in Site health.

## Backups

[`backups.ts`](backups.ts) copies the database, compresses it, and links the images beside it, so images that didn't change take no extra space where the disk supports it. [`offsite.ts`](offsite.ts) and the [server](../../../server/README.md) lock the files and send them to storage the owner has. A restore replaces everything in one step, except people and how they sign in. Anyone erased since stays erased.
