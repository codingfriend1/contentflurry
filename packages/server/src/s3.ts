import { createHash, createHmac } from "node:crypto";
import { lookup as dnsLookup } from "node:dns";
import { type ClientRequest, request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import { isPublicAddress, type StorageTrouble } from "@contentflurry/core";

/**
 * The few S3 requests backups need: put, get, list and delete. Requests are signed as Amazon
 * describes (Signature Version 4), which R2, B2, Wasabi, MinIO and others understand too.
 */
export interface S3Account {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
}

export interface S3Options {
  /** Storage on this computer to use instead of the account's address, for tests. */
  instead?: string;
  /** How long nothing may arrive before giving up. */
  idleMs?: number;
  signal?: AbortSignal;
}

/** Storage said no, or couldn't be reached. The message is fit to show the owner. */
export class StorageError extends Error {
  readonly status: number;
  readonly kind: StorageTrouble["kind"];
  readonly region: string | undefined;
  constructor(
    message: string,
    status = 0,
    kind: StorageTrouble["kind"] = status === 0 ? "busy" : "other",
    region?: string,
  ) {
    super(message);
    this.status = status;
    this.kind = kind;
    this.region = region;
  }
}

const emptyHash = createHash("sha256").digest("hex");
const hmac = (key: string | Buffer, text: string) =>
  createHmac("sha256", key).update(text).digest();
const encode = (text: string) =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** The headers that sign a request. `path` is already percent-encoded. */
export function signRequest(
  account: Pick<S3Account, "region" | "accessKey" | "secretKey">,
  request: {
    method: string;
    host: string;
    path: string;
    query?: Record<string, string>;
    headers?: Record<string, string>;
    bodyHash?: string;
  },
  now = new Date(),
): { headers: Record<string, string>; query: string } {
  const at = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = at.slice(0, 8);
  const bodyHash = request.bodyHash ?? emptyHash;
  const headers: Record<string, string> = {
    ...request.headers,
    host: request.host,
    "x-amz-content-sha256": bodyHash,
    "x-amz-date": at,
  };
  const names = Object.keys(headers).sort();
  const query = Object.entries(request.query ?? {})
    .map(([k, v]) => [encode(k), encode(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const signed = names.join(";");
  const canonical = [
    request.method,
    request.path,
    query,
    ...names.map((n) => `${n}:${headers[n]?.trim()}`),
    "",
    signed,
    bodyHash,
  ].join("\n");
  const scope = `${day}/${account.region}/s3/aws4_request`;
  const text = `AWS4-HMAC-SHA256\n${at}\n${scope}\n${createHash("sha256").update(canonical).digest("hex")}`;
  const key = hmac(
    hmac(hmac(hmac(`AWS4${account.secretKey}`, day), account.region), "s3"),
    "aws4_request",
  );
  const signature = createHmac("sha256", key).update(text).digest("hex");
  return {
    query,
    headers: {
      ...headers,
      Authorization: `AWS4-HMAC-SHA256 Credential=${account.accessKey}/${scope},SignedHeaders=${signed},Signature=${signature}`,
    },
  };
}

class PrivateAddress extends Error {}

export interface S3 {
  put(key: string, body: { size: number; sha256: string; open: () => Readable }): Promise<void>;
  get(key: string): Promise<IncomingMessage>;
  /** Names that start with `prefix`. With `folders`, the folders right under it instead. */
  list(prefix: string, folders?: boolean): Promise<string[]>;
  remove(key: string): Promise<void>;
}

export function s3(account: S3Account, options: S3Options = {}): S3 {
  const allowed = options.instead ? () => true : isPublicAddress;
  const idleMs = options.idleMs ?? 60_000;
  const base = new URL(options.instead ?? account.endpoint);
  // The address is checked where the connection is made, so a name can't lead inside the network.
  const lookup: LookupFunction = (host, how, done) =>
    dnsLookup(host, { ...how, all: true }, (err, found) => {
      if (err) return done(err, "", 0);
      const first = found[0];
      if (!first || !found.every((a) => allowed(a.address)))
        return done(new PrivateAddress(), "", 0);
      if (how.all) done(null, found);
      else done(null, first.address, first.family);
    });

  const once = (
    method: string,
    key: string,
    query: Record<string, string> = {},
    body?: { size: number; sha256: string; open: () => Readable },
  ) =>
    new Promise<IncomingMessage>((settle, reject) => {
      const path = `/${[account.bucket, ...(key ? key.split("/") : [])].map(encode).join("/")}`;
      const signed = signRequest(account, {
        method,
        host: base.host,
        path,
        query,
        ...(body ? { bodyHash: body.sha256 } : {}),
      });
      const ip = base.hostname.replace(/^\[|\]$/g, "");
      if (/^[\d.]+$|:/.test(ip) && !allowed(ip)) return reject(describe(new PrivateAddress()));
      const request: ClientRequest = (base.protocol === "https:" ? httpsRequest : httpRequest)(
        new URL(`${path}${signed.query ? `?${signed.query}` : ""}`, base),
        {
          method,
          headers: { ...signed.headers, ...(body ? { "Content-Length": body.size } : {}) },
          lookup,
          agent: false,
          timeout: idleMs,
          ...(options.signal ? { signal: options.signal } : {}),
        },
        (response) => {
          const status = response.statusCode ?? 0;
          if (status >= 200 && status < 300) return settle(response);
          readText(response, 20_000).then(
            (text) => reject(refusal(status, text)),
            () => reject(refusal(status, "")),
          );
        },
      );
      request.on("timeout", () =>
        request.destroy(new StorageError("The storage stopped answering")),
      );
      request.on("error", (err) => reject(describe(err)));
      if (!body) return request.end();
      const source = body.open();
      source.on("error", (err) => request.destroy(err));
      request.on("close", () => source.destroy());
      source.pipe(request);
    });

  // A dropped connection or a busy server is worth a second and third try; a refusal isn't.
  const ask = async (...args: Parameters<typeof once>): Promise<IncomingMessage> => {
    for (let tries = 1; ; tries++) {
      try {
        return await once(...args);
      } catch (err) {
        const status = err instanceof StorageError ? err.status : -1;
        const again = status === 0 || status === 429 || status >= 500;
        if (!again || tries === 3 || options.signal?.aborted) throw err;
        await new Promise((r) => setTimeout(r, 500 * tries ** 2));
      }
    }
  };

  return {
    async put(key, body) {
      await readText(await ask("PUT", key, {}, body), 20_000);
    },
    get: (key) => ask("GET", key),
    async remove(key) {
      await readText(await ask("DELETE", key), 20_000);
    },
    async list(prefix, folders = false) {
      const found: string[] = [];
      let next: string | undefined;
      do {
        const xml = await readText(
          await ask("GET", "", {
            "list-type": "2",
            prefix,
            ...(folders ? { delimiter: "/" } : {}),
            ...(next ? { "continuation-token": next } : {}),
          }),
          5_000_000,
        );
        const part = folders
          ? /<CommonPrefixes>\s*<Prefix>([^<]*)<\/Prefix>/g
          : /<Key>([^<]*)<\/Key>/g;
        for (const m of xml.matchAll(part)) found.push(plainText(m[1] ?? ""));
        const token = /<NextContinuationToken>([^<]*)</.exec(xml)?.[1];
        next =
          /<IsTruncated>true</.test(xml) && token && found.length < 100_000
            ? plainText(token)
            : undefined;
      } while (next);
      return found;
    },
  };
}

const plainText = (text: string) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, "&");

async function readText(response: IncomingMessage, max: number): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of response) {
    size += part.length;
    if (size > max) throw new StorageError("The storage sent an answer that's too long");
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

/** What a refusal means. The provider's own code is kept for looking it up. */
function refusal(status: number, text: string): StorageError {
  const code = /<Code>([A-Za-z0-9_]{1,60})<\/Code>/.exec(text)?.[1] ?? "";
  const region = /<Region>([a-z0-9-]{1,40})<\/Region>/.exec(text)?.[1];
  const [kind, words] = meaning(status, code, text, region);
  return new StorageError(`${words} (${code || status})`, status, kind, region);
}

function meaning(
  status: number,
  code: string,
  text: string,
  region?: string,
): [StorageTrouble["kind"], string] {
  // R2 says InvalidArgument for a key's ID of the wrong length, and Unauthorized for an unknown one.
  if (
    /InvalidAccessKeyId|Malformed_?Access|^Unauthorized$/.test(code) ||
    (code === "InvalidArgument" && /credential|access key/i.test(text))
  )
    return ["keyId", "The storage doesn't know the key's ID"];
  if (code === "SignatureDoesNotMatch")
    return ["secret", "The secret key doesn't go with the key's ID"];
  if (code === "AuthorizationHeaderMalformed" || code === "PermanentRedirect")
    return ["region", `The region is wrong${region ? `. The storage says it's ${region}` : ""}`];
  if (code === "NoSuchBucket") return ["bucket", "There's no bucket with that name"];
  if (code === "NoSuchKey") return ["other", "The file isn't in the storage"];
  if (code === "RequestTimeTooSkewed") return ["clock", "This server's clock is wrong"];
  if (status === 401 || status === 403)
    return ["refused", "The storage refused. Check that the key may read and write in this bucket"];
  if (status >= 300 && status < 400)
    return ["region", "The storage sent us to another address. Check the address and region"];
  if (status === 429 || status >= 500)
    return ["busy", "The storage has a problem or is too busy right now"];
  return ["other", "The storage answered with an error"];
}

function describe(err: NodeJS.ErrnoException): StorageError {
  if (err instanceof StorageError) return err;
  const code = err.code ?? "";
  const address = (words: string, status = -1) => new StorageError(words, status, "address");
  if (err instanceof PrivateAddress)
    return address("The address leads to this computer or a private network");
  if (code === "ENOTFOUND") return address("The storage address couldn't be found");
  // Cloudflare ends the connection this way for an account that doesn't exist.
  if (code === "EPROTO") return address("The storage doesn't accept connections at this address");
  if (/CERT|SIGNATURE|ALTNAME/.test(code))
    return address("The storage's security certificate isn't valid");
  if (code === "ECONNREFUSED") return address("Nothing is listening at the address", 0);
  return new StorageError("The connection to the storage failed");
}
