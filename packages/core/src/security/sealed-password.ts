import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/** What a saved password is for. Each has a key of its own, so one can't be put in another's place. */
type Purpose = "mail-password" | "offsite-key" | "plugin-key" | "plugin-signing" | "cdn-token";

const keyFor = (siteSecret: string, purpose: Purpose) =>
  Buffer.from(hkdfSync("sha256", siteSecret, "", `contentflurry:${purpose}`, 32));

/** Lock a password with a key from the site's own secret, which isn't in the database or a backup. */
export function sealPassword(
  siteSecret: string,
  password: string,
  purpose: Purpose = "mail-password",
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(siteSecret, purpose), iv);
  const body = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

/** The password, or null if it was locked with another secret or changed. */
export function openPassword(
  siteSecret: string,
  sealed: string,
  purpose: Purpose = "mail-password",
): string | null {
  try {
    const all = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      keyFor(siteSecret, purpose),
      all.subarray(0, 12),
      { authTagLength: 16 },
    );
    decipher.setAuthTag(all.subarray(12, 28));
    return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
