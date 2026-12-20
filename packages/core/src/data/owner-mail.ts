import {
  type Mail,
  type MailTopic,
  mailEverySeconds,
  mailsAtOnce,
  maxWaitingMail,
  type OwnerMail,
  readMail,
} from "./mail.ts";
import type { BrokerHost } from "./members.ts";

/** What the owner is told by email. Messages that come close together go out as one. */
export class OwnerMailQueue {
  private readonly host: BrokerHost & { mail: Mail };

  constructor(host: BrokerHost & { mail: Mail }) {
    this.host = host;
  }

  /** Leave a message for the owner, if email is on and they want this kind. Safe inside a transaction. */
  tell(topic: MailTopic, message: { subject: string; text: string; path: string }): boolean {
    const settings = readMail(this.host.db);
    if (!settings?.topics.includes(topic)) return false;
    const { mailWaiting } = this.host.db;
    const waiting = mailWaiting.find({ nextAt: { $exists: true } });
    if (waiting.count() >= maxWaitingMail) return false;
    // With the others, or a while after the last one, so a busy hour is one email and not twenty.
    const now = this.host.now();
    const quietUntil = Date.parse(settings.sentAt ?? now) + mailEverySeconds * 1000;
    const nextAt =
      waiting.newest("nextAt").first()?.nextAt ??
      (settings.sentAt ? new Date(Math.max(quietUntil, Date.parse(now))).toISOString() : now);
    mailWaiting.wait(now, { topic, ...message, nextAt });
    return true;
  }

  /** What's waiting for the owner and due, oldest first. Say how it went with `sent`. */
  take(): OwnerMail[] {
    const taken: OwnerMail[] = [];
    while (this.host.mail.isOn() && taken.length < mailsAtOnce) {
      const mail = this.host.db.mailWaiting.take(this.host.now());
      if (!mail) break;
      taken.push(mail as OwnerMail);
    }
    return taken;
  }

  /** Note how sending to the owner went. `problem` is null when it was accepted. */
  sent(ids: readonly string[], problem: string | null): void {
    const now = this.host.now();
    this.host.tx(() => {
      for (const id of ids)
        if (problem) this.host.db.mailWaiting.failed(now, id, problem);
        else this.host.db.mailWaiting.done(now, id);
    });
    this.host.mail.sent(problem);
  }
}
