# Security

Links that prove themselves, secrets locked before they're stored, and files only one key opens. All of it is Node's own cryptography, or [age](https://age-encryption.org) by its author.

```ts
import { checkToken, open, seal, signedToken } from "@contentflurry/security";

// A link that works for an hour, for this and nothing else.
const token = signedToken(secret, "unsubscribe", person.id, Date.now() + 3_600_000);
checkToken(secret, "unsubscribe", person.id, token); // true

// A password the app has to use again, so it can't be hashed.
const sealed = seal(secret, "hunter2", "mail password");
open(secret, sealed, "mail password"); // "hunter2"
open(secret, sealed, "storage key"); // null: locked for something else
```

- **A purpose for everything.** A token or a sealed secret made for one thing never works for another, even with the same secret.
- **Changed is refused.** `open` gives null when a sealed secret was changed or locked with another secret, and `checkToken` is false once the time is up.
- **`sameText(a, b)`** compares two secrets in the same time wherever they differ, so how long it takes gives nothing away.

## Files

```ts
import { ageDecrypt, ageEncrypt, newAgeKeys } from "@contentflurry/security";

const { recipient, identity } = await newAgeKeys();
const locked = ageEncrypt(file, recipient); // piece by piece, however large
const opened = ageDecrypt(locked, identity);
```

Whoever has the recipient can lock a file, and only the identity opens it. The format is published, so the `age` program opens them too. `recipientOf(typed)` says which recipient goes with an identity someone typed, or null when it isn't one.
