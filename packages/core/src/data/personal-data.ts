/** What the site keeps about people for one reason. */
interface PersonalData {
  /** Plain name for what is kept. */
  what: string;
  why: string;
  /** `activityDays` and `sessionDays` are filled in with the site's own values. */
  kept: string;
}

/**
 * Everything the site keeps about people, why, and for how long. The admin's Privacy page shows this
 * list. Every table, or one of its columns, says which of these it's for (see tables.ts), or that it
 * has nothing to do with a person.
 */
export const personalData = {
  accounts: {
    what: "Name, public name, the email address of someone who chose to sign in with one, roles and teams of each person who can sign in, and whether their access ends or is paused",
    why: "To show who did what, and decide what they can do. The name can be a nickname or an email address. Visitors see only the public name, if someone sets one.",
    kept: "Until you erase the person",
  },
  passkeys: {
    what: "Passkeys: a public key, a name such as “My phone”, and when it was last used",
    why: "To sign in without a password. Fingerprints and faces never leave the person's device.",
    kept: "Until the passkey or the person is removed",
  },
  signIns: {
    what: "Sign-ins: the kind of browser and device, and when it was last active",
    why: "To keep people signed in, and let them spot and end a sign-in that isn't theirs.",
    kept: "{sessionDays} days, or until they sign out",
  },
  signInCodes: {
    what: "Codes and links emailed to people who sign in by email: the address they're for. They're stored scrambled",
    why: "So each works once, for the right person.",
    kept: "{codeMinutes} minutes, then deleted within an hour",
  },
  apiKeys: {
    what: "Keys for outside tools, and AI apps someone let work for them: whose each one is, its name, and when it was last used",
    why: "So a tool can never do more than the person who connected it, and a forgotten key is easy to spot.",
    kept: "Until the key is ended or the person is removed, and at most {endedKeyDays} days after its last day",
  },
  savedViews: {
    what: "Saved views: a search and filters someone kept for a list, and the name they gave it",
    why: "So they can open the same list again with one click.",
    kept: "Until they remove it. When a person is removed, their own go too, and ones they shared stay without saying whose they were",
  },
  webhooks: {
    what: "Webhooks: who set each one up, its name and its address",
    why: "So it stops when they can no longer manage the site. What it sends never says who did something.",
    kept: "Until the webhook is removed",
  },
  mailSettings: {
    what: "Email: the account your site sends from, and the address that gets messages for you",
    why: "To send invites and tell you when something needs you. The password is locked with your site's secret. Addresses you send invites to aren't kept.",
    kept: "Until you turn email off",
  },
  mailWaiting: {
    what: "Messages waiting to be emailed to you, such as a plugin telling you who signed up",
    why: "So they arrive even if your mail provider is down for a while.",
    kept: "Until they're sent, and at most {mailDays} days",
  },
  pluginMessages: {
    what: "What plugins tell each other, such as who placed an order, and why one couldn't finish something",
    why: "So one plugin can do something about it, such as send a receipt, even if its first try fails.",
    kept: "Until it's done, usually within seconds. If the plugin gives up, until you dismiss it, and at most {jobDays} days",
  },
  offsite: {
    what: "The storage account for backups kept off the server, and the file names of images already there",
    why: "So the site can send its backups. The account's secret is locked, and never shown again. Backups are locked before they leave, and only the owner's recovery key opens them.",
    kept: "Until backups off the server are turned off. Backups in the storage are kept like the site's own: 7 days, then one a week for 4 weeks",
  },
  cdnToken: {
    what: "The Cloudflare token your site uses to tell Cloudflare what changed",
    why: "So visitors see a change right away. The token is locked, and never shown again.",
    kept: "Until you turn Cloudflare off",
  },
  members: {
    what: "Members: their email address, when they joined, and whether they're banned. Nothing else about them is asked for",
    why: "To let them sign in to see what's only for members, and tell them when their account changes or someone answers their comment, unless they turned that off.",
    kept: "Until they or you delete the account, and at most {unjoinedDays} days for someone you added who never signs in",
  },
  users: {
    what: "People a plugin keeps by their address, such as a shop's customers: the address, and since when",
    why: "So the plugin can find them again, such as to send news about what they bought.",
    kept: "Until you or the plugin remove them, they're erased, or the plugin had nothing to do with them for as long as it says on the Plugins page",
  },
  mailStops: {
    what: "Who pressed “Stop these emails” in an email from a plugin: their address",
    why: "So the plugin's emails to everyone leave them out from then on.",
    kept: "Until they ask for those emails again, or they're erased",
  },
  memberSignIns: {
    what: "Members' passkeys and sign-ins: a public key and its name, and the kind of browser and device",
    why: "To sign in without a password, and let them spot a sign-in that isn't theirs.",
    kept: "Passkeys until they're removed, sign-ins for {sessionDays} days",
  },
  memberMail: {
    what: "Sign-in codes, links and emails on their way to members: the address they're for. Codes and links are stored scrambled",
    why: "So each works once, for the right person, and a notice arrives even if your mail provider is down for a while.",
    kept: "Codes and links for {codeMinutes} minutes, then deleted within an hour. Emails until they're sent, and at most {mailDays} days",
  },
  pluginMail: {
    what: "Emails a plugin sends someone who gave it their address, such as a receipt: the address, and what it says",
    why: "So it arrives even if your mail provider is down for a while.",
    kept: "What it says until it's sent. The address {mailDays} days, so nobody gets too many",
  },
  invites: {
    what: "Invites and sign-in links: who they're for",
    why: "So a link works once, for the right person.",
    kept: "7 days, then deleted within a day",
  },
  activity: {
    what: "Activity: who changed what, sign-ins, failed sign-ins and refused requests, with a shortened address",
    why: "To find out what happened when something goes wrong. The last part of each address is dropped.",
    kept: "{activityDays} days",
  },
  authorship: {
    what: "Authorship: who wrote, edited, uploaded or scheduled something",
    why: "So authors can manage their own work, and changes can be traced.",
    kept: "As long as the item, under a placeholder name once the person is erased",
  },
  shares: {
    what: "Sharing: which items are shared with someone, and who shared them",
    why: "So people can work on an item together without opening up everyone's.",
    kept: "Until it's no longer shared, or the item or person is removed",
  },
  writing: {
    what: "Anything personal that people write into pages or image descriptions",
    why: "It's your site's content. Location details are removed from photos when they're uploaded.",
    kept: "Until you delete it, and then up to 30 days in the trash. Earlier versions of a page are kept up to the site's limit",
  },
  comments: {
    what: "Comments: what someone wrote, the name they typed if they did, when, and which member it was. One from an old site can have the email address it came with instead",
    why: "To show them under the page, and to let people change or delete their own. The address is how someone finds theirs from before. Nobody but you and those who look after members can see whose account one is from.",
    kept: "An address until that person signs in with it, or you forget it. A comment until they delete it or their account, or the page is deleted for good. One you remove is kept {removedCommentDays} more days, in case it was a mistake",
  },
  subscribers: {
    what: "Subscribers: the email address of someone who asked to hear about new pages, when they did, and which emails are on their way to them. Nothing says whether they opened one",
    why: "To send them those emails. Nobody is on the list until they press a button in an email to that address.",
    kept: "Until they stop the emails, which every one has a link for. At most {unconfirmedDays} days for someone who never confirms",
  },
  eventMarks: {
    what: "What visitors press, such as a heart: which page and which answer, never when. Beside it is a scrambled number, which doesn't say who it was or that two came from the same person. For what only members can press, it's which member. For what counts once a day, once the owner turns that on, the number is made from their internet address and browser",
    why: "To count each person once, and let them take it back. The number is made from one their own browser keeps.",
    kept: "Until they take it back, the page is deleted for good, or the member deletes their account. What counts once a day is deleted the next day. A browser keeps its number for a year",
  },
  keptAbout: {
    what: "Items about one person that a plugin or your site keeps, such as orders: what's in them, with that person's email address",
    why: "To do what they asked for, such as send what they bought. Each kind says why when you approve it.",
    kept: "Their details are taken out as many days after it last changed as its kind says, or when they're erased, and the rest stays. Details the law needs on the record stay as long as the law there says, which you set below. It's in that person's data when they download it",
  },
  remembered: {
    what: "What a feature keeps for a visitor who hasn't signed in, such as their cart, beside a scrambled number. Nothing says who they are",
    why: "So it's still there when they come back. The number is made from one their own browser keeps.",
    kept: "As many days after they last changed it as the plugin that keeps it says, at most 90. Never in backups",
  },
  views: {
    what: "How often pages are read, if you turn that on: which page and day, for how long, how far down, from which website or app, and whether on a phone, a tablet or a computer. Nothing says who it was, and nothing is stored on their device",
    why: "To see what people read and how they find it. Browsers that ask not to be followed aren't counted.",
    kept: "{viewDays} days",
  },
  erasures: {
    what: "A record that someone was erased, without their name",
    why: "So restoring an older backup erases them again.",
    kept: "For as long as the site exists",
  },
  // In a file beside the database: see log/error-log.ts.
  errors: {
    what: "Recent errors: what failed and on which page, never who was signed in or their address",
    why: "So the owner can find and fix a problem. An error's own message can quote a little of what was being saved. Only the owner sees them.",
    kept: "30 days after the error last happened, or until the owner clears them",
  },
} satisfies Record<string, PersonalData>;

export type Purpose = keyof typeof personalData | "nothing";

export const isPurpose = (name: string): name is Purpose =>
  name === "nothing" || Object.hasOwn(personalData, name);
