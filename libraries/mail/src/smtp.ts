import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { Logger } from "@contentflurry/log";
import { isPublicAddress } from "@contentflurry/outbound";
import { isMailAddress, oneLine } from "./address.ts";
import { type Letter, letterBody } from "./letter.ts";

const limitMs = 20_000;

/** The mail server to send through, and who the messages are from. */
export interface MailAccount {
  host: string;
  port: number;
  username: string;
  password: string;
  fromName: string;
  fromAddress: string;
}

/** Sends one message. Returns why it didn't work, or null when the server accepted it. */
export type SendMail = (account: MailAccount, letter: Letter) => Promise<string | null>;

/**
 * Send through a mail server. The connection is always encrypted: port 465 from the start,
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
