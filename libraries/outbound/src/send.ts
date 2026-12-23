import { lookup as dnsLookup } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";
import { isPublicAddress } from "./public-address.ts";

export interface OutboundOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  allowed?: (ip: string) => boolean;
  resolve?: typeof dnsLookup;
  /** Read the answer's text, up to this many bytes. Without it, only its status and headers are. */
  maxBytes?: number;
}

export type OutboundResult =
  | { status: number; headers: Record<string, string>; body: string; bytes?: Uint8Array }
  | { problem: string };

export class PrivateAddress extends Error {}

/** Look a name up, and refuse it when any of its addresses isn't allowed. */
export const lookupOf =
  (allowed: (ip: string) => boolean, resolve = dnsLookup): LookupFunction =>
  (host, how, done) =>
    resolve(host, { ...how, all: true }, (err, found) => {
      if (err) return done(err, "", 0);
      const first = found[0];
      if (!first || !found.every((a) => allowed(a.address)))
        return done(new PrivateAddress(), "", 0);
      if (how.all) done(null, found);
      else done(null, first.address, first.family);
    });

/** A plain IP address is never looked up, so it's checked by itself. */
export const refusedIp = (host: string, allowed: (ip: string) => boolean) => {
  const ip = host.replace(/^\[|\]$/g, "");
  return /^[\d.]+$|:/.test(ip) && !allowed(ip);
};

/**
 * Send a request to an address the owner gave or approved. It's checked where the connection is made,
 * so a name that leads somewhere else by then can't reach this computer or its network. Redirects
 * aren't followed.
 */
export function sendOutside(
  url: string,
  message: { method: string; headers: Record<string, string>; body?: string | undefined },
  options: OutboundOptions = {},
): Promise<OutboundResult> {
  const allowed = options.allowed ?? isPublicAddress;
  const limit = options.timeoutMs ?? 15_000;
  const timeout = AbortSignal.timeout(limit);
  const lookup = lookupOf(allowed, options.resolve);
  return new Promise((settle) => {
    const target = new URL(url);
    if (refusedIp(target.hostname, allowed))
      return settle({ problem: describe(new PrivateAddress()) });
    const failed = (err: NodeJS.ErrnoException) =>
      settle({
        problem: timeout.aborted
          ? `It didn't answer within ${Math.max(1, Math.round(limit / 1000))} seconds`
          : describe(err),
      });
    const { body } = message;
    const request = (target.protocol === "https:" ? httpsRequest : httpRequest)(
      target,
      {
        method: message.method,
        headers: {
          ...message.headers,
          ...(body === undefined ? {} : { "Content-Length": Buffer.byteLength(body) }),
        },
        lookup,
        // A new connection every time, so an earlier one can't skip the check above.
        agent: false,
        signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
      },
      (response) => {
        const headers = Object.fromEntries(
          Object.entries(response.headers).flatMap(([name, value]) =>
            typeof value === "string" ? [[name, value]] : [],
          ),
        );
        const answer = (bytes: Buffer) =>
          settle({
            status: response.statusCode ?? 0,
            headers,
            body: bytes.toString("utf8"),
            bytes,
          });
        const max = options.maxBytes;
        if (max === undefined) {
          answer(Buffer.alloc(0));
          response.destroy();
          return;
        }
        const parts: Buffer[] = [];
        let size = 0;
        response.on("data", (part: Buffer) => {
          size += part.length;
          parts.push(part);
          if (size <= max) return;
          settle({ problem: "Its answer is too large" });
          response.destroy();
        });
        response.on("end", () => answer(Buffer.concat(parts)));
        response.on("error", failed);
      },
    );
    request.on("error", failed);
    request.end(body);
  });
}

function describe(err: NodeJS.ErrnoException): string {
  if (err instanceof PrivateAddress)
    return "The address leads to this computer or a private network";
  const code = err.code ?? "";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "The address couldn't be found";
  if (code === "ECONNREFUSED") return "Nothing is listening at the address";
  if (/CERT|SIGNATURE|ALTNAME/.test(code)) return "The address's security certificate isn't valid";
  return "The connection failed";
}
