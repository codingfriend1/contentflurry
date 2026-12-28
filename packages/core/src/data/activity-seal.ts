import { sign } from "@contentflurry/security";
import type { Database } from "./database.ts";

type Entry = NonNullable<ReturnType<Database["auditLog"]["first"]>>;

/** What checking the activity log found. */
export interface SealCheck {
  entries: number;
  /** Null when the log is as the site wrote it. Otherwise when the first entry is from that doesn't fit, if one is there to show. */
  broken: { at: string | null } | null;
}

/**
 * Shows when anything but the site changed the activity log (D-169). Each entry has a seal, made from
 * what it says, the seal before it and the site's secret, which isn't in the database. So an entry
 * that's changed, added, moved or taken out no longer fits. The end has a seal too, or the last
 * entries could go without a trace.
 *
 * Once something doesn't fit, it stays that way until the owner says they've seen it. Whoever has the
 * secret can make seals too, or put back an older copy of the whole database. The server log has each
 * entry's seal, to compare with.
 */
export class ActivitySeal {
  readonly #db: Database;
  readonly #key: string;

  constructor(db: Database, secret: string) {
    this.#db = db;
    this.#key = sign(secret, "activity");
  }

  /** Add an entry at the end, in the caller's transaction. Returns its seal. */
  add(entry: Omit<Entry, "seal">): string {
    const { start, entries } = this.#end();
    const fits = this.#endFits();
    const seal = this.#sealOf(this.#last() ?? start, entry);
    this.#db.auditLog.add({ ...entry, seal });
    // An end that didn't fit before mustn't start to.
    if (fits) this.#close(start, entries + 1);
    return seal;
  }

  check(): SealCheck {
    const { broken, entries } = this.#read();
    return { broken, entries };
  }

  #read(): SealCheck & { fitting: number } {
    let before = this.#end().start;
    let entries = 0;
    let fitting = 0;
    let broken: SealCheck["broken"] = null;
    for (const entry of this.#db.auditLog.every().each()) {
      entries++;
      if (entry.seal === this.#sealOf(before, entry)) fitting++;
      else broken ??= { at: entry.at };
      before = entry.seal;
    }
    if (!broken && (entries !== this.#end().entries || !this.#endFits())) broken = { at: null };
    return { entries, fitting, broken };
  }

  /** On a new server with a secret of its own nothing fits, so the log is taken as it came. */
  moveHere(): void {
    if (!this.#read().fitting) this.sealAgain();
  }

  /** Take out what's older than a moment. Returns how many entries went. */
  prune(before: string): number {
    const old = this.#db.auditLog.find({ at: { $lt: before } });
    const last = this.#db.ask<{ seal: string }>(
      "SELECT seal FROM audit_log WHERE at < ? ORDER BY rowid DESC LIMIT 1",
      before,
    )[0]?.seal;
    if (last === undefined) return 0;
    const fits = !this.check().broken;
    const removed = old.remove();
    if (fits) {
      this.#close(last, this.#end().entries - removed);
      // After the server's clock was wrong, what's old isn't all at the start.
      if (this.check().broken) this.sealAgain();
    }
    return removed;
  }

  /**
   * Let the site change entries itself, such as to take out who someone was. The log is sealed again
   * after it, unless something already didn't fit, because that has to stay visible.
   */
  rewrite(change: () => void): void {
    const fits = !this.check().broken;
    change();
    if (fits) this.sealAgain();
  }

  /** Take the log as it is now. */
  sealAgain(): void {
    let before = "";
    const all = this.#db.auditLog.every().all();
    for (const entry of all) {
      const seal = this.#sealOf(before, entry);
      if (seal !== entry.seal) this.#db.auditLog.find({ id: entry.id }).set({ seal });
      before = seal;
    }
    this.#close("", all.length);
  }

  #last(): string | undefined {
    return this.#db.ask<{ seal: string }>(
      "SELECT seal FROM audit_log ORDER BY rowid DESC LIMIT 1",
    )[0]?.seal;
  }

  /** `start` is the seal of the last entry that was taken out for its age. */
  #end() {
    return this.#db.activityEnd.get() ?? { start: "", entries: 0, seal: "" };
  }

  #endFits(): boolean {
    const { start, entries, seal } = this.#end();
    if (seal) return seal === this.#endSeal(start, entries);
    // A new site has no end yet. One with content has, because writing it left an entry.
    return this.#last() === undefined && !this.#db.versions.any();
  }

  #close(start: string, entries: number): void {
    this.#db.activityEnd.save({ start, entries, seal: this.#endSeal(start, entries) });
  }

  #endSeal(start: string, entries: number): string {
    return sign(this.#key, JSON.stringify(["end", start, this.#last() ?? start, entries]));
  }

  #sealOf(before: string, e: Omit<Entry, "seal">): string {
    const { id, at, principalId, forId = null, action, target, summary, ip = null } = e;
    return sign(
      this.#key,
      JSON.stringify([before, id, at, principalId, forId, action, target, summary, ip]),
    );
  }
}
