import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { open, seal, signedToken } from "@contentflurry/security";

// What the site's own secret is used for. It isn't in the database or a backup.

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

/** What a saved password is for. Each has a key of its own, so one can't be put in another's place. */
type Purpose = "mail-password" | "offsite-key" | "plugin-key" | "plugin-signing";

/** Lock a password with a key from the site's secret. */
export const sealPassword = (siteSecret: string, password: string, purpose: Purpose): string =>
  seal(siteSecret, password, `contentflurry:${purpose}`);

/** The password, or null if it was locked with another secret or changed. */
export const openPassword = (siteSecret: string, sealed: string, purpose: Purpose): string | null =>
  open(siteSecret, sealed, `contentflurry:${purpose}`);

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
