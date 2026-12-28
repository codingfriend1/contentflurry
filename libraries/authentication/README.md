# Authentication

Who is this? Sign-ins, passkeys, and codes and links by email, for one list of people. An app with two lists, such as its team and its members, makes one of each, so nobody in one list can get in as someone in the other.

```ts
const signIns = new SignIns({
  sessions: recordsOf(db.memberSessions),
  passkeys: recordsOf(db.memberPasskeys),
  now,
  confirmMinutes: 10,
  hash: (token) => createHash("sha256").update(token).digest("hex"),
});

const token = signIns.start(member.id, "Safari on iPhone"); // goes in their cookie
signIns.find(token); // { personId, fresh, name }, or null
signIns.end(token);
```

Each list has its own tables, so a session or passkey from one never works in the other. It reads and writes them as `Records` from the [query library](../query/README.md) (`find`, `get`, `create`, `update`, `remove`), with the rows `SessionRow`, `PasskeyRow` and `CodeRow`. It checks nothing itself: whoever hands them in decides who may ask, such as `recordsOf(db.memberSessions)`.

## What it doesn't do

It doesn't decide who may sign in, and it doesn't write in an activity log. The app checks that someone isn't paused, removed or banned before it calls `start`, and again each time it looks up a token.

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

`Passkeys` checks what the browser sends (WebAuthn, through [@simplewebauthn/server](https://simplewebauthn.dev)): the signature, the site it's for, and a challenge that works once, for five minutes.

```ts
const passkeys = new Passkeys(
  {
    passkeys: {
      find: (person) => signIns.passkeys(person.id), // theirs, for "confirm"
      toCheck: (id) => signIns.passkey(id), // null for someone who may not sign in
    },
    sessions: { failed: (reason, ip) => log.warn(reason, { ip }) },
  },
  Date.now,
);
const rp = { rpID: "example.com", origin: "https://example.com" };

const { options, handle } = await passkeys.assertionOptions(rp, "signin"); // to the browser
const who = await passkeys.verifyAssertion(rp, handle, "signin", answer); // { personId, credentialId, counter }, or null
```

`"confirm"` only takes a passkey of the person who asked, for when they prove it's them again. `registrationOptions` and `register` add a new one. Challenges are kept in memory, so a restart only means trying again. After ten failed tries from one place in ten minutes, `limited(ip)` says to wait.

## Codes and links by email

```ts
const codes = new EmailCodes({
  codes: db.memberCodes,
  now,
  guessed: (ip) => log.warn("Too many wrong codes", { ip }),
  hash,
  refuse: (why, wait) => new Error(why === "tooMany" ? `Wait ${wait}` : "That code doesn't work"),
});

codes.limit(email, ip); // refuses when there were too many, such as one a minute for an address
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

## Apps that work for someone

`AppConnections` lets an outside app, such as an AI assistant, work for a person without their passkey or a key to copy (OAuth 2.1, with PKCE).

```ts
const apps = new AppConnections({
  apps: recordsOf(db.apps),
  connections: recordsOf(db.connections),
  now,
  prefixes: { access: "app_", refresh: "ref_", code: "code_" },
  hash,
  mayGetIn: (personId) => !paused(personId),
  together: (work) => db.transaction(work),
  copied: ({ personId }) => log.warn("A refresh token was used twice", { personId }),
  refuse: (why) => new Error(why),
});

const app = apps.register({ client_name, redirect_uris }); // the app introduces itself
const id = apps.ask(query, "https://example.com/api"); // it sends someone here
const code = apps.allow(person.id, { clientId, redirectUri, codeChallenge }); // they say yes
apps.answer(id, code, "https://example.com"); // the address to send them back to; null says no
apps.trade({ code, clientId, redirectUri, verifier }); // { access_token, refresh_token, … }
apps.who(accessToken); // { personId, app }, or null
```

Make sure it's them before you call `allow`, with `fresh` above. Someone is only ever sent back to an address the app registered. A code works once, for ten minutes, an access token for an hour, and a refresh token once, for 30 days. One that's sent twice was copied, so the connection ends.

## What's kept

Tokens, codes and links are random, and only a hash of each is stored, so a copy of the database can't be used to sign in. Sign-ins last 30 days, codes and links 10 minutes, and none of them come back with a backup.
