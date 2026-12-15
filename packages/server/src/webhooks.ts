import { createHmac } from "node:crypto";
import { lookup as dnsLookup } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";
import {
  type Broker,
  errorFields,
  isPublicAddress,
  type Logger,
  type OutgoingMessage,
  type SendResult,
  webhookSecret,
} from "@contentflurry/core";

const timeoutMs = 15_000;
const everyMs = 5_000;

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

class PrivateAddress extends Error {}

/**
 * Post a message. The address is checked where the connection is made, so a name that leads somewhere
 * else by then can't reach this computer or its network. Redirects aren't followed, and the answer's
 * text isn't read.
 */
export function postWebhook(
  url: string,
  message: { headers: Record<string, string>; body: string },
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    allowed?: (ip: string) => boolean;
    resolve?: typeof dnsLookup;
  } = {},
): Promise<SendResult> {
  const allowed = options.allowed ?? isPublicAddress;
  const resolve = options.resolve ?? dnsLookup;
  const limit = options.timeoutMs ?? timeoutMs;
  const timeout = AbortSignal.timeout(limit);
  const lookup: LookupFunction = (host, how, done) =>
    resolve(host, { ...how, all: true }, (err, found) => {
      if (err) return done(err, "", 0);
      const first = found[0];
      if (!first || !found.every((a) => allowed(a.address)))
        return done(new PrivateAddress(), "", 0);
      if (how.all) done(null, found);
      else done(null, first.address, first.family);
    });
  return new Promise((settle) => {
    const target = new URL(url);
    // A plain IP address is never looked up, so it's checked here.
    const ip = target.hostname.replace(/^\[|\]$/g, "");
    if (/^[\d.]+$|:/.test(ip) && !allowed(ip))
      return settle({ problem: describe(new PrivateAddress()) });
    const request = (target.protocol === "https:" ? httpsRequest : httpRequest)(
      target,
      {
        method: "POST",
        headers: { ...message.headers, "Content-Length": Buffer.byteLength(message.body) },
        lookup,
        // A new connection every time, so an earlier one can't skip the check above.
        agent: false,
        signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
      },
      (response) => {
        const wait = Number(response.headers["retry-after"]);
        settle({ status: response.statusCode ?? 0, ...(wait > 0 ? { retryAfter: wait } : {}) });
        response.destroy();
      },
    );
    request.on("error", (err: NodeJS.ErrnoException) =>
      settle({
        problem: timeout.aborted
          ? `It didn't answer within ${Math.round(limit / 1000)} seconds`
          : describe(err),
      }),
    );
    request.end(message.body);
  });
}

function describe(err: NodeJS.ErrnoException): string {
  if (err instanceof PrivateAddress)
    return "The address leads to this computer or a private network";
  const code = err.code ?? "";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "The address couldn't be found";
  if (code === "ECONNREFUSED") return "Nothing is listening at the address";
  if (/CERT|SIGNATURE|ALTNAME/.test(code)) return "The address's security certificate isn't valid";
  return "The connection failed";
}

export interface Webhooks {
  /** Send what's waiting for one webhook now, and wait until it has been tried. */
  send(webhookId: string): Promise<void>;
  stop(): void;
}

/** Sends what the broker has waiting, in order for each webhook, so a slow tool only delays itself. */
export function startWebhooks(options: {
  broker: Broker;
  secret: string;
  siteUrl?: string | undefined;
  log: Logger;
  post?: typeof postWebhook;
}): Webhooks {
  const { broker, log } = options;
  const post = options.post ?? postWebhook;
  const stopping = new AbortController();
  const busy = new Map<string, Promise<void>>();

  const drain = async (id: string) => {
    while (!stopping.signal.aborted) {
      const message = broker.takeMessage(id);
      if (!message) return;
      const result = await post(
        message.url,
        signedMessage(message, { siteSecret: options.secret, siteUrl: options.siteUrl }),
        { signal: stopping.signal },
      );
      // The database may be closed by now. The message is taken again after the restart.
      if (stopping.signal.aborted) return;
      const sent = broker.recordSend(message.id, result);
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
    const job = drain(id)
      .catch((err: unknown) => log.error("Sending a webhook failed", errorFields(err)))
      .finally(() => busy.delete(id));
    busy.set(id, job);
    return job;
  };
  const tick = () => {
    try {
      for (const id of broker.webhooksDue()) void start(id);
    } catch (err) {
      log.error("Sending webhooks failed", errorFields(err));
    }
  };
  const timer = setInterval(tick, everyMs).unref();

  return {
    async send(id) {
      await busy.get(id);
      await start(id);
    },
    stop() {
      stopping.abort();
      clearInterval(timer);
    },
  };
}
