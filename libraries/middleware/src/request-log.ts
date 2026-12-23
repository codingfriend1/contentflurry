import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import type { Logger } from "@contentflurry/log";
import type { Context, MiddlewareHandler } from "hono";
import { shortIp } from "./short-ip.ts";
import { visitorOf } from "./visitor.ts";

// Files a page pulls in; logged only at debug so the log shows what people did, not every image.
const asset =
  /^\/(?:_theme|_interactive|_cf|media|admin\/assets|favicon)|\.(?:css|js|png|jpe?g|webp|gif|svg|ico|woff2?)$/;

// The request being handled, so a line written while answering it can name it.
const currentRequest = new AsyncLocalStorage<string>();

/** The id of the request being answered now, if any. */
export const requestIdNow = (): string | undefined => currentRequest.getStore();

/**
 * One line per request: method, path (never the query, which can hold tokens), status, time taken,
 * the shortened address, who was signed in and a request id. Refusals log as warnings and failures
 * as errors, so they stand out. `path` can hide more, such as the secret part of a link.
 */
export function logRequests(
  log: Logger,
  { path = (c) => new URL(c.req.url).pathname }: { path?: (c: Context) => string } = {},
): MiddlewareHandler {
  return async (c, next) => {
    const started = performance.now();
    const requestId = randomBytes(6).toString("hex");
    c.set("requestId" as never, requestId as never);
    await currentRequest.run(requestId, next);
    c.header("X-Request-Id", requestId);
    const status = c.res.status;
    const logged = path(c);
    const level =
      status >= 500
        ? "error"
        : [401, 403, 429].includes(status)
          ? "warn"
          : asset.test(logged)
            ? "debug"
            : "info";
    const actor = c.get("actor" as never) as string | undefined;
    log[level](`${c.req.method} ${logged} ${status}`, {
      event: "http.request",
      method: c.req.method,
      path: logged,
      status,
      ms: Math.round(performance.now() - started),
      ip: shortIp(visitorOf(c)),
      ...(actor ? { actor } : {}),
      requestId,
    });
  };
}
