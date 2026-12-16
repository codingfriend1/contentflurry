import { problemFor, visitorAddress } from "@contentflurry/core";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { sendProblem } from "./errors.ts";

/** The most a request may send: a form, or pictures from someone who is signed in to the admin. */
export const bodyLimits = { form: 64 * 1024, signedIn: 110 * 1024 * 1024 };

/** Works out where each request came from, before anything that logs or counts it. */
export function noteVisitors(app: Hono, proxies: number): void {
  app.use(async (c, next) => {
    const peer = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
      ?.incoming?.socket?.remoteAddress;
    c.set(
      "visitor" as never,
      visitorAddress(c.req.header("x-forwarded-for"), peer, proxies) as never,
    );
    await next();
  });
}

/** Where a request came from: an address, or "local". */
export const visitorOf = (c: Context): string =>
  (c.get("visitor" as never) as string | undefined) ?? "local";

/**
 * No more sent than makes sense. A body is read into memory, so without a limit anyone could fill
 * it. The size a request claims isn't trusted either: it's counted while it comes in.
 */
export function limitBodies(app: Hono, signedIn: (c: Context) => boolean): void {
  const limited = (maxSize: number, detail: string) =>
    bodyLimit({ maxSize, onError: (c) => sendProblem(c, problemFor(413, detail)) });
  const form = limited(bodyLimits.form, "That's more than this form can take. Send less text.");
  const admin = limited(
    bodyLimits.signedIn,
    "That's more than can be sent at once. An image can be up to 25 MB. Add fewer at a time.",
  );
  app.use((c, next) => {
    // Outside tools have limits of their own, after their key is checked.
    if (c.req.path.startsWith("/api/v1/") || c.req.path === "/mcp") return next();
    return (c.req.path.startsWith("/admin/") && signedIn(c) ? admin : form)(c, next);
  });
}
