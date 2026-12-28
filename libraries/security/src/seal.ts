import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const keyFor = (secret: string, purpose: string) =>
  Buffer.from(hkdfSync("sha256", secret, "", purpose, 32));

/** Lock some text with a key made from a secret, for one purpose. */
export function seal(secret: string, text: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(secret, purpose), iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

/** The text, or null if it was locked with another secret or changed. */
export function open(secret: string, sealed: string, purpose: string): string | null {
  try {
    const all = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", keyFor(secret, purpose), all.subarray(0, 12), {
      authTagLength: 16,
    });
    decipher.setAuthTag(all.subarray(12, 28));
    return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
