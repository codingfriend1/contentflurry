# Query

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
