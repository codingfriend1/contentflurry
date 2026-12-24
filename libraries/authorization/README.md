# Authorization

Who can do what. Everything is closed until a permission in a role opens it, and a role is a list of permissions and nothing else. Permissions only add to each other, so their order never matters, and they're plain data: what's written is what a database keeps and what a form edits.

It keeps nothing. The app hands it the person, what their roles open and what they ask for, and it answers: yes, no, or only these records and fields. Who holds which role, and how often an ability was used, are the app's to keep and pass in.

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

One part can be left out: `asker`, what has to be so about whoever asks, in fields the app keeps about them. `{ plan: "paid" }` opens the rest only for someone on the paid plan. A field marked `self` is one people change themselves, so a permission that names one never opens anything:

```ts
const people = { fields: { plan: { kind: "choice", choices: { free: "Free", paid: "Paid" } } } };
may({ id: "ann", permissions, fields: { plan: "paid" }, people }, "see", "posts");
```

A permission can also say `confirm`: `true`, or a list of fields it opens. `asksToConfirm` says whether a change needs the person to confirm it's them first, which is so when every permission that opens the change asks for it:

```ts
const sizes = [{ can: ["write"], tables: ["posts"], fields: ["all"], whose: "own", if: true, confirm: ["size"] }];
asksToConfirm({ id: "ann", permissions: sizes }, "write", "posts", { by: ["ann"] }, posts, ["size"]); // true
```

## What it doesn't check

It doesn't check that a permission is written well, or that the tables, fields and teams it names exist. The app does that before it saves a role, as it checks anything it keeps. A permission that names something unknown opens nothing here.

`opening` lists the permissions that open one record, `fieldsIn` the fields they open, and `within` whether one permission gives no more than another. Lists, single records and fields all ask the same question, so they can't disagree.

`beyond(held, given)` gives back the first permission in `given` that nothing in `held` opens, or null. The app asks it before someone saves a role or gives one, so nobody hands out more than they have. An ability permission is within another when its abilities are among the other's (`"all"` is every one) and each limit the other sets is the same, or `"any"` there.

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

The app describes each ability once: what it lets someone do (`says`, which finishes "may …"), the kinds of limit it takes, and the names its limits can use. `reserved` keeps it to the app's owners, whose roles hold `{ can: ["do"], abilities: ["all"], limits: {} }`: every ability, without limits. A permission writes out every limit its abilities take, with `"any"` for none on purpose, and the app refuses to save one that leaves a limit out or names a purpose, audience or field that doesn't exist.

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
