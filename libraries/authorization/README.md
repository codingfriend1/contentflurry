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
| `whose` | Whose records: `own` (made by them), `shared` (also shared with them), `any`, or made by someone in these teams: `{ department: "news" }` |
| `if` | `true`, or conditions on the record: `{ size: { $gt: 5 }, published: false }` |

A condition can look at a record that this one links to, such as the post a comment is on: `{ "post.allowComments": true }`. It's one step, through a field that links to one record, so there's one value to compare. The app says what that record is with `linked` in what it knows about the record:

```ts
may(who, "create", "comments", { data: comment, linked: (field) => ({ data: post, def: posts }) }, commentsTable);
```

`problem` checks that the field links to one record, and that the record has the field.

One part can be left out: `asker`, what has to be so about whoever asks, in fields the app keeps about them. `{ plan: "paid" }` opens the rest only for someone on the paid plan. A field marked `self` is one people change themselves, so `problem` refuses it, and a permission that names one never opens anything:

```ts
const people = { fields: { plan: { kind: "choice", choices: { free: "Free", paid: "Paid" } } } };
may({ id: "ann", permissions, fields: { plan: "paid" }, people }, "see", "posts");
```

A permission can also say `confirm`: `true`, or a list of fields it opens. `asksToConfirm` says whether a change needs the person to confirm it's them first, which is so when every permission that opens the change asks for it:

```ts
const sizes = [{ can: ["write"], tables: ["posts"], fields: ["all"], whose: "own", if: true, confirm: ["size"] }];
asksToConfirm({ id: "ann", permissions: sizes }, "write", "posts", { by: ["ann"] }, posts, ["size"]); // true
```

## Checking a permission before it's saved

Before a role is saved, `problem` checks each of its permissions. It gives back what's wrong, as words that finish "it can't be saved, because", or null when the permission is fine:

```ts
const world = {
  types: { posts: { fields: { title: { kind: "text" } } } },
  teams: [{ kind: "department", name: "news" }],
};

problem({ can: ["write"], tables: ["posts"], fields: ["title"], whose: "own", if: true }, world);
// null

problem({ can: ["write"], tables: ["recipes"], fields: ["all"], whose: "own", if: true }, world);
// "there's no table called recipes"

problem({ can: ["see"], tables: ["posts"], fields: ["all"], whose: { department: "sport" }, if: true }, world);
// "there's no department called sport"
```

The second argument, `world`, is what the app has, so a permission can't name something that isn't there:

| `world.` | |
| --- | --- |
| `types` | Each table, and its fields |
| `teams` | The teams there are, for `whose` |
| `areas` | Optional. What a role can open that isn't a table, such as images, and the words each takes: `{ images: ["see", "create"] }` |
| `reserved` | Optional. What no saved role can hold, such as `["people", "settings"]`, so no role can give itself more |
| `had` | Optional. Tables the role already names that are gone for now, such as a turned-off plugin's, so it can still be saved and works again when they're back |

`opening` lists the permissions that open one record, `fieldsIn` the fields they open, and `within` whether one permission gives no more than another. Lists, single records and fields all ask the same question, so they can't disagree.

## Abilities

Some things to do aren't data, such as sending email, restoring a backup or asking another website something. A role opens one with a permission that says `can: ["do"]`, and its limits say how far:

```ts
import { decide } from "@contentflurry/authorization";

const abilities = {
  "mail.send": {
    says: "send email",
    takes: ["to", "for", "most", "confirm", "tell"],
    to: { self: true, audiences: ["subscribers"] },
    purposes: { signInHelp: "Sign-in help", postNews: "News about a post" },
  },
};
const helper = {
  can: ["do"],
  abilities: ["mail.send"],
  limits: {
    to: "self",
    for: ["signInHelp"],
    most: [{ count: 20, per: "day", each: "person" }],
    confirm: "none",
    tell: ["subject"],
  },
} as const;

decide({ id: "ann", permissions: [helper] }, "mail.send",
  { to: { self: true }, for: "signInHelp", at: new Date() },
  { timeZone: "UTC", used: () => 0 }, abilities);
// { ok: true, confirm: "none", tell: ["subject"], counted: true }
```

The app describes each ability once: what it lets someone do (`says`, which finishes "may …"), the kinds of limit it takes, and the names its limits can use. `reserved` keeps it to the app's owners, whose roles hold `{ can: ["do"], abilities: ["all"], limits: {} }`: every ability, without limits. A permission writes out every limit its abilities take, with `"any"` for none on purpose, so `problem` refuses one that leaves a limit out or names a purpose, audience or field that doesn't exist.

| Limit | |
| --- | --- |
| `to` | Who or where it reaches: `"self"`, `{ audience: [...] }`, `{ record: [...] }` (the person a record names), `{ addresses: [...] }` (https addresses and what's below them), or `"any"` |
| `for` | Purposes from the ability's list |
| `carries` | Kinds of data from the ability's list |
| `most` | Caps that all have to hold: a `count`, or an `amount` with a `currency`, `per` each, hour, day or month, counted for each `person` or the whole `app` |
| `when` | `days`, `hours`, `from` and `until`, in the app's time zone |
| `if` | Conditions on the record it's about (the ability's `about` table), like a data permission's |
| `confirm` | `"none"`, `"passkey"`, or `{ secondPerson: true, above: { amount, currency } }` |
| `tell` | Who hears that it happened: `owner`, `subject`, `managers` |

`decide` says whether a use fits a permission they hold, and what it needs first. Roles only add, so of the permissions that fit, the one that asks least wins. The app counts uses, for caps over time, with `used`, and does what `confirm` and `tell` say. What isn't known about the record never fits its conditions.

## Keeping it

`Authorization` keeps roles, who holds them and the uses of abilities in tables the app hands it, and answers from them. The app says which roles are written in code and which abilities exist:

```ts
import { Authorization } from "@contentflurry/authorization";

const authorization = new Authorization({
  roles, holders, teamMembers, uses, // tables, as `Records` from the query library
  fixed: { owner: { permissions: [everything] } },
  always: { visitors: [seeTheMenus] },
  abilities,
  now: () => new Date(),
});

authorization.give("ann", ["writer"]);
authorization.rolesOf("ann"); // her roles, and her teams' roles, fixed ones first
authorization.able(who, "mail.send", { to: { self: true } }, { timeZone: "UTC", confirm: askForPasskey });
```

`able` decides with `decide`, counts the caps from `uses`, calls `confirm` when the ability asks for a passkey or a second person, and keeps the use only after that lets it through. Uses older than a month are let go. A role that was deleted, or a name that isn't a role, opens nothing.
