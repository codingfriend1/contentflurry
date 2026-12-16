import { isTimeZone } from "../../content/time-zones.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import {
  isMailAddress,
  keepMailDays,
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
  sealPassword,
} from "../mail.ts";
import type { Principal } from "../permissions.ts";
import {
  jobRetries,
  keepJobDays,
  maxChain,
  nextRun,
  type PluginJob,
  type PluginProblem,
  type PluginSchedule,
  pluginEvents,
} from "../plugin-jobs.ts";
import {
  type Delivery,
  type DeliveryEvent,
  dropWaiting,
  keepDeliveryDays,
  maxWebhooks,
  type NewWebhook,
  nextTry,
  type OutgoingMessage,
  queueMessage,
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
  grants: [],
};

/** Telling people and other tools: email to the owner, webhooks, and plugins that listen for events. */
export abstract class Notices extends Access {
  private mailRow() {
    return this.db.prepare("SELECT * FROM mail_settings WHERE id = 1").get() as
      | {
          host: string;
          port: number;
          username: string;
          password: string;
          from_address: string;
          from_name: string;
          notify_to: string;
          topics: string;
          problem: string | null;
          sent_at: string | null;
          attempts: number;
          next_at: string | null;
        }
      | undefined;
  }

  /** People who manage the site, and only once they've confirmed it's them. */
  mayChangeMail(p: Principal): void {
    this.peopleManaging(p, "set up email");
    this.confirmed(p, "set up email");
  }

  /** How email is set up, without the password, or null while it's off. */
  mailSettings(p: Principal): MailSettings | null {
    this.peopleManaging(p, "see how email is set up");
    return this.readMail();
  }

  protected readMail(): MailSettings | null {
    const row = this.mailRow();
    return row
      ? {
          host: row.host,
          port: row.port,
          username: row.username,
          fromAddress: row.from_address,
          fromName: row.from_name,
          notifyTo: row.notify_to,
          topics: (JSON.parse(row.topics) as string[]).filter((t): t is MailTopic =>
            Object.hasOwn(mailTopics, t),
          ),
          problem: row.problem,
          sentAt: row.sent_at,
        }
      : null;
  }

  /**
   * Set up email, or change it. A saved password only ever goes to the server and user name it was
   * typed for: otherwise an admin could point the site at a server of their own and collect it.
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
    this.tx(() => {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO mail_settings (id, host, port, username, password, from_address, from_name, notify_to, topics, sent_at)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          host,
          input.port,
          username,
          input.password ? sealPassword(siteSecret, input.password) : (before?.password ?? ""),
          fromAddress,
          oneLine(input.fromName ?? "", 100),
          notifyTo,
          JSON.stringify(topics),
          before?.sent_at ?? null,
        );
      // Addresses aren't logged: the log is kept longer than they are.
      this.audit(
        p,
        "mail.save",
        "mail",
        `${before ? "Changed how email is sent" : "Set up email"}, through ${host}`,
      );
    });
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

  /** A message from a plugin to the owner. It needs `email:send`, and goes nowhere while email is off. */
  mailFromPlugin(p: Principal, subject: string, text: string): boolean {
    this.require(p, "email:send", "email the owner");
    return this.tellOwner("plugin", {
      subject: `${oneLine(p.name, 60)}: ${oneLine(subject, 200) || "a message for you"}`,
      text: text.slice(0, 10_000),
      path: "/admin/plugins",
    });
  }

  /** Leave a message for the owner, if email is on and they want this kind. Safe inside a transaction. */
  protected tellOwner(
    topic: MailTopic,
    message: { subject: string; text: string; path: string },
  ): boolean {
    const settings = this.readMail();
    if (!settings?.topics.includes(topic)) return false;
    const { n } = this.db.prepare("SELECT count(*) AS n FROM mail_waiting").get() as { n: number };
    if (n >= maxWaitingMail) return false;
    this.db
      .prepare(
        "INSERT INTO mail_waiting (id, topic, subject, text, path, at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(uuidv7(), topic, message.subject, message.text, message.path, this.now());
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

  /**
   * What's waiting for the owner, oldest first, if it's time to send. Taking it puts the next try two
   * minutes ahead, so nothing is sent twice at once, and it's tried again if the site stops halfway.
   */
  takeOwnerMail(): OwnerMail[] {
    const row = this.mailRow();
    const now = this.now();
    if (!row || (row.next_at && row.next_at > now)) return [];
    const waiting = this.db
      .prepare("SELECT id, topic, subject, text, path, at FROM mail_waiting ORDER BY rowid LIMIT ?")
      .all(mailsAtOnce) as unknown as OwnerMail[];
    if (waiting.length)
      this.db
        .prepare("UPDATE mail_settings SET next_at = ? WHERE id = 1")
        .run(new Date(Date.parse(now) + 120_000).toISOString());
    return waiting;
  }

  /** Note how sending to the owner went. `problem` is null when it was accepted. */
  recordOwnerMail(ids: readonly string[], problem: string | null): void {
    const row = this.mailRow();
    if (!row) return;
    const now = this.now();
    const attempts = problem ? row.attempts + 1 : 0;
    const next = problem
      ? (nextTry(now, attempts) ?? new Date(Date.parse(now) + 10 * 3_600_000).toISOString())
      : new Date(Date.parse(now) + mailEverySeconds * 1000).toISOString();
    this.tx(() => {
      if (!problem)
        for (const id of ids) this.db.prepare("DELETE FROM mail_waiting WHERE id = ?").run(id);
      this.db
        .prepare("UPDATE mail_settings SET attempts = ?, next_at = ? WHERE id = 1")
        .run(attempts, next);
    });
    this.recordMail(problem);
  }

  /** Remember whether the last message went out, for Home and the Email page. */
  recordMail(problem: string | null): void {
    this.db
      .prepare(
        "UPDATE mail_settings SET problem = ?1, sent_at = CASE WHEN ?1 IS NULL THEN ?2 ELSE sent_at END WHERE id = 1",
      )
      .run(problem, this.now());
  }

  /** Drop messages that waited too long. Returns how many went. */
  pruneMail(): number {
    const cutoff = new Date(Date.parse(this.now()) - keepMailDays * 86_400_000).toISOString();
    return Number(this.db.prepare("DELETE FROM mail_waiting WHERE at < ?").run(cutoff).changes);
  }

  webhooks(p: Principal): Webhook[] {
    this.peopleManaging(p, "see webhooks");
    const rows = this.db
      .prepare(
        `SELECT w.*, p.name AS maker,
           (SELECT at || ' ' || status FROM webhook_deliveries d WHERE d.webhook_id = w.id ORDER BY d.rowid DESC LIMIT 1) AS last
         FROM webhooks w JOIN principals p ON p.id = w.made_by ORDER BY w.rowid DESC`,
      )
      .all() as {
      id: string;
      name: string;
      url: string;
      events: string;
      made_by: string;
      created_at: string;
      stopped: Webhook["stopped"];
      maker: string;
      last: string | null;
    }[];
    return rows.map((r) => {
      const [at, status] = r.last?.split(" ") ?? [];
      return {
        id: r.id,
        name: r.name,
        url: r.url,
        events: JSON.parse(r.events) as WebhookEvent[],
        madeBy: { id: r.made_by, name: r.maker },
        createdAt: r.created_at,
        stopped: this.makerManages(r.made_by) ? r.stopped : "maker",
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
    this.peopleManaging(p, "set up a webhook");
    this.confirmed(p, "set up a webhook");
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
    const count = (this.db.prepare("SELECT count(*) AS n FROM webhooks").get() as { n: number }).n;
    if (!before && count >= maxWebhooks)
      throw stop(`a site can have ${maxWebhooks}. Remove one you don't use first`);
    const id = before?.id ?? uuidv7();
    this.tx(() => {
      if (before)
        this.db
          .prepare("UPDATE webhooks SET name = ?, url = ?, events = ?, made_by = ? WHERE id = ?")
          .run(name, url, JSON.stringify(events), p.id, id);
      else
        this.db
          .prepare(
            "INSERT INTO webhooks (id, name, url, events, made_by, created_at) VALUES (?, ?, ?, ?, ?, ?)",
          )
          .run(id, name, url, JSON.stringify(events), p.id, this.now());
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
    this.tx(() => {
      this.db
        .prepare("UPDATE webhooks SET stopped = ? WHERE id = ?")
        .run(paused ? "paused" : null, id);
      if (paused) dropWaiting(this.db, id, "The webhook was paused");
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
    this.tx(() => {
      this.db.prepare("DELETE FROM webhook_deliveries WHERE webhook_id = ?").run(id);
      this.db.prepare("DELETE FROM webhooks WHERE id = ?").run(id);
      this.audit(p, "webhook.remove", id, `Removed the webhook ${hook.name}`);
    });
  }

  /** Send a message that's only for checking that the tool gets it. */
  testWebhook(p: Principal, id: string): void {
    const hook = this.webhook(p, id);
    if (hook.stopped === "maker") throw new ContentFlurryError("CF-HOOK002", { name: hook.name });
    queueMessage(this.db, {
      id: uuidv7(),
      webhookId: id,
      event: "webhook.test",
      data: {},
      at: this.now(),
    });
  }

  /** What a webhook sent lately, newest first. */
  webhookDeliveries(p: Principal, id: string, limit = 50): Delivery[] {
    this.webhook(p, id);
    const rows = this.db
      .prepare(
        "SELECT id, event, at, status, attempts, next_at, problem FROM webhook_deliveries WHERE webhook_id = ? ORDER BY rowid DESC LIMIT ?",
      )
      .all(id, limit) as {
      id: string;
      event: DeliveryEvent;
      at: string;
      status: Delivery["status"];
      attempts: number;
      next_at: string | null;
      problem: string | null;
    }[];
    return rows.map((r) => ({
      id: r.id,
      event: r.event,
      at: r.at,
      status: r.status,
      attempts: r.attempts,
      nextAt: r.next_at,
      problem: r.problem,
    }));
  }

  /** Send a message again, with the same id, so a tool that did get it can tell. */
  resendDelivery(p: Principal, webhookId: string, id: string): void {
    const hook = this.webhook(p, webhookId);
    if (hook.stopped === "maker") throw new ContentFlurryError("CF-HOOK002", { name: hook.name });
    const { changes } = this.db
      .prepare(
        "UPDATE webhook_deliveries SET status = 'waiting', attempts = 0, next_at = ?, problem = NULL WHERE id = ? AND webhook_id = ?",
      )
      .run(this.now(), id, webhookId);
    if (!changes) throw new ContentFlurryError("CF-DOC001", { what: "message", id });
  }

  /** Webhooks with something to send now. For the server, like `publishDue`. */
  webhooksDue(): string[] {
    const rows = this.db
      .prepare("SELECT DISTINCT webhook_id AS id FROM webhook_deliveries WHERE next_at <= ?")
      .all(this.now()) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /**
   * Take the next message to send for a webhook. Taking it puts its next try a minute ahead, so two
   * processes on the same site don't both send it, and one that stops halfway doesn't lose it.
   */
  takeMessage(webhookId: string): OutgoingMessage | null {
    const hook = this.db.prepare("SELECT url, made_by FROM webhooks WHERE id = ?").get(webhookId) as
      | { url: string; made_by: string }
      | undefined;
    if (!hook) return null;
    if (!this.makerManages(hook.made_by)) {
      dropWaiting(this.db, webhookId, "Whoever set this webhook up can't manage the site now");
      return null;
    }
    const now = this.now();
    const row = this.db
      .prepare(
        `UPDATE webhook_deliveries SET next_at = ? WHERE id = (
           SELECT id FROM webhook_deliveries WHERE webhook_id = ? AND next_at <= ? ORDER BY next_at, rowid LIMIT 1
         ) RETURNING id, event, data, at`,
      )
      .get(new Date(Date.parse(now) + 60_000).toISOString(), webhookId, now) as
      | { id: string; event: DeliveryEvent; data: string; at: string }
      | undefined;
    return row
      ? {
          id: row.id,
          webhookId,
          url: hook.url,
          event: row.event,
          at: row.at,
          data: JSON.parse(row.data) as Data,
        }
      : null;
  }

  /**
   * Note how a try went, and whether to try again. A webhook whose tool answers "gone", or that gave
   * up on a message with nothing arriving since, stops until a person starts it again.
   */
  recordSend(
    id: string,
    result: SendResult,
  ): { status: Delivery["status"]; stopped: boolean } | null {
    const row = this.db
      .prepare(
        "SELECT webhook_id, event, at, attempts, status FROM webhook_deliveries WHERE id = ?",
      )
      .get(id) as
      | {
          webhook_id: string;
          event: DeliveryEvent;
          at: string;
          attempts: number;
          status: Delivery["status"];
        }
      | undefined;
    if (!row) return null;
    const attempts = row.attempts + 1;
    const now = this.now();
    const code = "status" in result ? result.status : 0;
    const arrived = code >= 200 && code < 300;
    const gone = code === 410;
    // A message that was dropped while it was on its way (the webhook was paused) isn't tried again.
    const once = row.event === "webhook.test" || row.status !== "waiting" || gone;
    const next =
      arrived || once ? null : nextTry(now, attempts, "status" in result ? result.retryAfter : 0);
    const status = arrived ? "sent" : next ? "waiting" : "failed";
    const problem = arrived
      ? null
      : "problem" in result
        ? result.problem
        : code >= 300 && code < 400
          ? `It sent us to another address (${code}). Use that address instead`
          : `It answered with an error (${code})`;
    let stopped = false;
    this.tx(() => {
      this.db
        .prepare(
          "UPDATE webhook_deliveries SET status = ?, attempts = ?, next_at = ?, problem = ?, sent_at = ? WHERE id = ?",
        )
        .run(status, attempts, next, problem, arrived ? now : null, id);
      if (status !== "failed" || row.event === "webhook.test" || row.status !== "waiting") return;
      const since = this.db
        .prepare("SELECT 1 FROM webhook_deliveries WHERE webhook_id = ? AND sent_at >= ?")
        .get(row.webhook_id, row.at);
      if (since && !gone) return;
      const { changes } = this.db
        .prepare("UPDATE webhooks SET stopped = ? WHERE id = ? AND stopped IS NULL")
        .run(gone ? "gone" : "failing", row.webhook_id);
      if (!changes) return;
      stopped = true;
      dropWaiting(this.db, row.webhook_id, "The webhook stopped, because its tool didn't answer");
      this.audit(
        webhookJob,
        "webhook.stop",
        row.webhook_id,
        gone
          ? "Stopped a webhook: its tool said it's no longer wanted"
          : "Stopped a webhook: its tool didn't answer for a day",
      );
      this.tellOwner("problem", {
        subject: "A webhook stopped",
        text: "A tool your site tells about changes isn't answering, so your site stopped trying. Open the webhook to see what went wrong and start it again.",
        path: `/admin/webhooks/${row.webhook_id}`,
      });
    });
    return { status, stopped };
  }

  /** Remove finished messages past their time. Returns how many went. */
  pruneDeliveries(): number {
    const cutoff = new Date(Date.parse(this.now()) - keepDeliveryDays * 86_400_000).toISOString();
    return Number(
      this.db
        .prepare("DELETE FROM webhook_deliveries WHERE at < ? AND status != 'waiting'")
        .run(cutoff).changes,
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
    const hooks = this.db
      .prepare(
        "SELECT id, made_by FROM webhooks WHERE stopped IS NULL AND EXISTS (SELECT 1 FROM json_each(events) WHERE value = ?)",
      )
      .all(event) as { id: string; made_by: string }[];
    for (const hook of hooks)
      if (this.makerManages(hook.made_by))
        queueMessage(this.db, { id: uuidv7(), webhookId: hook.id, event, data, at: this.now() });
  }

  /** What's private, such as subscribers, is never mentioned. */
  protected notifyContent(
    event: WebhookEvent,
    row: DocRow,
    path: string | null,
    more: Record<string, unknown> = {},
  ): void {
    // To outside tools a page that only members can open isn't on the site at all.
    if (this.privateTypes.has(row.type) || row.audience === "members") return;
    this.notify(
      event,
      { id: row.id, type: row.type, locale: row.locale, ...(path ? { path } : {}), ...more },
      row.type,
    );
  }

  protected livePath(id: string): string | null {
    return (
      (
        this.db.prepare("SELECT path FROM routes WHERE document_id = ?").get(id) as
          | { path: string }
          | undefined
      )?.path ?? null
    );
  }

  /** Whether what they write waits for someone else, as `needsReview` lists it. */
  protected leavesForReview(p: Principal, type: string, doc: Origin): boolean {
    return (
      p.kind === "agent" ||
      p.kind === "plugin" ||
      (p.kind === "user" && !this.holds(p, `content:publish:${type}`, doc))
    );
  }

  protected wroteForReview(versionId: string, row: DocRow): boolean {
    const { created_by: by } = this.db
      .prepare("SELECT created_by FROM versions WHERE id = ?")
      .get(versionId) as { created_by: string };
    if (by.startsWith("agent:") || by.startsWith("plugin:")) return true;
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
    const at = this.now();
    this.db
      .prepare(
        "INSERT INTO plugin_jobs (id, plugin, kind, name, data, at, depth, next_at, problem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        uuidv7(),
        job.plugin,
        job.kind,
        job.name,
        JSON.stringify(job.data),
        at,
        job.depth,
        problem ? null : at,
        problem,
      );
  }

  /**
   * Queue what's due of the schedules of plugins that are on. One that came round while the site or
   * the plugin was off: the site catches up once, a plugin that was off doesn't.
   */
  runPluginSchedules(
    wanted: readonly { plugin: string; name: string; schedule: PluginSchedule }[],
  ): void {
    const known = this.db
      .prepare("SELECT plugin, name, rule, next_at FROM plugin_schedules")
      .all() as { plugin: string; name: string; rule: string; next_at: string }[];
    if (!wanted.length && !known.length) return;
    const site = this.db
      .prepare(
        "SELECT json_extract(v.data, '$.timezone') AS zone FROM documents d JOIN versions v ON v.id = d.published_version_id WHERE d.type = 'site' AND d.deleted_at IS NULL LIMIT 1",
      )
      .get() as { zone: unknown } | undefined;
    const zone = isTimeZone(site?.zone)
      ? site.zone
      : (Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC");
    const now = this.now();
    const left = new Map(known.map((k) => [`${k.plugin} ${k.name}`, k]));
    for (const { plugin, name, schedule } of wanted) {
      const rule = JSON.stringify([schedule, zone]);
      const before = left.get(`${plugin} ${name}`);
      left.delete(`${plugin} ${name}`);
      const due = before?.rule === rule && before.next_at <= now;
      if (before?.rule === rule && !due) continue;
      this.tx(() => {
        // Another program running the same site may have got here first.
        if (
          due &&
          !this.db
            .prepare("SELECT 1 FROM plugin_schedules WHERE plugin = ? AND name = ? AND next_at = ?")
            .get(plugin, name, before.next_at)
        )
          return;
        this.db
          .prepare(
            "INSERT INTO plugin_schedules (plugin, name, rule, next_at) VALUES (?, ?, ?, ?) ON CONFLICT (plugin, name) DO UPDATE SET rule = excluded.rule, next_at = excluded.next_at",
          )
          .run(plugin, name, rule, nextRun(schedule, now, zone));
        // One that's still waiting or being tried again does for this time too.
        if (
          due &&
          !this.db
            .prepare(
              "SELECT 1 FROM plugin_jobs WHERE plugin = ? AND kind = 'schedule' AND name = ? AND next_at IS NOT NULL",
            )
            .get(plugin, name)
        )
          this.queueJob({ plugin, kind: "schedule", name, data: {}, depth: 0 });
      });
    }
    for (const gone of left.values())
      this.db
        .prepare("DELETE FROM plugin_schedules WHERE plugin = ? AND name = ?")
        .run(gone.plugin, gone.name);
  }

  /** When each schedule of a plugin comes round next. */
  pluginNextRuns(p: Principal, plugin: string): { name: string; at: string }[] {
    this.require(p, "principals:manage", "see plugins");
    return this.db
      .prepare("SELECT name, next_at AS at FROM plugin_schedules WHERE plugin = ? ORDER BY next_at")
      .all(plugin) as { name: string; at: string }[];
  }

  /**
   * Take the next job of one of these plugins. Taking it counts as a try and puts the next one two
   * minutes ahead, so a job that brings the whole site down isn't tried forever.
   */
  takePluginJob(plugins: readonly string[]): PluginJob | null {
    const now = this.now();
    // One statement, so two programs running the same site never take the same job.
    const take = this.db.prepare(
      `UPDATE plugin_jobs SET attempts = attempts + 1, next_at = ? WHERE id = (
         SELECT id FROM plugin_jobs WHERE next_at <= ? AND plugin IN (SELECT value FROM json_each(?)) ORDER BY next_at, rowid LIMIT 1
       ) RETURNING id, plugin, kind, name, at, data, depth, attempts`,
    );
    for (;;) {
      const row = take.get(
        new Date(Date.parse(now) + 120_000).toISOString(),
        now,
        JSON.stringify(plugins),
      ) as (Omit<PluginJob, "data"> & { data: string; attempts: number }) | undefined;
      if (!row) return null;
      const { attempts, ...job } = row;
      if (attempts <= jobRetries.length + 1) return { ...job, data: JSON.parse(job.data) as Data };
      this.finishPluginJob(row.id, "The site stopped while it was running");
    }
  }

  /** Note how a job went. One that failed is tried again later, until it's given up on. Returns whether it was. */
  finishPluginJob(id: string, problem: string | null): boolean {
    const row = this.db.prepare("SELECT plugin, attempts FROM plugin_jobs WHERE id = ?").get(id) as
      | { plugin: string; attempts: number }
      | undefined;
    if (!row) return false;
    if (problem === null) {
      this.db.prepare("DELETE FROM plugin_jobs WHERE id = ?").run(id);
      return false;
    }
    const wait = jobRetries[row.attempts - 1];
    const next =
      wait === undefined ? null : new Date(Date.parse(this.now()) + wait * 1000).toISOString();
    this.tx(() => {
      const first = !this.db
        .prepare("SELECT 1 FROM plugin_jobs WHERE plugin = ? AND next_at IS NULL")
        .get(row.plugin);
      this.db
        .prepare("UPDATE plugin_jobs SET next_at = ?, problem = ? WHERE id = ?")
        .run(next, problem.slice(0, 500), id);
      if (!next && first)
        this.tellOwner("problem", {
          subject: `The ${oneLine(row.plugin, 60)} plugin couldn't finish something`,
          text: "It tried four times. The rest of your site is fine. Open Plugins to see what went wrong, and to try again.",
          path: "/admin/plugins",
        });
    });
    return next === null;
  }

  /** What plugins gave up on, for each plugin. */
  pluginProblems(p: Principal): PluginProblem[] {
    this.require(p, "principals:manage", "see plugins");
    // SQLite takes `problem` from the row with the highest `at`.
    return this.db
      .prepare(
        "SELECT plugin, count(*) AS count, max(at) AS last, problem FROM plugin_jobs WHERE next_at IS NULL GROUP BY plugin ORDER BY plugin",
      )
      .all() as unknown as PluginProblem[];
  }

  /** Try what a plugin gave up on once more, or forget about it. */
  settlePluginProblems(p: Principal, plugin: string, again: boolean): void {
    this.require(p, "principals:manage", "manage plugins");
    this.tx(() => {
      // A check belongs to the moment something was published, so there's nothing to try again.
      if (again)
        this.db.prepare("DELETE FROM plugin_jobs WHERE plugin = ? AND kind = 'check'").run(plugin);
      const { changes } = again
        ? this.db
            .prepare(
              "UPDATE plugin_jobs SET next_at = ?, attempts = 0, depth = 0 WHERE plugin = ? AND next_at IS NULL",
            )
            .run(this.now(), plugin)
        : this.db
            .prepare("DELETE FROM plugin_jobs WHERE plugin = ? AND next_at IS NULL")
            .run(plugin);
      if (changes)
        this.audit(
          p,
          "plugin.retry",
          `plugin:${plugin}`,
          `${again ? "Tried again" : "Dismissed"} what plugin ${plugin} couldn't finish`,
        );
    });
  }

  prunePluginJobs(): number {
    const cutoff = new Date(Date.parse(this.now()) - keepJobDays * 86_400_000).toISOString();
    return Number(this.db.prepare("DELETE FROM plugin_jobs WHERE at < ?").run(cutoff).changes);
  }
}
