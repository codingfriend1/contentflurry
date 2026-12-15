import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { ContentFlurryError, isPublicAddress } from "@contentflurry/core";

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
export async function checkPublicUrl(raw: string, lookup: Lookup = systemLookup): Promise<URL> {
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
  return url;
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
      const url = await checkPublicUrl(current, options.lookup);
      // shortcut: the address is checked, then fetch resolves the name again. A DNS server that
      // changes its answer in between could still reach a private address; pinning the address
      // needs a custom agent and comes with the plugin host's outbound requests.
      const res = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": "ContentFlurry-importer", Accept: "*/*" },
      });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel();
        current = new URL(location, url).toString();
        continue;
      }
      return {
        url: url.toString(),
        status: res.status,
        headers: res.headers,
        bytes: await readCapped(res, maxBytes, current),
      };
    }
    throw new ContentFlurryError("CF-IMP002", {
      url: start,
      reason: "it redirects too many times",
    });
  };
}

async function readCapped(res: Response, maxBytes: number, url: string): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  const tooBig = () =>
    new ContentFlurryError("CF-IMP003", { url, max: String(Math.round(maxBytes / 1024 / 1024)) });
  if (declared > maxBytes) {
    await res.body?.cancel();
    throw tooBig();
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of res.body ?? []) {
    total += chunk.byteLength;
    if (total > maxBytes) throw tooBig();
    chunks.push(chunk);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
