import { Counter, problemFor } from "@contentflurry/core";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { Passkeys, type Relying } from "./passkeys.ts";
import { from, json, problem } from "./session.ts";
import type { Session } from "./tools.ts";

const handleCookie = "cf_passkey";
const path = "/admin/passkey";

/** What signing in and confirming with a passkey share. */
export function passkeyTools(admin: Session) {
  const { broker, now, originOf, cookieOpts } = admin;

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

  /** The answer for someone who tried too often, or nothing. */
  const tooMany = (c: Context) => {
    if (!passkeys.limited(from(c))) return;
    noteLimited(c, "passkey sign-in");
    return problem(c, problemFor(429, "Too many tries. Please wait ten minutes."));
  };

  /** Send the browser what it needs to ask for a passkey, and remember which question this was. */
  const askBrowser = (c: Context, asked: { options: unknown; handle: string }) => {
    setCookie(c, handleCookie, asked.handle, {
      httpOnly: true,
      secure: cookieOpts.secure,
      sameSite: "Strict",
      path,
      maxAge: 300,
    });
    return json(c, { options: asked.options, handle: "" });
  };
  /** Which question the browser is answering, and its answer. A question can be answered once. */
  const browserAnswer = (c: Context, credential: unknown) => {
    const handle = getCookie(c, handleCookie) ?? "";
    deleteCookie(c, handleCookie, { path });
    let response: unknown;
    try {
      response = JSON.parse(String(credential ?? ""));
    } catch {}
    return { handle, response: response as never };
  };

  return { passkeys, tooMany, askBrowser, browserAnswer, rp };
}
