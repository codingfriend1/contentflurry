# Collections

Describe what an app keeps with fields, then ask it as someone: each request is checked before it reaches the table. Which records come back, which of their fields, and which fields a change may touch.

```ts
const notes = { whose: "owner", fields: { owner: { kind: "text", required: true }, text: { kind: "text" } } };
const db = bind(connection, { notes: table({ columns: columnsOf(notes) }) });

const asAnn = asking(checks, ann, "notes", notes, recordsOf(db.notes));
asAnn.find(); // only the notes Ann's permissions open, with only the fields they open
asAnn.update({ id }, { text: "Hi" }); // refused unless she may change `text` in that note
```

## Where things are

| Folder | What's there | Imported as |
| --- | --- | --- |
| `schema/` | The fields a collection is described with, and the table columns made from them | `@contentflurry/collections/schema`, and the rest from the library |
| `validation/` | Whether values are what their fields say, with a sentence about each that isn't | `@contentflurry/collections/validation` |
| `formats/` | Values shown to people: amounts, days, choices | `@contentflurry/collections/formats` |
| `drafts/` | Drafts, versions, publishing and the trash | the library |
| `query/` | Asking a collection as someone: each request checked before it reaches the table; and how collections relate | the library |

The library never opens a database. The app passes in how to read and save rows, and checks who may do what before any of them runs.

## Describing fields

`@contentflurry/collections/schema` has the fields a collection is described with, and the types that read what a record holds from them:

```ts
import { f, type HoldsAll } from "@contentflurry/collections/schema";

const orders = {
  email: f.email({ eraseOnRequest: true, autoEraseAfterDays: 365 }),
  total: f.money({ currency: "USD", required: true }),
  status: f.choice({ open: "Open", paid: "Paid" }, { default: "open" }),
};
type Order = HoldsAll<typeof orders>; // { email: string; total: number; status: "open" | "paid" }
```

Code that runs in a sandbox loads this file too, so it imports nothing. A number of days can name a setting of the app instead (`settings.…`), which the app looks up each time.

## Kinds of content

A `ContentType` is a kind of content: its fields, what people call it, and whether it has pages (`route`), drafts or a limit on how fast someone adds to it. `typeToZod(type)` checks a whole item, and `startingData(type)` is what a new one starts with.

## Erasing what's about someone

A field with `eraseOnRequest` is emptied when the person it's about asks, and after `autoEraseAfterDays` when nobody does. `requiredPreservationDays` keeps it at least that long:

```ts
erasableFields({ fields: orders }); // which fields, and the one with the address that finds the person
erasableProblem(fields, ["settings.taxDays"]); // what's wrong with how they're described, or null
```

The app does the emptying. It also names the settings a field can point at instead of a number of days.

## Checking values

`@contentflurry/collections/validation` checks values against their fields. Each problem is a sentence about the field, for whoever filled it in:

```ts
check({ total: f.money({ currency: "USD", min: 100 }) }, { total: 50 });
// { values: {}, problems: [{ field: "total", problem: "“total” has to be 1.00 or more." }] }
```

`{ partial: true }` checks only the fields given, such as for a draft. `fieldToZod(field)` gives the same check as a Zod schema, and `plainFieldSchema(field)` gives it as JSON Schema for an API. Amounts of money are whole numbers of the currency's smallest unit.

## Showing values

`format(field, value, dates)` from `@contentflurry/collections/formats` writes what a field holds for people to read:

```ts
format(f.money({ currency: "USD" }), 1250); // "$12.50"
format(f.choice({ open: "Open", paid: "Paid" }), "paid"); // "Paid"
format(f.datetime(), "2026-03-05T03:00:00Z", { changes: [[0, -360]] }); // "March 4, 2026"
```

A day is written in the `style` given, with the time zone's offsets passed in (`[from, minutes]`), so it works in a sandbox without `Intl`. `formatMoney`, `moneyText` and `moneyFromText` read and write amounts; `formatDate` writes a day. This file imports only types, so code in a sandbox can load it.

## Fields that change while the app runs

`openTable(name, fields, always)` describes the table of a collection an app doesn't know in advance, such as one a plugin brings: what every record has, and a column for each field, which can be empty. The query library's `Tables` makes it and fits it when the fields change, with `renames(fields)` for the ones called something else before. `toRow` and `fromRow` turn what a record says into a row and back.

```ts
const tables = new Tables(db, "kind_");
const always = table({ columns: { id: text().key() } });
const fields = { email: f.email(), topic: f.text() };
const messages = tables.records("message", openTable("message", fields, always), renames(fields));
messages.create({ id: "1", ...toRow(fields, { email: "ann@example.com" }) });
```

## What it does

- **`columnsOf(described)`** makes a table's columns from its fields: a field that's required or has a default is never empty, a `choice` is one of its words, `key` and `partOf` work like the query library's. Each record has an `id` unless there's a `key` or only one record (`single: true`). The second argument adds to a column, such as what it keeps about people.
- **`asking(checks, asker, name, described, rows)`** gives the same `find`, `get`, `create`, `update`, `remove`, `count` and `search` the query library's records have, or `get` and `set` for one record. A change is checked as the record is and as it would be, so nobody can hand a record to someone else. Asking for someone else's records, when only their own are open, is refused rather than answered with nothing.
- **`readOptions`, `chosenFields` and `upsertQuery`** read a request's `query`, `sort`, `limit`, `skip` and `fields`, and what an `upsert` looks for. Code nobody checked sent it, so anything that isn't what it should be is refused with a sentence.
- **`whose`** names the field that says whose a record is, so a permission can open "their own".
- **`check(row, before)`** throws when a record isn't one the collection keeps, such as a role whose permission names a table that isn't there. It runs on what a create, update or `set` would save, after the change is allowed, with the record as it was (`null` for a new one).
- **Which records a list or a change reaches** comes from `checks.opens`: conditions any of which opens a record, such as `[{ shared: true }, { owner: "ann" }]`, so a limit counts only those. A change reaches exactly the records it checked, never others that fit the query.

## Forms

`inputOf(name, field, value)` says what a control for a field needs: which kind (`text`, `money`, `select`, `segmented`, `checks`, `link`, `datetime`…), its label, help, limits and the value as the control shows it, such as `"12.50"` for 1250 cents. Drawing the control is the app's.

```ts
inputOf("price", f.money({ currency: "USD" }), 1250);
// { control: "money", label: "Price", currency: "USD", value: "12.50", … }
```

`formOf(name, collections)` gives the parts of a form for one record: its fields under the headings they ask for (`group`), the fields that link to other records, the fields elsewhere that link to it, and whether it has a Publishing, Languages or Who can see it section.

## Answering requests

Code asks a collection with the client (`collections(call)` from `./client`), which turns `posts.find({ … })` into a request: the collection, a verb, and what it's about. `serve()` is the other end. It checks each request before anything runs: the collection is one there is, the verb one it has, every option one there is (an unknown option would otherwise ask for everything), and a version named where the verb needs one. Then it hands the request to the app's handler for that verb.

```ts
const call = serve({
  fields: (name) => fieldsOf[name], // undefined when there's no such collection
  options: ["query", "sort", "limit"],
  verbs: { find: { run: (name, request, options) => find(name, options) } },
  every: { count: { run: (name, request, options) => count(name, options) } },
  unknown: (name) => new Error(`There's no ${name}`),
  wrong: (name, verb, reason) => new Error(`${name}.${verb}: ${reason}`),
});
const posts = collections(call)("posts");
```

## Related records

Collections relate through their link fields alone: a recipe's `cuisines: f.reference("cuisines", { many: true })` holds cuisines, and the other way around, a cuisine has the recipes whose `cuisines` hold it. Nothing else needs saying.

```ts
const found = relatedTo(definitions, find, "cuisines", cuisines, "recipes", { each: 5 });
found.get(thai.id); // up to five recipes that link to it
```

`relatedTo` brings what each of a list of records relates to with one request to `find` for all of them, never one for each: the records a link field holds, in the order it holds them, or the records that link back, in the order `find` gives them. `find` is the app's own, so each record it gives is checked as any other. When the records that link back may be more than one request gives (`most`), each record is asked on its own instead. `relation` says how one collection reaches another, and says in a sentence what to ask instead when it can't tell, such as when two fields link back.

## Drafts and versions

**`Drafts`** keeps a record's live version apart from the one being worked on, and every save as a version of its own:

```ts
const drafts = new Drafts(store, { now, newId, same });
const first = drafts.start(id, { title: "Hello" }, "ann");
drafts.publish(id);
drafts.save(id, { title: "Hello again" }, { base: first, by: "ann" }); // a draft beside what's live
```

A save from a version someone saved over since throws `Conflict`. Saving the same makes no version, saving what's live again drops the draft, and an autosave adds to the same person's version before while it's fresh, unless `keep` says that version has to stay, such as when it's scheduled. `unpublish` keeps what was live as the draft, `discard` drops a draft, and `history` lists the versions. `trash` keeps every version, and `untrash` brings the record back as a draft, with a new version when it comes back changed. The `store` is the app's own tables; who may do any of it is checked before.

## What the app passes in

`checks` is the app's: whether someone may do something (`holds`, usually the authorization library's `may`), the fields they may see or change, whether a change needs them to confirm it's them, the error for a refusal, and the conditions that open records (`opens`). The library has no roles, people or errors of its own.

The code is in [`asking.ts`](src/asking.ts), [`columns.ts`](src/columns.ts) and [`drafts.ts`](src/drafts.ts).
