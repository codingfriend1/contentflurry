// CLI strings live in one catalog so they can be translated (invariant 12).
// shortcut: English only until the i18n package lands with the admin in step 4.
export const messages = {
  help: `Usage: contentflurry <command> [site-folder]

Commands:
  doctor   Check Node.js, your config, environment and data folder (add --production to check as a live site)
  dev      Run the site on this computer (add --open to open its admin in your browser)
  start    Run the site in production (listens on CONTENTFLURRY_HOST and PORT, no sign-in link printed)
  import   Copy a WordPress site in: contentflurry import <address> [site-folder] [--drafts]
  export   Write the site as plain files for a static host: contentflurry export <public-address> [site-folder] [--out dist]
  deploy   Answer a few questions and get the settings and steps to put your site online
  recover  Put a lost site back from your backup storage, with your recovery key
  secret   Print a new random value for CONTENTFLURRY_SECRET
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
    "Give the address of the WordPress site, e.g. `contentflurry import https://example.com`.",
  importDone:
    "Imported {posts} posts, {pages} pages, {categories} categories, {tags} tags and {images} images. {published} items published, {redirects} old addresses redirected.",
  importNote: "  - {note}",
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
