import type { Principal } from "../../access/principal.ts";
import { isTimeZone } from "../../content/time-zones.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import {
  isMailAddress,
  type MailAccount,
  type MailSettings,
  type MailTopic,
  mailEverySeconds,
  mailsAtOnce,
  mailTopics,
  maxWaitingMail,
  type NewMailSettings,
  type OwnerMail,
  oneLine,
  openPassword,
  type PluginMail,
  pluginMailPerAddress,
  pluginMailPerHour,
  pluginMailWaiting,
  sealPassword,
} from "../mail.ts";
import {
  jobRetries,
  maxChain,
  nextRun,
  notesAtOnce,
  type PluginJob,
  type PluginProblem,
  type PluginSchedule,
  pluginEvents,
} from "../plugin-jobs.ts";
import {
  type Delivery,
  type DeliveryEvent,
  maxWebhooks,
  type NewWebhook,
  type OutgoingMessage,
  type SendResult,
  type Webhook,
  type WebhookEvent,
  webhookEvents,
  webhookUrlProblem,
} from "../webhooks.ts";
import { Access } from "./access.ts";
import { uuidv7 } from "./helpers.ts";
import type { Data, DocRow, Origin } from "./types.ts";

/** Stops a webhook whose tool doesn't answer. */
const webhookJob: Principal = {
  id: "system:webhooks",
  kind: "system",
  name: "Webhooks",
  permissions: [],
};

/** Telling people and other tools: email to the owner, webhooks, and plugins that listen for events. */
export abstract class Notices extends Access {
  private mailRow() {
    return this.db.mailSettings.get();
  }

  /** People who manage the site, and only once they've confirmed it's them. */
  mayChangeMail(p: Principal): void {
    this.allow(p, {
      can: "write",
      table: "settings",
      to: "set up email",
      person: true,
      confirm: true,
    });
  }

  /** How email is set up, without the password, or null while it's off. */
  mailSettings(p: Principal): MailSettings | null {
    this.allow(p, { can: "see", table: "settings", to: "see how email is set up", person: true });
    return this.readMail();
  }

  protected readMail(): MailSettings | null {
    const row = this.mailRow();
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

  /**
   * Set up email, or change it. A saved password only ever goes to the server and user name it was
   * typed for: otherwise a manager could point the site at a server of their own and collect it.
   */
  saveMail(p: Principal, siteSecret: string, input: NewMailSettings): void {
    this.mayChangeMail(p);
    const before = this.mailRow();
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
    this.change(() => {
      this.db.mailSettings.save({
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
      const now = this.now();
      for (const queue of [this.db.mailWaiting, this.db.memberMail, this.db.subscriberMail])
        queue.again(now, { at: { $lte: now } });
      // Addresses aren't logged: the log is kept longer than they are.
      this.audit(
        p,
        "mail.save",
        "mail",
        `${before ? "Changed how email is sent" : "Set up email"}, through ${host}`,
      );
    });
  }

  /** Nobody signs in by email any more, so there's no reason to keep their addresses. */
  protected forgetAddresses(): void {
    this.db.principals.find({ email: { $exists: true } }).set({ email: null });
    this.db.signInCodes.every().remove();
  }

  /** The account to send through, with its password. For the sender only, never for a page. */
  mailAccount(siteSecret: string): MailAccount | { problem: string } | null {
    const row = this.mailRow();
    const settings = this.readMail();
    if (!row || !settings) return null;
    const password = openPassword(siteSecret, row.password);
    return password === null
      ? {
          problem:
            "The saved password can't be read, because the site's secret changed. Type it again",
        }
      : { ...settings, password };
  }

  /** A message from a plugin to the owner. It goes nowhere while email is off. */
  protected mailFromPlugin(p: Principal, subject: string, text: string): boolean {
    return this.tellOwner("plugin", {
      subject: `${oneLine(p.name, 60)}: ${oneLine(subject, 200) || "a message for you"}`,
      text: text.slice(0, 10_000),
      path: "/admin/plugins",
    });
  }

  /**
   * Email someone who gave a plugin their address, or that a service sent it, such as a receipt
   * (D-209). Whether it's on its way: not when email is off, or the plugin or the address has had its
   * share this hour.
   */
  mailFromPluginTo(p: Principal, to: string, subject: string, text: string, why: string): boolean {
    if (p.kind !== "plugin") throw new Error("Only a plugin sends these.");
    const email = to.trim().toLowerCase();
    if (!isMailAddress(email))
      throw new ContentFlurryError("CF-PLG020", { reason: "that isn't an email address" });
    if (!this.readMail()) return false;
    const now = this.now();
    const hour = new Date(Date.parse(now) - 3_600_000).toISOString();
    const { pluginMail } = this.db;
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

  /**
   * The same email to each of these, without those who stopped them or had their share. They leave a
   * few at a time, after what's waiting already, so a long list can't use up the mail account's limit
   * or hold up a receipt. Says how many it's on its way to.
   */
  protected mailEach(
    p: Principal,
    people: readonly { email: string; person: string | null }[],
    { subject, text, why }: { subject: string; text: string; why: string },
  ): number {
    if (!this.readMail()) return 0;
    const now = this.now();
    const hourAgo = new Date(Date.parse(now) - 3_600_000).toISOString();
    const { pluginMail } = this.db;
    const mine = { plugin: p.id, person: { $exists: true } };
    const before = pluginMail
      .find({ ...mine, nextAt: { $exists: true } }, { ...mine, doneAt: { $gt: hourAgo } })
      .count();
    const going = people.filter(
      ({ email }) =>
        pluginMail.find({ email, at: { $gt: hourAgo } }).count() < pluginMailPerAddress &&
        this.hears(p, email),
    );
    if (before + going.length > pluginMailWaiting)
      throw new ContentFlurryError("CF-MEM009", {
        reason: `${before} of the plugin's emails wait already, and at most ${pluginMailWaiting} can. Try again tomorrow`,
      });
    this.tx(() => {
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

  /** Whether someone still wants this plugin's emails to everyone. */
  protected abstract hears(p: Principal, email: string): boolean;

  /** The next email from a plugin that's due. Say how it went with `recordPluginMail`. */
  takePluginMail(): PluginMail | null {
    const mail = this.db.pluginMail.take(this.now());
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
  recordPluginMail(id: string, problem: string | null): void {
    const now = this.now();
    if (problem) this.db.pluginMail.failed(now, id, problem);
    else
      this.tx(() => {
        this.db.pluginMail.done(now, id);
        this.db.pluginMail.find({ id }).set({ subject: "", text: "" });
      });
  }

  /** Leave a message for the owner, if email is on and they want this kind. Safe inside a transaction. */
  protected tellOwner(
    topic: MailTopic,
    message: { subject: string; text: string; path: string },
  ): boolean {
    const settings = this.readMail();
    if (!settings?.topics.includes(topic)) return false;
    const { mailWaiting } = this.db;
    const waiting = mailWaiting.find({ nextAt: { $exists: true } });
    if (waiting.count() >= maxWaitingMail) return false;
    // With the others, or a while after the last one, so a busy hour is one email and not twenty.
    const now = this.now();
    const quietUntil = Date.parse(settings.sentAt ?? now) + mailEverySeconds * 1000;
    const nextAt =
      waiting.newest("nextAt").first()?.nextAt ??
      (settings.sentAt ? new Date(Math.max(quietUntil, Date.parse(now))).toISOString() : now);
    mailWaiting.wait(now, { topic, ...message, nextAt });
    return true;
  }

  protected tellOfReview(id: string, type: string, data: Data): void {
    const title = oneLine(String(data[this.types[type]?.title ?? "title"] ?? ""), 120);
    this.tellOwner("review", {
      subject: `A draft is waiting for you${title ? `: ${title}` : ""}`,
      text: `${title ? `“${title}”` : "A draft"} (${type.replaceAll("_", " ")}) is ready for you to look over. Nothing goes live until you publish it.`,
      path: `/admin/edit/${id}`,
    });
  }

  /** What's waiting for the owner and due, oldest first. Say how it went with `recordOwnerMail`. */
  takeOwnerMail(): OwnerMail[] {
    const taken: OwnerMail[] = [];
    while (this.mailRow() && taken.length < mailsAtOnce) {
      const mail = this.db.mailWaiting.take(this.now());
      if (!mail) break;
      taken.push(mail as OwnerMail);
    }
    return taken;
  }

  /** Note how sending to the owner went. `problem` is null when it was accepted. */
  recordOwnerMail(ids: readonly string[], problem: string | null): void {
    const now = this.now();
    this.tx(() => {
      for (const id of ids)
        if (problem) this.db.mailWaiting.failed(now, id, problem);
        else this.db.mailWaiting.done(now, id);
    });
    this.recordMail(problem);
  }

  /** Remember whether the last message went out, for Home and the Email page. */
  recordMail(problem: string | null): void {
    const now = this.now();
    this.db.mailSettings.set(problem ? { problem } : { problem, sentAt: now });
  }

  webhooks(p: Principal): Webhook[] {
    this.allow(p, { can: "see", table: "settings", to: "see webhooks", person: true });
    const rows = this.db.ask<{
      id: string;
      name: string;
      url: string;
      events: string;
      madeBy: string;
      createdAt: string;
      stopped: Webhook["stopped"];
      maker: string;
      last: string | null;
    }>(`SELECT w.*, p.name AS maker,
           (SELECT at || ' ' || CASE WHEN done_at IS NOT NULL THEN 'sent' WHEN next_at IS NULL THEN 'failed' ELSE 'waiting' END FROM webhook_deliveries d WHERE d.webhook_id = w.id ORDER BY d.rowid DESC LIMIT 1) AS last
         FROM webhooks w JOIN principals p ON p.id = w.made_by ORDER BY w.rowid DESC`);
    return rows.map((r) => {
      const [at, status] = r.last?.split(" ") ?? [];
      return {
        id: r.id,
        name: r.name,
        url: r.url,
        events: JSON.parse(r.events) as WebhookEvent[],
        madeBy: { id: r.madeBy, name: r.maker },
        createdAt: r.createdAt,
        stopped: this.makerManages(r.madeBy) ? r.stopped : "maker",
        last: at ? { at, status: status as Delivery["status"] } : null,
      };
    });
  }

  webhook(p: Principal, id: string): Webhook {
    const hook = this.webhooks(p).find((w) => w.id === id);
    if (!hook) throw new ContentFlurryError("CF-DOC001", { what: "webhook", id });
    return hook;
  }

  /**
   * Add a webhook, or change one. It asks for a passkey, because from then on the site sends news to
   * that address. Whoever saves it vouches for it, so saving one whose maker left starts it again.
   */
  saveWebhook(p: Principal, input: NewWebhook): string {
    this.allow(p, {
      can: "write",
      table: "settings",
      to: "set up a webhook",
      person: true,
      confirm: true,
    });
    const before = input.id ? this.webhook(p, input.id) : null;
    const name = input.name.trim().slice(0, 60);
    const url = input.url.trim();
    const events = [...new Set(input.events)].filter((e) => Object.hasOwn(webhookEvents, e));
    const stop = (reason: string) =>
      new ContentFlurryError("CF-HOOK001", { name: name || "(unnamed)", reason });
    if (!name) throw stop("it needs a name, such as the tool's");
    const problem = webhookUrlProblem(url);
    if (problem) throw stop(problem);
    if (!events.length) throw stop("choose at least one thing to send");
    const count = this.db.webhooks.count();
    if (!before && count >= maxWebhooks)
      throw stop(`a site can have ${maxWebhooks}. Remove one you don't use first`);
    const id = before?.id ?? uuidv7();
    this.change(() => {
      if (before) this.db.webhooks.find({ id }).set({ name, url, events, madeBy: p.id });
      else this.db.webhooks.add({ id, name, url, events, madeBy: p.id, createdAt: this.now() });
      // Many tools put a password of sorts in the address, so only its site goes in the log.
      this.audit(
        p,
        before ? "webhook.update" : "webhook.create",
        id,
        `${before ? "Changed" : "Made"} the webhook ${name}, which tells ${new URL(url).host} about: ${events.join(", ")}`,
      );
    });
    return id;
  }

  /** Stop sending for now, or start again. What happens while it's paused isn't sent later. */
  pauseWebhook(p: Principal, id: string, paused: boolean): void {
    const hook = this.webhook(p, id);
    this.change(() => {
      this.db.webhooks.find({ id }).set({ stopped: paused ? "paused" : null });
      if (paused) this.db.webhookDeliveries.stop({ webhookId: id }, "The webhook was paused");
      this.audit(
        p,
        "webhook.pause",
        id,
        `${paused ? "Paused" : "Started"} the webhook ${hook.name}`,
      );
    });
  }

  removeWebhook(p: Principal, id: string): void {
    const hook = this.webhook(p, id);
    this.change(() => {
      this.db.webhookDeliveries.find({ webhookId: id }).remove();
      this.db.webhooks.find({ id }).remove();
      this.audit(p, "webhook.remove", id, `Removed the webhook ${hook.name}`);
    });
  }

  /** Send a message that's only for checking that the tool gets it. */
  testWebhook(p: Principal, id: string): void {
    const hook = this.webhook(p, id);
    if (hook.stopped === "maker") throw new ContentFlurryError("CF-HOOK002", { name: hook.name });
    this.db.webhookDeliveries.wait(this.now(), { webhookId: id, event: "webhook.test", data: {} });
  }

  /** What a webhook sent lately, newest first. */
  webhookDeliveries(p: Principal, id: string, limit = 50): Delivery[] {
    this.webhook(p, id);
    const rows = this.db.webhookDeliveries.find({ webhookId: id }).newest("at").limit(limit).all();
    return rows.map(({ id, event, at, tries, nextAt, doneAt, problem }) => ({
      id,
      event: event as DeliveryEvent,
      at,
      status: doneAt ? "sent" : nextAt ? "waiting" : "failed",
      tries,
      nextAt,
      problem,
    }));
  }

  /** Send a message again, with the same id, so a tool that did get it can tell. */
  resendDelivery(p: Principal, webhookId: string, id: string): void {
    const hook = this.webhook(p, webhookId);
    if (hook.stopped === "maker") throw new ContentFlurryError("CF-HOOK002", { name: hook.name });
    if (!this.db.webhookDeliveries.again(this.now(), { id, webhookId }))
      throw new ContentFlurryError("CF-DOC001", { what: "message", id });
  }

  /** Webhooks with something to send now. For the server, like `publishDue`. */
  webhooksDue(): string[] {
    const rows = this.db.ask<{ id: string }>(
      "SELECT DISTINCT webhook_id AS id FROM webhook_deliveries WHERE next_at <= ?",
      this.now(),
    );
    return rows.map((r) => r.id);
  }

  /** Take the next message to send for a webhook. Say how it went with `recordSend`. */
  takeMessage(webhookId: string): OutgoingMessage | null {
    const hook = this.db.webhooks.find({ id: webhookId }).first();
    if (!hook) return null;
    const { webhookDeliveries } = this.db;
    if (!this.makerManages(hook.madeBy)) {
      webhookDeliveries.stop(
        { webhookId },
        "Whoever set this webhook up can't manage the site now",
      );
      return null;
    }
    const message = webhookDeliveries.take(this.now(), { webhookId });
    if (!message) return null;
    const { id, at, data } = message;
    return { id, webhookId, url: hook.url, event: message.event as DeliveryEvent, at, data };
  }

  /**
   * Note how a try went, and whether to try again. A webhook whose tool answers "gone", or that gave
   * up on a message with nothing arriving since, stops until a person starts it again.
   */
  recordSend(
    id: string,
    result: SendResult,
  ): { status: Delivery["status"]; stopped: boolean } | null {
    const { webhookDeliveries } = this.db;
    const message = webhookDeliveries.find({ id }).first();
    if (!message) return null;
    const { webhookId } = message;
    const now = this.now();
    const code = "status" in result ? result.status : 0;
    if (code >= 200 && code < 300) {
      webhookDeliveries.done(now, id);
      return { status: "sent", stopped: false };
    }
    const gone = code === 410;
    const test = message.event === "webhook.test";
    const problem =
      "problem" in result
        ? result.problem
        : code >= 300 && code < 400
          ? `It sent us to another address (${code}). Use that address instead`
          : `It answered with an error (${code})`;
    return this.tx(() => {
      const after = "status" in result ? result.retryAfter : 0;
      if (webhookDeliveries.failed(now, id, problem, { after, final: test || gone }))
        return { status: "waiting", stopped: false };
      const arrivedSince = webhookDeliveries
        .find({ webhookId, doneAt: { $gte: message.at } })
        .any();
      const stopped =
        !test &&
        // Someone paused it while this was on its way.
        message.nextAt !== null &&
        (gone || !arrivedSince) &&
        this.db.webhooks
          .find({ id: webhookId, stopped: { $exists: false } })
          .set({ stopped: gone ? "gone" : "failing" }) > 0;
      if (stopped) {
        webhookDeliveries.stop(
          { webhookId },
          "The webhook stopped, because its tool didn't answer",
        );
        this.audit(
          webhookJob,
          "webhook.stop",
          webhookId,
          gone
            ? "Stopped a webhook: its tool said it's no longer wanted"
            : "Stopped a webhook: its tool didn't answer for a day",
        );
        this.tellOwner("problem", {
          subject: "A webhook stopped",
          text: "A tool your site tells about changes isn't answering, so your site stopped trying. Open the webhook to see what went wrong and start it again.",
          path: `/admin/webhooks/${webhookId}`,
        });
      }
      return { status: "failed", stopped };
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

  /**
   * Tell the webhooks that asked. Called inside the transaction that makes the change, so a message
   * goes out if, and only if, the change was saved.
   */
  protected notify(
    event: WebhookEvent,
    data: Record<string, unknown>,
    type: string | null = null,
  ): void {
    this.tellPlugins(event, type, data);
    const hooks = this.db.ask<{ id: string; madeBy: string }>(
      "SELECT id, made_by FROM webhooks WHERE stopped IS NULL AND EXISTS (SELECT 1 FROM json_each(events) WHERE value = ?)",
      event,
    );
    for (const hook of hooks)
      if (this.makerManages(hook.madeBy))
        this.db.webhookDeliveries.wait(this.now(), { webhookId: hook.id, event, data });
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
    const site = this.db.ask<{ zone: unknown }>(
      "SELECT json_extract(v.data, '$.timezone') AS zone FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.type = 'site' AND d.deleted_at IS NULL LIMIT 1",
    )[0];
    return isTimeZone(site?.zone)
      ? site.zone
      : (Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC");
  }

  /** Whether what they write waits for someone else, as `needsReview` lists it. */
  protected leavesForReview(p: Principal, type: string, doc: Origin): boolean {
    return (
      p.kind === "agent" ||
      p.kind === "plugin" ||
      (p.kind === "user" && !this.holds(p, "publish", type, doc))
    );
  }

  protected wroteForReview(versionId: string, row: DocRow): boolean {
    const by = this.db.versions.find({ id: versionId }).only("createdBy").first()?.createdBy;
    if (!by || by.startsWith("agent:") || by.startsWith("plugin:")) return true;
    return this.leavesForReview(this.knownPerson(by), row.type, row);
  }

  // ---------- what plugins do by themselves (D-109) ----------

  private pluginsHearing: (event: string, type: string | null) => string[] = () => [];
  private cause: { plugin: string; depth: number } | null = null;

  /** The plugin host says which plugins are on and approved to hear about something. */
  setPluginsHearing(hearing: (event: string, type: string | null) => string[]): void {
    this.pluginsHearing = hearing;
  }

  /** Whatever `run` changes is the work of `plugin`, `depth` steps into a chain of plugins. */
  causedBy<T>(plugin: string, depth: number, run: () => T): T {
    const before = this.cause;
    this.cause = { plugin, depth };
    try {
      return run();
    } finally {
      this.cause = before;
    }
  }

  /** Inside the transaction that makes the change, like `notify`. A plugin isn't told of its own changes. */
  private tellPlugins(event: string, type: string | null, data: Record<string, unknown>): void {
    if (Object.hasOwn(pluginEvents, event)) this.tellHearing(event, type, data);
  }

  /** A plugin tells the others something. Its name goes in front, so none can speak for another. */
  pluginSays(p: Principal, event: string, data: Record<string, unknown>): void {
    if (p.kind !== "plugin")
      throw new ContentFlurryError("CF-AUTH001", {
        principal: p.name,
        action: "send a plugin's event",
        permission: "to be a plugin",
      });
    this.tx(() => this.tellHearing(`${p.name}:${event}`, null, data));
  }

  private tellHearing(event: string, type: string | null, data: Record<string, unknown>): void {
    const depth = this.cause ? this.cause.depth + 1 : 0;
    for (const plugin of this.pluginsHearing(event, type)) {
      if (plugin === this.cause?.plugin) continue;
      const looping = depth > maxChain;
      this.queueJob(
        { plugin, kind: "event", name: event, data, depth },
        looping ? "Plugins kept setting each other off, so your site stopped them" : null,
      );
    }
  }

  protected queueJob(
    job: Pick<PluginJob, "plugin" | "kind" | "name" | "data" | "depth">,
    problem: string | null = null,
  ): void {
    this.db.pluginJobs.wait(this.now(), { ...job, ...(problem ? { problem, nextAt: null } : {}) });
  }

  /**
   * Have a plugin get what it lacks for notes in the text of a page (D-179), such as a chapter. What
   * it's getting already isn't asked for again, nor what it gave up on until the owner tries again.
   */
  prepareNotes(plugin: Principal, missing: readonly string[]): void {
    if (plugin.kind !== "plugin" || !missing.length) return;
    this.tx(() => {
      const asked = new Set(
        this.db.pluginJobs
          .find({ plugin: plugin.name, kind: "notes" })
          .all()
          .flatMap((job) => (job.data as { missing: string[] }).missing),
      );
      const wanted = [...new Set(missing)].filter((it) => !asked.has(it));
      for (let i = 0; i < wanted.length; i += notesAtOnce)
        this.queueJob({
          plugin: plugin.name,
          kind: "notes",
          name: "notes",
          data: { missing: wanted.slice(i, i + notesAtOnce) },
          depth: 0,
        });
    });
  }

  /**
   * Queue what's due of the schedules of plugins that are on. One that came round while the site or
   * the plugin was off: the site catches up once, a plugin that was off doesn't.
   */
  runPluginSchedules(
    wanted: readonly { plugin: string; name: string; schedule: PluginSchedule }[],
  ): void {
    const known = this.db.pluginSchedules.all();
    if (!wanted.length && !known.length) return;
    const zone = this.zone();
    const now = this.now();
    const left = new Map(known.map((k) => [`${k.plugin} ${k.name}`, k]));
    for (const { plugin, name, schedule } of wanted) {
      const rule = JSON.stringify([schedule, zone]);
      const before = left.get(`${plugin} ${name}`);
      left.delete(`${plugin} ${name}`);
      const due = before?.rule === rule && before.nextAt <= now;
      if (before?.rule === rule && !due) continue;
      this.tx(() => {
        // Another program running the same site may have got here first.
        if (due && !this.db.pluginSchedules.find({ plugin, name, nextAt: before.nextAt }).any())
          return;
        this.db.pluginSchedules.put({ plugin, name, rule, nextAt: nextRun(schedule, now, zone) });
        // One that's still waiting or being tried again does for this time too.
        if (
          due &&
          !this.db.pluginJobs
            .find({ plugin, kind: "schedule", name, nextAt: { $exists: true } })
            .any()
        )
          this.queueJob({ plugin, kind: "schedule", name, data: {}, depth: 0 });
      });
    }
    for (const gone of left.values())
      this.db.pluginSchedules.find({ plugin: gone.plugin, name: gone.name }).remove();
  }

  /** When each schedule of a plugin comes round next. */
  pluginNextRuns(p: Principal, plugin: string): { name: string; at: string }[] {
    this.allow(p, { can: "write", table: "plugins", to: "see plugins" });
    return this.db.ask<{ name: string; at: string }>(
      "SELECT name, next_at AS at FROM plugin_schedules WHERE plugin = ? ORDER BY next_at",
      plugin,
    );
  }

  /** Take the next job of one of these plugins. One that brings the whole site down isn't tried forever. */
  takePluginJob(plugins: readonly string[]): PluginJob | null {
    for (;;) {
      const job = this.db.pluginJobs.take(this.now(), { plugin: { $in: plugins } });
      if (!job || job.tries <= jobRetries.length + 1) return job as PluginJob | null;
      this.finishPluginJob(job.id, "The site stopped while it was running");
    }
  }

  /** Note how a job went. One that failed is tried again later, until it's given up on. Returns whether it was. */
  finishPluginJob(id: string, problem: string | null): boolean {
    const { pluginJobs } = this.db;
    const job = pluginJobs.find({ id }).first();
    if (!job) return false;
    if (problem === null) {
      pluginJobs.done(this.now(), id);
      return false;
    }
    return this.tx(() => {
      const first = !pluginJobs.stuck({ plugin: job.plugin }).any();
      if (pluginJobs.failed(this.now(), id, problem)) return false;
      if (first)
        this.tellOwner("problem", {
          subject: `The ${oneLine(job.plugin, 60)} plugin couldn't finish something`,
          text: "It tried four times. The rest of your site is fine. Open Plugins to see what went wrong, and to try again.",
          path: "/admin/plugins",
        });
      return true;
    });
  }

  /** What plugins gave up on, for each plugin. */
  pluginProblems(p: Principal): PluginProblem[] {
    this.allow(p, { can: "write", table: "plugins", to: "see plugins" });
    // SQLite takes `problem` from the row with the highest `at`.
    return this.db.ask<PluginProblem>(
      "SELECT plugin, count(*) AS count, max(at) AS last, problem FROM plugin_jobs WHERE next_at IS NULL GROUP BY plugin ORDER BY plugin",
    );
  }

  /** Try what a plugin gave up on once more, or forget about it. */
  settlePluginProblems(p: Principal, plugin: string, again: boolean): void {
    this.allow(p, { can: "write", table: "plugins", to: "manage plugins" });
    this.change(() => {
      const { pluginJobs } = this.db;
      // A check belongs to the moment something was published, so there's nothing to try again.
      const checks = again ? pluginJobs.find({ plugin, kind: "check" }).remove() : 0;
      // A chain of plugins that set each other off starts from the beginning.
      if (again) pluginJobs.stuck({ plugin }).set({ depth: 0 });
      const changes = again
        ? pluginJobs.again(this.now(), { plugin, nextAt: { $exists: false } })
        : pluginJobs.stuck({ plugin }).remove();
      if (checks + changes)
        this.audit(
          p,
          "plugin.retry",
          `plugin:${plugin}`,
          `${again ? "Tried again" : "Dismissed"} what plugin ${plugin} couldn't finish`,
        );
    });
  }
}
