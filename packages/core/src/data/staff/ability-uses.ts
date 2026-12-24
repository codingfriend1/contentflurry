import type { Cap, Use } from "@contentflurry/authorization";
import type { Principal } from "../../access/principal.ts";
import type { Database } from "../database.ts";

/** A month is the longest a cap counts, so older uses are let go. */
const keptDays = 31;

/**
 * How often each ability was used, and how much it moved, so a cap such as "20 a day for each
 * person" can be counted. Only uses that a cap counts are kept.
 */
export class AbilityUses {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Keep one use, and let go of those no cap counts any more. */
  record(p: Principal, ability: string, use: Omit<Use, "at">, now: Date): void {
    this.db.abilityUses.add({
      id: crypto.randomUUID(),
      ability,
      principalId: p.id,
      at: now.toISOString(),
      count: use.count ?? 1,
      // Kept in hundredths, so sums of money don't drift.
      amount: use.amount ? Math.round(use.amount.amount * 100) : null,
      currency: use.amount?.currency ?? null,
    });
    this.db.abilityUses
      .find({ at: { $lt: new Date(now.getTime() - keptDays * 86_400_000).toISOString() } })
      .remove();
  }

  /** How much of a cap is used up: a count, or an amount in the cap's currency. */
  used(p: Principal, ability: string, cap: Cap, now: Date): number {
    const hours = { hour: 1, day: 24, month: 24 * 30, each: 0 }[cap.per];
    const since = new Date(now.getTime() - hours * 3_600_000).toISOString();
    const uses = this.db.abilityUses
      .find({
        ability,
        at: { $gte: since },
        ...(cap.each === "person" ? { principalId: p.id } : {}),
      })
      .all();
    return cap.count !== undefined
      ? uses.reduce((sum, u) => sum + u.count, 0)
      : uses
          .filter((u) => u.currency === cap.currency)
          .reduce((sum, u) => sum + (u.amount ?? 0) / 100, 0);
  }
}
