// The words on the home page, kept apart from its markup so they're easy to edit. Every claim here
// is something ContentFlurry does today; each pillar links to the guide that shows how.

/** The license, said once so the home page and the footer can't disagree. */
export const license = {
  terms: "MIT licensed: free to use, change and host",
  detail:
    "Everything, from the core to the built-in themes and plugins, is under the MIT license, so you can use it for anything, including paid work.",
};

export const pillars = [
  {
    title: "Security from the start",
    text: "Plugins and themes run in a sandbox that gives them no files, network or passwords, and plugins ask before they do anything. The team signs in with passkeys instead of passwords, and email codes are stored only as hashes.",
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
    text: "Your site starts out collecting little and tracking no one, and people can download or delete what you keep about them. The admin starts a privacy notice for you to check and finish.",
    link: "/guides/members",
  },
  {
    title: "Fast",
    text: "Pages are kept ready until something on them changes, then those are redrawn. Themes are Preact drawn on the server, so visitors get plain HTML with no JavaScript unless it's needed.",
    link: "/guides/how-it-works",
  },
  {
    title: "AI with limits",
    text: "Claude has its own account and only the permissions you give it. It starts out writing drafts that you publish. A plugin an AI writes runs in the same sandbox, and sign-in, payments and personal data stay in core.",
    link: "/guides/claude-desktop",
  },
  {
    title: "A joy to build on",
    text: "Sign-in, accounts, roles and a familiar admin are done. A single file is a plugin, themes are Preact, and npm is your store. About 18 outside libraries, nearly all MIT.",
    link: "/docs",
  },
  {
    title: "Quick to start, cheap to run",
    text: "One command sets up a site. It runs as one Node.js process with a SQLite file: no database server, no Redis, no cloud account.",
    link: "/guides/install",
  },
  {
    title: "Easy to back up, restore or move",
    text: "Your whole site is one folder. Daily backups, restore with one click and an undo, and you can move to another host by copying the folder.",
    link: "/guides/backups",
  },
  {
    title: "Open source",
    text: `${license.terms}. It needs no account with us, no fees to us and none of our servers.`,
    link: "/guides/design-choices",
  },
];

/** WordPress and ContentFlurry side by side, each as it comes. Keep it true for both: the last row says what WordPress does better. */
export const comparison = [
  [
    "Plugins",
    "Run as part of the site, with access to its database and files",
    "Run in a sandbox, and ask for what they use",
  ],
  [
    "Signing in",
    "Passwords, and more with plugins",
    "Passkey first, with email checks and email sign-in if you want them",
  ],
  [
    "Updates",
    "WordPress, and each plugin and theme from its own maker",
    "Back up first, check a few pages, and go back if the check fails",
  ],
  [
    "AI",
    "Building blocks in WordPress, features from plugins",
    "Built in, with its own permissions, and drafts you approve",
  ],
  [
    "Visitors' privacy",
    "Depends on your plugins and theme",
    "No tracking or outside requests on your pages unless you add them",
  ],
  ["Hosting", "PHP and a MySQL or MariaDB database", "Node.js and one folder"],
  [
    "Choice",
    "Tens of thousands of themes and plugins, and 20 years of track record",
    "A young project with a handful of each",
  ],
];
