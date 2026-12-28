import { oneLine } from "@contentflurry/mail";
import { isTimeZone } from "@contentflurry/time-zones";
import type { Principal } from "../../access/principal.ts";
import { typeName } from "../../content/type-names.ts";
import { Mail } from "../mail.ts";
import { OwnerMailQueue } from "../owner-mail.ts";
import { PluginJobs } from "../plugin-jobs.ts";
import { mailEach, PluginMailQueue } from "../plugin-mail.ts";
import { type WebhookEvent, Webhooks } from "../webhooks.ts";
import { Access } from "./access.ts";
import type { Data, DocRow, Origin } from "./types.ts";

/** Telling people and other tools: email to the owner, webhooks, and plugins that listen for events. */
export abstract class Notices extends Access {
  /** The account the site sends email through. */
  readonly mail = new Mail({ ...this.context(), neededBy: () => this.mailNeededBy() });

  /** What the owner is told by email. */
  readonly ownerMail = new OwnerMailQueue({ ...this.context(), mail: this.mail });

  /** What plugins email people. */
  readonly pluginMail = new PluginMailQueue(this.pluginMailHost());

  /** The tools that are told when something happens here. */
  readonly webhooks = new Webhooks({
    ...this.context(),
    ownerMail: this.ownerMail,
    makerManages: (person) => this.makerManages(person),
  });

  /** What plugins have to do, and what they gave up on. */
  readonly pluginJobs = new PluginJobs({
    ...this.context(),
    ownerMail: this.ownerMail,
    zone: () => this.zone(),
  });

  /** Why email can't be turned off now, or null. */
  protected abstract mailNeededBy(): string | null;

  private pluginMailHost() {
    return {
      ...this.context(),
      mail: this.mail,
      hears: (p: Principal, email: string) => this.hears(p, email),
    };
  }

  /** Email from a plugin, once it's been checked that the plugin may. */
  protected mailEach(
    p: Principal,
    people: readonly { email: string; person: string | null }[],
    message: { subject: string; text: string; why: string },
  ): number {
    return mailEach(this.pluginMailHost(), p, people, message);
  }

  /** A message from a plugin to the owner. It goes nowhere while email is off. */
  protected mailFromPlugin(p: Principal, subject: string, text: string): boolean {
    return this.ownerMail.tell("plugin", {
      subject: `${oneLine(p.name, 60)}: ${oneLine(subject, 200) || "a message for you"}`,
      text: text.slice(0, 10_000),
      path: "/admin/plugins",
    });
  }

  /** Whether someone still wants this plugin's emails to everyone. */
  protected abstract hears(p: Principal, email: string): boolean;

  protected tellOfReview(id: string, type: string, data: Data): void {
    const title = oneLine(String(data[this.types[type]?.titleField ?? "title"] ?? ""), 120);
    this.ownerMail.tell("review", {
      subject: `A draft is waiting for you${title ? `: ${title}` : ""}`,
      text: `${title ? `“${title}”` : "A draft"} (${typeName(type).toLowerCase()}) is ready for you to look over. Nothing goes live until you publish it.`,
      path: `/admin/edit/${id}`,
    });
  }

  /** Forget what waited, or was kept to look at, for long enough. Returns how much went. */
  tidyQueues(): number {
    const { mailWaiting, memberMail, pluginJobs, webhookDeliveries } = this.db;
    return [mailWaiting, memberMail, pluginJobs, webhookDeliveries].reduce(
      (count, queue) => count + queue.tidy(this.now()),
      0,
    );
  }

  /** Tell plugins and webhooks. Inside the transaction that makes the change. */
  protected notify(
    event: WebhookEvent,
    data: Record<string, unknown>,
    type: string | null = null,
  ): void {
    this.pluginJobs.tell(event, type, data);
    this.webhooks.tell(event, data);
  }

  /** What's private, such as subscribers, is never mentioned. */
  protected notifyContent(
    event: WebhookEvent,
    row: DocRow,
    path: string | null,
    more: Record<string, unknown> = {},
  ): void {
    // To outside tools a page that not everyone can open isn't on the site at all.
    if (this.collectedTypes.has(row.type) || row.audience !== "everyone") return;
    this.notify(
      event,
      { id: row.id, type: row.type, locale: row.locale, ...(path ? { path } : {}), ...more },
      row.type,
    );
  }

  protected livePath(id: string): string | null {
    return this.db.routes.find({ documentId: id }).first()?.path ?? null;
  }

  /** The time zone the owner chose, or the server's. */
  protected zone(): string {
    const branding = this.db.documents
      .find({
        type: "branding",
        deletedAt: { $exists: false },
        publishedVersionId: { $exists: true },
      })
      .first();
    const zone =
      branding?.publishedVersionId && this.versionData(branding.publishedVersionId).timezone;
    return isTimeZone(zone) ? zone : (Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC");
  }

  /** Whether what they write waits for someone else, as `Review` lists it. */
  protected leavesForReview(p: Principal, type: string, doc: Origin): boolean {
    return (
      p.kind === "agent" ||
      p.kind === "plugin" ||
      (p.kind === "user" && !this.decisions.holds(p, "publish", type, doc))
    );
  }

  protected wroteForReview(versionId: string, row: DocRow): boolean {
    const by = this.db.versions.find({ id: versionId }).only("createdBy").first()?.createdBy;
    if (!by || by.startsWith("agent:") || by.startsWith("plugin:")) return true;
    return this.leavesForReview(this.knownPerson(by), row.type, row);
  }
}
