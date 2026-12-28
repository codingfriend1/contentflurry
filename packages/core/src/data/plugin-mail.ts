import { isMailAddress, oneLine } from "@contentflurry/mail";
import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import {
  type Mail,
  type PluginMail,
  pluginMailPerAddress,
  pluginMailPerHour,
  pluginMailWaiting,
} from "./mail.ts";
import type { BrokerHost } from "./members.ts";

interface PluginMailHost extends BrokerHost {
  mail: Mail;
  /** Whether someone still wants this plugin's emails to everyone. */
  hears(p: Principal, email: string): boolean;
}

/** What plugins email people. */
export class PluginMailQueue {
  private readonly host: PluginMailHost;

  constructor(host: PluginMailHost) {
    this.host = host;
  }

  /**
   * Email someone who gave a plugin their address, or that a service sent it, such as a receipt
   * (D-209). Whether it's on its way: not when email is off, or the plugin or the address has had its
   * share this hour.
   */
  create(p: Principal, to: string, subject: string, text: string, why: string): boolean {
    if (p.kind !== "plugin") throw new Error("Only a plugin sends these.");
    const email = to.trim().toLowerCase();
    if (!isMailAddress(email))
      throw new ContentFlurryError("CF-PLG020", { reason: "that isn't an email address" });
    if (!this.host.mail.isOn()) return false;
    const now = this.host.now();
    const hour = new Date(Date.parse(now) - 3_600_000).toISOString();
    const { pluginMail } = this.host.db;
    if (
      pluginMail.find({ plugin: p.id, person: { $exists: false }, at: { $gt: hour } }).count() >=
      pluginMailPerHour
    )
      return false;
    if (pluginMail.find({ email, at: { $gt: hour } }).count() >= pluginMailPerAddress) return false;
    pluginMail.wait(now, {
      plugin: p.id,
      email,
      subject: oneLine(subject, 200) || `A message from ${p.name}`,
      text: text.slice(0, 10_000),
      why: oneLine(why, 120),
    });
    return true;
  }

  /** The next email from a plugin that's due. Say how it went with `sent`. */
  take(): PluginMail | null {
    const mail = this.host.db.pluginMail.take(this.host.now());
    return (
      mail && {
        id: mail.id,
        plugin: mail.plugin,
        to: mail.email,
        subject: mail.subject,
        text: mail.text,
        why: mail.why,
        person: mail.person,
      }
    );
  }

  /** `problem` is null when it was sent. */
  sent(id: string, problem: string | null): void {
    const now = this.host.now();
    if (problem) this.host.db.pluginMail.failed(now, id, problem);
    else
      this.host.tx(() => {
        this.host.db.pluginMail.done(now, id);
        this.host.db.pluginMail.find({ id }).set({ subject: "", text: "" });
      });
  }
}

/**
 * The same email to each of these, without those who stopped them or had their share. They leave a
 * few at a time, after what's waiting already, so a long list can't use up the mail account's limit
 * or hold up a receipt. Says how many it's on its way to.
 */
export function mailEach(
  host: PluginMailHost,
  p: Principal,
  people: readonly { email: string; person: string | null }[],
  { subject, text, why }: { subject: string; text: string; why: string },
): number {
  if (!host.mail.isOn()) return 0;
  const now = host.now();
  const hourAgo = new Date(Date.parse(now) - 3_600_000).toISOString();
  const { pluginMail } = host.db;
  const mine = { plugin: p.id, person: { $exists: true } };
  const before = pluginMail
    .find({ ...mine, nextAt: { $exists: true } }, { ...mine, doneAt: { $gt: hourAgo } })
    .count();
  const going = people.filter(
    ({ email }) =>
      pluginMail.find({ email, at: { $gt: hourAgo } }).count() < pluginMailPerAddress &&
      host.hears(p, email),
  );
  if (before + going.length > pluginMailWaiting)
    throw new ContentFlurryError("CF-MEM009", {
      reason: `${before} of the plugin's emails wait already, and at most ${pluginMailWaiting} can. Try again tomorrow`,
    });
  host.tx(() => {
    for (const [i, { email, person }] of going.entries()) {
      const hours = Math.floor((before + i) / pluginMailPerHour);
      pluginMail.wait(now, {
        plugin: p.id,
        email,
        person,
        subject: oneLine(subject, 200),
        text: text.slice(0, 10_000),
        why: oneLine(why, 120),
        nextAt: new Date(Date.parse(now) + hours * 3_600_000).toISOString(),
      });
    }
  });
  return going.length;
}
