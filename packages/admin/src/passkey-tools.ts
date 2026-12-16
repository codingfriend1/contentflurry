import { Counter } from "@contentflurry/core";
import type { Context } from "hono";
import { Passkeys, type Relying } from "./passkeys.ts";
import { from } from "./session.ts";
import type { Session } from "./tools.ts";

export const handleCookie = "cf_passkey";

/** What signing in and confirming with a passkey share. */
export function passkeyTools(admin: Session) {
  const { broker, now, originOf } = admin;

  const passkeys = new Passkeys(broker, now);
  const rp = (c: Context): Relying => {
    const url = new URL(originOf(c));
    return { rpID: url.hostname, origin: url.origin };
  };
  // A refused burst is recorded once per address every ten minutes, so an attack can't flood the log.
  const limitNoted = new Counter(1, 10 * 60_000);
  const noteLimited = (c: Context, what: string) => {
    const ip = from(c);
    if (limitNoted.full(ip, now())) return;
    limitNoted.add(ip, now());
    broker.recordSecurity({ action: "request.limited", summary: `Too many tries: ${what}`, ip });
  };

  return { passkeys, noteLimited, rp };
}
