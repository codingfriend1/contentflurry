import { createHmac, timingSafeEqual } from "node:crypto";

export function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

/** Whether two secrets are the same, in the same time wherever they differ. */
export function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export const verify = (secret: string, payload: string, signature: string): boolean =>
  sameText(sign(secret, payload), signature);

/** A token proving `subject` for `purpose` until `expiresAt` (ms since epoch): `<expires>.<signature>`. */
export function signedToken(
  secret: string,
  purpose: string,
  subject: string,
  expiresAt: number,
): string {
  return `${expiresAt}.${sign(secret, `${purpose}:${subject}:${expiresAt}`)}`;
}

export function checkToken(
  secret: string,
  purpose: string,
  subject: string,
  token: string,
  now = Date.now(),
): boolean {
  const [exp, sig] = token.split(".");
  const expiresAt = Number(exp);
  if (!sig || !Number.isFinite(expiresAt) || expiresAt < now) return false;
  return verify(secret, `${purpose}:${subject}:${expiresAt}`, sig);
}
