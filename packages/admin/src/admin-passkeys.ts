import { isContentFlurryError } from "@contentflurry/core";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { deviceOf } from "./device.ts";
import { sessionCookie } from "./login-link.ts";
import { passkeyRequests } from "./passkey-requests.ts";
import { from } from "./session.ts";
import type { Session } from "./tools.ts";

// Only admin pages, so a crafted link can't send a signed-in owner somewhere else.
export const safeNext = (next: string | undefined) =>
  next && /^\/admin(\/[\w-]+)*$/.test(next) ? next : "/admin";

export const stoppedHelp = "Your access is paused or has ended. Ask the site owner or a manager.";

/** Passkeys of the people who run the site. */
export function adminPasskeys({ broker, now, originOf, cookieOpts, me, secret }: Session) {
  const token = (c: Context) => getCookie(c, sessionCookie) ?? "";
  const keep = (c: Context, session: string) => setCookie(c, sessionCookie, session, cookieOpts);
  return passkeyRequests({
    path: "/admin/passkey",
    cookie: "cf_passkey",
    store: broker,
    now,
    originOf,
    site: () => "ContentFlurry",
    who: (c) => ({ ...me(), fresh: broker.sessions.isFresh(token(c)) }),
    signIn(c, key) {
      try {
        keep(c, broker.passkeys.signIn(key.credentialId, key.counter, deviceOf(c), from(c)));
        return "/admin";
      } catch (err) {
        if (!isContentFlurryError(err, "CF-AUTH012")) throw err;
        broker.sessions.failed(
          "Someone whose access is paused or has ended tried to sign in",
          from(c),
        );
        return { refused: stoppedHelp };
      }
    },
    confirm(c, key) {
      keep(c, broker.sessions.confirm(token(c), key.credentialId, key.counter));
      return "/admin/account";
    },
    // Only this change: the session isn't confirmed for others, as Claude may be clicking in it (D-250).
    approve(c, key, about, typed) {
      broker.sessions.usedFor(token(c), key.credentialId, key.counter);
      const asked = broker.approvals.find(me()).find((a) => a.fingerprint === about);
      broker.approvals.approve(me(), about, typed, { secret, host: new URL(originOf(c)).hostname });
      // Backups off the server show the recovery key next, which only the person sees.
      return asked?.action === "offsite.save" ? "/admin/backups" : "/admin/approvals?done=approved";
    },
    add: (_, key) => broker.passkeys.create(me(), key),
    added: (next) => (next ? safeNext(next) : "/admin/account"),
    unknown: "That passkey isn't set up for this site. Ask the owner for a sign-in link.",
    limited: (ip) =>
      broker.recordSecurity({
        action: "request.limited",
        summary: "Too many tries: passkey sign-in",
        ip,
      }),
  });
}
