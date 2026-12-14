---
title: Backups and restore
section: Use your site
order: 13
summary: Daily backups, manual ones, and undoing a restore.
---
## Automatic backups

While your site is running, it makes a backup once a day. It keeps the last 7 daily backups and one a week for the 4 weeks before that. A backup is a folder in `data/backups/` with a copy of the database and your images.

## Manual backups

**Site health → Backups → Back up now** makes one right away. Manual backups are kept until you delete them, so make one before a big change.

## Restoring

Choose **Restore** next to a backup. Your content, settings and images go back to that moment. Before restoring, the site makes a "before restore" backup, so a restore can be undone too.

People, their passkeys and sessions are left as they are, so a restore can't bring back someone you removed.

## Off your computer

For a copy somewhere else, copy the whole site folder, or a backup folder, to another drive or cloud storage. To publish a copy of the public site anywhere, see [Publish and host](/guides/publish-and-host).
