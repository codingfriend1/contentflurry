import { createHmac } from "node:crypto";
import {
  type Broker,
  errorFields,
  type Logger,
  type OutgoingMessage,
  type SendResult,
  webhookSecret,
} from "@contentflurry/core";
import { type OutboundOptions, sendOutside } from "@contentflurry/outbound";
import { seconds, type Timers } from "./timers.ts";

const timeoutMs = 15_000;

/** The headers and body of a message, signed the way standardwebhooks.com describes. */
export function signedMessage(
  message: OutgoingMessage,
  options: { siteSecret: string; siteUrl?: string | undefined; now?: Date },
): { headers: Record<string, string>; body: string } {
  const body = JSON.stringify({
    type: message.event,
    timestamp: message.at,
    ...(options.siteUrl ? { site: options.siteUrl } : {}),
    data: message.data,
  });
  const at = Math.floor((options.now ?? new Date()).getTime() / 1000);
  const key = Buffer.from(
    webhookSecret(options.siteSecret, message.webhookId).slice("whsec_".length),
    "base64",
  );
  const signature = createHmac("sha256", key)
    .update(`${message.id}.${at}.${body}`)
    .digest("base64");
  return {
    body,
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "ContentFlurry-Webhooks",
      "webhook-id": message.id,
      "webhook-timestamp": String(at),
      "webhook-signature": `v1,${signature}`,
    },
  };
}

/** Post a message. The answer's text isn't read. */
export async function postWebhook(
  url: string,
  message: { headers: Record<string, string>; body: string },
  options: Omit<OutboundOptions, "maxBytes"> = {},
): Promise<SendResult> {
  const result = await sendOutside(
    url,
    { method: "POST", ...message },
    { timeoutMs: options.timeoutMs ?? timeoutMs, ...options },
  );
  if ("problem" in result) return result;
  const wait = Number(result.headers["retry-after"]);
  return { status: result.status, ...(wait > 0 ? { retryAfter: wait } : {}) };
}

export interface Webhooks {
  /** Send what's waiting for one webhook now, and wait until it has been tried. */
  send(webhookId: string): Promise<void>;
}

/** Sends what the broker has waiting, in order for each webhook, so a slow tool only delays itself. */
export function startWebhooks(options: {
  broker: Broker;
  secret: string;
  siteUrl?: string | undefined;
  log: Logger;
  timers: Timers;
  post?: typeof postWebhook;
}): Webhooks {
  const { broker, log, timers } = options;
  const post = options.post ?? postWebhook;
  const busy = new Map<string, Promise<void>>();

  const drain = async (id: string) => {
    while (!timers.ending.aborted) {
      const message = broker.webhooks.take(id);
      if (!message) return;
      const result = await post(
        message.url,
        signedMessage(message, { siteSecret: options.secret, siteUrl: options.siteUrl }),
        { signal: timers.closing },
      );
      // The database may be closed by now. The message is taken again after the restart.
      if (timers.closing.aborted) return;
      const sent = broker.webhooks.sent(message.id, result);
      if (sent?.status === "sent") continue;
      const why = "status" in result ? String(result.status) : result.problem;
      if (sent?.stopped) log.warn("Stopped a webhook whose tool doesn't answer", { id, why });
      else log.info("A webhook message didn't arrive", { id, why });
      // Give the tool a moment before the next one.
      return;
    }
  };
  const start = (id: string) => {
    const running = busy.get(id);
    if (running) return running;
    const job = timers.track(
      drain(id)
        .catch((err: unknown) => log.error("Sending a webhook failed", errorFields(err)))
        .finally(() => busy.delete(id)),
    );
    busy.set(id, job);
    return job;
  };
  timers.every(5 * seconds, "Sending webhooks", () => {
    for (const id of broker.webhooks.due()) void start(id);
  });

  return {
    async send(id) {
      await busy.get(id);
      await start(id);
    },
  };
}
