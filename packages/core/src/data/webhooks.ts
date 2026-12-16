import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { isPublicAddress } from "../net/public-address.ts";
import type { DatabaseSync } from "./database.ts";

/**
 * Webhooks: the site tells another tool that something happened. A message says what happened and to
 * which item, by id. It never carries what the item says or who did it, so an address that leaks or
 * a tool that's broken into gives nothing away (D-084).
 */
export const webhookEvents = {
  "content.published": {
    area: "Content",
    label: "Something goes live",
    help: "The first time, or again after it was unpublished.",
  },
  "content.updated": {
    area: "Content",
    label: "Something live changes",
    help: "New changes to it were published.",
  },
  "content.unpublished": {
    area: "Content",
    label: "Something is unpublished",
    help: "It's no longer on the site.",
  },
  "content.scheduled": {
    area: "Content",
    label: "Something is scheduled",
    help: "It has a time to go live. The time can still change.",
  },
  "content.trashed": {
    area: "Content",
    label: "Something moves to the trash",
    help: "Live or not.",
  },
  "review.waiting": {
    area: "Review",
    label: "A draft is waiting for review",
    help: "From Claude, a tool, a plugin or someone who can't publish.",
  },
  "media.added": { area: "Images", label: "An image is added", help: "" },
  "form.received": {
    area: "Forms",
    label: "Someone fills in a form",
    help: "Such as a newsletter sign-up. What they wrote isn't sent.",
  },
  "site.theme_changed": {
    area: "Site",
    label: "The theme is switched",
    help: "To another version, or back to the original.",
  },
  "site.backup_failed": {
    area: "Site",
    label: "The daily backup fails",
    help: "Told once, until one works again.",
  },
} as const;

export type WebhookEvent = keyof typeof webhookEvents;
/** What a message is about. `webhook.test` is the one sent by the test button. */
export type DeliveryEvent = WebhookEvent | "webhook.test";

export interface NewWebhook {
  /** Change this one instead of adding one. */
  id?: string;
  name: string;
  url: string;
  events: readonly string[];
}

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

export type DeliveryStatus = "waiting" | "sent" | "failed";

export interface Delivery {
  id: string;
  event: DeliveryEvent;
  at: string;
  status: DeliveryStatus;
  attempts: number;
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

export const maxWebhooks = 20;
/** Days a finished message stays in the list, for finding out what happened. */
export const keepDeliveryDays = 30;

const minute = 60;
const hour = 60 * minute;
/** Seconds to wait after each failed try: nine tries over about a day. */
export const retryDelays = [
  5,
  5 * minute,
  30 * minute,
  hour,
  2 * hour,
  4 * hour,
  6 * hour,
  10 * hour,
] as const;

/** When to try again after `attempts` failures, or null to give up. */
export function nextTry(now: string, attempts: number, retryAfter = 0): string | null {
  const delay = retryDelays[attempts - 1];
  if (delay === undefined) return null;
  // A little randomness, so messages that failed together don't all come back together.
  const wait = Math.max(delay * (1 + Math.random() * 0.1), Math.min(retryAfter, 24 * hour));
  return new Date(Date.parse(now) + wait * 1000).toISOString();
}

/**
 * The secret a webhook signs with. It's worked out from the site's own secret rather than stored, so
 * neither the database nor a backup holds it.
 */
export function webhookSecret(siteSecret: string, webhookId: string): string {
  return `whsec_${createHmac("sha256", siteSecret).update(`webhook:${webhookId}`).digest("base64")}`;
}

/** Why an address can't be used, or null. Where its name leads is checked each time something is sent. */
export function webhookUrlProblem(raw: string): string | null {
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

/** Record a message for one webhook. The server sends it soon after. */
export function queueMessage(
  db: DatabaseSync,
  message: {
    id: string;
    webhookId: string;
    event: DeliveryEvent;
    data: Record<string, unknown>;
    at: string;
  },
): void {
  db.prepare(
    "INSERT INTO webhook_deliveries (id, webhook_id, event, data, at, status, attempts, next_at) VALUES (?, ?, ?, ?, ?, 'waiting', 0, ?)",
  ).run(
    message.id,
    message.webhookId,
    message.event,
    JSON.stringify(message.data),
    message.at,
    message.at,
  );
}

/** Stop trying to send what a webhook still has waiting. */
export function dropWaiting(db: DatabaseSync, webhookId: string, problem: string): void {
  db.prepare(
    "UPDATE webhook_deliveries SET status = 'failed', next_at = NULL, problem = ? WHERE webhook_id = ? AND status = 'waiting'",
  ).run(problem, webhookId);
}
