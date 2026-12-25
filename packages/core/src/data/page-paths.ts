import type { Principal } from "../access/principal.ts";
import type { Doc, DocRow, PathMatch } from "./broker/types.ts";
import type { Database } from "./database.ts";

/** What finding a page by its path needs from the broker. */
export interface PathHost {
  db: Database;
  defaultLocale: string;
  row(id: string): DocRow;
  /** Whether a live page's audience lets `p` open it. */
  opens(p: Principal, row: DocRow): boolean;
  get(p: Principal, id: string): Doc;
}

/** What lives at a path of the site. */
export class PagePaths {
  private readonly host: PathHost;

  constructor(host: PathHost) {
    this.host = host;
  }

  /** The group the page at a path is kept for, if any (D-212). */
  groupAt(path: string, locale = this.host.defaultLocale): string | null {
    const route = this.host.db.routes.find({ path, locale }).first();
    return (
      (route && this.host.db.documents.find({ id: route.documentId }).first()?.forGroup) ?? null
    );
  }

  /** Resolve a public URL path to a published document or a redirect. */
  resolve(p: Principal, path: string, locale = this.host.defaultLocale): PathMatch {
    const route = this.host.db.routes.find({ path, locale }).first();
    const page = route && this.host.row(route.documentId);
    if (page && this.host.opens(p, page))
      return { kind: "document", doc: this.host.get(p, page.id) };
    if (page) return { kind: page.audience === "members" ? "private" : "none" };
    const redirect = this.host.db.redirects.find({ fromPath: path, locale }).first();
    // Going on to a page for the team would tell anyone that it's there.
    const to = redirect && this.host.db.routes.find({ path: redirect.toPath, locale }).first();
    if (to) {
      const target = this.host.row(to.documentId);
      if (target.audience === "team" && !this.host.opens(p, target)) return { kind: "none" };
    }
    return redirect
      ? { kind: "redirect", to: redirect.toPath, status: redirect.status }
      : { kind: "none" };
  }
}
