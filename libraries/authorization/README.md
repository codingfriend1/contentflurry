# Authorization

Who can do what. Everything is closed until a permission in a role opens it, and a role is a list of permissions and nothing else. Permissions only add to each other, so their order never matters, and they're plain data: what's written is what a database keeps and what a form edits.

```ts
import { may, role } from "@contentflurry/authorization";

const writer = role("Writer", [
  { can: ["see", "create", "write"], tables: ["posts"], fields: ["all"], whose: "own", if: true },
]);

may({ id: "ann", permissions: writer.permissions }, "write", "posts", { by: ["ann"] }); // true
may({ id: "ann", permissions: writer.permissions }, "write", "posts", { by: ["bo"] }); // false
```

Every part of a permission is always written out, so nobody has to know what leaving one out would mean:

| Part | |
| --- | --- |
| `can` | `see`, `create`, `write`, `delete`, `share`, and `publish` |
| `tables` | Tables by name, or `all` |
| `fields` | Field names, or `all` |
| `whose` | `own`, `shared`, `any`, or the maker's teams: `{ department: "news" }` |
| `if` | `true`, or conditions on the record: `{ size: { $gt: 5 }, published: false }` |

## Checking a permission before it's saved

`problem(permission, world)` says why a permission can't be saved, or null. The world is what the app has:

```ts
problem(permission, {
  types: { posts: { fields: { title: { kind: "text" } } } },
  teams: {},
  had: [], // what the one saving it holds, since nobody can give more than they have
  areas: { images: ["see", "create"] }, // what isn't a table, and what a role can open on each
  reserved: ["people", "settings"], // what no saved role can hold
});
```

`opening` lists the permissions that open one record, `fieldsIn` the fields they open, and `within` whether one permission gives no more than another. Lists, single records and fields all ask the same question, so they can't disagree.
