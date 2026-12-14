import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { ContentFlurryError } from "@contentflurry/core";

export interface FetchResult {
  url: string;
  status: number;
  headers: Headers;
  bytes: Uint8Array;
}

/** Fetches one URL from the public internet. Tests pass a fake. */
export type Fetcher = (url: string, options: { maxBytes: number }) => Promise<FetchResult>;

// Addresses a URL from an import must never reach: this machine, the local network and
// cloud metadata endpoints. Otherwise an import could read services that aren't public.
const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 127],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["64:ff9b::", 96],
  ["2001:db8::", 32],
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

export function isPublicAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isPublicAddress(mapped[1] as string);
  const family = isIP(ip);
  if (family === 0) return false;
  return !blocked.check(ip, family === 4 ? "ipv4" : "ipv6");
}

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
