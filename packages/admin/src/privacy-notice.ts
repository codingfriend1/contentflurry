/**
 * A first draft of a privacy notice for the public site, in Markdown. It says only what the site
 * really does. What ContentFlurry can't know is left in [square brackets] for the owner.
 */
export function privacyNotice(site: {
  name: string;
  activityDays: number;
  sessionDays: number;
  /** Names of active plugins, which may collect things of their own. */
  plugins: readonly string[];
}): string {
  const plugins = site.plugins.map(
    (p) =>
      `- **${p}:** [say what it collects from visitors, why, and how long you keep it, or delete this line]`,
  );
  return `This notice explains what ${site.name || "this site"} keeps about you, and why.

## Who runs this site

[Your name or organization], [an email address people can write to about privacy].

## When you visit

We don't set cookies for visitors, and we don't track you or show ads.

Our server notes each request, with a shortened version of your internet address, to keep the site working and safe. Our hosting company, [name of your host], may keep its own logs.

[If your pages include videos, maps or other things from another company, say so here: that company can see that you opened the page. Otherwise delete this paragraph.]
${plugins.length ? `\n## Other features of this site\n\n${plugins.join("\n")}\n` : ""}
## If you have an account

We keep the name you gave, the passkeys you add, which devices you're signed in on, and a record of what you change. We never have a password of yours, or your fingerprint or face.

- Sign-ins end after ${site.sessionDays} days. One cookie keeps you signed in.
- The record of activity is kept for ${site.activityDays} days.
- Your name stays until you ask us to erase it. Backups made before then can hold it for about five weeks, or until we delete them.

## Your choices

You can ask for a copy of what we hold about you, ask us to correct it, or ask us to erase it, including things you wrote that are yours to remove. Write to the address above. If you're unhappy with our answer, you can complain to your local data protection authority.

## Changes

Last updated: [date]. If we change what we keep, we'll update this page.
`;
}
