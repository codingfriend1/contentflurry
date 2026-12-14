// CLI strings live in one catalog so they can be translated (invariant 12).
// shortcut: English only until the i18n package lands with the admin in step 4.
export const messages = {
  help: `Usage: contentflurry <command> [site-folder]

Commands:
  doctor   Check Node.js, your config, environment and data folder
  dev      Start the development server
  help     Show this help`,
  checkPassed: "ok",
  checkWarned: "warning",
  checkFailed: "problem",
  doctorAllGood: "Everything looks good.",
  doctorProblems: "{count} problem(s) found. Fix them and run `contentflurry doctor` again.",
  devNotYet:
    "Config is valid. The site server arrives in step 3 of the build plan, so `dev` stops here for now.",
  fixLabel: "How to fix",
} as const;

export function t(
  key: keyof typeof messages,
  params: Record<string, string | number> = {},
): string {
  return messages[key].replace(/\{(\w+)\}/g, (m, k: string) =>
    k in params ? String(params[k]) : m,
  );
}
