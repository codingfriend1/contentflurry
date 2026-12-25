import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { check as checkFields } from "@contentflurry/collections/validation";
import { isPublicAddress } from "@contentflurry/outbound";
import { f, type HoldsAll } from "@contentflurry/schema";
import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { uuidv7 } from "./broker/helpers.ts";
import type { BrokerHost } from "./members.ts";
import type { OwnerMailQueue } from "./owner-mail.ts";

/**
 * Webhooks: the site tells another tool that something happened. A message says what happened and to
 * which item, by id. It never carries what the item says or who did it, so an address that leaks or
 * a tool that's broken into gives nothing away (D-084).
 */
export const webhookEvents = {
  "content.published": {
    group: "Content",
    label: "Something goes live",
    help: "The first time, or again after it was unpublished.",
  },
  "content.updated": {
    group: "Content",
    label: "Something live changes",
    help: "New changes to it were published.",
  },
  "content.unpublished": {
    group: "Content",
    label: "Something is unpublished",
    help: "It's no longer on the site.",
  },
  "content.scheduled": {
    group: "Content",
    label: "Something is scheduled",
    help: "It has a time to go live. The time can still change.",
  },
  "content.trashed": {
    group: "Content",
    label: "Something moves to the trash",
    help: "Live or not.",
  },
  "review.waiting": {
    group: "Review",
    label: "A draft is waiting for review",
    help: "From Claude, a tool, a plugin or someone who can't publish.",
  },
  "media.added": { group: "Images", label: "An image is added", help: "" },
  "form.received": {
    group: "Forms",
    label: "Someone fills in a form",
    help: "Such as a message from the contact form. What they wrote isn't sent.",
  },
  "site.theme_changed": {
    group: "Site",
    label: "The theme is switched",
    help: "To another version, or back to the original.",
  },
  "site.backup_failed": {
    group: "Site",
    label: "The daily backup fails",
    help: "Told once, until one works again.",
  },
} as const;

export type WebhookEvent = keyof typeof webhookEvents;
/** What a message is about. `webhook.test` is the one sent by the test button. */
export type DeliveryEvent = WebhookEvent | "webhook.test";

/** What a person fills in. The form, the check in the admin and the check here all come from it. */
export const webhook = {
  name: f.text({
    label: "Which tool is it for?",
    placeholder: "Team chat",
    maxLength: 60,
    required: true,
  }),
  url: f.url({
    label: "Where to send it",
    help: "The tool gives you this address, often under “webhook” in its settings. Keep it private.",
    placeholder: "https://",
    https: true,
    maxLength: 2000,
    required: true,
  }),
  events: f.choice(webhookEvents, { label: "Tell it when", many: true, required: true }),
};
export type NewWebhook = HoldsAll<typeof webhook>;
/** What's wrong, as the reason in CF-HOOK001: whole sentences, but the error adds the last full stop. */
export const webhookProblems = (problems: readonly { problem: string }[]) =>
  problems
    .map((p) => p.problem)
    .join(" ")
    .replace(/\.$/, "");

export interface Webhook {
  id: string;
  name: string;
  url: string;
  events: WebhookEvent[];
  madeBy: { id: string; name: string };
  createdAt: string;
  /** Why it sends nothing: someone paused it, its tool stopped answering, or its maker lost access. */
  stopped: "paused" | "failing" | "gone" | "maker" | null;
  last: { at: string; status: DeliveryStatus } | null;
}

type DeliveryStatus = "waiting" | "sent" | "failed";

export interface Delivery {
  id: string;
  event: DeliveryEvent;
  at: string;
  status: DeliveryStatus;
  tries: number;
  /** When it's tried again, while it's waiting. */
  nextAt: string | null;
  /** Why the last try didn't work. */
  problem: string | null;
}

/** A message ready to go out. */
export interface OutgoingMessage {
  id: string;
  webhookId: string;
  url: string;
  event: DeliveryEvent;
  at: string;
  data: Record<string, unknown>;
}

/** How one try went: the tool's answer, or why there wasn't one. */
export type SendResult = { status: number; retryAfter?: number } | { problem: string };

const maxWebhooks = 20;
/** Days a message stays in the list, for finding out what happened. */
export const keepDeliveryDays = 30;
/**
 * The secret a webhook signs with. It's worked out from the site's own secret rather than stored, so
 * neither the database nor a backup holds it.
 */
export function webhookSecret(siteSecret: string, webhookId: string): string {
  return `whsec_${createHmac("sha256", siteSecret).update(`webhook:${webhookId}`).digest("base64")}`;
}

/** Why an address can't be used, or null. Where its name leads is checked each time something is sent. */
function webhookUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "the address isn't a web address. Copy it from the tool, starting with https://";
  }
  if (url.protocol !== "https:")
    return "the address has to start with https://, so nobody on the way can read or change what's sent";
  if (url.username || url.password) return "the address can't have a user name or password in it";
  if (raw.length > 2000) return "the address is too long";
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if ((isIP(host) && !isPublicAddress(host)) || host === "localhost" || host.endsWith(".localhost"))
    return "the address points to this computer or a private network";
  return null;
}

/** The exact public host name in what someone typed, or null. `https://` and a path are left out. */
export function serviceHost(typed: string): string | null {
  const text = typed.trim();
  const address = /^[a-z]+:\/\//i.test(text) ? text : `https://${text}`;
  if (webhookUrlProblem(address)) return null;
  const { hostname, port } = new URL(address);
  // A name with a dot, and an ending that isn't a number: never an IP address or a bare local name.
  return !port &&
    hostname.length <= 253 &&
    /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(hostname) &&
    !/\.(local|internal|home|lan)$/.test(hostname)
    ? hostname
    : null;
}

/** Stops a webhook whose tool doesn't answer. */
const webhookJob: Principal = {
  id: "system:webhooks",
  kind: "system",
  name: "Webhooks",
  permissions: [],
};

interface WebhookHost extends BrokerHost {
  /** Whether whoever set one up can still manage the site. Like a key, it doesn't outlast them. */
  makerManages(person: string): boolean;
  ownerMail: OwnerMailQueue;
}

/** The tools that are told when something happens here. */
export class Webhooks {
  private readonly host: WebhookHost;

  constructor(host: WebhookHost) {
    this.host = host;
  }

  find(p: Principal): Webhook[] {
    this.host.allow(p, "see webhooks");
    const rows = this.host.db.ask<{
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
        stopped: this.host.makerManages(r.madeBy) ? r.stopped : "maker",
        last: at ? { at, status: status as Delivery["status"] } : null,
      };
    });
  }

  get(p: Principal, id: string): Webhook | null {
    return this.find(p).find((w) => w.id === id) ?? null;
  }

  private one(p: Principal, id: string): Webhook {
    const hook = this.get(p, id);
    if (!hook) throw new ContentFlurryError("CF-DOC001", { what: "webhook", id });
    return hook;
  }

  /** One that `p` is about to stop, start, test or remove. Seeing it isn't enough. */
  private toRun(p: Principal, id: string): Webhook {
    this.host.allow(p, "stop, start or test a webhook");
    return this.one(p, id);
  }

  /** Add one. It asks for a passkey, because from then on the site sends news to that address. */
  create(p: Principal, input: NewWebhook): Webhook {
    const { name, url, events } = this.check(p, input);
    const { db } = this.host;
    if (db.webhooks.count() >= maxWebhooks)
      throw new ContentFlurryError("CF-HOOK001", {
        name,
        reason: `a site can have ${maxWebhooks}. Remove one you don't use first`,
      });
    const id = uuidv7();
    this.host.change(() => {
      db.webhooks.add({ id, name, url, events, madeBy: p.id, createdAt: this.host.now() });
      this.saved(p, "webhook.create", "Made", id, { name, url, events });
    });
    return this.one(p, id);
  }

  /**
   * Change one, with a passkey like making it. Whoever saves it vouches for it, so saving one whose
   * maker left starts it again.
   */
  update(p: Principal, id: string, changes: Partial<NewWebhook>): Webhook {
    this.checkMayChange(p);
    const before = this.one(p, id);
    const { name, url, events } = this.check(p, { ...before, ...changes });
    this.host.change(() => {
      this.host.db.webhooks.find({ id }).set({ name, url, events, madeBy: p.id });
      this.saved(p, "webhook.update", "Changed", id, { name, url, events });
    });
    return this.one(p, id);
  }

  private checkMayChange(p: Principal): void {
    this.host.allow(p, "set up a webhook");
  }

  private check(p: Principal, input: NewWebhook) {
    this.checkMayChange(p);
    const typed = {
      name: input.name.trim(),
      url: input.url.trim(),
      events: [...new Set(input.events)],
    };
    const stop = (reason: string) =>
      new ContentFlurryError("CF-HOOK001", { name: typed.name || "(unnamed)", reason });
    // What's too long or unknown is refused, never cut or dropped, so what's saved is what was sent.
    const { problems } = checkFields(webhook, typed);
    // A required list can still be empty, so this one is checked here.
    if (!typed.events.length)
      problems.push({ field: "events", problem: "“Tell it when” needs at least one choice." });
    if (problems.length) throw stop(webhookProblems(problems));
    const problem = webhookUrlProblem(typed.url);
    if (problem) throw stop(problem);
    return typed as NewWebhook;
  }

  private saved(
    p: Principal,
    action: string,
    did: string,
    id: string,
    { name, url, events }: NewWebhook,
  ): void {
    // Many tools put a password of sorts in the address, so only its site goes in the log.
    this.host.audit(
      p,
      action,
      id,
      `${did} the webhook ${name}, which tells ${new URL(url).host} about: ${events.join(", ")}`,
    );
  }

  /** Stop sending for now. What happens while it's paused isn't sent later. */
  pause(p: Principal, id: string): void {
    const hook = this.toRun(p, id);
    this.host.change(() => {
      this.host.db.webhooks.find({ id }).set({ stopped: "paused" });
      this.host.db.webhookDeliveries.stop({ webhookId: id }, "The webhook was paused");
      this.host.audit(p, "webhook.pause", id, `Paused the webhook ${hook.name}`);
    });
  }

  /** Start again, also after it stopped by itself. */
  resume(p: Principal, id: string): void {
    const hook = this.toRun(p, id);
    this.host.change(() => {
      this.host.db.webhooks.find({ id }).set({ stopped: null });
      this.host.audit(p, "webhook.pause", id, `Started the webhook ${hook.name}`);
    });
  }

  remove(p: Principal, id: string): void {
    const hook = this.toRun(p, id);
    this.host.change(() => {
      this.host.db.webhookDeliveries.find({ webhookId: id }).remove();
      this.host.db.webhooks.find({ id }).remove();
      this.host.audit(p, "webhook.remove", id, `Removed the webhook ${hook.name}`);
    });
  }

  /** Send a message that's only for checking that the tool gets it. */
  test(p: Principal, id: string): void {
    const hook = this.toRun(p, id);
    if (hook.stopped === "maker") throw new ContentFlurryError("CF-HOOK002", { name: hook.name });
    this.host.db.webhookDeliveries.wait(this.host.now(), {
      webhookId: id,
      event: "webhook.test",
      data: {},
    });
  }

  /** What a webhook sent lately, newest first. */
  deliveries(p: Principal, id: string, limit = 50): Delivery[] {
    this.one(p, id);
    const rows = this.host.db.webhookDeliveries
      .find({ webhookId: id })
      .newest("at")
      .limit(limit)
      .all();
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
  resend(p: Principal, webhookId: string, id: string): void {
    const hook = this.toRun(p, webhookId);
    if (hook.stopped === "maker") throw new ContentFlurryError("CF-HOOK002", { name: hook.name });
    if (!this.host.db.webhookDeliveries.again(this.host.now(), { id, webhookId }))
      throw new ContentFlurryError("CF-DOC001", { what: "message", id });
  }

  /** Tell the ones that asked. Inside the transaction that makes the change, so they hear of it if, and only if, it was saved. */
  tell(event: WebhookEvent, data: Record<string, unknown>): void {
    const hooks = this.host.db.ask<{ id: string; madeBy: string }>(
      "SELECT id, made_by FROM webhooks WHERE stopped IS NULL AND EXISTS (SELECT 1 FROM json_each(events) WHERE value = ?)",
      event,
    );
    for (const hook of hooks)
      if (this.host.makerManages(hook.madeBy))
        this.host.db.webhookDeliveries.wait(this.host.now(), { webhookId: hook.id, event, data });
  }

  /** Webhooks with something to send now. For the server, like `schedule.publishDue`. */
  due(): string[] {
    const rows = this.host.db.ask<{ id: string }>(
      "SELECT DISTINCT webhook_id AS id FROM webhook_deliveries WHERE next_at <= ?",
      this.host.now(),
    );
    return rows.map((r) => r.id);
  }

  /** Take the next message to send for a webhook. Say how it went with `sent`. */
  take(webhookId: string): OutgoingMessage | null {
    const hook = this.host.db.webhooks.find({ id: webhookId }).first();
    if (!hook) return null;
    const { webhookDeliveries } = this.host.db;
    if (!this.host.makerManages(hook.madeBy)) {
      webhookDeliveries.stop(
        { webhookId },
        "Whoever set this webhook up can't manage the site now",
      );
      return null;
    }
    const message = webhookDeliveries.take(this.host.now(), { webhookId });
    if (!message) return null;
    const { id, at, data } = message;
    return { id, webhookId, url: hook.url, event: message.event as DeliveryEvent, at, data };
  }

  /**
   * Note how a try went, and whether to try again. A webhook whose tool answers "gone", or that gave
   * up on a message with nothing arriving since, stops until a person starts it again.
   */
  sent(id: string, result: SendResult): { status: Delivery["status"]; stopped: boolean } | null {
    const { webhookDeliveries } = this.host.db;
    const message = webhookDeliveries.find({ id }).first();
    if (!message) return null;
    const { webhookId } = message;
    const now = this.host.now();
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
    return this.host.tx(() => {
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
        this.host.db.webhooks
          .find({ id: webhookId, stopped: { $exists: false } })
          .set({ stopped: gone ? "gone" : "failing" }) > 0;
      if (stopped) {
        webhookDeliveries.stop(
          { webhookId },
          "The webhook stopped, because its tool didn't answer",
        );
        this.host.audit(
          webhookJob,
          "webhook.stop",
          webhookId,
          gone
            ? "Stopped a webhook: its tool said it's no longer wanted"
            : "Stopped a webhook: its tool didn't answer for a day",
        );
        this.host.ownerMail.tell("problem", {
          subject: "A webhook stopped",
          text: "A tool your site tells about changes isn't answering, so your site stopped trying. Open the webhook to see what went wrong and start it again.",
          path: `/admin/webhooks/${webhookId}`,
        });
      }
      return { status: "failed", stopped };
    });
  }
}
