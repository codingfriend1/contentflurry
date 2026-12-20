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
    const rows = this.host.db.ask<{
      id: string;
      principalId: string;
      name: string;
      query: string;
      shared: number;
    }>(
      "SELECT id, principal_id, name, query, shared FROM saved_views WHERE type = ? AND (principal_id = ? OR shared = 1) ORDER BY shared, id",
      type,
      p.id,
    );
    const manages = this.host.managesPeople(p);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      query: r.query,
      shared: r.shared === 1,
      mine: r.principalId === p.id || manages,
    }));
  }

  /** Keep a view. One of theirs with the same name is replaced. Opening it never shows more than the list itself would. */
  save(p: Principal, type: string, view: { name: string; query: string; shared: boolean }): void {
    this.host.typeDef(type);
    this.host.allow(p, { can: "anyone", to: "save a view", person: true });
    this.host.mayList(p, type);
    const name = view.name.replace(/\s+/g, " ").trim().slice(0, 60).trim();
    if (!name) throw new ContentFlurryError("CF-VIEW001");
    this.host.tx(() => {
      this.host.db.savedViews.find({ type, principalId: p.id, name }).remove();
      const n = this.host.db.savedViews.find({ type, principalId: p.id }).count();
      if (n >= mostViews) throw new ContentFlurryError("CF-VIEW002", { most: String(mostViews) });
      this.host.db.savedViews.add({
        id: uuidv7(),
        principalId: p.id,
        type,
        name,
        query: view.query.slice(0, 1000),
        shared: view.shared,
      });
    });
  }

  /** Your own, or a shared one if you manage people. One that's gone already is fine. */
  remove(p: Principal, id: string): void {
    const row = this.host.db.savedViews.find({ id }).first();
    if (!row) return;
    if (row.principalId !== p.id) {
      // Someone else's own view isn't anyone's business.
      if (!row.shared) return;
      this.host.allow(p, { can: "write", table: "people", to: "remove a view someone shared" });
    }
    this.host.db.savedViews.find({ id }).remove();
  }
}
