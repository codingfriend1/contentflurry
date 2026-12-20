import type { TypeDef } from "@contentflurry/schema";
import type { Principal } from "../access/principal.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import {
  anonymize,
  defaultRecordPlace,
  keptAbout,
  keptUntil,
  overdueAbout,
  personalFields,
  type RecordPlace,
  recordPlaces,
  scrubFields,
} from "./about-people.ts";
import type { BrokerHost } from "./members.ts";

/** Who removes what's been kept long enough, in the activity log. */
const keeping: Principal = {
  id: "system:keeping",
  kind: "system",
  name: "Keeping",
  permissions: [],
};

export interface AboutHost extends BrokerHost {
  types: Record<string, TypeDef>;
  changed(tags: string[]): void;
}

interface RecordHost extends AboutHost {
  one(type: string): string;
  erase(run: () => void): void;
  /** Nobody keeps this address any more. */
  forgotten(email: string): void;
}

/** Records about people in what plugins keep, such as orders, and how long the law says to keep them (D-211, D-213). */
export class Records {
  private readonly host: RecordHost;

  constructor(host: RecordHost) {
    this.host = host;
  }

  /** Where the business keeps its records, and how long the law there says to keep them. */
  get(): { place: RecordPlace; years: number } {
    const row = this.host.db.recordSettings.get();
    const place = (row?.place ?? defaultRecordPlace) as RecordPlace;
    return {
      place,
      years: row?.years ?? (place === "other" ? 10 : recordPlaces[place].years),
    };
  }

  /** Choose where, and for how many years records the law needs are kept after someone is erased. */
  save(p: Principal, place: RecordPlace, years: number): void {
    this.host.allow(p, { can: "write", table: "settings", to: "choose how long records are kept" });
    if (place !== "other" && !Object.hasOwn(recordPlaces, place))
      throw new ContentFlurryError("CF-MEM009", { reason: "choose a place from the list" });
    if (!Number.isInteger(years) || years < 1 || years > 30)
      throw new ContentFlurryError("CF-MEM009", {
        reason: "use a whole number of years from 1 to 30",
      });
    this.host.change(() => {
      this.host.db.recordSettings.save({ place, years });
      this.host.audit(
        p,
        "settings.records",
        "records",
        `Records the law needs are kept ${years} years`,
      );
    });
  }

  /**
   * Someone asked to be forgotten who may never have joined, such as a guest who bought something.
   * Takes what's about them out of what plugins keep. Returns how many items it changed.
   */
  forget(p: Principal, email: string): number {
    this.host.allow(p, { can: "write", table: "settings", to: "erase what's kept about someone" });
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))
      throw new ContentFlurryError("CF-MEM009", { reason: "use an email address" });
    let n = 0;
    this.host.erase(() => {
      n = anonymizeAbout(this.host, address);
      this.host.db.pluginMail.find({ email: address }).remove();
      this.host.forgotten(address);
      this.host.audit(
        p,
        "person.forget",
        "records",
        `Took someone's details out of ${n} ${n === 1 ? "item" : "items"}`,
      );
    });
    return n;
  }

  /**
   * Take personal details out of items their type keeps them no longer, and release what the law no
   * longer needs from items about people who were erased.
   */
  prune(): number {
    const due = overdueAbout(this.host.db, this.host.types, this.host.now());
    const { years } = this.get();
    const now = this.host.now();
    const released = this.host.db.heldForTax
      .every()
      .all()
      .flatMap((h) => {
        const row = this.host.db.documents.find({ id: h.documentId }).first();
        if (!row) return [{ id: h.documentId, type: "" }];
        return keptUntil(row.createdAt, years) <= now ? [{ id: row.id, type: row.type }] : [];
      });
    if (due.length || released.length)
      this.host.erase(() => {
        for (const { id, type } of due) {
          const def = this.host.types[type];
          if (def) anonymize(this.host.db, def, id, now);
          this.host.audit(
            keeping,
            "content.expire",
            id,
            `Took the personal details out of a ${this.host.one(type)} kept as long as its kind says`,
          );
        }
        for (const { id, type } of released) {
          const personal = this.host.types[type]?.personal;
          if (personal) scrubFields(this.host.db, id, personalFields(personal));
          this.host.db.heldForTax.find({ documentId: id }).remove();
          if (type)
            this.host.audit(
              keeping,
              "content.expire",
              id,
              `Took out the details the law needed on a ${this.host.one(type)} for ${years} years`,
            );
        }
      });
    for (const { id, type } of [...due, ...released])
      if (type) this.host.changed([`doc:${id}`, `type:${type}`]);
    return due.length + released.length;
  }
}

/** Take what's about whoever has this address out of every item about them. Doesn't check who asks. */
export function anonymizeAbout(host: AboutHost, email: string, only?: readonly string[]): number {
  const items = keptAbout(host.db, host.types, email).filter(
    ({ type }) => !only || only.includes(type),
  );
  for (const { id, type } of items) {
    const def = host.types[type];
    if (def) anonymize(host.db, def, id, host.now());
    host.changed([`doc:${id}`, `type:${type}`]);
  }
  return items.length;
}
