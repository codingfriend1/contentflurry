# The command

`contentflurry`, and what keeps a site running and up to date. How to use it is in [its README](../README.md).

| | |
| --- | --- |
| [`index.ts`](index.ts) | Reads the command and runs it |
| [`doctor.ts`](doctor.ts) | Checks the settings, and what a live site needs |
| [`deploy.ts`](deploy.ts) | Asks where the site will run and prints what to do there |
| [`types.ts`](types.ts) | Writes TypeScript for the site's own content |
| [`export.ts`](export.ts) | Writes the site as plain files |
| [`plugin.ts`](plugin.ts) | Starts a plugin, and runs its tests |
| [`recover.ts`](recover.ts) | Puts a site back on a new server from its stored backups |
| [`keeper.ts`](keeper.ts) | Runs a site, and can swap the version under it |

## Updating from the admin

Many hosts don't restart a site that stops, so an update happens inside the running process:

1. npm downloads the new version into `versions/` in the data folder, without running any of its scripts ([`install.ts`](install.ts)).
2. New requests wait, and the ones under way finish.
3. The site is backed up, and opened with the new version.
4. The home page, the admin and some pages are asked for. If one that worked stops working, the backup goes back and the old version opens again.

[`versions.ts`](versions.ts) notes which version is being tried, so one that stops the process is undone at the next start.

A published version opens newer ones through `openSite` and `main`. Those can only gain things: changing what they take would break updating for everyone on an older version.
