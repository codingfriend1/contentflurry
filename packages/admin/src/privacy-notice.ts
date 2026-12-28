import { codeMinutes } from "@contentflurry/authentication";
import { heldCommentMinutes, removedCommentDays, unconfirmedDays } from "@contentflurry/core";

/**
 * A first draft of a privacy notice for the public site, in Markdown. It says only what the site
 * really does. What ContentFlurry can't know is left in [square brackets] for the owner.
 */
export function privacyNotice(site: {
  name: string;
  activityDays: number;
  sessionDays: number;
  /** Active plugins, which may collect things of their own, and the addresses they can send them to. */
  plugins: readonly { name: string; hosts: readonly string[] }[];
  /** Whether visitors can have an account. */
  members: boolean;
  /** Whether readers can comment. */
  comments: boolean;
  /** Whether an active plugin lets visitors choose something, such as a heart, or keeps something for them, such as a cart. */
  votes: boolean;
  /** Whether a plugin's events count once a day, from an address and a browser. */
  days?: boolean;
  /** Whether people can get new pages by email. */
  subscribers: boolean;
  /** How long each view of a page is kept, or null while they aren't counted. */
  viewDays: number | null;
}): string {
  const plugins = site.plugins.map(
    ({ name, hosts }) =>
      `- **${name}:** [say what it collects from visitors, why, and how long you keep it, or delete this line]${hosts.length ? ` It can send things to ${hosts.join(" and ")}: [say which company that is, and what it gets]` : ""}`,
  );
  const signIn = site.members || site.comments;
  const cookies = [
    ...(signIn
      ? [
          `- **Signing in:** one cookie keeps you signed in for ${site.sessionDays} days, and another remembers for ${codeMinutes} minutes that we emailed you a code.`,
        ]
      : []),
    ...(site.comments
      ? [
          `- **Commenting:** one keeps what you wrote for ${heldCommentMinutes} minutes, while you confirm your email address.`,
        ]
      : []),
    ...(site.votes
      ? [
          "- **Choosing or keeping something:** if you press a heart, pick an answer, put something in a cart or choose anything else on a page, one with a random number tells us it's the same browser, for a year. It counts you once, and finds what we kept for you. It says nothing about who you are.",
        ]
      : []),
  ];
  const reasons = [
    "- **Our server's notes:** we need them to keep the site working and safe. That's in our legitimate interest, and yours.",
    ...(signIn
      ? [
          `- **Your account${site.comments ? " and your comments" : ""}:** you asked for ${site.comments ? "them" : "it"}, and we need what we keep to give ${site.comments ? "them" : "it"} to you.`,
        ]
      : []),
    ...(site.subscribers
      ? ["- **Our emails:** you agreed to get them, and can stop at any time."]
      : []),
    "- **Accounts of those who help run this site:** we need them to work together, and the record of what they change keeps the site safe.",
    ...(plugins.length ? ["- **Other features:** [say why for each, or delete this line]"] : []),
  ];
  return `This notice explains what ${site.name || "this site"} keeps about you, and why.

## Who runs this site

[Your name or organization], [an email address people can write to about privacy].

## When you visit

We don't track you or show ads. ${
    cookies.length
      ? `We only set a cookie when you do something that needs one, so we don't ask first:

${cookies.join("\n")}`
      : "We don't set cookies for visitors."
  }

Our server notes each request, with a shortened version of your internet address, to keep the site working and safe. Our hosting company, [name of your host], may keep its own logs.
${site.viewDays ? `\nWe count how often each page is read: the day, how long and how far down, which website or app the visit came from, and whether it was on a phone, a tablet or a computer. We store nothing on your device for this, and we can't tell who you are or that two visits were yours. We delete each count after ${site.viewDays} days. If your browser asks not to be tracked, we don't count you.\n` : ""}${site.days ? "\nWhen you do something we count once a day, such as downloading a file, we make a scrambled mark from your internet address and browser, so we don't count it twice. We can't turn it back into either, it isn't used for anything else, and we delete it the next day. That's in our legitimate interest.\n" : ""}
[If your pages include videos, maps or other things from another company, say so here: that company can see that you opened the page. Otherwise delete this paragraph.]
${plugins.length ? `\n## Other features of this site\n\n${plugins.join("\n")}\n` : ""}
${
  site.members
    ? `## If you're a member

We keep your email address, so you can sign in and so we can tell you when your account changes. We also keep the public half of any passkey you add and the name you give it, and which devices you're signed in on. We never have a password of yours, or your fingerprint or face.

- Sign-ins end after ${site.sessionDays} days. One cookie keeps you signed in, and it's used for nothing else.
- A company sends our emails for us, so it handles your address too: [name of your mail provider].
- On your account page you can change your address, download everything we keep, or delete your account at any time. Backups made before then can hold it for about five weeks, or until we delete them.

`
    : ""
}${
  site.comments
    ? `## If you comment

We keep what you write, the name you type if you do, and which account it came from. Everyone can see the comment and the name. Only we can see whose account it is, and we never show your email address.

- You confirm your email address first. That keeps spam out, and lets you delete what you wrote.
- We email you when someone answers your comment. Each email has a link that stops them.
- You can change or delete a comment on your account page at any time. Deleting your account deletes all of them.
- If we remove a comment, we keep it ${removedCommentDays} days in case that was a mistake.

`
    : ""
}${
  site.subscribers
    ? `## If you get our emails

We keep your email address, so we can tell you when we publish something new. We ask you to confirm it first, and delete it after ${unconfirmedDays} days if you don't. We can't see whether you open an email.

- Every email has a link that stops them. Pressing it deletes your address. Backups made before then can hold it for about five weeks, or until we delete them.
- A company sends our emails for us, so it handles your address too: [name of your mail provider].

`
    : ""
}## If you ${site.members ? "help run this site" : "have an account"}

We keep the name you gave, the passkeys you add, which devices you're signed in on, and a record of what you change. We never have a password of yours, or your fingerprint or face.

- Sign-ins end after ${site.sessionDays} days. One cookie keeps you signed in.
- The record of activity is kept for ${site.activityDays} days.
- Your name stays until you ask us to erase it. Backups made before then can hold it for about five weeks, or until we delete them.

## Why we may keep it

${reasons.join("\n")}

## Your choices

You can ask for a copy of what we hold about you, ask us to correct it, or ask us to erase it, including things you wrote that are yours to remove. Write to the address above. If you're unhappy with our answer, you can complain to your local data protection authority.

## Changes

Last updated: [date]. If we change what we keep, we'll update this page.
`;
}
