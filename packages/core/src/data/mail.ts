import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { forADay } from "../query/queue.ts";

/**
 * Email (D-085). The site sends through a mail account the owner already has. It's off until they set
 * it up. Invites and sign-in links go out while the person waits, and neither the address nor the link
 * is kept. Messages to the owner wait in a short queue, so a restart or a mail outage doesn't lose them.
 */
export const mailTopics = {
  review: {
    label: "A draft is waiting for you",
    help: "From Claude, a tool, a plugin or someone who can't publish.",
  },
  comment: {
    label: "A comment is waiting",
    help: "Someone wrote one that shows once you approve it. One email, until you've been through them.",
  },
  plugin: {
    label: "A plugin has a message for you",
    help: "Such as a message from the contact form. Only from plugins you let email you.",
  },
  access: {
    label: "Someone gets access",
    help: "They join, someone makes them a new sign-in link, or a member lost their passkey and asks for help.",
  },
  problem: { label: "Something stops working", help: "The daily backup, a webhook, or a plugin." },
} as const;

export type MailTopic = keyof typeof mailTopics;

export interface MailSettings {
  host: string;
  port: number;
  username: string;
  /** Who it's from. */
  fromAddress: string;
  fromName: string;
  /** Where messages for the owner go. */
  notifyTo: string;
  topics: MailTopic[];
  signIn: boolean;
  /** Why the last message didn't go out, or null when it did. */
  problem: string | null;
  sentAt: string | null;
}

export interface NewMailSettings {
  host: string;
  port: number;
  username?: string;
  /** Empty keeps the saved one, if the server and user name haven't changed. */
  password?: string;
  fromAddress: string;
  fromName?: string;
  notifyTo?: string;
  topics: readonly string[];
  /** Let people who run the site sign in by email. */
  signIn?: boolean;
}

/** A message waiting to go to the owner. `path` is the admin page to open. */
/** An email a plugin sends someone who gave it their address, such as a receipt (D-209). */
export interface PluginMail {
  id: string;
  plugin: string;
  to: string;
  subject: string;
  text: string;
  /** Why they get it, in the plugin's words that the owner approved. */
  why: string;
  /** Who it's for, for the link that stops these. Null for one to someone who gave their address. */
  person: string | null;
}
/** How many people one email to everyone of a kind may go to. They leave 100 an hour. */
export const pluginMailAtOnce = 1000;
/** And how many may wait for a plugin, which is a day of them. */
export const pluginMailWaiting = 2400;
/** How many a plugin may send in an hour, and one address may get from all of them. */
export const pluginMailPerHour = 100;
export const pluginMailPerAddress = 5;

export interface OwnerMail {
  id: string;
  topic: MailTopic;
  subject: string;
  text: string;
  path: string;
  at: string;
}

/** What's needed to send: never shown in the admin. */
export interface MailAccount extends MailSettings {
  password: string;
}

/** Messages that wait longer than this are dropped. */
export const keepMailDays = 3;
/** Seconds between tries, until then. */
export const mailRetries = [...forADay, 86_400, 86_400];
/** The most that can wait at once, so a flooded form can't fill the database. */
export const maxWaitingMail = 200;
/** After one goes out, others wait this long and then go together. */
export const mailEverySeconds = 5 * 60;
export const mailsAtOnce = 20;

/** One address, one account: capital letters don't make a different mailbox. */
export const cleanAddress = (text: string): string => text.trim().toLowerCase();

/** One plain address: no names, lists or line breaks, so it can't become more than one recipient. */
export const isMailAddress = (text: string): boolean =>
  text.length <= 254 &&
  /^[^\s@,;:<>()[\]\\"]+@[^\s@,;:<>()[\]\\"]+\.[^\s@,;:<>()[\]\\".]+$/.test(text);

/** A single line, for subjects and names. */
export const oneLine = (text: string, max: number): string =>
  text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what's removed
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
    .trim()
    .slice(0, max);

/** What a saved password is for. Each has a key of its own, so one can't be put in another's place. */
type Purpose = "mail-password" | "offsite-key" | "plugin-key" | "plugin-signing" | "cdn-token";

const keyFor = (siteSecret: string, purpose: Purpose) =>
  Buffer.from(hkdfSync("sha256", siteSecret, "", `contentflurry:${purpose}`, 32));

/** Lock a password with a key from the site's own secret, which isn't in the database or a backup. */
export function sealPassword(
  siteSecret: string,
  password: string,
  purpose: Purpose = "mail-password",
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(siteSecret, purpose), iv);
  const body = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

/** The password, or null if it was locked with another secret or changed. */
export function openPassword(
  siteSecret: string,
  sealed: string,
  purpose: Purpose = "mail-password",
): string | null {
  try {
    const all = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      keyFor(siteSecret, purpose),
      all.subarray(0, 12),
      { authTagLength: 16 },
    );
    decipher.setAuthTag(all.subarray(12, 28));
    return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
