import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { createGunzip } from "node:zlib";
import { ContentFlurryError } from "@contentflurry/core";
import { isPublicAddress } from "@contentflurry/outbound";

export interface FetchResult {
  url: string;
  status: number;
  headers: Headers;
  bytes: Uint8Array;
}

/** Fetches one URL from the public internet. Tests pass a fake. */
export type Fetcher = (url: string, options: { maxBytes: number }) => Promise<FetchResult>;

type Lookup = (host: string) => Promise<string[]>;

const systemLookup: Lookup = async (host) =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** Check that a URL may be fetched: http(s), no credentials, and only public addresses. */
export const checkPublicUrl = async (raw: string, lookup: Lookup = systemLookup): Promise<URL> =>
  (await check(raw, lookup)).url;

/** The same, with the addresses that were checked. */
async function check(raw: string, lookup: Lookup): Promise<{ url: URL; addresses: string[] }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ContentFlurryError("CF-IMP001", { url: raw, reason: "it isn't a web address" });
  }
  const deny = (reason: string) => new ContentFlurryError("CF-IMP001", { url: raw, reason });
  if (url.protocol !== "https:" && url.protocol !== "http:") throw deny("only http and https work");
  if (url.username || url.password)
    throw deny("addresses with a user name or password aren't allowed");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await lookup(host);
  } catch {
    throw deny("the name couldn't be found");
  }
  if (!addresses.length || !addresses.every(isPublicAddress)) {
    throw deny("it points to this computer or a private network");
  }
  return { url, addresses };
}

/** Ask for a URL at the addresses that were checked, so its name can't lead anywhere else by now. */
export function ask(url: URL, addresses: string[], timeoutMs: number): Promise<IncomingMessage> {
  const found = addresses.map((address) => ({ address, family: isIP(address) }));
  return new Promise((answered, failed) => {
    (url.protocol === "https:" ? httpsRequest : httpRequest)(
      url,
      {
        headers: {
          "User-Agent": "ContentFlurry-importer",
          Accept: "*/*",
          "Accept-Encoding": "gzip",
        },
        signal: AbortSignal.timeout(timeoutMs),
        agent: false,
        lookup: (_host, how, done) =>
          how.all ? done(null, found) : done(null, found[0]?.address ?? "", found[0]?.family),
      },
      answered,
    )
      .on("error", failed)
      .end();
  });
}

/**
 * The real fetcher: public addresses only (checked again on every redirect), a time limit and a
 * size cap, so a hostile site can't point the import at private services or exhaust memory.
 */
export function createFetcher(options: { lookup?: Lookup; timeoutMs?: number } = {}): Fetcher {
  const timeoutMs = options.timeoutMs ?? 30_000;
  return async (start, { maxBytes }) => {
    let current = start;
    for (let hop = 0; hop < 6; hop++) {
      const { url, addresses } = await check(current, options.lookup ?? systemLookup);
      const res = await ask(url, addresses, timeoutMs);
      const { location } = res.headers;
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && location) {
        res.destroy();
        current = new URL(location, url).toString();
        continue;
      }
      return {
        url: url.toString(),
        status,
        headers: new Headers(
          Object.entries(res.headers).flatMap(([name, value]) =>
            [value ?? []].flat().map((v): [string, string] => [name, v]),
          ),
        ),
        bytes: await readCapped(res, maxBytes, current),
      };
    }
    throw new ContentFlurryError("CF-IMP002", {
      url: start,
      reason: "it redirects too many times",
    });
  };
}

export async function readCapped(
  res: IncomingMessage,
  maxBytes: number,
  url: string,
): Promise<Uint8Array> {
  const tooBig = () => {
    res.destroy();
    return new ContentFlurryError("CF-IMP003", {
      url,
      max: String(Math.round(maxBytes / 1024 / 1024)),
    });
  };
  if (Number(res.headers["content-length"] ?? 0) > maxBytes) throw tooBig();
  const body =
    res.headers["content-encoding"] === "gzip"
      ? res.on("error", (err) => body.destroy(err)).pipe(createGunzip())
      : res;
  const chunks: Buffer[] = [];
  let total = 0;
  // Counted after unpacking, so a small file can't turn into a huge one.
  for await (const chunk of body as AsyncIterable<Buffer>) {
    total += chunk.byteLength;
    if (total > maxBytes) throw tooBig();
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}
