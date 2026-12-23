import { isIP } from "node:net";
import { isPublicAddress } from "@contentflurry/outbound";

/**
 * Which address a request came from, for limits and for spotting trouble. `forwarded` is the
 * `X-Forwarded-For` header and `peer` is whoever opened the connection.
 *
 * A visitor can send that header too, and every proxy adds the address it saw at the end, so it's
 * read from the end. Private addresses are the site's own proxies. `proxies` is how many more to
 * pass over that have a public address, such as a content delivery network. "local" when there's
 * nobody from outside.
 */
export function visitorAddress(
  forwarded: string | undefined,
  peer: string | undefined,
  proxies = 0,
): string {
  let found = "local";
  let left = proxies;
  for (const part of [...(forwarded ?? "").split(","), peer ?? ""].reverse()) {
    const ip = part
      .trim()
      .replace(/^\[(.*)\](?::\d+)?$/, "$1")
      .replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, "$1")
      .replace(/^::ffff:(?=\d+\.)/i, "");
    if (!ip) continue;
    // Not an address, so nothing before it can be believed either.
    if (!isIP(ip)) break;
    if (!isPublicAddress(ip)) continue;
    found = ip;
    if (left-- <= 0) break;
  }
  return isIP(found) === 6 ? network(found) : found;
}

/** One visitor is given a whole /64 of IPv6 addresses, so counting single ones would miss them. */
function network(ip: string): string {
  // The URL parser writes every form of an address in the same way.
  const [start = "", end] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split("::");
  const groups = start.split(":").filter(Boolean);
  const after = end?.split(":").filter(Boolean) ?? [];
  while (groups.length + after.length < 8) groups.push("0");
  return `${[...groups, ...after].slice(0, 4).join(":")}::`;
}
