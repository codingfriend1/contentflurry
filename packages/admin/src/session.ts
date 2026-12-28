import { AsyncLocalStorage } from "node:async_hooks";
import { sessionDays } from "@contentflurry/authentication";
import { ContentFlurryError, type Principal } from "@contentflurry/core";
import type { Problem } from "@contentflurry/errors";
import { sign } from "@contentflurry/security";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { sessionCookie } from "./login-link.ts";
import type { AdminOptions } from "./options.ts";

export const from = (c: Context) => (c.get("visitor" as never) as string | undefined) ?? "local";
export const sameSite = (c: Context) => {
  const origin = c.req.header("origin");
  // A page in a sandbox says "null", which isn't this site either.
  return !origin || (URL.canParse(origin) && new URL(origin).host === c.req.header("host"));
};
export const json = (c: Context, data: unknown, status = 200) =>
  c.json(data as object, status as 200, { "Cache-Control": "no-store" });
// A refusal for the admin's scripts, in the same format as every other error (RFC 9457).
export const problem = (c: Context, p: Problem) =>
  c.body(JSON.stringify(p), p.status as 400, {
    "Cache-Control": "no-store",
    "Content-Type": "application/problem+json",
  });

/** How many rows a list shows: a step more each time "Show more" is pressed. */
export const shownOf = (c: Context, step: number, most = Number.POSITIVE_INFINITY) =>
  Math.min(Math.max(Number.parseInt(c.req.query("shown") ?? "", 10) || step, step), most);

export const formData = (c: Context) =>
  c.get("body" as never) as Record<string, string | string[] | File>;

/** Who is signed in, for each request, and what keeps a form from being sent by anyone else. */
export function adminSession(options: AdminOptions) {
  const { broker, secret } = options;
  const now = options.clock ?? Date.now;
  // Who is signed in, for this request. Every broker call below runs as them, so the broker's
  // permission checks apply to each person, not to one shared owner.
  const signedIn = new AsyncLocalStorage<Principal>();
  const me = (): Principal => {
    const p = signedIn.getStore();
    if (!p)
      throw new ContentFlurryError("CF-AUTH001", {
        principal: "Nobody",
        action: "use the admin",
        permission: "a session",
      });
    return p;
  };
  const manages = () => {
    const p = signedIn.getStore();
    return Boolean(p && broker.may(p, "write", "settings"));
  };
  const publicOrigin = options.publicUrl ? new URL(options.publicUrl).origin : undefined;
  const originOf = (c: Context) => publicOrigin ?? new URL(c.req.url).origin;
  const cookieOpts = {
    httpOnly: true,
    // Over https the session cookie is never sent on a plain http request.
    secure: publicOrigin?.startsWith("https:") ?? false,
    sameSite: "Strict" as const,
    path: "/",
    maxAge: sessionDays * 86_400,
  };
  const csrf = (c: Context) =>
    // From who it is and when their session began, so pages left open still work after confirming.
    sign(secret, `csrf:${broker.sessions.name(getCookie(c, sessionCookie) ?? "")}`).slice(0, 32);

  return { options, broker, signedIn, manages, me, csrf, now, originOf, cookieOpts, secret };
}
