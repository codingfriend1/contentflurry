import { createHash } from "node:crypto";
import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { VoterKey } from "./insights.ts";
import type { BrokerHost } from "./members.ts";

/**
 * What a plugin keeps for one visitor who hasn't signed in, such as their cart (D-208). It's found by
 * the same number in their browser as what they press, scrambled differently for each plugin and name, so
 * nobody can tell that two belong to the same person. It goes a set number of days after it last
 * changed, and isn't in backups.
 */

/** For one name. A cart with more is more likely a mistake. */
export const mostRemembered = 10_000;
/** The longest a plugin may keep something. */
export const mostRememberedDays = 90;

export class Remembered {
  private readonly host: BrokerHost;

  constructor(host: BrokerHost) {
    this.host = host;
  }

  /** What was kept for this visitor, or null. */
  recall(p: Principal, name: string, voter: VoterKey): unknown {
    const plugin = pluginOf(p);
    const row = this.host.db.pluginRemembered
      .find({ plugin, name, visitor: scrambled(voter, plugin, name) })
      .first();
    return row && row.expiresAt > this.host.now() ? row.value : null;
  }

  /** Keep this for the visitor for `days` from now, or forget it with null. */
  remember(p: Principal, name: string, voter: VoterKey, value: unknown, days: number): void {
    const plugin = pluginOf(p);
    const here = { plugin, name, visitor: scrambled(voter, plugin, name) };
    if (value === null || value === undefined) {
      this.host.db.pluginRemembered.find(here).remove();
      return;
    }
    const text = JSON.stringify(value);
    if (text === undefined || text.length > mostRemembered)
      throw new ContentFlurryError("CF-PLG019", {
        reason: `keep up to ${mostRemembered} characters of data, such as a list of ids`,
      });
    const until = Date.parse(this.host.now()) + Math.min(days, mostRememberedDays) * 86_400_000;
    this.host.db.pluginRemembered.put({
      ...here,
      value: JSON.parse(text) as unknown,
      expiresAt: new Date(until).toISOString(),
    });
  }

  /** Forget what's past its days. Returns how many went. */
  prune(): number {
    return this.host.db.pluginRemembered.find({ expiresAt: { $lte: this.host.now() } }).remove();
  }
}

const scrambled = (voter: VoterKey, plugin: string, name: string) =>
  createHash("sha256")
    .update([voter, plugin, "remembered", name].join("\n"))
    .digest("base64url")
    .slice(0, 22);

function pluginOf(p: Principal): string {
  if (p.kind !== "plugin") throw new Error("Only a plugin remembers things for visitors.");
  return p.id;
}
