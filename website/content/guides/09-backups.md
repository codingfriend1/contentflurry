---
title: Backups and restore
section: Manage your site
order: 9
summary: Daily backups, locked copies off your server, and getting a lost site back.
---
## Automatic backups

While your site is running, it makes a backup once a day. It keeps the last 7 daily backups and one a week for the 4 weeks before that. A backup is a folder in `data/backups/` with a copy of the database and your images.

Each one is complete, so you never need an older backup to use a newer one. They still take little space: the database is compressed, and an image that hasn't changed is stored once, however many backups have it. The Backups page shows what they take together.

## Manual backups

**Site health → Backups → Back up now** makes one right away. Manual backups are never removed for you, so make one before a big change. To remove an old one, delete its folder from `data/backups/`.

## Restoring

Choose **Restore** next to a backup. Your content, settings and images go back to that moment. Before restoring, the site makes a "before restore" backup. When it's done, a page says so and has an **Undo this restore** button.

Who can get in stays as it is now: people, passkeys, sessions, roles, teams, keys and webhooks. So a restore can't bring back someone you removed.

## Keep a copy off the server

If the server is lost, the backups on it are lost too. Your site can send each backup to storage that you have an account with: Cloudflare R2, Backblaze B2, Amazon S3, or anything else that works like S3. It's off until you set it up, and the storage company may charge you for the space.

1. Open **Site health → Backups → Set it up** and choose your storage company. You get its own steps, with each box named the way the company names it.
2. Follow the steps in a second tab, and copy each value across:

   | | Cloudflare R2 | Backblaze B2 | Amazon S3 |
   | --- | --- | --- | --- |
   | Make the bucket | [R2 Overview](https://dash.cloudflare.com/?to=/:account/r2/overview) | [Buckets](https://secure.backblaze.com/b2_buckets.htm) | [Create bucket](https://console.aws.amazon.com/s3/bucket/create) |
   | Make the key | [R2 API Tokens](https://dash.cloudflare.com/?to=/:account/r2/api-tokens) | [Application Keys](https://secure.backblaze.com/app_keys.htm) | [IAM users](https://console.aws.amazon.com/iam/home#/users) |
   | Where it is | S3 API address, ending in `r2.cloudflarestorage.com` | Endpoint, shown with the bucket | AWS Region, shown with the bucket |
   | Key's ID | Access Key ID (32 characters) | keyID | Access key ID (starts with `AKIA`) |
   | Secret | Secret Access Key (64 characters) | applicationKey | Secret access key (40 characters) |
   | Don't use | The Token value, or your account's ID | The master key | A temporary key (starts with `ASIA`) |

3. Choose **Try it and save**. Your site writes a small test file, reads it back and removes it. If something isn't right, it says which box to look at and how to fix it, and nothing is saved until it works.
4. Choose **Make a recovery key**, save the key somewhere that isn't the server, such as your password manager, and paste it back to show that you have it.

The first backup is sent right away, and then each new one. An image is sent only once. If something goes wrong, Home tells you, and your site tries again every hour. Daily backups are cleared out on the same schedule as on the server; ones you made yourself stay until you delete them in your storage.

### Your recovery key

Backups are locked before they leave. Your server keeps only the key that locks them. The recovery key, which opens them, is shown to you once and never kept on the server. That's meant to keep what's stored unreadable for the storage company, and for someone who breaks into your server.

**If you lose both the server and the recovery key, nobody can open the backups**, and that includes us. You can make a new key while the server is still running. Everything is then sent again, locked with the new one. Keep the old key for as long as you want to open the older backups.

If you stop sending backups and set them up again later, choose **Use one I already have** and paste the key you saved before. Then one key opens both the older backups and the new ones. The server uses it once to work out the half that locks, and doesn't keep it.

Backups are in the open [age](https://age-encryption.org) format, so the free `age` program opens them too, without ContentFlurry.

### Protect backups from being deleted

Someone who breaks into your server could use the storage key to delete what's stored. To prevent that, turn on versioning or a lock in your bucket's settings, or use a key that can't delete. With a key that can't delete, your site carries on and leaves old backups for you to clear out.

### Restore one

While your site is running, choose **Restore from storage**, pick a backup, paste your recovery key and tick the box that says your site may be replaced. Your site as it is now is backed up first. If the key is wrong, nothing changes and you can try again on the same page.

If the server is lost, [install ContentFlurry](/guides/install) on a new one, stop the site, and run this in its folder:

```bash
npx contentflurry recover
```

It asks for the storage details and your recovery key, and brings back your content, settings, images, people and passkeys. Passkeys work only on the address they were made for, so keep the same domain or sign in with a link from `npx contentflurry setup-link`. Nobody is signed in at first, and you set up backup storage, your email password and keys for outside tools again.

## What isn't in a backup

Your site's own folder: `contentflurry.config.ts`, and any theme or plugin folders you made yourself. Keep those in Git or copy them somewhere safe.

## Copies by hand

You can also copy the whole site folder, or a backup folder, to another drive. Those copies aren't locked, so look after them. Outside your site's folder, each copy of a backup holds its own images, so it takes more space there. The database in a backup is `site.db.zst`, which you can open without ContentFlurry: `zstd -d site.db.zst` turns it into an ordinary SQLite file. To publish a copy of the public site anywhere, see [Publish and host](/guides/publish-and-host).
