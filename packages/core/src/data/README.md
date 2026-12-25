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
broker.get(me, id, { drafts: true });                 // one item
broker.bySlug(me, "posts", "hours");
broker.find(me, "posts", {                            // many
  query: { categories: { slug: "news" } },
  sort: { publishedAt: -1 },
  limit: 10,
  fields: ["title"],                                  // only these, so the texts aren't read
});
broker.paths.resolve(visitor, "/blog/hours");           // a document, a redirect, private or none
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
- **`publish`** checks every field, gives a post its date, asks [proofreading](../proofreading/README.md) and plugins, and moves the address. The old address redirects, always in one step.
- **`schedule.publishAt`** follows later edits by someone who may publish. An edit by anyone else cancels it, so nothing unreviewed goes live on a timer.

`audience` says who can open a live page: `everyone`, `members` or `team`. Each principal is given the audiences it can open, so lists, search, feeds and exports leave the rest out by themselves.

## Make a change

Every method that changes something has the same shape:

```ts
update(p: Principal, prefixes: Record<string, string>) {
  this.host.allow(p, "change where pages live");
  this.host.change(() => {
    this.host.db.addresses.put({ … });
    this.host.audit(p, "addresses.set", "type:posts", "Moved every post to /articles/…");
  });
  this.host.changed(["routes"]);
}
```

| | |
| --- | --- |
| `allow` | Refuses unless a permission opens it. `to` finishes the sentence “not allowed to …” |
| `change` | Saves all of it or nothing, and refuses a change without a line in the activity log |
| `audit` | That line |
| `tx` | The same as `change` for what isn't worth a line |
| `changed` | Says what changed, once it's saved, so [pages](../../../render/README.md#the-cache) are drawn again |

Each line has a seal that only fits if nothing else changed the log. [`activity-seal.ts`](activity-seal.ts) makes and checks them. To change lines yourself, such as to take out a name, do it inside `rewrite`.

In `allow`, `record` names the item, `confirm` asks for a passkey used in the last five minutes, and `person` keeps agents, keys and plugins out whatever they were given.

## The subjects

Everything else is grouped by subject, and each one uses the same verbs (D-229):

```ts
broker.roles.find(me);                                // all of them
broker.roles.get(me, id);                             // one, or null
broker.roles.create(me, { name: "Helper" });          // the new one
broker.roles.update(me, id, { name: "Assistant" });   // as it is now. What isn't said stays
broker.roles.remove(me, id);
```

A subject can have a few verbs of its own, such as `broker.roles.openLike(me, "books", "posts")`. A few things are the same everywhere:

- **`get` gives null** for what isn't there, or what this person can't know about. When you can't go on without it, `existing(broker.images.get(me, id), "image", id)` gives the item or the right error.
- **`list`** is one page for a screen of the admin, with how many there are in all. `find` is for code.
- **A part of the site that can be off**, such as `members` or `comments`, has `settings` (null while it's off), `saveSettings` and `turnOff`.
- **A setting there's one of**, such as `mail` or `cdn`, has `get` (null while it's off), `save` and `remove`.
- **A queue**, such as `webhooks` or `pluginJobs`, has `take` for the next thing to do, and `sent` or `finish` to say how it went. Only the server uses these.

| Subject | What it is |
| --- | --- |
| [`staff`](staff/staff.ts) | The people who run the site: their roles, pausing, removing, a copy of their data, erasing them |
| [`roles`](staff/roles.ts), [`teams`](staff/teams.ts) | What staff, Claude and keys can be given, and staff who hold the same roles |
| [`invites`](staff/invites.ts) | One-time links, for someone new or to sign in again |
| [`sessions`](staff/sessions.ts), [`passkeys`](staff/passkeys.ts), [`emailSignIn`](staff/email-sign-in.ts) | How staff sign in |
| [`agents`](staff/agents.ts), [`keys`](staff/keys.ts) | What Claude may do, and keys for outside tools |
| [`savedViews`](staff/saved-views.ts) | Views of a list that staff keep |
| [`sensitiveActions`](staff/sensitive-actions.ts) | The actions the owner chose to ask for a passkey before |
| [`members`](members.ts), [`groups`](groups.ts), [`subscribers`](subscribers.ts), [`users`](users.ts) | The site's audience: people who can sign in, who they are together, who gets new posts by email, and the kinds of person plugins add |
| [`comments`](comments.ts), [`views`](views.ts), [`insights`](insights.ts) | What visitors write, press and read, and totals about an item. Comments are items of the type `comments`, kept by [`comment-store`](comment-store.ts) (D-251) |
| [`images`](images/images.ts) | The image library: describing, sorting, replacing and deleting them |
| [`backups`](backups/backups.ts), [`offsite`](offsite.ts), [`updates`](updates.ts) | Copies of the whole site, where they're also sent, and new versions of ContentFlurry |
| [`mail`](mail.ts), [`ownerMail`](owner-mail.ts), [`pluginMail`](plugin-mail.ts) | The account email goes through, and what waits to be sent |
| [`webhooks`](webhooks.ts), [`pluginJobs`](plugin-jobs.ts) | Tools and plugins that are told when something happens |
| [`extensions`](extensions/versions.ts), [`npm`](extensions/npm.ts) | The versions of the theme and the plugins, and what npm has |
| [`plugins`](extensions/plugins.ts), [`widgets`](extensions/widgets.ts) | What the owner lets each plugin do, how it's set up, and where it shows |
| [`pluginServices`, `pluginCalls`](extensions/plugin-services.ts) | The outside services plugins contact, and the requests they made |
| [`kinds`](kinds/kinds.ts), [`fields`](kinds/fields.ts) | Kinds of content and fields the site adds, such as books, and what it calls the others |
| [`moving`](kinds/moving.ts), [`linkedChoices`](kinds/linked-choices.ts) | Moving what's in one kind to another, and giving the choices of a field a kind of their own |
| [`pluginKinds`](kinds/plugin-kinds.ts) | Kinds of content plugins bring |
| [`paths`](page-paths.ts), [`previews`](previews.ts), [`review`](review.ts) | What lives at a path of the site, links that show a draft as a page, and drafts that wait for someone who may publish them |
| [`history`](history.ts) | Every version of an item, which one is live, and going back to one |
| [`sharing`](sharing.ts) | Who can open an item besides what their role gives: who it's shared with, its audience, and whose it is |
| [`order`](item-order.ts), [`trash`](trash.ts) | The order of a kind's items, put in by hand, and what people deleted |
| [`rules`](rules/rules.ts), [`publishing`](rules/publishing.ts) | What has to be right before something goes live, and what plugins say about it |
| [`addresses`](addresses.ts), [`redirects`](redirects.ts), [`imports`](imports.ts) | Where each kind of page lives, where old addresses lead, and what came from another site |
| [`records`](records.ts) | Records about people, such as orders, and how long the law says to keep them |
| [`activity`, `errors`](activity.ts) | What everyone did here, and what went wrong on the server |
| [`cdn`](cdn.ts) | Letting Cloudflare keep copies of pages |
| [`counts`](counts.ts), [`storage`](plugin-storage.ts), [`remembered`](remembered.ts) | What plugins keep |

Each is a class in a file of its own. It gets a `host` with only what it needs from the broker, so it can be read without knowing the rest.

## Where things are

What every subject uses is in layers. Each file in [`broker/`](broker/) builds on the ones above it in this table, and makes the subjects that need what it has. Something new goes in a subject, not in a layer.

| Layer | What's in it |
| --- | --- |
| [`store`](broker/store.ts) | Transactions, the activity log, checking fields, telling others about changes |
| [`access`](broker/access.ts) | Who is asking, `allow`, which refuses what [`decisions`](decisions.ts) says no to, and actions that ask for a passkey |
| [`notices`](broker/notices.ts) | `mail`, `webhooks`, `pluginJobs`, and telling all of them about a change |
| [`people`](broker/people.ts) | Everything in [`staff/`](staff/), such as `access`, which checks what someone can do with an item |
| [`reading`](broker/reading.ts) | Getting, finding and listing content, with `paths`, `previews` and `review` |
| [`search`](broker/search.ts) | `search`, full-text search of published pages ([`search-index.ts`](search-index.ts)), and telling the rest of the site what a change shows on |
| [`documents`](broker/documents.ts) | `rules` and `publishing`, which are looked at before something goes live, then drafts and publishing, `history`, whose versions the collections library's `Drafts` keeps, `sharing`, `order` and `trash`, and `schedule`, publishing at a set time ([`scheduling.ts`](scheduling.ts)) |
| [`subjects`](broker/subjects.ts) | `images`, which changes pages too; `staff`, which needs what they made here; everything in [`extensions/`](extensions/); `backups`, `offsite`, `updates`, and `fitting`, which brings content in line when its type changes; everything in [`kinds/`](kinds/) |

## The database

Every table is described once in [`tables.ts`](tables.ts), with what it keeps about people and what a restore does with it. The [query library](../../../../libraries/query/README.md) explains how to ask one something. Only [`database.ts`](database.ts) imports SQLite.

What's in an item is JSON in `versions`, so a new content type needs no new table. When a type changes, [`fit-content.ts`](fit-content.ts) moves what's saved to the new shape at the next start, after a backup. Nothing is thrown away: what doesn't fit stays saved and is listed in Site health.

## Backups

[`files.ts`](backups/files.ts) copies the database, compresses it, and links the images beside it, so images that didn't change take no extra space where the disk supports it. [`offsite.ts`](offsite.ts) and the [server](../../../server/README.md) lock the files and send them to storage the owner has. A restore replaces everything in one step, except people and how they sign in. Anyone erased since stays erased.
