// CLI strings live in one catalog so they can be translated (invariant 12).
// shortcut: English only until the i18n package lands with the admin in step 4.
export const messages = {
  help: `Usage: contentflurry <command> [site-folder]

Commands:
  doctor   Check Node.js, your config, environment and data folder
  dev      Start the development server
  import   Copy a WordPress site in: contentflurry import <address> [site-folder] [--drafts]
  setup-link  Print a one-time link to sign in as the owner and add a passkey (also for a lost passkey)
  help     Show this help`,
  checkPassed: "ok",
  checkWarned: "warning",
  checkFailed: "problem",
  doctorAllGood: "Everything looks good.",
  doctorProblems: "{count} problem(s) found. Fix them and run `contentflurry doctor` again.",
  devRunning: "Your site is running at {url}. Press Ctrl+C to stop.",
  devAdmin: "Sign in to the admin (link works once, for 10 minutes): {link}",
  devSetup:
    "You have no passkey yet: open the link above to add one, so you can sign in without the terminal or Claude.",
  setupLink:
    "Open this to sign in as the owner and add a passkey (works once, for 10 minutes): {link}",
  fixLabel: "How to fix",
  importNeedsUrl:
    "Give the address of the WordPress site, e.g. `contentflurry import https://example.com`.",
  importDone:
    "Imported {posts} posts, {pages} pages, {categories} categories, {tags} tags and {images} images. {published} items published, {redirects} old addresses redirected.",
  importNote: "  - {note}",
} as const;

export function t(
  key: keyof typeof messages,
  params: Record<string, string | number> = {},
): string {
  return messages[key].replace(/\{(\w+)\}/g, (m, k: string) =>
    k in params ? String(params[k]) : m,
  );
}
