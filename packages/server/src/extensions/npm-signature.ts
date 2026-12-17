import { createPublicKey, type KeyObject, verify } from "node:crypto";

/**
 * The keys npm signs packages with, by their id, from https://registry.npmjs.org/-/npm/v1/keys. They're
 * kept here instead of being asked for, because whoever could change what npm answers could change
 * that answer too. When npm gets a new key, add it here: a version without it refuses what's signed
 * with it. The first one signed packages until January 2025.
 */
export const npmKeys: NpmKeys = {
  "SHA256:jl3bwswu80PjjokCgh0o2w5c2U4LhQAE57gj9cz1kzA":
    "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1Olb3zMAFFxXKHiIkQO5cJ3Yhl5i6UPp+IhuteBJbuHcA5UogKo0EWtlWwW6KSaKoTNEYL7JlCQiVnkhBktUgg==",
  "SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U":
    "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEY6Ya7W++7aUPzvMTrezH6Ycx3c+HOKYCcNGybJZSCJq/fd7Qa8uuAKtdIkUQtQiEKERhAmE5lMMJhP8OkDOa2g==",
};
export type NpmKeys = Readonly<Record<string, string>>;

/**
 * Whether npm signed this version of a package with this checksum. A checksum alone only says that a
 * file arrived whole, since it comes from the same place as the file. `new key` is npm's own newer
 * key, or someone else's: nobody can tell from here.
 */
export function npmSigned(
  it: { name: string; version: string; integrity: string; signatures: unknown },
  keys: NpmKeys = npmKeys,
): "yes" | "no" | "new key" {
  const signed = Buffer.from(`${it.name}@${it.version}:${it.integrity}`);
  let answer: "no" | "new key" = "no";
  for (const one of Array.isArray(it.signatures) ? it.signatures.slice(0, 10) : []) {
    const { keyid, sig } = (one ?? {}) as { keyid?: unknown; sig?: unknown };
    if (typeof keyid !== "string" || typeof sig !== "string") continue;
    const key = Object.hasOwn(keys, keyid) ? keys[keyid] : undefined;
    if (!key) answer = "new key";
    else if (verify("sha256", signed, publicKey(key), Buffer.from(sig, "base64"))) return "yes";
  }
  return answer;
}

const publicKey = (key: string): KeyObject =>
  createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
