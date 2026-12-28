import { problemFor } from "@contentflurry/errors";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { sendProblem } from "./errors.ts";

/** The most a request may send: a form, or pictures from someone who is signed in to the admin. */
const bodyLimits = { form: 64 * 1024, signedIn: 110 * 1024 * 1024 };

export { visitorOf } from "@contentflurry/middleware";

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
    // Outside tools have limits of their own, after their key is checked, and so do services' messages.
    if (/^\/(api\/v1\/|_hook\/|mcp$)/.test(c.req.path)) return next();
    return (c.req.path.startsWith("/admin/") && signedIn(c) ? admin : form)(c, next);
  });
}
