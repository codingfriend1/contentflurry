# Query

Describe a table once. Then ask it questions in code, without writing SQL. It runs on the SQLite that comes with Node, and has no dependencies.

```ts
db.sessions.find({ principalId: id }).newest("lastSeenAt").limit(10).all();
```

This chain asks one table directly and checks nothing. To hand the rows to someone with what they may do checked first, give `recordsOf(db.sessions)` (below) to the [collections library](../collections/README.md).

## Describe a table

```ts
const sessions = table({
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

Give every table to `bind`, with a connection, and each is ready to ask: `db.sessions`. `schemaOf(tables)` gives the SQL that makes them.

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

A value on its own means "is". For anything else, use MongoDB's words. [Roles](../authorization/README.md) use the same ones, and keep them as they are.

| Write | It finds |
| --- | --- |
| `{ $gt: 5 }`, `{ $lt: 5 }` | more, or less. For times, later or earlier |
| `{ $gte: 5 }`, `{ $lte: 5 }` | the same, with 5 itself |
| `{ $gte: 1, $lte: 5 }` | from 1 to 5: several in one must all be true |
| `{ $in: ["a", "b"] }` | any in the list. An empty list finds nothing |
| `{ $ne: "a" }` | anything else, empty included |
| `{ $exists: true }`, `{ $exists: false }` | with a value, or without one |
| `{ $contains: "cat" }` | text with "cat" in it, whatever its case. `%` and `_` are only themselves |
| `{ $startsWith: ["signin", "request."] }` | text that starts with any of these |
| `{ $notStartsWith: ["signin", "request."] }` | text that starts with none of these, or nothing at all |
| `{ $nin: ["a", "b"] }` | none of these, also the ones without a value |
| `{ tags: { $has: "winter" } }` | a list that has this in it |
| `{ tags: { $hasContaining: "wint" } }` | a list with something in it that has this text in it, whatever its case |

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

Some things an app has once, such as how email is set up. Describe those with `settings`, the same way but without a key:

```ts
const cdnSettings = settings({
  columns: { zone: text(), token: text(), problem: text().optional() },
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

Say how it went within two minutes. After that someone else may take it, which is also how work comes back when the app stops halfway.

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

A list is also a table, so `find` and the rest work too. Something has to look in each list every few seconds, such as one of the [jobs](../jobs/README.md) timers.

## What it protects you from

- **Text from a visitor is always a value.** It's sent apart from the question, so it can't change it.
- **A visitor can't bring a comparison.** If someone sends `{"$ne": ""}` where a code belongs, it would mean "anything". So JSON from outside goes through `onlyValues`, which refuses it: Use it wherever new JSON arrives.
- **Nothing that went missing means "any".** `find({ email: undefined })` is an error.
- **Mistakes are underlined.** A column that isn't there, or text where a number belongs, doesn't compile.

## When you need SQL

Some questions use several tables at once, such as search. Write those with `ask`, and keep the values apart:

```ts
db.ask<{ lastSeenAt: string }>("SELECT last_seen_at FROM … WHERE term = ?", word);
```

In SQL, names have underscores. They come back the way code writes them. Values come back as they're stored: 1 for yes, and JSON as text.

Each statement is made once and used again, up to the last 500 different ones, so put values after `?` instead of into the SQL. `each()` makes its own, because the same question can be asked again between two of its rows.

## One comparison on one field

One comparison on one field, as SQL for SQLite. It reads a query the way a permission reads a record, so a list finds exactly what a permission with the same words opens.

```ts
import { fieldTest } from "@contentflurry/query";

const { sql, values } = fieldTest("json_extract(data, '$.sown')", { kind: "datetime" }, "$gt", "2026-03-01T08:00:00Z");
db.prepare(`SELECT * FROM plants WHERE ${sql}`).all(...values);
```

| Asked | Finds |
| --- | --- |
| `{ featured: false }` | the ones set to no, and the ones that never said |
| `{ height: { $gt: 0 } }` | the ones with a height over 0, never one without a height |
| `{ sown: { $lt: "2026-03-01T05:00:00+01:00" } }` | moments before that one, whatever time zone each was written in |
| `{ colour: { $exists: false } }` | no colour, an empty one, or an empty list |
| `{ soils: "clay" }` | lists with `clay` in them |
| `{ colour: { $ne: "red" } }` | anything but red, also the ones without a colour |

The column is SQL you write, never something a visitor typed. The value always goes in as a parameter.

## The same words as a content API

`recordsOf` gives a table's rows as `find({ query, sort, limit, skip, fields })`, `get`, `create`, `update`, `remove`, `count(query)` and `search(text, fields, asked)`, which finds `text` in any of `fields`, the words themes and plugins use for content, and `singleOf` gives settings as `get` and `set`. They check nothing: the [collections library](../collections/README.md) checks each request before it reaches them.

```ts
import { recordsOf } from "@contentflurry/query";

const plants = recordsOf(db.plants);
plants.find({ query: { soils: "clay" }, sort: { sown: -1 }, limit: 10, fields: { name: true } });
plants.find({ sort: { bed: 1, sown: -1 } }); // by bed, and the newest first in each
plants.update({ id: "fern" }, { height: 40 });
```

A column made with `comparedAs(field)` is compared the way a permission's `if` reads that field (`fieldTest`): empty is no value, a missing yes-or-no is no, dates are moments whatever their time zone, and a list has a value when one of its values does. The collections library makes every field's column this way, so a list finds exactly the records a permission with the same words opens.

## Tables described while the app runs

`Tables` keeps tables an app doesn't know in advance, such as one for each collection its plugins bring. Each is made the first time it's asked, and fitted when its description changes:

```ts
const tables = new Tables(db, "kind_");
tables.records("note", table({ columns: { id: text().key(), body: text().optional() } })).find();
```

A new column is added, one named in `renamed` (`[["old", "new"]]`) keeps what it held, and one that's gone stays. `find` names the tables there are, and `move` and `drop` rename and delete one.
