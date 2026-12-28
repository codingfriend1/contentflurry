# Storage

The few S3 requests backups need: put, get, list and remove. It works with Amazon S3 and with the storage that speaks the same language, such as Cloudflare R2, Backblaze B2, Wasabi and MinIO.

```ts
import { s3, StorageError } from "@contentflurry/storage";

const storage = s3({
  endpoint: "https://<account>.r2.cloudflarestorage.com",
  region: "auto",
  bucket: "backups",
  accessKey,
  secretKey,
});

try {
  await storage.put("2026/12/23.age", { size, sha256, open: () => createReadStream(file) });
  console.log(await storage.list("2026/"));
} catch (err) {
  if (err instanceof StorageError) console.log(err.kind, err.message); // "secret", "The secret key doesn't go with the key's ID (SignatureDoesNotMatch)"
}
```

- Requests are signed as Amazon describes (Signature Version 4), by aws4fetch, and tested against Amazon's own examples.
- They're sent with Node's own requests, so the address is checked where the connection is made: never this computer or its network (see [outbound](../outbound/README.md)).
- A file is streamed as it's sent and as it's read, so a large backup isn't held in memory.
- What went wrong is a `StorageError` with a plain sentence and a `kind`, such as `keyId`, `secret`, `region`, `bucket` or `clock`, so a form can point at the right box.
- `instead` sends to storage on this computer instead, for tests.

## Helping someone fill in the form

Every provider has its own words for the same four values, and shows others that look alike. [`providers.ts`](src/providers.ts) knows them for Cloudflare R2, Backblaze B2 and Amazon S3:

```ts
import { checkStorage, explainTrouble, storageProviders } from "@contentflurry/storage";

storageProviders.b2.labels.accessKey; // "keyID"

// Puts right what's harmless, and says everything else that's wrong at once.
const { settings, problems } = checkStorage(typed, "b2");
problems.accessKey; // "This looks like the applicationKey, which goes in the box below. …"

// After a try that failed: which box to look at, and what to do.
explainTrouble({ kind: "region", step: "write", said: err.message }, settings, "s3");
```
