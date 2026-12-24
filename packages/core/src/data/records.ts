import {
  type ContentType,
  type ErasableField,
  erasableFields,
  erasableProblem,
  settings,
} from "@contentflurry/schema";
import type { Principal } from "../access/principal.ts";
import { part } from "../collections/settings.ts";
import { ContentFlurryError } from "../errors/content-flurry-error.ts";
import {
  defaultRecordPlace,
  dueToGo,
  eraseAsked,
  keptAbout,
  keptFields,
  type PlainItems,
  type RecordPlace,
  recordPlaces,
  scrubFields,
} from "./about-people.ts";
import type { Data } from "./broker/types.ts";
import type { BrokerHost } from "./members.ts";

/** Who removes what's been kept long enough, in the activity log. */
const keeping: Principal = {
  id: "system:keeping",
  kind: "system",
  name: "Keeping",
  permissions: [],
};

export interface AboutHost extends BrokerHost {
  types: Record<string, ContentType>;
  plain: PlainItems & {
    kept(type: string, id: string): { data: Data } | null;
    typeOf(id: string): string | null;
  };
  changed(tags: string[]): void;
}

interface RecordHost extends AboutHost {
  one(type: string): string;
  erase(run: () => void): void;
  /** Nobody keeps this address any more. */
  forgotten(email: string): void;
}

/** Where the business keeps its records, and for how many years the law there says to. */
function recordRules(db: BrokerHost["db"]): { place: RecordPlace; years: number } {
  const row = part(db, "records").get();
  const place = (row?.place ?? defaultRecordPlace) as RecordPlace;
  return {
    place,
    years: row?.years ?? (place === "other" ? 10 : recordPlaces[place].years),
  };
}

/** Records about people in what plugins keep, such as orders, and how long the law says to keep them (D-211, D-213). */
export class Records {
  private readonly host: RecordHost;

  constructor(host: RecordHost) {
    this.host = host;
  }

  /** Where the business keeps its records, and how long the law there says to keep them. */
  get(): { place: RecordPlace; years: number } {
    return recordRules(this.host.db);
  }

  /** Choose where, and for how many years records the law needs are kept after someone is erased. */
  save(p: Principal, place: RecordPlace, years: number): void {
    const records = part(this.host.asPerson(p).content.settings, "records");
    records.checkChange();
    if (place !== "other" && !Object.hasOwn(recordPlaces, place))
      throw new ContentFlurryError("CF-MEM009", { reason: "choose a place from the list" });
    if (!Number.isInteger(years) || years < 1 || years > 30)
      throw new ContentFlurryError("CF-MEM009", {
        reason: "use a whole number of years from 1 to 30",
      });
    this.host.change(() => {
      records.save({ place, years });
      this.host.audit(
        p,
        "settings.records",
        "records",
        `Records the law needs are kept ${years} years`,
      );
    });
  }

  /** How long each field about a person is kept, for every type that has some. */
  kept(): { type: string; changed: boolean; fields: ErasableField[] }[] {
    const { db, types } = this.host;
    return Object.entries(types).flatMap(([type, def]) => {
      const fields = keptFields(db, type, def);
      return fields.length ? [{ type, changed: db.eraseRules.find({ type }).any(), fields }] : [];
    });
  }

  /** Choose how long the fields about a person are kept, or with null go back to what the plugin starts with. */
  keep(p: Principal, type: string, fields: readonly ErasableField[] | null): void {
    this.host.allow(p, "choose how long details are kept");
    const def = this.host.types[type];
    const starts = def && erasableFields(def)?.fields;
    if (!starts)
      throw new ContentFlurryError("CF-MEM009", { reason: `nothing in ${type} is about a person` });
    const chosen = fields ?? [];
    const wrong = erasableProblem({
      ...def.fields,
      ...Object.fromEntries(
        chosen.map(({ name, autoEraseAfterDays, requiredPreservationDays }) => [
          name,
          {
            ...(def.fields[name] ?? { kind: "text" }),
            eraseOnRequest: true,
            requiredPreservationDays: requiredPreservationDays,
            autoEraseAfterDays,
          } as ContentType["fields"][string],
        ]),
      ),
    });
    const strange = chosen.find(({ name }) => !starts.some((s) => s.name === name));
    if (wrong || strange)
      throw new ContentFlurryError("CF-MEM009", {
        reason: wrong?.message ?? `${strange?.name} isn't about a person`,
      });
    this.host.change(() => {
      const { eraseRules } = this.host.db;
      eraseRules.find({ type }).remove();
      for (const { name, autoEraseAfterDays, requiredPreservationDays } of chosen) {
        const start = starts.find((s) => s.name === name);
        // What's the same follows the plugin, also when an update changes it.
        if (
          start?.autoEraseAfterDays !== autoEraseAfterDays ||
          start.requiredPreservationDays !== requiredPreservationDays
        )
          eraseRules.add({
            type,
            field: name,
            autoEraseAfterDays,
            requiredPreservationDays: String(requiredPreservationDays),
          });
      }
      this.host.audit(
        p,
        "settings.records",
        `type:${type}`,
        fields
          ? `Chose how long details in every ${this.host.one(type)} are kept: ${chosen.map((f) => `${f.name} ${f.autoEraseAfterDays} days${f.requiredPreservationDays === 0 ? "" : `, at least ${f.requiredPreservationDays === settings.taxRecordPreservationDays ? "as long as tax law requires" : f.requiredPreservationDays}`}`).join("; ")}`
          : `Went back to how long its plugin keeps details in every ${this.host.one(type)}`,
      );
    });
  }

  /**
   * Someone asked to be forgotten who may never have joined, such as a guest who bought something.
   * Takes what's about them out of what plugins keep. Returns how many items it changed.
   */
  forget(p: Principal, email: string): number {
    this.host.able(p, "people.forget");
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

  /** Erase what was kept long enough, and what someone asked to erase that no longer has to be kept. */
  prune(): number {
    const { db, types } = this.host;
    const { plain } = this.host;
    const due = dueToGo(db, plain, types, this.host.now(), recordRules(db).years);
    if (due.length)
      this.host.erase(() => {
        for (const { id, type, fields } of due) {
          scrubFields(db, plain, { id, type }, fields);
          this.host.audit(
            keeping,
            "content.expire",
            id,
            `Erased ${fields.join(", ")} in a ${this.host.one(type)}, kept as long as its kind says`,
          );
        }
      });
    for (const { documentId: id } of db.eraseRequests.every().all()) {
      const plainType = plain.typeOf(id);
      if (plainType) {
        const data = plain.kept(plainType, id)?.data;
        const def = types[plainType];
        const left =
          data && def && erasableFields(def)?.fields.some(({ name }) => data[name] != null);
        if (!left) db.eraseRequests.find({ documentId: id }).remove();
        continue;
      }
      const row = db.documents.find({ id }).first();
      const version = row?.draftVersionId ?? row?.publishedVersionId;
      const data = version ? db.versions.find({ id: version }).first()?.data : undefined;
      // A plugin that's off for now has no types here, so its requests wait for it.
      const def = row && types[row.type];
      const left =
        row && (!def || erasableFields(def)?.fields.some(({ name }) => data?.[name] != null));
      if (!left) db.eraseRequests.find({ documentId: id }).remove();
    }
    for (const { id, type } of due) this.host.changed([`doc:${id}`, `type:${type}`]);
    return due.length;
  }
}

/** Take what's about whoever has this address out of every item about them. Doesn't check who asks. */
export function anonymizeAbout(host: AboutHost, email: string, only?: readonly string[]): number {
  const items = keptAbout(host.db, host.plain, host.types, email).filter(
    ({ type }) => !only || only.includes(type),
  );
  const { years } = recordRules(host.db);
  for (const item of items) {
    const def = host.types[item.type];
    if (def) eraseAsked(host.db, host.plain, def, item, host.now(), years);
    host.changed([`doc:${item.id}`, `type:${item.type}`]);
  }
  return items.length;
}
