import type { Principal } from "../access/principal.ts";
import { part } from "../collections/settings.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import { openPassword, sealPassword } from "../security/sealed-password.ts";
import type { CdnAccount } from "./broker/types.ts";
import type { BrokerHost } from "./members.ts";

/** Letting Cloudflare keep copies of pages (D-129). */
export class Cdn {
  private readonly host: BrokerHost;

  constructor(host: BrokerHost) {
    this.host = host;
  }

  /** People who manage the site, and only once they've confirmed it's them. */
  checkMayChange(p: Principal): void {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "set up Cloudflare",
      person: true,
      confirm: true,
    });
  }

  /** How Cloudflare is set up, without the token, or null while it's off. */
  get(p: Principal): { zone: string; problem: string | null } | null {
    this.host.allow(p, {
      can: "see",
      table: "settings",
      to: "see how Cloudflare is set up",
      person: true,
    });
    const row = this.row();
    return row ? { zone: row.zone, problem: row.problem } : null;
  }

  /** What to try before saving. An empty token means the saved one, which only ever goes to Cloudflare. */
  toTry(p: Principal, siteSecret: string, input: CdnAccount): CdnAccount {
    this.checkMayChange(p);
    const stop = (reason: string) => new ContentFlurryError("CF-CDN001", { reason });
    const zone = input.zone.trim().toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(zone))
      throw stop("the Zone ID has 32 characters, only numbers and the letters a to f");
    const row = this.row();
    const token =
      input.token.trim() || (row && openPassword(siteSecret, row.token, "cdn-token")) || "";
    if (!token)
      throw stop(
        row ? "paste the token again, because the saved one can't be read" : "it needs the token",
      );
    if (!/^[\w-]{20,200}$/.test(token))
      throw stop("that isn't a whole token. It has only letters, numbers, dashes and underscores");
    return { zone, token };
  }

  save(p: Principal, siteSecret: string, input: CdnAccount): void {
    const { zone, token } = this.toTry(p, siteSecret, input);
    const before = this.row();
    this.host.change(() => {
      part(this.host.db, "cdn").save({
        zone,
        token: sealPassword(siteSecret, token, "cdn-token"),
      });
      this.host.audit(
        p,
        "cdn.save",
        "cdn",
        before ? "Changed how Cloudflare is set up" : "Let Cloudflare keep copies of pages",
      );
    });
  }

  remove(p: Principal): void {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "turn Cloudflare off",
      person: true,
    });
    this.host.change(() => {
      part(this.host.db, "cdn").remove();
      this.host.audit(p, "cdn.remove", "cdn", "Stopped letting Cloudflare keep copies of pages");
    });
  }

  /** Whether pages may be kept by Cloudflare. Asked for every page, so it doesn't open the token. */
  isOn(): boolean {
    return this.row() !== null;
  }

  /** For telling Cloudflare what changed only, never for a page. */
  account(siteSecret: string): CdnAccount | { problem: string } | null {
    const row = this.row();
    if (!row) return null;
    const token = openPassword(siteSecret, row.token, "cdn-token");
    return token === null
      ? {
          problem:
            "The saved token can't be read, because the site's secret changed. Paste it again",
        }
      : { zone: row.zone, token };
  }

  /** Why Cloudflare couldn't be told about a change, or null once it was. */
  record(problem: string | null): void {
    if (this.row()?.problem !== problem) part(this.host.db, "cdn").set({ problem });
  }

  private row() {
    return part(this.host.db, "cdn").get();
  }
}
