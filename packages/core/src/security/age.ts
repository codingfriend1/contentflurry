import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * The age file format (age-encryption.org/v1) with X25519 keys, on Node's own cryptography. Whoever
 * holds the recipient ("age1…") can lock a file, and only the identity ("AGE-SECRET-KEY-1…") opens it.
 * A published format means a backup can be opened with the `age` program, without ContentFlurry.
 */
const intro = "age-encryption.org/v1";
const chunkSize = 64 * 1024;
const tagSize = 16;
const secretPrefix = "age-secret-key-";
// Node reads keys in these standard wrappers; the 32 bytes of the key come last.
const pkcs8 = Buffer.from("302e020100300506032b656e04220420", "hex");
const spki = Buffer.from("302a300506032b656e032100", "hex");

/** A file that can't be opened: another key, or it was changed or cut short. */
export class AgeError extends Error {}

export interface AgeKeys {
  /** Locks files. Not secret, but worth keeping private: with it someone could make a fake one. */
  recipient: string;
  /** Opens them. */
  identity: string;
}

export function newAgeKeys(): AgeKeys {
  const { privateKey } = generateKeyPairSync("x25519");
  const raw = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
  const identity = bech32(secretPrefix, raw).toUpperCase();
  return { identity, recipient: recipientOf(identity) as string };
}

/** The recipient that goes with an identity, or null if what was typed isn't one. */
export function recipientOf(identity: string): string | null {
  const raw = keyBytes(secretPrefix, identity);
  if (!raw) return null;
  const key = createPublicKey(privateKey(raw));
  return bech32("age", key.export({ format: "der", type: "spki" }).subarray(-32));
}

export async function* ageEncrypt(
  source: AsyncIterable<Uint8Array>,
  recipient: string,
): AsyncGenerator<Buffer> {
  const to = keyBytes("age", recipient);
  if (!to) throw new AgeError("Not an age recipient");
  const fileKey = randomBytes(16);
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const share = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const shared = diffieHellman({ privateKey, publicKey: publicKeyOf(to) });
  const wrapped = seal(wrapKey(shared, share, to), Buffer.alloc(12), fileKey);
  const head = `${intro}\n-> X25519 ${b64(share)}\n${b64(wrapped)}\n---`;
  const nonce = randomBytes(16);
  yield Buffer.concat([Buffer.from(`${head} ${b64(headerMac(fileKey, head))}\n`), nonce]);
  const key = derive(fileKey, nonce, "payload");
  let n = 0;
  for await (const { chunk, last } of pieces(source, chunkSize))
    yield seal(key, counter(n++, last), chunk);
}

export async function* ageDecrypt(
  source: AsyncIterable<Uint8Array>,
  identity: string,
): AsyncGenerator<Buffer> {
  const raw = keyBytes(secretPrefix, identity);
  if (!raw) throw new AgeError("Not an age identity");
  const input = source[Symbol.asyncIterator]();
  let held: Buffer = Buffer.alloc(0);
  const more = async () => {
    const next = await input.next();
    if (next.done) throw new AgeError("The file is cut short");
    held = Buffer.concat([held, next.value]);
  };
  let end = -1;
  while (end < 0) {
    const mark = held.indexOf("\n---");
    end = mark < 0 ? -1 : held.indexOf("\n", mark + 1);
    if (end >= 0) break;
    if (held.length > 4096) throw new AgeError("Not an age file");
    await more();
  }
  const header = held.subarray(0, end).toString("latin1");
  const m =
    /^age-encryption\.org\/v1\n-> X25519 ([A-Za-z0-9+/]{43})\n([A-Za-z0-9+/]{43})\n--- ([A-Za-z0-9+/]{43})$/.exec(
      header,
    );
  if (!m) throw new AgeError("Not an age file this can read");
  const [share, wrapped, mac] = m.slice(1).map((s) => Buffer.from(s, "base64")) as [
    Buffer,
    Buffer,
    Buffer,
  ];
  const secret = privateKey(raw);
  const mine = createPublicKey(secret).export({ format: "der", type: "spki" }).subarray(-32);
  const shared = diffieHellman({ privateKey: secret, publicKey: publicKeyOf(share) });
  const fileKey = open(wrapKey(shared, share, mine), Buffer.alloc(12), wrapped);
  const head = header.slice(0, header.lastIndexOf(" "));
  if (!timingSafeEqual(mac, headerMac(fileKey, head))) throw new AgeError("The file was changed");
  while (held.length < end + 17) await more();
  const key = derive(fileKey, held.subarray(end + 1, end + 17), "payload");
  const first = held.subarray(end + 17);
  const rest = async function* () {
    if (first.length) yield first;
    for (let next = await input.next(); !next.done; next = await input.next()) yield next.value;
  };
  let n = 0;
  for await (const { chunk, last } of pieces(rest(), chunkSize + tagSize)) {
    const text = open(key, counter(n, last), chunk);
    // The format allows an empty last piece only for an empty file.
    if (!text.length && n) throw new AgeError("The file was changed");
    n++;
    if (text.length) yield text;
  }
}

/** Cut a stream into pieces of one size, saying which is the last. An empty stream is one empty piece. */
async function* pieces(source: AsyncIterable<Uint8Array>, size: number) {
  let parts: Uint8Array[] = [];
  let length = 0;
  for await (const part of source) {
    parts.push(part);
    length += part.length;
    if (length <= size) continue;
    const all = Buffer.concat(parts);
    let at = 0;
    // One piece is always held back, because only then is it known whether it's the last.
    for (; all.length - at > size; at += size)
      yield { chunk: all.subarray(at, at + size), last: false };
    parts = [all.subarray(at)];
    length = all.length - at;
  }
  yield { chunk: Buffer.concat(parts), last: true };
}

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/=+$/, "");
const derive = (key: Uint8Array, salt: Uint8Array, info: string) =>
  Buffer.from(hkdfSync("sha256", key, salt, info, 32));
const wrapKey = (shared: Uint8Array, share: Uint8Array, to: Uint8Array) =>
  derive(shared, Buffer.concat([share, to]), `${intro}/X25519`);
const headerMac = (fileKey: Uint8Array, head: string) =>
  createHmac("sha256", derive(fileKey, Buffer.alloc(0), "header"))
    .update(head)
    .digest();
const privateKey = (raw: Uint8Array) =>
  createPrivateKey({ key: Buffer.concat([pkcs8, raw]), format: "der", type: "pkcs8" });
const publicKeyOf = (raw: Uint8Array) =>
  createPublicKey({ key: Buffer.concat([spki, raw]), format: "der", type: "spki" });

function counter(n: number, last: boolean): Buffer {
  const nonce = Buffer.alloc(12);
  nonce.writeUIntBE(n, 5, 6);
  nonce[11] = last ? 1 : 0;
  return nonce;
}

function seal(key: Uint8Array, nonce: Uint8Array, text: Uint8Array): Buffer {
  const cipher = createCipheriv("chacha20-poly1305", key, nonce, { authTagLength: tagSize });
  return Buffer.concat([cipher.update(text), cipher.final(), cipher.getAuthTag()]);
}

function open(key: Uint8Array, nonce: Uint8Array, sealed: Uint8Array): Buffer {
  if (sealed.length < tagSize) throw new AgeError("The file is cut short");
  const decipher = createDecipheriv("chacha20-poly1305", key, nonce, { authTagLength: tagSize });
  decipher.setAuthTag(sealed.subarray(-tagSize));
  try {
    return Buffer.concat([decipher.update(sealed.subarray(0, -tagSize)), decipher.final()]);
  } catch {
    throw new AgeError("Locked with another key, or changed");
  }
}

// Bech32 (BIP 173): letters that are hard to mix up, with a checksum that catches typing mistakes.
const letters = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function checksum(prefix: string, data: readonly number[]): number {
  const codes = [...prefix].map((c) => c.charCodeAt(0));
  let sum = 1;
  for (const v of [...codes.map((c) => c >> 5), 0, ...codes.map((c) => c & 31), ...data]) {
    const top = sum >>> 25;
    sum = ((sum & 0x1ffffff) << 5) ^ v;
    for (const [i, g] of [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].entries())
      if ((top >> i) & 1) sum ^= g;
  }
  return sum;
}

function regroup(
  data: Iterable<number>,
  from: number,
  to: number,
): { out: number[]; left: number; bits: number } {
  const out: number[] = [];
  let held = 0;
  let bits = 0;
  for (const v of data) {
    held = (held << from) | v;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((held >> bits) & ((1 << to) - 1));
    }
    held &= (1 << bits) - 1;
  }
  return { out, left: held, bits };
}

function bech32(prefix: string, bytes: Uint8Array): string {
  const { out, left, bits } = regroup(bytes, 8, 5);
  if (bits) out.push(left << (5 - bits));
  const sum = checksum(prefix, [...out, 0, 0, 0, 0, 0, 0]) ^ 1;
  for (let i = 5; i >= 0; i--) out.push((sum >> (5 * i)) & 31);
  return `${prefix}1${out.map((v) => letters[v]).join("")}`;
}

/** The 32 bytes of a key, or null. Spaces and line breaks from copying are ignored. */
function keyBytes(prefix: string, typed: string): Buffer | null {
  const text = typed.replace(/\s+/g, "");
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return null;
  const lower = text.toLowerCase();
  if (!lower.startsWith(`${prefix}1`)) return null;
  const data = [...lower.slice(prefix.length + 1)].map((c) => letters.indexOf(c));
  if (data.length !== 58 || data.includes(-1) || checksum(prefix, data) !== 1) return null;
  const { out, left } = regroup(data.slice(0, -6), 5, 8);
  return out.length === 32 && left === 0 ? Buffer.from(out) : null;
}
