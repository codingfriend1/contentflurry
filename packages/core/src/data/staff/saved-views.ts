import type { Principal } from "../../access/principal.ts";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import { uuidv7 } from "../broker/helpers.ts";
import type { SavedView } from "../broker/types.ts";
import type { BrokerHost } from "../members.ts";

interface ViewHost extends BrokerHost {
  typeDef(type: string): unknown;
  /** Refuse someone who may see no drafts of this kind. */
  mayList(p: Principal, type: string): void;
  managesPeople(p: Principal): boolean;
}

/** For one list and one person, so the row above it stays readable. */
const mostViews = 20;

/** The views of a list in the admin that someone keeps: what it's filtered and sorted by. */
export class SavedViews {
  private readonly host: ViewHost;

  constructor(host: ViewHost) {
    this.host = host;
  }

  /** The views of a list that a person has: their own, then the ones shared with everyone. */
  find(p: Principal, type: string): SavedView[] {
    if (p.kind !== "user") return [];
    // Only these two, though the owner's role could open everyone's: someone's own view is theirs.
    const rows = this.views(p).find({
      query: [
        { type, principalId: p.id },
        { type, shared: true },
      ],
    });
    const manages = this.host.managesPeople(p);
    return rows
      .sort((a, b) => Number(a.shared) - Number(b.shared) || a.id.localeCompare(b.id))
      .map((r) => ({
        id: r.id,
        name: r.name,
        query: r.query,
        shared: r.shared,
        mine: r.principalId === p.id || manages,
      }));
  }

  /** Keep a view. One of theirs with the same name is replaced. Opening it never shows more than the list itself would. */
  save(p: Principal, type: string, view: { name: string; query: string; shared: boolean }): void {
    this.host.typeDef(type);
    this.host.mayList(p, type);
    const name = view.name.replace(/\s+/g, " ").trim().slice(0, 60).trim();
    if (!name) throw new ContentFlurryError("CF-VIEW001");
    const views = this.views(p);
    this.host.tx(() => {
      views.remove({ type, principalId: p.id, name });
      const n = views.find({ query: { type, principalId: p.id } }).length;
      if (n >= mostViews) throw new ContentFlurryError("CF-VIEW002", { most: String(mostViews) });
      views.create({
        id: uuidv7(),
        principalId: p.id,
        type,
        name,
        query: view.query.slice(0, 1000),
        shared: view.shared,
      });
    });
  }

  /** Your own, or a shared one if your role may remove it. One that's gone already is fine. */
  remove(p: Principal, id: string): void {
    const views = this.views(p);
    // Someone else's own view isn't anyone's business, so it's as if it were gone.
    const row = views.find({
      query: [
        { id, principalId: p.id },
        { id, shared: true },
      ],
    })[0];
    // Named with whose it is, so removing someone else's is refused rather than quietly left.
    if (row) views.remove({ id, principalId: row.principalId });
  }

  private views(p: Principal) {
    return this.host.asPerson(p).content.savedViews;
  }
}
