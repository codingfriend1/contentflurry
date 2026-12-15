import { BlockList, isIP } from "node:net";

// Addresses the site must never be talked into calling: this machine, the local network and cloud
// metadata services. Anything that fetches or sends to an address someone typed checks here first.
const privateV4 = new BlockList();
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
  privateV4.addSubnet(net, prefix, "ipv4");
}

// Public IPv6 is all in 2000::/3, so that is the only part allowed. Inside it, a few ranges can wrap
// a private IPv4 address (Teredo, 6to4) or are only for examples.
const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
const exceptV6 = new BlockList();
for (const [net, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
] as const) {
  exceptV6.addSubnet(net, prefix, "ipv6");
}

/** Whether an IP address is on the public internet. */
export function isPublicAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isPublicAddress(mapped[1] as string);
  const family = isIP(ip);
  if (family === 4) return !privateV4.check(ip, "ipv4");
  return family === 6 && publicV6.check(ip, "ipv6") && !exceptV6.check(ip, "ipv6");
}
