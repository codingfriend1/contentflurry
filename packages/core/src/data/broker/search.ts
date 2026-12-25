import { SearchIndex } from "../search-index.ts";
import { Reading } from "./reading.ts";

/** The search index, and the cache tags of everything a change shows on. */
export abstract class Search extends Reading {
  /** Full-text search of published pages. */
  readonly search = new SearchIndex({
    ...this.context(),
    types: this.types,
    defaultLocale: this.defaultLocale,
    collected: (type) => this.collectedTypes.has(type),
    load: (id, which) => this.load(id, which),
    row: (id) => this.row(id),
    titleOf: (type) => this.titleOf(type),
    holds: (p, op, on) => this.decisions.holds(p, op, on),
    openIds: (p, types, locale) =>
      types.flatMap((type) =>
        this.unlessRefused(() =>
          this.asKind(p, type, "live").find({ query: { locale }, fields: { id: true } }),
        ).map((item) => String(item.id)),
      ),
    readable: (p, item, live) => this.decisions.readable(p, item, live),
    opensAPage: (read, type) => this.decisions.opensAPage(read, type),
    view: (p, doc) => this.view(p, doc),
    sensitiveIn: (type) => this.decisions.sensitiveIn(type),
  });

  protected emit(type: string, id: string): void {
    this.changes++;
    this.tx(() => {
      const before = this.search.nameFound(id);
      this.search.index(id);
      if (this.search.nameFound(id) !== before) this.search.renameLinked(id);
    });
    // An address may have come or gone. A page found at its own address isn't tagged `paths`: no other
    // item can take that address, and a change to the item itself is `doc:` (D-194).
    this.emitTags([`doc:${id}`, `type:${type}`, "paths", "search"]);
  }
}
