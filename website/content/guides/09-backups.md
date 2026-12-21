---
title: Backups and restore
section: Manage your site
order: 10
summary: Go back to an earlier day, or get a lost site back.
---
Your site makes a backup of its content and images once a day while it's running. It keeps the last 7, and one a week for the 4 weeks before that.

## Make one yourself

Choose **Site health → Backups → Back up now**, such as before a big change. These are kept until you delete their folder in `data/backups/`.

## Restore one

Choose **Restore** next to a backup. Your content, settings and images go back to that moment.

- **Changed your mind?** Choose **Undo this restore**.
- **Who can get in stays as it is now**, so someone you removed doesn't come back.

## Keep a copy off the server

If the server is lost, so are the backups on it. Your site can send each one to storage of your own. The storage company may charge you.

1. Open **Site health → Backups → Set it up** and choose your company.
2. Follow its steps, and copy each value across:

| | Cloudflare R2 | Backblaze B2 | Amazon S3 |
|---|---|---|---|
| Make the bucket | [R2 Overview](https://dash.cloudflare.com/?to=/:account/r2/overview) | [Buckets](https://secure.backblaze.com/b2_buckets.htm) | [Create bucket](https://console.aws.amazon.com/s3/bucket/create) |
| Make the key | [R2 API Tokens](https://dash.cloudflare.com/?to=/:account/r2/api-tokens) | [Application Keys](https://secure.backblaze.com/app_keys.htm) | [IAM users](https://console.aws.amazon.com/iam/home#/users) |
| Where it is | S3 API address, ending in `r2.cloudflarestorage.com` | Endpoint, shown with the bucket | AWS Region, shown with the bucket |
| Key's ID | Access Key ID (32 characters) | keyID | Access key ID (starts with `AKIA`) |
| Secret | Secret Access Key (64 characters) | applicationKey | Secret access key (40 characters) |
| Don't use | The Token value, or your account's ID | The master key | A temporary key (starts with `ASIA`) |

3. Choose **Try it and save**. If something isn't right, it says which box to look at.
4. Choose **Make a recovery key**, and save it in your password manager.

If a backup can't be sent, **Home** tells you, and your site tries again every hour. Anything else that works like S3 is fine too.

### Your recovery key

Backups are locked before they leave. Only your recovery key opens them, and it's never kept on the server.

> **If you lose both the server and this key, nobody can open the backups.** That includes us.

- **Lost only the key?** Make a new one while the server still runs. Everything is sent again.
- **Setting it up again later?** Choose **Use one I already have**, so one key opens old and new.
- **Without ContentFlurry**, the free [age](https://age-encryption.org) program opens them too.

### Protect them from being deleted

Someone who breaks into your server could use the storage key to delete your backups. Turn on versioning or a lock in your bucket's settings, or use a key that can't delete.

### Get your site back

**Still running?** Choose **Restore from storage**, pick a backup and paste your recovery key.

**Lost the server?** [Install ContentFlurry](/guides/install) on a new one, stop the site, and run this in its folder:

```bash
npx contentflurry recover
```

It brings back your content, settings, images, people and passkeys. Keep the same domain, since passkeys work only there. Then set up backup storage, your email password and keys for other tools again.

## What isn't in a backup

`contentflurry.config.ts`, and any theme or plugin folders you made. Keep those in Git, or copy them somewhere safe.

## Copy one by hand

Copy a folder from `data/backups/` to another drive. These copies aren't locked, so look after them. The database inside opens without ContentFlurry:

```bash
zstd -d site.db.zst   # makes site.db, an ordinary SQLite file
```
