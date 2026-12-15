import { isIPv4, isIPv6 } from "node:net";

/**
 * An address with its last part removed: 203.0.113.0 for 203.0.113.77, and the first three groups
 * of an IPv6 address. Enough to tell a burst of attempts from one network apart, without keeping
 * a full IP address, which counts as personal data.
 */
export function shortIp(ip: string): string {
  const raw = ip.trim().replace(/^::ffff:/i, "");
  if (isIPv4(raw)) return raw.replace(/\.\d+$/, ".0");
  if (isIPv6(raw)) {
    const groups = raw.split("::")[0]?.split(":").filter(Boolean) ?? [];
    return `${groups.slice(0, 3).join(":")}::`;
  }
  return raw === "local" ? "local" : "unknown";
}
