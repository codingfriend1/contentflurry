import type { Context, MiddlewareHandler } from "hono";
import { visitorAddress } from "./visitor-address.ts";

/**
 * Works out where each request came from, before anything that logs or counts it. `proxies` is how
 * many proxies with a public address are in front, such as a content delivery network.
 */
export function noteVisitors(proxies = 0): MiddlewareHandler {
  return async (c, next) => {
    const peer = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
      ?.incoming?.socket?.remoteAddress;
    c.set(
      "visitor" as never,
      visitorAddress(c.req.header("x-forwarded-for"), peer, proxies) as never,
    );
    await next();
  };
}

/** Where a request came from: an address, or "local". */
export const visitorOf = (c: Context): string =>
  (c.get("visitor" as never) as string | undefined) ?? "local";
