import { createHash } from "node:crypto";
import { type ClientRequest, request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Readable } from "node:stream";
import { isPublicAddress, lookupOf, PrivateAddress, refusedIp } from "@contentflurry/outbound";
import { AwsV4Signer } from "aws4fetch";

/** What kind of trouble it was, so the right box and advice can be pointed to. */
export type StorageProblem =
  "keyId" | "secret" | "region" | "bucket" | "refused" | "address" | "clock" | "busy" | "other";

/**
 * The few S3 requests backups need: put, get, list and delete. Requests are signed as Amazon
 * describes (Signature Version 4), by aws4fetch, which R2, B2, Wasabi, MinIO and others understand too.
 * They're sent with Node's own requests, so the address is checked where the connection is made.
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

/** Storage said no, or couldn't be reached. The message is fit to show the person who set it up. */
export class StorageError extends Error {
  readonly status: number;
  readonly kind: StorageProblem;
  readonly region: string | undefined;
  constructor(
    message: string,
    status = 0,
    kind: StorageProblem = status === 0 ? "busy" : "other",
    region?: string,
  ) {
    super(message);
    this.status = status;
    this.kind = kind;
    this.region = region;
  }
}

const emptyHash = createHash("sha256").digest("hex");
const encode = (text: string) =>
  encodeURIComponent(text).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * The headers that sign a request, by aws4fetch, and the path and query to send them with. `path` is
 * already percent-encoded. Every header is signed, as in Amazon's own examples.
 */
export async function signRequest(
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
): Promise<{ headers: Record<string, string>; path: string }> {
  const url = new URL(`https://${request.host}${request.path}`);
  url.search = Object.entries(request.query ?? {})
    .map(([k, v]) => `${encode(k)}=${encode(v)}`)
    .sort()
    .join("&");
  const signed = await new AwsV4Signer({
    method: request.method,
    url: url.toString(),
    headers: { ...request.headers, "x-amz-content-sha256": request.bodyHash ?? emptyHash },
    accessKeyId: account.accessKey,
    secretAccessKey: account.secretKey,
    service: "s3",
    region: account.region,
    datetime: now.toISOString().replace(/[-:]|\.\d{3}/g, ""),
    allHeaders: true,
  }).sign();
  return {
    headers: { ...Object.fromEntries(signed.headers), host: request.host },
    path: `${url.pathname}${url.search}`,
  };
}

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
  const lookup = lookupOf(allowed);

  const once = async (
    method: string,
    key: string,
    query: Record<string, string> = {},
    body?: { size: number; sha256: string; open: () => Readable },
  ) => {
    const signed = await signRequest(account, {
      method,
      host: base.host,
      path: `/${[account.bucket, ...(key ? key.split("/") : [])].map(encode).join("/")}`,
      query,
      ...(body ? { bodyHash: body.sha256 } : {}),
    });
    return new Promise<IncomingMessage>((settle, reject) => {
      if (refusedIp(base.hostname, allowed)) return reject(describe(new PrivateAddress()));
      const request: ClientRequest = (base.protocol === "https:" ? httpsRequest : httpRequest)(
        new URL(signed.path, base),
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
  };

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
): [StorageProblem, string] {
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
