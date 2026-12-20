import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import type { Database } from "./database.ts";
import type { BrokerHost } from "./members.ts";
import { prefixProblem } from "./prefix.ts";

interface AddressHost extends BrokerHost {
  /** Where each kind's pages are unless the owner chose otherwise. */
  usualPrefixes: ReadonlyMap<string, string>;
  chosenPrefixes(): ReadonlyMap<string, string>;
  forgetPrefixes(): void;
  one(type: string): string;
  changed(tags: string[]): void;
}

/** Where each kind of page lives, such as posts under `blog`. */
export class Addresses {
  private readonly host: AddressHost;

  constructor(host: AddressHost) {
    this.host = host;
  }

  /** Where each kind of page lives, e.g. posts under `blog`. Pages themselves are always at the top. */
  find(p: Principal): { type: string; prefix: string; chosen: boolean }[] {
    this.host.allow(p, {
      can: "see",
      table: "settings",
      to: "see where each kind of page lives",
      person: true,
    });
    const chosen = this.host.chosenPrefixes();
    return [...this.host.usualPrefixes].map(([type, usual]) => ({
      type,
      prefix: chosen.get(type) ?? usual,
      chosen: chosen.has(type),
    }));
  }

  /**
   * Change where kinds of pages live, e.g. posts from `blog` to `articles`. Live pages move at once
   * and their old addresses redirect. An empty prefix puts them at the top, like pages.
   */
  update(p: Principal, prefixes: Record<string, string>): { moved: number } {
    this.host.allow(p, {
      can: "write",
      table: "settings",
      to: "change where pages live",
      person: true,
    });
    const changes: { type: string; prefix: string }[] = [];
    for (const { type, prefix: now } of this.find(p)) {
      if (prefixes[type] === undefined) continue;
      const prefix = prefixes[type]
        .trim()
        .replace(/^\/+|\/+$/g, "")
        .toLowerCase();
      const reason = prefixProblem(prefix);
      if (reason) throw new ContentFlurryError("CF-RED002", { prefix, reason });
      if (prefix !== now) changes.push({ type, prefix });
    }
    const unknown = Object.keys(prefixes).find((type) => !this.host.usualPrefixes.has(type));
    if (unknown)
      throw new ContentFlurryError("CF-DOC005", {
        type: unknown,
        known: [...this.host.usualPrefixes.keys()].join(", "),
      });
    if (!changes.length) return { moved: 0 };
    for (const { type } of changes)
      this.host.allow(p, { can: "publish", table: type, to: `move every ${this.host.one(type)}` });

    const moves: { id: string; locale: string; from: string; to: string }[] = [];
    this.host.change(() => {
      for (const { type, prefix } of changes) {
        const live = this.host.db.ask<{ path: string; locale: string; id: string }>(
          "SELECT r.path, r.locale, r.document_id AS id FROM routes r JOIN documents d ON d.id = r.document_id WHERE d.type = ?",
          type,
        );
        // The last part stays as it is: it's the published slug, whatever a draft says.
        for (const { id, locale, path } of live) {
          const to = `/${[prefix, path.slice(path.lastIndexOf("/") + 1)].filter(Boolean).join("/")}`;
          moves.push({ id, locale, from: path, to });
        }
        this.host.db.addresses.put({ type, prefix });
      }
      moveRoutes(this.host.db, moves);
      for (const { type, prefix } of changes)
        this.host.audit(
          p,
          "addresses.set",
          `type:${type}`,
          `Moved every ${this.host.one(type)} to /${prefix}${prefix ? "/" : ""}…`,
        );
    });
    this.host.forgetPrefixes();
    // Any page can link to one that moved.
    this.host.changed([
      "routes",
      "search",
      ...changes.map((c) => `type:${c.type}`),
      ...moves.map((m) => `doc:${m.id}`),
    ]);
    return { moved: moves.length };
  }
}

/** Move live pages, with a redirect from each old address. */
export function moveRoutes(
  db: Database,
  moves: readonly { id: string; locale: string; from: string; to: string }[],
): void {
  // All leave before any arrives, so two kinds can swap places.
  for (const m of moves) db.routes.find({ documentId: m.id }).remove();
  for (const { to: path, locale, id } of moves) {
    if (db.routes.find({ path, locale }).any()) throw new ContentFlurryError("CF-RED003", { path });
    db.routes.add({ path, locale, documentId: id });
  }
  // Redirects stay one hop long, and none leads away from a live page.
  const key = (path: string, locale: string) => `${locale} ${path}`;
  const moved = new Map(moves.map((m) => [key(m.from, m.locale), m.to]));
  for (const { fromPath, locale, toPath } of db.redirects.all()) {
    const to = moved.get(key(toPath, locale));
    if (to) db.redirects.find({ fromPath, locale }).set({ toPath: to });
  }
  for (const { from, locale, to } of moves)
    db.redirects.put({ fromPath: from, locale, toPath: to, status: 301 });
  db.exec(
    "DELETE FROM redirects WHERE EXISTS (SELECT 1 FROM routes r WHERE r.path = redirects.from_path AND r.locale = redirects.locale)",
  );
}
