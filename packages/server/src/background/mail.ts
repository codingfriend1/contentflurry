import {
  type Broker,
  ContentFlurryError,
  type Logger,
  type MemberMail,
  type OwnerMail,
  oneLine,
  type PluginMail,
  type SubscriberMail,
} from "@contentflurry/core";
import { type Letter, type SendMail, smtpSender } from "@contentflurry/mail";
import { stopMailLink } from "../members/stop-mail-pages.ts";
import { minutes, seconds, type Timers } from "./timers.ts";

/** The most emails to subscribers in one go, every ten seconds, so a provider doesn't see a flood. */
const subscribersAtOnce = 10;
/** After this many in a row fail, it's the mail account and not an address. Wait before trying more. */
const failuresInARow = 3;
const restMs = 10 * minutes;

export {
  escapeHtml,
  type Letter,
  letterBody,
  type SendMail,
  smtpSender,
} from "@contentflurry/mail";

export interface Mailer {
  /** Send one message now. Returns why it didn't work, or null. */
  send(letter: Letter): Promise<string | null>;
  /** Send what's waiting, if it's time. */
  flush(): Promise<void>;
}

/** One message to the owner from everything waiting, so a busy hour is one email and not twenty. */
export function ownerLetter(
  to: string,
  waiting: readonly OwnerMail[],
  site: { name: string; url: string },
): Letter {
  const footer = `You get this because email is on for ${site.name}. Choose what it tells you under Settings → Email: ${site.url}/admin/email`;
  const [only] = waiting;
  if (only && waiting.length === 1)
    return {
      to,
      subject: `${only.subject} (${site.name})`,
      paragraphs: [only.text, footer],
      link: { label: "Open it in your site", url: site.url + only.path },
    };
  return {
    to,
    subject: `${waiting.length} messages from ${site.name}`,
    paragraphs: [...waiting.map((m) => `${m.subject}\n${m.text}\n${site.url}${m.path}`), footer],
  };
}

/** An email from a plugin. Core adds who it's from and why they got it, so nobody wonders. */
export function pluginLetter(
  mail: PluginMail,
  site: { name: string; url: string; secret: string },
): Letter {
  return {
    to: mail.to,
    subject: mail.subject,
    paragraphs: [mail.text],
    after: [`From ${site.name || site.url}, ${site.url}\nWhy you got this: ${mail.why}`],
    ...(mail.person
      ? {
          stop: {
            label: "Stop these emails",
            url: stopMailLink(site.secret, site.url, mail.plugin, mail.person),
          },
        }
      : {}),
  };
}

export function startMail(options: {
  broker: Broker;
  secret: string;
  siteUrl: () => string;
  siteName: () => string;
  log: Logger;
  timers: Timers;
  sender?: SendMail;
  /** Writes a notice to a member. */
  memberLetter: (mail: MemberMail) => Letter;
  /** Writes to a subscriber. Null when the page it's about is gone. */
  subscriberLetter: (mail: SubscriberMail) => Promise<Letter | null>;
}): Mailer {
  const { broker, log, timers } = options;
  const post = options.sender ?? smtpSender({ log });

  const send = async (letter: Letter) => {
    const account = broker.mail.account(options.secret);
    if (!account) throw new ContentFlurryError("CF-MAIL002", {});
    const problem = "password" in account ? await post(account, letter) : account.problem;
    // A mistyped invite address isn't a fault with the site's email, and whoever sent it is told at once.
    if (
      !timers.closing.aborted &&
      (!problem || !("password" in account) || letter.to === account.notifyTo)
    )
      broker.mail.sent(problem);
    return problem;
  };
  // Notices to members go one at a time, each to one person.
  const tellMembers = async () => {
    if (!broker.mail.account(options.secret)) return;
    while (!timers.ending.aborted) {
      const mail = broker.members.takeMail();
      if (!mail) return;
      const problem = await send(options.memberLetter(mail));
      if (timers.closing.aborted) return;
      broker.members.recordMail(mail.id, problem);
      if (problem) log.warn("Couldn't email a member; it's tried again later", { why: problem });
    }
  };
  // Emails plugins send people who gave them their address, such as receipts, one at a time (D-209).
  const tellPeople = async () => {
    if (!broker.mail.account(options.secret)) return;
    while (!timers.ending.aborted) {
      const mail = broker.pluginMail.take();
      if (!mail) return;
      const problem = await send(
        pluginLetter(mail, {
          name: oneLine(options.siteName(), 80),
          url: options.siteUrl(),
          secret: options.secret,
        }),
      );
      if (timers.closing.aborted) return;
      broker.pluginMail.sent(mail.id, problem);
      if (problem)
        log.warn("Couldn't send a plugin's email; it's tried again later", {
          plugin: mail.plugin,
          why: problem,
        });
    }
  };
  let restUntil = 0;
  // New pages go to subscribers a few at a time. One address that doesn't work says nothing about the
  // site's email, so the owner hears of it only when several in a row fail.
  const tellSubscribers = async () => {
    const { subscribers } = broker;
    if (!subscribers.isOn() || Date.now() < restUntil) return;
    subscribers.startDue();
    let failed = 0;
    for (let n = 0; n < subscribersAtOnce && !timers.ending.aborted; n++) {
      const account = broker.mail.account(options.secret);
      if (!account) return;
      const mail = subscribers.takeMail();
      if (!mail) return;
      const letter = await options.subscriberLetter(mail);
      const problem = !letter
        ? null
        : "password" in account
          ? await post(account, letter)
          : account.problem;
      if (timers.closing.aborted) return;
      subscribers.recordMail(mail, problem);
      if (!problem) {
        failed = 0;
        continue;
      }
      log.warn("Couldn't email a subscriber; it's tried again later", { why: problem });
      failed++;
      if (failed < failuresInARow && "password" in account) continue;
      broker.mail.sent(problem);
      restUntil = Date.now() + restMs;
      return;
    }
  };
  const tellOwner = async () => {
    const waiting = broker.ownerMail.take();
    const account = waiting.length ? broker.mail.account(options.secret) : null;
    if (!account) return;
    const problem =
      "password" in account
        ? await post(
            account,
            ownerLetter(account.notifyTo, waiting, {
              name: oneLine(options.siteName(), 80),
              url: options.siteUrl(),
            }),
          )
        : account.problem;
    // The database may be closed by now. They're taken again after the restart.
    if (timers.closing.aborted) return;
    broker.ownerMail.sent(
      waiting.map((m) => m.id),
      problem,
    );
    if (problem) log.warn("Couldn't email the owner; it's tried again later", { why: problem });
  };
  const now = [
    timers.every(10 * seconds, "Emailing members", tellMembers),
    timers.every(10 * seconds, "Emailing subscribers", tellSubscribers),
    timers.every(10 * seconds, "Emailing the owner", tellOwner),
    timers.every(10 * seconds, "Emailing for plugins", tellPeople),
  ];
  return { send, flush: async () => void (await Promise.all(now.map((tell) => tell()))) };
}
