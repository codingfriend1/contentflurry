import type { ActivityEntry, Logger } from "@contentflurry/core";
import { logRequests, requestIdNow } from "@contentflurry/middleware";
import type { Context } from "hono";

/**
 * The path for a log line: never the query, and never the secret part of an invite link, which
 * would let anyone who reads the log use it.
 */
export const loggedPath = (c: Context) =>
  new URL(c.req.url).pathname.replace(/^(\/admin\/invite\/)[^/]+/i, "$1[hidden]");

/** One line per request, with the secret part of an invite link hidden. */
export const logEachRequest = (log: Logger) => logRequests(log, { path: loggedPath });

const security =
  /^(signin|signout|request\.|person\.signOut|passkey\.|person\.(role|remove|pause)|roles?\.|team\.|principal\.)/;
const refused = /^(signin\.failed|request\.)/;

/** Every activity entry in the server log too, so auditors can keep the trail with their other logs. */
export function logActivity(log: Logger): (entry: ActivityEntry) => void {
  return (entry) => {
    const kind = security.test(entry.action) ? "security" : "audit";
    log[refused.test(entry.action) ? "warn" : "info"](entry.summary, {
      event: `${kind}.${entry.action}`,
      actor: entry.principalId,
      ...(entry.forId ? { for: entry.forId } : {}),
      ...(entry.target ? { target: entry.target } : {}),
      ...(entry.ip ? { ip: entry.ip } : {}),
      at: entry.at,
      seal: entry.seal,
      requestId: requestIdNow(),
    });
  };
}
