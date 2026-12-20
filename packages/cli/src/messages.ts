// CLI strings live in one catalog so they can be translated (invariant 12).
// shortcut: English is the only one so far.
export const messages = {
  help: `Usage: contentflurry <command> [site-folder]

Commands:
  doctor   Check Node.js, your config, environment and data folder (add --production to check as a live site)
  dev      Run the site on this computer (add --open to open its admin in your browser)
  start    Run the site in production (listens on CONTENTFLURRY_HOST and PORT, no sign-in link printed)
  types    Write what your content holds to contentflurry-types.d.ts, so a code editor suggests its fields
  import   Copy a WordPress site in: contentflurry import <address or export.xml> [site-folder] [--drafts] [--no-comments] [--no-addresses] [--no-images]
  export   Write the site as plain files for a static host: contentflurry export <public-address> [site-folder] [--out dist]
  deploy   Answer a few questions and get the settings and steps to put your site online
  recover  Put a lost site back from your backup storage, with your recovery key
  secret   Print a new random value for CONTENTFLURRY_SECRET
  new plugin   Start a plugin of your own, with a working example and a test: contentflurry new plugin <name> [site-folder]
  plugin test  Check your plugins and run their tests: contentflurry plugin test [name] [site-folder]
  new theme    Start a theme of your own from one that comes with ContentFlurry: contentflurry new theme [starter or editorial] [site-folder]
  theme copy   Put one file of that theme in your folder, to change it: contentflurry theme copy [file] [site-folder]
  theme test   Draw every kind of page with your theme and check them: contentflurry theme test [site-folder]
  setup-link  Print a one-time link to sign in as the owner and add a passkey (also for a lost passkey)
  help     Show this help`,
  recoverIntro:
    "This puts a lost site back from your backup storage. Run it in a new site folder, with the site stopped.\nYour own theme and plugin folders and contentflurry.config.ts aren't in a backup: copy those in yourself.\n",
  recoverEndpoint: "Address of the storage: ",
  recoverBucket: "Bucket: ",
  recoverRegion: "Region (press Enter to work it out from the address): ",
  recoverKeyId: "Key ID: ",
  recoverSecret: "Secret key (hidden as you type): ",
  recoverNone: "There are no ContentFlurry backups in this bucket.",
  recoverItem: "  {n}. {at} UTC  {site}",
  recoverPick: "Which one? Press Enter for the newest (1): ",
  recoverKey: "Recovery key (hidden as you type): ",
  recoverFetching: "Bringing the backup back and opening it. This can take a few minutes.",
  recoverDone:
    "Your site is back. Start it, then run `contentflurry setup-link` to sign in.\nSet these up again in the admin: backups off the server, your email password, and keys for outside tools.",
  pluginMade: `Made {folder} with a working example:
  plugin.tsx      the plugin
  plugin.test.ts  a test for it
  package.json    for sharing it on npm, if you want to
{added}

Next:
  1. Start your site, or restart it if it's running: npx contentflurry dev
  2. Open Plugins in the admin, look at what it may do and approve it.
  3. Change plugin.tsx. Each time you save, reload the page to see it.
  4. Run its test: npx contentflurry plugin test {name}

Guide: https://contentflurry.com/docs/first-plugin`,
  pluginAdded: "It's in your contentflurry.config.ts too.",
  pluginAddYourself:
    'Add it to contentflurry.config.ts yourself, on the line that starts with plugins: "{entry}"',
  themeMade: `Made a theme folder. It looks just like {base} until you change something:
  styles.css   your own styles, which come after {base}'s
  theme.json   says it builds on {base}. Your own settings can go here
{added}

Next:
  1. Start your site, or restart it if it's running: npx contentflurry dev
  2. Change styles.css. Each time you save, reload the page to see it.
  3. To change how a part is built, take a copy of only that file. This lists them: npx contentflurry theme copy
  4. Check every kind of page: npx contentflurry theme test

Guide: https://contentflurry.com/docs/first-theme`,
  themeAdded: "Your contentflurry.config.ts uses it now.",
  themeAddYourself:
    'To use it, write this in contentflurry.config.ts yourself, in place of the line that starts with theme: "./theme"',
  themeFiles: "The files of {base}. Copy one with: contentflurry theme copy <file>",
  themeFileYours: "  {file}  (you have your own)",
  themeCopied: "{file} is yours to change now. It takes the place of the one in {base}.",
  themeUsed: "Your theme changed: reload the page to see it.",
  themeVersion:
    "Your theme changed, but your site shows one chosen in the admin. Open Design and switch to your site's own theme to see the folder.",
  themeEmptyHome: "Front page before anything is written",
  themeHome: "Front page",
  themeListOf: "List of {type}",
  themeSearch: "Search with results",
  themeSearchNone: "Search without results",
  themeNotFound: "Page that isn't there",
  themeEmail: "The email to subscribers: email.tsx",
  themeStatus: "It answered with {status}",
  themeFaint:
    "“{one}” on “{other}” starts out hard to read: their contrast is {ratio}, and text needs 4.5",
  themeLeftOut:
    "{file} isn't used: a theme is .tsx, .ts, .jsx and .js files, styles.css, theme.json and fonts/*.woff2 up to 512 KB",
  themeNoPlace: "There's no <Slot name=\"{place}\" />, so plugins can't show there",
  themeNoComments: "There's no <Comments>, so comments won't show with this theme",
  themeTestPassed: "Your theme draws every kind of page.",
  themeTestFailed: "Pages with something to fix: {count}",
  pageNoLang: "<html> has no lang, so screen readers guess how to pronounce it",
  pageNoTitle: "It has no <title>",
  pageMain: "It should have one <main>, and has {count}",
  pageH1: "It should have one <h1>, and has {count}",
  pageHeadings: "<{tag}> “{words}” comes after <h{last}>, so a level is missing in between",
  pageNoAlt: "An image has no alt, not even an empty one for decoration: {src}",
  pageEmptyLink: "A link has no words in it: {where}",
  pageEmptyButton: "A button has no words in it: {where}",
  pageNoLabel: "Nothing says what to type in “{name}”. Give it a <label>",
  pageTwoIds: 'Two things have the id "{id}"',
  pluginUsed: "{name} changed: reload the page to see it.",
  pluginWaiting:
    "{name} changed. It's off or waiting for your approval: open Plugins in the admin to let it run.",
  pluginVersion:
    "{name} changed, but your site uses a version chosen in the admin. Open Plugins and go back to the original to use the folder.",
  pluginKept: "Until then, your site keeps using it as it was.",
  pluginLoads: "{name} {version} loads. {asks}",
  pluginAsks: "Owners see a {risk} risk, for what it asks to do:",
  pluginAsksNothing: "It asks for nothing beyond its own data.",
  pluginTypeSlip:
    "It names the content type `{type}`, which ContentFlurry doesn't have. Did you mean `{near}`?",
  pluginNoTests: "  It has no test. Put one in {folder}/plugin.test.ts",
  pluginVersionsDiffer:
    "{folder}/package.json says version {published}, but the plugin says {version}. Give both the same version, or sites can't add it from npm.",
  pluginNone: "Your site has no plugin folders. Make one with: contentflurry new plugin <name>",
  pluginTestsFailed: "Something above needs fixing.",
  pluginTestsPassed: "Every plugin loads and its tests pass.",
  checkPassed: "ok",
  checkWarned: "warning",
  checkFailed: "problem",
  doctorAllGood: "Everything looks good.",
  doctorProblems: "{count} problem(s) found. Fix them and run `contentflurry doctor` again.",
  devRunning: "Your site is running at {url}. Press Ctrl+C to stop.",
  startRunning:
    "ContentFlurry is listening on {address} for {url}. Run `contentflurry setup-link` to sign in.",
  startNoUrl:
    "an unset public address (set CONTENTFLURRY_PUBLIC_URL to your https:// address so passkeys and links work)",
  devAdmin: "Sign in to the admin (link works once, for 10 minutes): {link}",
  devSetup:
    "You have no passkey yet: open the link above to add one, so you can sign in without the terminal or Claude.",
  setupLink:
    "Open this to sign in as the owner and add a passkey (works once, for 10 minutes): {link}",
  fixLabel: "How to fix",
  envProblem: "[{level}] {name} {problem}",
  envStop:
    "ContentFlurry didn't start, so nothing unsafe went live. Fix the settings above in your host's environment settings, then start again. `contentflurry doctor --production` runs the same checks.",
  importNeedsUrl:
    "Give the address of the WordPress site, e.g. `contentflurry import https://example.com`, or the file from its Tools → Export, e.g. `contentflurry import export.xml`.",
  importNoFile: "There's no file at {file}. Check its name, and the folder you're in.",
  importDone:
    "Imported {posts} posts, {pages} pages, {categories} categories, {tags} tags, {images} images and {comments} comments. {published} items published, {redirects} old addresses redirected.",
  importNote: "  - {note}",
  importReadingSite: "Reading the site…",
  importReadingFile: "Reading the file…",
  importKind: "{what}: {to}",
  importBehind: "left behind",
  importNewType: "a new content type, {name}",
  importFields:
    "Custom fields that come along, as the admin's import suggests: {fields}. To choose otherwise, import in the admin under Settings → Import from WordPress.",
  importOthers: "Also {what}.",
  typesDone:
    "Wrote {file}. Your code editor now knows every kind of content on this site. Run this again after you change one, or leave it to `contentflurry dev`.",
  typesLeftOut: 'Add "{file}" to "include" in tsconfig.json, or your editor won\'t see it.',
  exportNeedsUrl:
    "Give the address the site will live at, e.g. `contentflurry export https://example.com`. It's used for links in the sitemap, feed and page tags.",
  exportDone:
    "Wrote {pages} pages, {files} other files and {redirects} redirects to {outDir}. Upload that folder to any static host.",
} as const;

export function t(
  key: keyof typeof messages,
  params: Record<string, string | number> = {},
): string {
  return messages[key].replace(/\{(\w+)\}/g, (m, k: string) =>
    k in params ? String(params[k]) : m,
  );
}
