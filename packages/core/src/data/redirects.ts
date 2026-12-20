import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { BrokerHost } from "./members.ts";

interface RedirectHost extends BrokerHost {
  defaultLocale: string;
  changed(tags: string[]): void;
}

/** Old addresses, and where they lead now. */
export class Redirects {
  private readonly host: RedirectHost;

  constructor(host: RedirectHost) {
    this.host = host;
  }

  /** All redirects, e.g. to find a page's old address. */
  find(p: Principal): { from: string; to: string; status: number }[] {
    this.host.allow(p, { can: "see", table: "redirects", to: "see redirects" });
    const rows = this.host.db.redirects
      .find({ locale: this.host.defaultLocale })
      .oldest("fromPath")
      .limit(10000)
      .all();
    return rows.map((r) => ({ from: r.fromPath, to: r.toPath, status: r.status }));
  }

  /** Send visitors of `from` to `to`, e.g. an address from an old site. */
  save(p: Principal, from: string, to: string, status: 301 | 302 = 301): void {
    this.host.allow(p, { can: "create", table: "redirects", to: "add redirects" });
    const bad = (reason: string) => new ContentFlurryError("CF-RED001", { from, to, reason });
    const isPath = (path: string) => /^\/(?!\/)/.test(path) && !/[\s\\]/.test(path);
    if (!isPath(from) || !isPath(to)) throw bad("both must be paths on this site");
    if (from === to) throw bad("it would point to itself");
    const locale = this.host.defaultLocale;
    const onward = this.host.db.redirects.find({ fromPath: to, locale }).first();
    if (onward) to = onward.toPath;
    if (from === to) throw bad("it would point to itself");
    this.host.change(() => {
      // Keep redirects one hop long: anything that pointed at `from` now goes straight to `to`.
      this.host.db.redirects.find({ toPath: from, locale }).set({ toPath: to });
      this.host.db.redirects.put({ fromPath: from, locale, toPath: to, status });
      this.host.audit(p, "redirect.set", from, `Redirected ${from} to ${to}`);
    });
    this.host.changed(["routes"]);
  }
}
