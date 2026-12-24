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
    const rows = this.host.asPerson(p).content.redirects.find({
      query: { locale: this.host.defaultLocale },
      sort: { fromPath: 1 },
      limit: 10000,
    });
    return rows.map((r) => ({ from: r.fromPath, to: r.toPath, status: r.status }));
  }

  /** Send visitors of `from` to `to`, e.g. an address from an old site. */
  save(p: Principal, from: string, to: string, status: 301 | 302 = 301): void {
    const redirects = this.host.asPerson(p).content.redirects;
    const bad = (reason: string) => new ContentFlurryError("CF-RED001", { from, to, reason });
    const isPath = (path: string) => /^\/(?!\/)/.test(path) && !/[\s\\]/.test(path);
    if (!isPath(from) || !isPath(to)) throw bad("both must be paths on this site");
    if (from === to) throw bad("it would point to itself");
    const locale = this.host.defaultLocale;
    const onward = redirects.get({ fromPath: to, locale });
    if (onward) to = onward.toPath;
    if (from === to) throw bad("it would point to itself");
    this.host.change(() => {
      // Keep redirects one hop long: anything that pointed at `from` now goes straight to `to`.
      redirects.update({ toPath: from, locale }, { toPath: to });
      if (redirects.get({ fromPath: from, locale }))
        redirects.update({ fromPath: from, locale }, { toPath: to, status });
      else redirects.create({ fromPath: from, locale, toPath: to, status });
      this.host.audit(p, "redirect.set", from, `Redirected ${from} to ${to}`);
    });
    this.host.changed(["routes"]);
  }
}
