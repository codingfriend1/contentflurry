import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { type ActivityEntry, type Logger, shortIp } from "@contentflurry/core";
import type { Context, Hono } from "hono";

// Files a page pulls in; logged only at debug so the log shows what people did, not every image.
const asset =
  /^\/(?:_theme|_cf|media|admin\/assets|favicon)|\.(?:css|js|png|jpe?g|webp|gif|svg|ico|woff2?)$/;

// The request being handled, so an activity line can name the request that caused it.
const currentRequest = new AsyncLocalStorage<string>();

/** The request id for this request, also sent back as X-Request-Id, so a report can be matched to the log. */
export const requestIdOf = (c: Context) => c.get("requestId" as never) as string | undefined;

/**
 * The path for a log line: never the query, and never the secret part of an invite link, which
 * would let anyone who reads the log use it.
 */
export const loggedPath = (c: Context) =>
  new URL(c.req.url).pathname.replace(/^(\/admin\/invite\/)[^/]+/i, "$1[hidden]");

/**
 * One line per request: method, path (never the query, which can hold tokens), status, time taken,
 * the shortened address, who was signed in and a request id. Refusals log as warnings and failures
 * as errors, so they stand out.
 */
export function logRequests(app: Hono, log: Logger): void {
  app.use(async (c, next) => {
    const started = performance.now();
    const requestId = randomBytes(6).toString("hex");
    c.set("requestId" as never, requestId as never);
    await currentRequest.run(requestId, next);
    c.header("X-Request-Id", requestId);
    const status = c.res.status;
    const path = loggedPath(c);
    const level =
      status >= 500
        ? "error"
        : [401, 403, 429].includes(status)
          ? "warn"
          : asset.test(path)
            ? "debug"
            : "info";
    const actor = c.get("actor" as never) as string | undefined;
    log[level](`${c.req.method} ${path} ${status}`, {
      event: "http.request",
      method: c.req.method,
      path,
      status,
      ms: Math.round(performance.now() - started),
      ip: shortIp(c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "local"),
      ...(actor ? { actor } : {}),
      requestId,
    });
  });
}

const security =
  /^(signin|signout|request\.|person\.signOut|passkey\.|person\.(role|remove|pause)|roles?\.|group\.|principal\.)/;
const refused = /^(signin\.failed|request\.)/;

/** Every activity entry in the server log too, so auditors can keep the trail with their other logs. */
export function logActivity(log: Logger): (entry: ActivityEntry) => void {
  return (entry) => {
    const kind = security.test(entry.action) ? "security" : "audit";
    log[refused.test(entry.action) ? "warn" : "info"](entry.summary, {
      event: `${kind}.${entry.action}`,
      actor: entry.principalId,
      ...(entry.forId ? { for: entry.forId } : {}),
      ...(entry.target ? { target: entry.target } : {}),
      ...(entry.ip ? { ip: entry.ip } : {}),
      at: entry.at,
      requestId: currentRequest.getStore(),
    });
  };
}
