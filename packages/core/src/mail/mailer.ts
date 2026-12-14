import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createTransport } from "nodemailer";
import { z } from "zod";

// Outgoing email through an SMTP server the owner chooses (their email provider, or a personal
// account), so no paid or required service (invariant 14). The settings hold a password, so they
// live in their own file next to the site's secret, readable only by the site, never in the
// database or its backups.

export const mailSettingsSchema = z.object({
  host: z.string().trim().min(1).max(200),
  port: z.coerce.number().int().min(1).max(65535),
  /** "tls" connects encrypted (usually port 465); "starttls" upgrades a plain connection (587). */
  security: z.enum(["tls", "starttls"]),
  user: z.string().trim().max(200),
  password: z.string().max(500),
  /** The address messages come from, e.g. `My Site <hello@example.com>`. */
  from: z.string().trim().min(3).max(200),
});
export type MailSettings = z.infer<typeof mailSettingsSchema>;

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export type SendMail = (settings: MailSettings, message: MailMessage) => Promise<void>;

export function readMailSettings(file: string): MailSettings | null {
  if (!existsSync(file)) return null;
  const parsed = mailSettingsSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  return parsed.success ? parsed.data : null;
}

export function writeMailSettings(file: string, settings: MailSettings): void {
  writeFileSync(file, JSON.stringify(settings), { mode: 0o600 });
  chmodSync(file, 0o600);
}

export const smtpSend: SendMail = async (s, m) => {
  const transport = createTransport({
    host: s.host,
    port: s.port,
    secure: s.security === "tls",
    requireTLS: s.security === "starttls",
    ...(s.user ? { auth: { user: s.user, pass: s.password } } : {}),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  await transport.sendMail({ from: s.from, to: m.to, subject: m.subject, text: m.text });
};

/** A rough check that a string is one email address: no spaces, one @, a dot in the domain. */
export const isEmail = (s: string) =>
  /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(s) && s.length <= 254;
