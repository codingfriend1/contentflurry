import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { forADay } from "../query/queue.ts";
import { openPassword, sealPassword } from "../security/sealed-password.ts";
import type { Database } from "./database.ts";
import type { BrokerHost } from "./members.ts";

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

/** A message waiting to go to the owner. `path` is the admin page to open. */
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

interface MailHost extends BrokerHost {
  /** Why it can't be turned off now, or null. */
  neededBy(): string | null;
}

/** The account the site sends email through. */
export class Mail {
  private readonly host: MailHost;

  constructor(host: MailHost) {
    this.host = host;
  }

  /** People who manage the site, and only once they've confirmed it's them. */
  checkMayChange(p: Principal): void {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "set up email",
      person: true,
      confirm: true,
    });
  }

  /** How email is set up, without the password, or null while it's off. */
  get(p: Principal): MailSettings | null {
    this.host.allow(p, {
      can: "see",
      table: "settings",
      to: "see how email is set up",
      person: true,
    });
    return readMail(this.host.db);
  }

  /**
   * Set up email, or change it. A saved password only ever goes to the server and user name it was
   * typed for: otherwise a manager could point the site at a server of their own and collect it.
   */
  save(p: Principal, siteSecret: string, input: NewMailSettings): void {
    this.checkMayChange(p);
    const before = this.host.db.mailSettings.get();
    const stop = (reason: string) => new ContentFlurryError("CF-MAIL001", { reason });
    const host = input.host.trim().toLowerCase();
    if (!/^(?=.{1,253}$)[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host) || !host.includes("."))
      throw stop("the mail server has to be a name like smtp.example.com");
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535)
      throw stop("the port has to be a number, usually 465 or 587");
    const fromAddress = input.fromAddress.trim();
    if (!isMailAddress(fromAddress)) throw stop("the address to send from isn't an email address");
    const notifyTo = (input.notifyTo ?? "").trim() || fromAddress;
    if (!isMailAddress(notifyTo))
      throw stop("the address for your own messages isn't one email address");
    const username = oneLine(input.username ?? "", 254) || fromAddress;
    const same =
      before && before.host === host && before.port === input.port && before.username === username;
    if (!input.password && !same)
      throw stop(
        before
          ? "type the password again, because the server or user name changed"
          : "it needs the password for your mail account",
      );
    if ((input.password?.length ?? 0) > 1000) throw stop("the password is too long");
    const topics = Object.keys(mailTopics).filter((t) => input.topics.includes(t));
    this.host.change(() => {
      this.host.db.mailSettings.save({
        host,
        port: input.port,
        username,
        password: input.password
          ? sealPassword(siteSecret, input.password)
          : (before?.password ?? ""),
        fromAddress,
        fromName: oneLine(input.fromName ?? "", 100),
        notifyTo,
        topics,
        signIn: input.signIn ?? false,
        sentAt: before?.sentAt ?? null,
      });
      if (!input.signIn) this.forgetAddresses();
      // What waited for the old settings to work is tried with the new ones.
      const now = this.host.now();
      for (const queue of [
        this.host.db.mailWaiting,
        this.host.db.memberMail,
        this.host.db.subscriberMail,
      ])
        queue.again(now, { at: { $lte: now } });
      // Addresses aren't logged: the log is kept longer than they are.
      this.host.audit(
        p,
        "mail.save",
        "mail",
        `${before ? "Changed how email is sent" : "Set up email"}, through ${host}`,
      );
    });
  }

  /** Turn email off: the account and everything waiting are deleted. */
  remove(p: Principal): void {
    this.host.allow(p, { can: "write", table: "settings", to: "turn email off", person: true });
    const reason = this.host.neededBy();
    if (reason) throw new ContentFlurryError("CF-MAIL001", { reason });
    this.host.change(() => {
      this.host.db.mailSettings.remove();
      this.forgetAddresses();
      this.host.db.mailWaiting.every().remove();
      this.host.audit(p, "mail.remove", "mail", "Turned email off");
    });
  }

  /** Whether it's set up. */
  isOn(): boolean {
    return this.host.db.mailSettings.get() !== null;
  }

  /** Have the owner hear about this too, if they get email at all. */
  hearAbout(topic: MailTopic): void {
    const topics = readMail(this.host.db)?.topics;
    if (topics && !topics.includes(topic))
      this.host.db.mailSettings.set({ topics: [...topics, topic] });
  }

  /** The account to send through, with its password. For the sender only, never for a page. */
  account(siteSecret: string): MailAccount | { problem: string } | null {
    const row = this.host.db.mailSettings.get();
    const settings = readMail(this.host.db);
    if (!row || !settings) return null;
    const password = openPassword(siteSecret, row.password);
    return password === null
      ? {
          problem:
            "The saved password can't be read, because the site's secret changed. Type it again",
        }
      : { ...settings, password };
  }

  /** Remember whether the last message went out, for Home and the Email page. */
  sent(problem: string | null): void {
    const now = this.host.now();
    this.host.db.mailSettings.set(problem ? { problem } : { problem, sentAt: now });
  }

  /** Nobody signs in by email any more, so there's no reason to keep their addresses. */
  private forgetAddresses(): void {
    this.host.db.principals.find({ email: { $exists: true } }).set({ email: null });
    this.host.db.signInCodes.every().remove();
  }
}

/** How email is set up, for code that has checked who asks. */
export function readMail(db: Database): MailSettings | null {
  const row = db.mailSettings.get();
  return row
    ? {
        host: row.host,
        port: row.port,
        username: row.username,
        fromAddress: row.fromAddress,
        fromName: row.fromName,
        notifyTo: row.notifyTo,
        topics: row.topics.filter((t): t is MailTopic => Object.hasOwn(mailTopics, t)),
        signIn: row.signIn,
        problem: row.problem,
        sentAt: row.sentAt,
      }
    : null;
}
