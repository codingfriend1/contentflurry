import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The env secret wins; otherwise one is generated once and kept in the data folder, readable only by the owner. */
export function ensureSecret(dataDir: string, fromEnv: string | undefined): string {
  if (fromEnv) return fromEnv;
  const file = join(dataDir, "secret.key");
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  const secret = randomBytes(32).toString("base64url");
  writeFileSync(file, secret, { mode: 0o600 });
  chmodSync(file, 0o600);
  return secret;
}

export function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function verify(secret: string, payload: string, signature: string): boolean {
  const expected = Buffer.from(sign(secret, payload));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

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

/**
 * The address of a draft's preview, carrying who made it: the link works only while that person, or
 * Claude, can still open the draft (see `Previews.works`).
 */
export function previewPath(
  secret: string,
  id: string,
  makerId: string,
  expiresAt: number,
): string {
  const query = new URLSearchParams({
    by: makerId,
    token: signedToken(secret, "preview", `${id}:${makerId}`, expiresAt),
  });
  return `/_preview/${id}?${query}`;
}
