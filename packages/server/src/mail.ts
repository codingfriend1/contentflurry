import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import {
  type Broker,
  ContentFlurryError,
  isMailAddress,
  isPublicAddress,
  type Logger,
  type MailAccount,
  type MemberMail,
  type OwnerMail,
  oneLine,
  type PluginMail,
  type SubscriberMail,
} from "@contentflurry/core";
import { stopMailLink } from "./stop-mail-pages.ts";
import { minutes, seconds, type Timers } from "./timers.ts";

const limitMs = 20_000;
/** The most emails to subscribers in one go, every ten seconds, so a provider doesn't see a flood. */
const subscribersAtOnce = 10;
/** After this many in a row fail, it's the mail account and not an address. Wait before trying more. */
const failuresInARow = 3;
const restMs = 10 * minutes;

/** A message in plain parts. The same words make the text and the HTML version. */
export interface Letter {
  to: string;
  /** Where an answer goes, if not to the address it's sent from. */
  replyTo?: string;
  subject: string;
  paragraphs: string[];
  /** A button, with its address also written out for mail apps that show plain text. */
  link?: { label: string; url: string };
  /** Smaller, after the button: why they get this. */
  after?: string[];
  /** Where they stop emails like this one, without signing in. Mail apps show a button for it too. */
  stop?: { label: string; url: string };
  /** A look of its own for mail apps that show HTML, with the same words. */
  html?: string;
}

/** Sends one message. Returns why it didn't work, or null when the server accepted it. */
export type SendMail = (account: MailAccount, letter: Letter) => Promise<string | null>;

export const escapeHtml = (text: string) =>
  text.replace(
    /[&"<>]/g,
    (ch) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[ch] ?? ch,
  );

/**
 * Both versions of a message. No images, tracking or outside styles, unless it has a look of its own
 * (see `news.ts`).
 */
export function letterBody(letter: Letter): { text: string; html: string } {
  const { paragraphs, link, after = [], stop } = letter;
  const written = (x: Letter["link"]) => (x ? [`${x.label}: ${x.url}`] : []);
  const text = [...paragraphs, ...written(link), ...after, ...written(stop)].join("\n\n");
  if (letter.html) return { text, html: letter.html };
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${escapeHtml(letter.subject)}</title></head><body style="font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;max-width:34rem;margin:0 auto;padding:24px">${paragraphs
    .map((p) => `<p>${escapeHtml(p).replaceAll("\n", "<br>")}</p>`)
    .join("")}${
    link
      ? `<p><a href="${escapeHtml(link.url)}" style="display:inline-block;padding:10px 18px;border-radius:6px;background:#2f6f5e;color:#ffffff;text-decoration:none">${escapeHtml(link.label)}</a></p><p style="font-size:14px">Or copy this address: ${escapeHtml(link.url)}</p>`
      : ""
  }${after.map((p) => `<p style="font-size:14px">${escapeHtml(p).replaceAll("\n", "<br>")}</p>`).join("")}${stop ? `<p style="font-size:14px"><a href="${escapeHtml(stop.url)}">${escapeHtml(stop.label)}</a></p>` : ""}</body></html>`;
  return { text, html };
}

/**
 * Send through the owner's mail server. The connection is always encrypted: port 465 from the start,
 * any other port by switching (STARTTLS) before the password is sent, or not at all. The server's
 * address is looked up and checked here, then used as it is, so a name can't lead to this computer or
 * its network.
 */
export function smtpSender(
  options: {
    log?: Logger;
    /** For tests: which addresses are allowed, and a certificate to trust. */
    allowed?: (ip: string) => boolean;
    ca?: string;
    timeoutMs?: number;
  } = {},
): SendMail {
  const allowed = options.allowed ?? isPublicAddress;
  const timeout = options.timeoutMs ?? limitMs;
  return async (account, letter) => {
    if (!isMailAddress(letter.to)) return "That isn't an email address";
    let ip: string;
    try {
      const found = isIP(account.host)
        ? [{ address: account.host, family: isIP(account.host) }]
        : await lookup(account.host, { all: true });
      if (!found.length || !found.every((a) => allowed(a.address)))
        return "The mail server's address leads to this computer or a private network";
      // IPv4 first: many small servers have no IPv6 route out.
      ip = found.sort((a, b) => a.family - b.family)[0]?.address ?? "";
    } catch {
      return "The mail server couldn't be found. Check its name";
    }
    // Loaded with the first email, since it takes 16 MB and many sites send none.
    const { default: nodemailer } = await import("nodemailer");
    const transport = nodemailer.createTransport({
      host: ip,
      port: account.port,
      secure: account.port === 465,
      requireTLS: account.port !== 465,
      tls: { servername: account.host, ...(options.ca ? { ca: options.ca } : {}) },
      auth: { user: account.username, pass: account.password },
      // Otherwise it introduces itself with this computer's own name.
      name: account.fromAddress.split("@")[1] ?? "localhost",
      connectionTimeout: timeout,
      greetingTimeout: timeout,
      socketTimeout: timeout,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    try {
      await transport.sendMail({
        from: { name: account.fromName, address: account.fromAddress },
        to: { name: "", address: letter.to },
        ...(letter.replyTo ? { replyTo: { name: "", address: letter.replyTo } } : {}),
        subject: oneLine(letter.subject, 250),
        ...letterBody(letter),
        xMailer: false,
        // Tells holiday replies and mailing lists not to answer (RFC 3834).
        headers: {
          "Auto-Submitted": "auto-generated",
          // One press in the mail app stops them (RFC 8058).
          ...(letter.stop?.url.startsWith("https:")
            ? {
                "List-Unsubscribe": `<${letter.stop.url}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              }
            : {}),
        },
      });
      return null;
    } catch (err) {
      const { problem, code, status } = describe(err as SmtpError);
      // The server's own words can repeat addresses, so only its codes are logged.
      options.log?.info("An email wasn't accepted", { host: account.host, code, status });
      return problem;
    } finally {
      transport.close();
    }
  };
}

type SmtpError = Error & { code?: string; responseCode?: number; command?: string };

function describe(err: SmtpError): { problem: string; code: string; status: number } {
  const code = err.code ?? "";
  const status = err.responseCode ?? 0;
  const said = () => {
    if (code === "EAUTH")
      return "The mail server didn't accept the user name and password. Many providers need an app password instead of your usual one";
    if (/CERT|SIGNATURE|ALTNAME/.test(code) || /certificate/i.test(err.message))
      return "The mail server's security certificate isn't valid";
    if (code === "ETLS" || /STARTTLS/i.test(err.message))
      return "The mail server doesn't offer an encrypted connection on this port. Try port 465";
    if (code === "ETIMEDOUT") return "The mail server didn't answer in time. Check the port";
    if (code === "EENVELOPE")
      return status >= 400 && status < 500
        ? "The mail server asked to try again later"
        : "The mail server refused one of the addresses. Many only send from the address you signed up with";
    if (status >= 500) return `The mail server refused the message (${status})`;
    if (status >= 400) return `The mail server asked to try again later (${status})`;
    return "The connection to the mail server failed. Check its name and port";
  };
  return { problem: said(), code, status };
}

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
