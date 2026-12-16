import { type Principal, sign, signedToken } from "@contentflurry/core";

// shortcut: a small server-rendered admin with plain forms, English only. The React admin (D-009)
// and i18n (invariant 12) replace it after the slice.

export const ownerPrincipal: Principal = {
  id: "user:owner",
  kind: "user",
  name: "Site owner",
  roles: ["owner"],
};

export const sessionCookie = "cf_session";
const loginMinutes = 10;

/** A one-time sign-in link. `next` is an admin path to land on, such as `/admin/import`. */
export function createLoginLink(
  secret: string,
  siteUrl: string,
  now = Date.now(),
  next = "/admin",
  /** Who makes it: the owner, at the command line, or Claude. */
  by: "owner" | "agent" = "owner",
): string {
  const nonce = sign(secret, `nonce:${now}:${Math.random()}`).slice(0, 16);
  const link = `${siteUrl}/admin/login?n=${nonce}&t=${signedToken(secret, loginPurpose[by], nonce, now + loginMinutes * 60_000)}`;
  return next === "/admin" ? link : `${link}&next=${encodeURIComponent(next)}`;
}

export const loginPurpose = { owner: "login", agent: "login-agent" } as const;
