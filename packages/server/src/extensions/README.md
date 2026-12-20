# Extensions

A site has one theme and any number of plugins. Both are a set of source files that can come from npm, from ContentFlurry, or from Claude. So finding, checking, updating and undoing them works the same.

```ts
const found = await plugins.look(me, "contentflurry-plugin-guestbook"); // { package, version }
await plugins.checkNpm(me, "guestbook");                // is there a newer one?
plugins.update(me, "guestbook");                        // what it would change, or null
await plugins.applyUpdate(me, "guestbook", { version: "1.2.0" });
```

`themes` has the same four. Its name is always `siteTheme`, because a site has one at a time.

## Versions

Whatever is in use is a version, kept in the broker. Nothing is ever overwritten, so undoing is using an earlier one.

```ts
broker.extensions.create(p, "plugin", { name: "guestbook", files, note: "Added a greeting" });
broker.extensionVersions(p, "plugin");                  // newest first
await broker.extensions.use(me, "plugin", "guestbook", id); // `null` goes back to its folder
```

| | |
| --- | --- |
| `files` | The complete source |
| `base` | What it was made from, so changes made here can be told apart from a newer version's |
| `source` | Its npm package and version, when it came from npm |
| `replaces` | The version an update took the place of |

Claude can propose a version. Only a person can use one. Plugins always ask for a passkey, and a theme does the first time a version from npm is used.

## Updating

An update compares three sets of files: the `base`, the one in use and the new one. Changes in different places are combined. Where both changed the same lines, `clashes` names the file, and nothing is guessed:

```ts
await themes.applyUpdate(me, siteTheme, { plain: true });        // the new version as it comes
await themes.propose(claude, siteTheme, combined, "Update", true); // or Claude combines them
```

`version` is the one the person saw. If npm has a newer one by then, they're asked to look again.

## What each one adds

`SiteExtensions` in [`extensions.ts`](extensions.ts) does all of the above. A class of its own says what's different:

| | [Themes](themes.ts) | [Plugins](plugins.ts) |
| --- | --- | --- |
| `check` | It draws the home page | It loads, and no other plugin has its kinds of content |
| `checkPackage` | It draws the home page, and has the same id as before | It loads |
| What's new | From its `theme.json` | From its `package.json` |
| Before it runs | A preview of the site | Its permissions are approved |

Reading a package is in [`npm.ts`](npm.ts) and [`tar.ts`](tar.ts). Nothing in it is run to look at it: files that aren't source are left out, and sizes and checksums are checked first. Combining text is in [`merge.ts`](merge.ts).
