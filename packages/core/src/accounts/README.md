# Accounts

The team and the members sign in with the [authentication library](../../../../libraries/authentication/README.md). This folder gives it what the site uses for both:

- [`accounts.ts`](accounts.ts): `signInsFor` and `emailCodesFor`, with the site's hash of tokens and its error codes (`CF-MEM001` to `CF-MEM003`).
- [`tables.ts`](tables.ts): each list's tables, with what they keep about people and what a restore does with them.

The requests a browser makes for passkeys are the same for both lists too: `passkeyRequests` in [`passkey-requests.ts`](../../../admin/src/passkey-requests.ts).
