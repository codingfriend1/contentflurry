# Queries

Describe a table once. Then ask it questions in code, without writing SQL.

```ts
db.sessions.find({ principalId: id }).newest("lastSeenAt").limit(10).all();
```

It runs on the SQLite that comes with Node, and has no dependencies.

## Describe a table

```ts
const sessions = table({
  about: "signIns",
  restore: "never",
  index: ["principalId"],
  columns: {
    id: text().key(),
    principalId: text(),
    lastSeenAt: time(),
    verifiedAt: time().optional(),
    device: text().default(""),
  },
});
```

Add it to `tables` in [`data/tables.ts`](../data/tables.ts), and it's `db.sessions`. Two lines have to be there, so nobody forgets them:

- `about` says what it keeps about people. It's one of the entries in [`personal-data.ts`](../data/personal-data.ts), which fill the Privacy page, or `"nothing"`. A column that differs from the rest says so itself: `name: text().about("accounts")`.
- `restore` says what restoring a backup does with it.

| `restore` | When a backup is restored | On a new server |
| --- | --- | --- |
| `"replace"` | comes back as it was | comes along |
| `"keep"` | stays as it is now | comes along |
| `"members"` | stays, unless the site never had members | comes along |
| `"never"` | stays as it is now | starts empty |

### Columns

| Column | In code |
| --- | --- |
| `text()` | a string |
| `number()` | a whole number |
| `boolean()` | `true` or `false` |
| `time()` | a moment, as `toISOString()` writes it |
| `oneOf("draft", "live")` | one of these words |
| `json<string[]>()` | anything JSON can say |

Every column needs a value, unless you add one of these:

| Add | What it does |
| --- | --- |
| `.optional()` | it can be empty, which reads as `null` |
| `.default("")` | used when it's left out |
| `.key()` | rows are found by it. With several, they're one key together |
| `.unique()` | no two rows can have the same |
| `.partOf("documents")` | the row goes when that one does |

## Find rows

```ts
db.members.find({ email }).first();                     // a row, or null
db.members.find({ bannedAt: { $exists: true } }).all();            // a list
db.members.find({ joinedAt: { $gt: lastWeek } }).count();  // a number
db.members.find({ email }).any();                       // true or false
```

With many rows, `for (const row of db.versions.find({ … }).each())` reads one at a time.

Everything in one `find` must be true. Give it several, and any of them may be:

```ts
db.savedViews.find({ principalId: id }, { shared: true });
```

### Compare

A value on its own means "is". For anything else, use MongoDB's words. [Roles](../access/README.md) use the same ones, and keep them as they are.

| Write | It finds |
| --- | --- |
| `{ $gt: 5 }`, `{ $lt: 5 }` | more, or less. For times, later or earlier |
| `{ $gte: 5 }`, `{ $lte: 5 }` | the same, with 5 itself |
| `{ $gte: 1, $lte: 5 }` | from 1 to 5: several in one must all be true |
| `{ $in: ["a", "b"] }` | any in the list. An empty list finds nothing |
| `{ $ne: "a" }` | anything else, empty included |
| `{ $exists: true }`, `{ $exists: false }` | with a value, or without one |

### Sort, limit and narrow

```ts
db.auditLog.find({ target }).newest("at").limit(20).all();
db.auditLog.newest("at").limit(20, 40).all();           // skip the first 40
db.groups.oldest("name").all();                         // A to Z
db.media.newest("id").only("id", "filename").all();     // leave out the large columns
```

Rows come in the order they were added, unless you choose another. Each step gives a new query, so you can keep one and continue it in two ways.

## Change rows

```ts
db.members.add({ id, email, addedAt: now });      // an error if the key is taken
db.shares.addOnce({ documentId, principalId });   // does nothing if it's there, and says so
db.addresses.put({ type: "posts", prefix });       // adds it, or changes the one with that key
db.members.find({ id }).set({ bannedAt: now });
db.memberCodes.find({ id }).set({ tries: increment(1) });
db.sessions.find({ expiresAt: { $lt: now } }).remove();
```

`put` changes only what you name, so name what should be emptied too: `put({ name, theme, problem: null })`.

`set` and `remove` say how many rows they changed. They refuse to run until you say which rows, so a forgotten `find` can't empty a table. When you do mean all of them, write `every()`:

```ts
db.offsiteFiles.every().remove();
```

## Settings

Some things a site has once, such as how email is set up. Describe those with `settings`, the same way but without a key:

```ts
const cdnSettings = settings({
  about: "nothing",
  restore: "keep",
  columns: { zone: text(), token: text().about("cdnToken"), problem: text().optional() },
});
```

```ts
db.cdnSettings.get();                // what was saved, or null
db.cdnSettings.save({ zone, token }); // all of it: what you leave out is empty again
db.cdnSettings.set({ problem });     // only this, if there's something saved
db.cdnSettings.remove();
```

## Waiting lists

Work that's done a little later, such as an email or a message to another tool, waits in a list. It's saved in the same transaction as the change that caused it, so it happens if, and only if, the change was saved. A restart loses nothing. Describe one with `queue`:

```ts
const webhookDeliveries = queue({
  about: "nothing",
  restore: "never",
  retry: forADay,    // seconds to wait after each failed try, then give up
  days: 30,          // how long anything stays in the list
  keepDone: true,    // also what worked, to show what happened
  columns: { webhookId: text(), event: text(), data: json() },
});
```

Every list also has `id`, `at`, `tries`, `nextAt`, `doneAt` and `problem`, and takes turns the same way:

```ts
db.webhookDeliveries.wait(now, { webhookId, event, data }); // add it
const message = db.webhookDeliveries.take(now);             // the next one that's due, or null
db.webhookDeliveries.done(now, message.id);                 // it worked
db.webhookDeliveries.failed(now, message.id, "No answer");  // when it's tried again, or null
```

Say how it went within two minutes. After that someone else may take it, which is also how work comes back when the site stops halfway.

| Write | It does |
| --- | --- |
| `take(now, { webhookId })` | takes only from these |
| `wait(now, { …, nextAt })` | adds it for later |
| `failed(now, id, why, { after: 60 })` | waits at least as long as the other side asked |
| `failed(now, id, why, { final: true })` | gives up at once |
| `stop({ webhookId }, why)` | gives up on what's still waiting |
| `stuck({ plugin })` | finds what was given up on |
| `again(now, { id })` | starts over |
| `tidy(now)` | forgets what's older than `days` |

A list is also a table, so `find` and the rest work too. The server looks in each list every few seconds, with one of its [timers](../../../server/src/timers.ts).

## What it protects you from

- **Text from a visitor is always a value.** It's sent apart from the question, so it can't change it.
- **A visitor can't bring a comparison.** If someone sends `{"$ne": ""}` where a code belongs, it would mean "anything". So JSON from outside goes through `onlyValues`, which refuses it: in the web API, for AI agents and in passkey sign-in. Use it wherever new JSON arrives.
- **Nothing that went missing means "any".** `find({ email: undefined })` is an error.
- **Mistakes are underlined.** A column that isn't there, or text where a number belongs, doesn't compile.

## When you need SQL

Some questions use several tables at once, such as search. Write those with `db.ask`, in the [data broker](../data/broker), and keep the values apart:

```ts
db.ask<{ lastSeenAt: string }>("SELECT last_seen_at FROM … WHERE term = ?", word);
```

In SQL, names have underscores. They come back the way code writes them. Values come back as they're stored: 1 for yes, and JSON as text.

Each statement is made once and used again, up to the last 500 different ones, so put values after `?` instead of into the SQL. `each()` makes its own, because the same question can be asked again between two of its rows.

## Change a table

Change the description, which is what new sites start with. Then add a statement with the same change to `upgrades` in [`schema.ts`](../data/schema.ts), so existing sites get it too. One statement is enough for everything between two releases. Tests tell you when you forgot, and when the two aren't the same.
