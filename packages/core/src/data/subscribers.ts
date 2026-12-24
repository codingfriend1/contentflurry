import { randomUUID } from "node:crypto";
import { increment } from "@contentflurry/query";
import type { Principal } from "../access/principal.ts";
import { part } from "../collections/settings.ts";
import { typeName } from "../content/type-names.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { Database } from "./database.ts";
import { oneLine } from "./mail.ts";
import type { BrokerHost } from "./members.ts";
import { nextRun } from "./plugin-jobs.ts";
import { addressOf } from "./subscriber-file.ts";
import type { RowOf } from "./tables.ts";

/**
 * Subscribers (D-183): people who get an email when something new is published, sent through the site's
 * own mail account. They have no account here and aren't members. All that's kept is an email address
 * and when it was added, and stopping deletes both.
 *
 * Nobody is on the list until they press a button in an email to that address, so nobody can sign up
 * someone else. What's published waits a little before it goes out, because an email can't be taken
 * back, or until the time of day the owner chose. What's ready at the same time goes out as one email.
 */

/** Someone who never confirms is forgotten after this long. */
export const unconfirmedDays = 3;
/** Time to notice a mistake, or to choose not to send it after all. */
export const mailingWaitMinutes = 10;
/** Seconds between tries for one person. */
export const subscriberRetries = [600, 3600, 6 * 3600, 86_400] as const;
/** A long list at a low limit takes days to get through. Then what's left is dropped. */
export const keepSubscriberMailDays = 30;
export const perDayLimits = { least: 10, most: 50_000, usual: 500 } as const;

/** Something with an older date isn't news, such as a post that's published again. */
const newsHours = 24;
/** One email to confirm for each address in this time, however often someone asks. */
const askAgainMinutes = 10;
/** Waiting longer than this for its turn means the site was off, and it's not news any more. */
const tooLateHours = 48;
const hour = 3_600_000;

export interface SubscriberSettings {
  /** What they get an email about, such as `posts`. */
  types: string[];
  /** The place in the theme where the form shows, or "" for nowhere. */
  place: string;
  /** The most emails to subscribers in any 24 hours. */
  perDay: number;
  heading: string;
  intro: string;
  /** When they go out: every day at a time such as `08:00`, or "" for a while after each page. */
  sendAt: string;
  /** Words at the start of every email. */
  opening: string;
  /** Words under every email, such as a postal address. */
  footer: string;
  /** The color of buttons, such as `#2f6f5e`. */
  color: string;
  /** Show the site's logo, and the picture of each page. */
  logo: boolean;
  pictures: boolean;
}

export interface Subscriber {
  id: string;
  email: string;
  addedAt: string;
}

/** How telling subscribers about one page is going. */
export interface Mailing {
  documentId: string;
  title: string;
  /** `off`: someone chose not to send it. `waiting`: it starts at `startsAt`. */
  status: "off" | "waiting" | "sending" | "sent";
  startsAt: string;
  /** How many it's for, and how many of those went out. */
  total: number;
  sent: number;
}

/** One email to send now. Say how it went with `recordMail`. */
export interface SubscriberMail {
  id: string;
  subscriberId: string;
  to: string;
  /** The pages it's about, or null when it asks them to confirm. */
  about: string[] | null;
}

/** What subscribers need from the broker, besides what it lends everyone. */
interface SubscriberHost extends BrokerHost {
  mailIsOn(): boolean;
  /** Refuses a plugin that may not do this with subscribers. */
  plugin(p: Principal, verb: "remove" | "email"): void;
  /** The site's time zone. */
  zone(): string;
  /** The types with pages of their own. */
  pageTypes(): string[];
  titleOf(documentId: string): string;
  pathOf(documentId: string): string | null;
  changed(tags: string[]): void;
}

const refused = (reason: string) => new ContentFlurryError("CF-SUB001", { reason });
const before = (now: string, ms: number) => new Date(Date.parse(now) - ms).toISOString();

/**
 * Something went live for the first time: subscribers hear about it in a while, if it's news. Called
 * in the transaction that publishes it. What an import brings never is.
 */
export function announce(
  db: Database,
  page: { id: string; type: string; audience: string },
  date: unknown,
  now: string,
  zone: string,
): void {
  const settings = part(db, "subscribers").get();
  const old = typeof date === "string" && date < before(now, newsHours * hour);
  if (
    old ||
    page.audience !== "everyone" ||
    !settings?.types.includes(page.type) ||
    db.imports.find({ localId: page.id }).any()
  )
    return;
  db.mailings.addOnce({
    documentId: page.id,
    status: "waiting",
    startsAt: startFrom(now, settings.sendAt, zone),
  });
}

/** There's always time to stop it, so what's published right before the time of day waits for the next. */
const startFrom = (now: string, at: string, zone: string) => {
  const soon = before(now, -mailingWaitMinutes * 60_000);
  return at ? nextRun({ every: "day", at }, soon, zone) : soon;
};

export class Subscribers {
  private readonly host: SubscriberHost;

  constructor(host: SubscriberHost) {
    this.host = host;
  }

  private get db() {
    return this.host.db;
  }

  // ---------- how it works here ----------

  settings(): SubscriberSettings | null {
    return part(this.db, "subscribers").get();
  }

  /** Whether people can sign up and get emails now. */
  isOn(): boolean {
    return part(this.db, "subscribers").get() !== null && this.host.mailIsOn();
  }

  saveSettings(p: Principal, input: SubscriberSettings): void {
    this.mayManage(p, "change how subscribers work");
    if (!this.host.mailIsOn())
      throw refused("set up email first, because that's how subscribers hear from you");
    const types = this.host.pageTypes().filter((t) => input.types.includes(t));
    if (!types.length) throw refused("choose at least one kind of page to send emails about");
    const { least, most } = perDayLimits;
    if (!Number.isInteger(input.perDay) || input.perDay < least || input.perDay > most)
      throw refused(
        `the most emails in a day has to be a number from ${least} to ${most.toLocaleString("en")}`,
      );
    const heading = oneLine(input.heading, 100);
    if (!heading) throw refused("the form needs a heading, so people know what they sign up for");
    if (input.sendAt && !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.sendAt))
      throw refused("the time of day needs hours and minutes, such as 08:00");
    if (!/^#[0-9a-f]{6}$/i.test(input.color))
      throw refused("choose a color for the buttons, such as #2f6f5e");
    const old = this.settings();
    this.host.change(() => {
      part(this.db, "subscribers").save({
        types,
        place: input.place,
        perDay: input.perDay,
        heading,
        intro: input.intro.trim().slice(0, 500),
        sendAt: input.sendAt,
        opening: input.opening.trim().slice(0, 500),
        footer: input.footer.trim().slice(0, 500),
        color: input.color,
        logo: input.logo,
        pictures: input.pictures,
      });
      // What waits already goes by the new time.
      if (old && old.sendAt !== input.sendAt)
        this.db.mailings.find({ status: "waiting" }).set({ startsAt: this.nextTime() });
      this.host.audit(
        p,
        "subscribers.settings",
        "subscribers",
        old ? "Changed how email subscribers work" : "Turned on email subscribers",
      );
    });
    this.host.changed(["subscribers"]);
  }

  /** The list stays, so it can be turned on again. Nothing goes out, and the links to stop still work. */
  turnOff(p: Principal): void {
    this.mayManage(p, "turn off subscribers");
    this.host.change(() => {
      part(this.db, "subscribers").remove();
      this.db.subscriberMail.every().remove();
      this.db.mailings.find({ status: "waiting" }).set({ status: "off" });
      this.db.mailings.find({ status: "sending" }).set({ status: "sent" });
      this.host.audit(p, "subscribers.off", "subscribers", "Turned off email subscribers");
    });
    this.host.changed(["subscribers"]);
  }

  // ---------- signing up and stopping ----------

  /**
   * Someone typed this address in the form. Whoever it belongs to gets an email to confirm it. The
   * answer is the same for an address that's on the list, so nobody can find out whose is.
   */
  ask(raw: string): void {
    if (!this.isOn()) throw refused("you can't sign up for emails here right now");
    const email = addressOf(raw);
    if (!email) throw refused("that doesn't look like an email address. Check it and try again");
    const now = this.host.now();
    this.host.tx(() => {
      const known = this.db.subscribers.find({ email }).first();
      if (known?.confirmedAt) return;
      if (known && known.askedAt > before(now, askAgainMinutes * 60_000)) return;
      const id = known?.id ?? randomUUID();
      if (known) this.db.subscribers.find({ id }).set({ askedAt: now });
      else this.db.subscribers.add({ id, email, addedAt: now, askedAt: now });
      this.db.subscriberMail.find({ subscriberId: id }).remove();
      this.db.subscriberMail.wait(now, { subscriberId: id });
    });
  }

  /** Whether this is someone who asked, and whether they confirmed. */
  standing(id: string): "asked" | "confirmed" | null {
    const row = this.db.subscribers.find({ id }).first();
    return row && (row.confirmedAt ? "confirmed" : "asked");
  }

  /** They pressed the button in the email. False if they waited too long. */
  confirm(id: string): boolean {
    if (!this.standing(id)) return false;
    this.db.subscribers
      .find({ id, confirmedAt: { $exists: false } })
      .set({ confirmedAt: this.host.now() });
    return true;
  }

  /** They don't want these emails any more. Nothing about them is kept. */
  stop(id: string): void {
    this.host.tx(() => this.forget(id));
  }

  private forget(id: string): void {
    this.db.subscriberMail.find({ subscriberId: id }).remove();
    this.db.subscribers.find({ id }).remove();
  }

  // ---------- the list ----------

  count(): number {
    return this.confirmed().count();
  }

  /** Who is on the list, newest first. */
  list(
    p: Principal,
    { search = "", limit = 50 }: { search?: string; limit?: number } = {},
  ): { subscribers: Subscriber[]; total: number; unconfirmed: number } {
    this.maySee(p);
    const words = search.trim().toLowerCase();
    const rows = this.confirmed().newest("confirmedAt").all();
    const found = words ? rows.filter((r) => r.email.includes(words)) : rows;
    return {
      subscribers: found.slice(0, limit).map(({ id, email, confirmedAt, addedAt }) => ({
        id,
        email,
        addedAt: confirmedAt ?? addedAt,
      })),
      total: found.length,
      unconfirmed: this.db.subscribers.find({ confirmedAt: { $exists: false } }).count(),
    };
  }

  /** Take someone off, such as when they wrote to ask for it. */
  remove(p: Principal, id: string): void {
    if (p.kind === "plugin") this.host.plugin(p, "remove");
    else this.mayManage(p, "remove a subscriber");
    this.host.change(() => {
      this.forget(id);
      this.host.audit(p, "subscribers.remove", "subscribers", "Removed an email subscriber");
    });
  }

  /** The whole list, to keep or take elsewhere. */
  exported(p: Principal): Subscriber[] {
    const { subscribers } = this.list(p, { limit: Number.POSITIVE_INFINITY });
    this.host.change(() =>
      this.host.audit(
        p,
        "subscribers.export",
        "subscribers",
        "Downloaded the list of email subscribers",
      ),
    );
    return subscribers;
  }

  /** What a list from elsewhere would change: who is new, and who is on the list but stopped there. */
  compared(
    p: Principal,
    { emails, stopped }: { emails: readonly string[]; stopped: readonly string[] },
  ): { fresh: string[]; gone: string[] } {
    this.maySee(p);
    const known = new Set(
      this.confirmed()
        .only("email")
        .all()
        .map((s) => s.email),
    );
    return {
      fresh: [...new Set(emails)].filter((email) => !known.has(email)),
      gone: [...new Set(stopped)].filter((email) => known.has(email)),
    };
  }

  /**
   * Bring over people who agreed to these emails somewhere else, and take off who stopped there.
   * They're on the list right away, and get no email about it. Nothing changes for the others, so the
   * same list can be brought over again.
   */
  bringOver(
    p: Principal,
    list: { emails: readonly string[]; stopped?: readonly string[] },
  ): { added: number; removed: number } {
    this.mayManage(p, "add subscribers");
    const valid = (emails: readonly string[]) => emails.flatMap((e) => addressOf(e) ?? []);
    const { fresh, gone } = this.compared(p, {
      emails: valid(list.emails),
      stopped: valid(list.stopped ?? []),
    });
    const now = this.host.now();
    const forget = (email: string) => {
      const id = this.db.subscribers.find({ email }).first()?.id;
      if (id) this.forget(id);
      return id;
    };
    this.host.change(() => {
      for (const email of gone) forget(email);
      for (const email of fresh)
        this.db.subscribers.add({
          // Whoever asked and hasn't confirmed is there already, maybe with that email on its way.
          id: forget(email) ?? randomUUID(),
          email,
          addedAt: now,
          askedAt: now,
          confirmedAt: now,
        });
      this.host.audit(
        p,
        "subscribers.import",
        "subscribers",
        `Brought over a list of email subscribers: ${fresh.length} added, ${gone.length} removed`,
      );
    });
    return { added: fresh.length, removed: gone.length };
  }

  // ---------- telling them about a page ----------

  mailings(p: Principal, limit = 10): Mailing[] {
    this.maySee(p);
    return this.db.mailings
      .find({ status: { $ne: "off" } })
      .newest("startsAt")
      .limit(limit)
      .all()
      .map((row) => this.shown(row));
  }

  /** Whether subscribers hear about this kind of page. */
  hearAbout(type: string): boolean {
    return this.isOn() && Boolean(this.settings()?.types.includes(type));
  }

  /** When subscribers hear about something that goes live now. */
  nextTime(): string {
    return startFrom(this.host.now(), this.settings()?.sendAt ?? "", this.host.zone());
  }

  mailing(documentId: string): Mailing | null {
    const row = this.db.mailings.find({ documentId }).first();
    return row && this.shown(row);
  }

  private shown({ documentId, status, startsAt, total, sent }: RowOf<"mailings">): Mailing {
    return { documentId, status, startsAt, total, sent, title: this.host.titleOf(documentId) };
  }

  /**
   * Choose whether subscribers hear about a page: before it's published, while it waits, or later for
   * one that never went out. Once it's being sent, this stops it for whoever hasn't got it yet.
   */
  choose(p: Principal, documentId: string, send: boolean): void {
    const page = this.db.documents.find({ id: documentId, deletedAt: { $exists: false } }).first();
    if (!page) throw new ContentFlurryError("CF-DOC001", { what: "document", id: documentId });
    if (p.kind === "plugin") this.host.plugin(p, "email");
    else
      this.host.allow(p, {
        can: "publish",
        table: page.type,
        to: "choose whether subscribers hear about this",
        record: page,
        person: true,
      });
    if (!this.hearAbout(page.type))
      throw refused(`subscribers don't get emails about a ${typeName(page.type).toLowerCase()}`);
    const now = this.host.now();
    const status = this.db.mailings.find({ documentId }).first()?.status;
    if (send && (status === "sending" || status === "sent"))
      throw refused("subscribers already got an email about this");
    // Asking again would only push it back.
    if (p.kind === "plugin" && status === "waiting") return;
    if (p.kind === "plugin" && status === "off")
      throw refused("someone chose not to email subscribers about this");
    if (p.kind === "plugin" && !page.publishedVersionId)
      throw refused("only a page that's live can go to subscribers");
    if (send && page.publishedVersionId && page.audience !== "everyone")
      throw refused("only a page that everyone can open can go to subscribers");
    this.host.change(() => {
      if (!send) {
        if (status === "sending") this.db.mailings.find({ documentId }).set({ status: "sent" });
        else if (status !== "sent")
          this.db.mailings.put({ documentId, status: "off", startsAt: now });
      } else if (page.publishedVersionId)
        this.db.mailings.put({ documentId, status: "waiting", startsAt: this.nextTime() });
      // Not live yet: publishing it starts the wait.
      else this.db.mailings.find({ documentId }).remove();
      this.host.audit(
        p,
        "subscribers.choose",
        documentId,
        send
          ? `Chose to email subscribers about this ${page.type}`
          : `Chose not to email subscribers about this ${page.type}`,
      );
    });
  }

  // ---------- sending ----------

  /** Start what has waited long enough: one email with all of it, for everyone who is on the list now. */
  startDue(): void {
    if (!this.isOn()) return;
    const now = this.host.now();
    const due = this.db.mailings.find({ status: "waiting", startsAt: { $lte: now } }).all();
    if (!due.length) return;
    this.host.tx(() => {
      const email = randomUUID();
      const ids = this.confirmed().only("id").all();
      let any = false;
      for (const { documentId, startsAt } of due) {
        const send = this.isOpen(documentId) && startsAt >= before(now, tooLateHours * hour);
        any ||= send;
        this.db.mailings
          .find({ documentId })
          .set(send ? { status: "sending", email, total: ids.length, sent: 0 } : { status: "off" });
      }
      if (any)
        for (const { id } of ids) this.db.subscriberMail.wait(now, { subscriberId: id, email });
    });
  }

  /** The next email, if the day's limit allows one. People who wait for a link to confirm go first. */
  takeMail(): SubscriberMail | null {
    const settings = this.settings();
    if (!settings || !this.isOn() || this.sentToday() >= settings.perDay) return null;
    const now = this.host.now();
    for (;;) {
      const mail =
        this.db.subscriberMail.take(now, { email: { $exists: false } }) ??
        this.db.subscriberMail.take(now);
      if (!mail) {
        this.finish();
        return null;
      }
      const { id, subscriberId, email } = mail;
      const to = this.db.subscribers.find({ id: subscriberId }).first()?.email;
      // Without what was stopped, taken down or closed meanwhile.
      const about =
        email &&
        this.db.mailings
          .find({ email, status: "sending" })
          .oldest("startsAt")
          .all()
          .flatMap((m) => (this.isOpen(m.documentId) ? [m.documentId] : []));
      if (to && (about === null || about.length))
        return { id, subscriberId, to, about: about || null };
      this.db.subscriberMail.done(now, id);
    }
  }

  /** Say how it went. `problem` is null when the mail server took it. */
  recordMail({ id, about }: SubscriberMail, problem: string | null): void {
    const now = this.host.now();
    this.host.tx(() => {
      if (problem) {
        this.db.subscriberMail.failed(now, id, problem);
        return;
      }
      this.db.subscriberMail.done(now, id);
      for (const documentId of about ?? [])
        this.db.mailings.find({ documentId }).set({ sent: increment(1) });
      const thisHour = now.slice(0, 13);
      if (!this.db.subscriberHours.find({ hour: thisHour }).set({ sent: increment(1) }))
        this.db.subscriberHours.add({ hour: thisHour, sent: 1 });
    });
  }

  /** A mailing is over once nobody waits for it. */
  private finish(): void {
    for (const { documentId, email } of this.db.mailings.find({ status: "sending" }).all())
      if (!email || !this.db.subscriberMail.find({ email, nextAt: { $exists: true } }).any())
        this.db.mailings.find({ documentId }).set({ status: "sent" });
  }

  /** How many went out in the last 24 hours. Providers count the same way. */
  sentToday(): number {
    const since = before(this.host.now(), 24 * hour).slice(0, 13);
    return this.db.subscriberHours
      .find({ hour: { $gte: since } })
      .all()
      .reduce((sum, { sent }) => sum + sent, 0);
  }

  /** Forget who never confirmed, and what's too old to matter. Says how many went. */
  prune(): number {
    const now = this.host.now();
    return this.host.tx(() => {
      const late = this.db.subscribers
        .find({
          confirmedAt: { $exists: false },
          askedAt: { $lt: before(now, unconfirmedDays * 24 * hour) },
        })
        .only("id")
        .all();
      for (const { id } of late) this.forget(id);
      this.db.subscriberHours.find({ hour: { $lt: before(now, 48 * hour).slice(0, 13) } }).remove();
      return late.length + this.db.subscriberMail.tidy(now);
    });
  }

  /** Whether everyone can open it. */
  private isOpen(id: string): boolean {
    return (
      this.host.pathOf(id) !== null &&
      this.db.documents.find({ id, audience: "everyone", deletedAt: { $exists: false } }).any()
    );
  }

  private confirmed() {
    return this.db.subscribers.find({ confirmedAt: { $exists: true } });
  }

  private maySee(p: Principal): void {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "see who gets emails from this site",
      person: true,
    });
  }

  private mayManage(p: Principal, to: string): void {
    this.host.allow(p, { can: "write", table: "settings", to, person: true });
  }
}
