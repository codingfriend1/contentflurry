// The words on the home page, kept apart from its markup so they're easy to edit. Every claim here
// is something ContentFlurry does today; each pillar links to the guide that shows how.

/** The license, said once so the home page and the footer can't disagree. */
export const license = {
  promise: "MIT licensed: free to use, change and host",
  detail:
    "Everything, from the core to the built-in themes and plugins, is under the MIT license, so you can use it for anything, including paid work.",
};

export const pillars = [
  {
    title: "Secure by design",
    text: "Plugins and themes run in a locked sandbox with no files, network or passwords, and ask before they do anything. Nobody signs in with a password: the team uses passkeys, and email codes are stored only as hashes.",
    points: [
      "One gatekeeper checks every read and write",
      "Roles down to single fields",
      "A sealed activity log",
      "Logs that hide secrets and emails",
    ],
    link: "/guides/security",
    wide: true,
  },
  {
    title: "Private by default",
    text: "Collect little personal information, track no one, and let people download or delete what you keep about them. Settings writes a privacy notice that matches your site.",
    link: "/guides/members",
  },
  {
    title: "Fast",
    text: "Pages are kept ready until something on them changes, then only those are redrawn. Themes are Preact drawn on the server, so visitors get plain HTML with no JavaScript unless it's needed.",
    link: "/guides/how-it-works",
  },
  {
    title: "AI-safe",
    text: "Claude has its own account and only the permissions you give it. It writes drafts; you publish. Even a plugin an AI writes runs in the sandbox, and sign-in, payments and personal data stay in core.",
    link: "/guides/claude-desktop",
  },
  {
    title: "A joy to build on",
    text: "Sign-in, accounts, roles and a familiar admin are done. A single file is a plugin, themes are Preact, and npm is your store. About 18 outside libraries, nearly all MIT.",
    link: "/guides/build-a-plugin",
  },
  {
    title: "Quick to start, cheap to run",
    text: "One command sets up a site. It runs as one Node.js process with a SQLite file: no database server, no Redis, no cloud account.",
    link: "/guides/install",
  },
  {
    title: "Easy to back up, restore or move",
    text: "Your whole site is one folder. Daily backups, restore with one click and an undo, and moving hosts is copying the folder.",
    link: "/guides/backups",
  },
  {
    title: "Open source",
    text: `${license.promise}, forever. No account with us, no fees to us, and nothing that needs our servers.`,
    link: "/guides/design-choices",
  },
];

/** WordPress and ContentFlurry side by side, fairly: the last row says what WordPress does better. */
export const comparison = [
  [
    "Plugins",
    "Run with full access to your database, files and passwords",
    "Run in a sandbox and only get what you approve",
  ],
  [
    "Signing in",
    "Passwords",
    "Passkey first, with email checks and email sign-in if you want them",
  ],
  ["Updates", "Can break the site", "Back up first and go back by themselves if something breaks"],
  ["AI", "Added by plugins", "Built in, with its own permissions, and drafts you approve"],
  [
    "Visitors' privacy",
    "Depends on your plugins and theme",
    "No outside requests or tracking unless you add them",
  ],
  ["Hosting", "PHP and a MySQL server", "Node.js and one folder"],
  [
    "Choice",
    "Tens of thousands of themes and plugins, and 20 years of track record",
    "A young project with a handful of each",
  ],
];
