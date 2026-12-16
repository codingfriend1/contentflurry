# Accounts

How people sign in. The team and the members are two separate lists, and both use this.

```ts
const signIns = new SignIns({
  sessions: db.memberSessions,
  passkeys: db.memberPasskeys,
  now,
  confirmMinutes: 10,
});

const token = signIns.start(member.id, "Safari on iPhone"); // goes in their cookie
signIns.find(token); // { personId, fresh, name }, or null
signIns.end(token);
```

Each list has its own two tables, so a session or passkey from one never works in the other. Make them with `sessionTable` and `passkeyTable` in [`tables.ts`](tables.ts).

## What it doesn't do

It doesn't decide who may sign in, and it doesn't write in the activity log. The broker checks that someone isn't paused, removed or banned before it calls `start`, and again each time it looks up a token.

## Being sure it's them

`fresh` says they proved who they are in the last `confirmMinutes`. Signing in counts. Sensitive changes ask for it again:

```ts
if (!signIns.find(token)?.fresh) throw …; // they confirm with their passkey
const next = signIns.confirm(token); // give them this one in their cookie
```

The old token stops working then, so a copy someone stole earlier doesn't become confirmed too.

Use `start(id, device, { fresh: false })` for a way in that says nothing about who is at the keyboard.

## Passkeys

```ts
signIns.passkeys(id); // names and dates, to show
signIns.passkey(passkeyId); // what checking a signature needs
signIns.addPasskey(id, key);
signIns.usedPasskey(passkeyId, counter); // after a right signature
signIns.removePasskeys(id, passkeyId); // or all of them, without the second
```

The requests a browser makes for them are the same for both lists too: `passkeyRequests` in [`passkey-requests.ts`](../../../admin/src/passkey-requests.ts). It takes where they go, who is signed in, and what to do once a passkey turned out to be right.

## Codes and links by email

```ts
const codes = new EmailCodes({ codes: db.memberCodes, now, guessed });

codes.limit(email, ip); // refuses when there were too many
const { handle, code, link } = codes.make("signin", email);
```

`handle` goes to the browser that asked, in a cookie or a form. `code` and `link` go in one email, and using either ends both. Asking again ends them too, so only the newest email works.

```ts
codes.useCode("signin", handle, typed, ip); // { email, personId }
codes.readLink("signin", link); // the same, without using it
codes.useLink("signin", link);
```

Mail programs open links to check them. So show a button on the page the link opens, and only call `useLink` when it's pressed. A link is also easily passed on: start the sign-in with `fresh: false`.

The first word is what it's for. One made to sign in can't confirm a change, and the other way round.

## What's kept

Tokens, codes and links are random, and only a hash of each is stored, so a copy of the database can't be used to sign in. Sign-ins last 30 days, codes and links 10 minutes, and none of them come back with a backup.
