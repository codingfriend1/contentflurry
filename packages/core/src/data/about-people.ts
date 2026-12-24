import {
  type ContentType,
  type ErasableField,
  erasableFields,
  settings,
} from "@contentflurry/schema";
import type { Database } from "./database.ts";

/**
 * Items that are about one person, such as orders (D-211, D-213). Their type marks the fields
 * about the person, one with their email address among them, and how long each has to be
 * kept. They're in that person's export. When the person is erased, or when the item hasn't changed
 * for as long as a field says, what's about them is taken out and the rest stays: what was bought,
 * when and for how much. A field that has to be kept longer, such as for tax law, goes after that.
 */
export interface KeptAbout {
  type: string;
  id: string;
  createdAt: string;
  updatedAt: string;
  data: Record<string, unknown>;
}

type Types = Readonly<Record<string, ContentType>>;

/** The items of a kind that's never published, which it keeps in a table of its own (D-255). */
export interface PlainItems {
  has(type: string): boolean;
  every(type: string): ({ id: string; data: Record<string, unknown> } & Ages)[];
  /** Empty these fields of an item. */
  scrub(type: string, id: string, fields: readonly string[]): void;
}

/** The types whose items are each about one person, as their plugin describes them. */
const aboutSomeone = (types: Types) =>
  Object.entries(types).flatMap(([type, def]) => {
    const about = erasableFields(def);
    return about ? [[type, about] as const] : [];
  });

/**
 * How long each field about a person is kept: as the owner chose, or else as its plugin starts with.
 * When a plugin's update doesn't fit what the owner chose, nothing outlasts the address, which is how
 * the rest is found.
 */
export function keptFields(db: Database, type: string, def: ContentType): ErasableField[] {
  const chosen = new Map(
    db.eraseRules
      .find({ type })
      .all()
      .map((r) => [r.field, r]),
  );
  // The address comes first.
  let longest = Number.POSITIVE_INFINITY;
  return (erasableFields(def)?.fields ?? []).map((start, i) => {
    const own = chosen.get(start.name);
    const least = own?.requiredPreservationDays ?? start.requiredPreservationDays;
    const most = Math.min(longest, own?.autoEraseAfterDays ?? start.autoEraseAfterDays);
    if (i === 0) longest = most;
    return {
      name: start.name,
      autoEraseAfterDays: most,
      requiredPreservationDays:
        least === settings.taxRecordPreservationDays ? least : Math.min(Number(least), most),
    };
  });
}

/** The items about whoever has this address, newest version of each. */
export function keptAbout(
  db: Database,
  plain: PlainItems,
  types: Types,
  email: string,
): KeptAbout[] {
  const address = email.trim().toLowerCase();
  return aboutSomeone(types).flatMap(([type, { emailField: field }]) =>
    plain.has(type)
      ? plain
          .every(type)
          .filter(
            (item) =>
              String(item.data[field] ?? "")
                .trim()
                .toLowerCase() === address,
          )
          .map((item) => ({ type, ...item }))
      : (
          db.ask(
            `SELECT d.id, d.created_at AS createdAt, d.updated_at AS updatedAt, v.data FROM documents d
         JOIN versions v ON v.id = COALESCE(d.draft_version_id, d.published_version_id)
         WHERE d.type = ? AND EXISTS (SELECT 1 FROM versions o WHERE o.document_id = d.id
           AND lower(trim(json_extract(o.data, ?))) = ?)
         ORDER BY d.created_at`,
            type,
            `$.${field}`,
            address,
          ) as { id: string; createdAt: string; updatedAt: string; data: string }[]
        ).map((row) => ({
          type,
          id: row.id,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          data: JSON.parse(row.data) as Record<string, unknown>,
        })),
  );
}

/**
 * Take fields out of an item, and out of every version of it, so no earlier version still has them.
 * Copies of it waiting to go to webhooks or plugins go too.
 */
export function scrubFields(
  db: Database,
  plain: PlainItems,
  { id, type }: { id: string; type: string },
  fields: readonly string[],
): void {
  if (!fields.length) return;
  if (plain.has(type)) plain.scrub(type, id, fields);
  const paths = fields.map((f) => `'$.${f.replaceAll("'", "''")}'`).join(", ");
  db.prepare(`UPDATE versions SET data = json_remove(data, ${paths}) WHERE document_id = ?`).run(
    id,
  );
  for (const sql of [
    "DELETE FROM webhook_deliveries WHERE json_extract(data, '$.id') = ?",
    "DELETE FROM plugin_jobs WHERE json_extract(data, '$.id') = ?",
  ])
    db.prepare(sql).run(id);
}

/** When an item is from and last changed, which is what its fields' days count from. */
export type Ages = { createdAt: string; updatedAt: string };
const daysBefore = (now: string, days: number) =>
  new Date(Date.parse(now) - days * 86_400_000).toISOString();

/** Whether a field was kept for as long as it has to be, even when someone asks to be erased. */
const mayGo = (
  { requiredPreservationDays }: ErasableField,
  item: Ages,
  now: string,
  taxYears: number,
) =>
  requiredPreservationDays === settings.taxRecordPreservationDays
    ? keptUntil(item.createdAt, taxYears) <= now
    : requiredPreservationDays === 0 ||
      item.updatedAt < daysBefore(now, Number(requiredPreservationDays));

/**
 * Items with something to erase: its days are over, or the person asked, and it no longer has to be
 * kept. One that's empty already isn't found again.
 */
export function dueToGo(
  db: Database,
  plain: PlainItems,
  types: Types,
  now: string,
  taxYears: number,
): { id: string; type: string; fields: string[] }[] {
  const due = new Map<string, { id: string; type: string; fields: string[] }>();
  for (const [type] of aboutSomeone(types))
    for (const field of keptFields(db, type, types[type] as ContentType)) {
      const cutoff = daysBefore(now, field.autoEraseAfterDays);
      const asked = new Set(
        db.eraseRequests
          .every()
          .all()
          .map((r) => r.documentId),
      );
      const found = plain.has(type)
        ? plain
            .every(type)
            .filter(
              (item) =>
                item.data[field.name] != null && (item.updatedAt < cutoff || asked.has(item.id)),
            )
        : db.ask<{ id: string } & Ages>(
            `SELECT d.id, d.created_at AS createdAt, d.updated_at AS updatedAt
         FROM documents d JOIN versions v ON v.id = COALESCE(d.draft_version_id, d.published_version_id)
         WHERE d.type = ? AND json_extract(v.data, ?) IS NOT NULL
         AND (d.updated_at < ? OR d.id IN (SELECT document_id FROM erase_requests))`,
            type,
            `$.${field.name}`,
            cutoff,
          );
      for (const item of found) {
        if (!mayGo(field, item, now, taxYears)) continue;
        const going = due.get(item.id) ?? { id: item.id, type, fields: [] };
        going.fields.push(field.name);
        due.set(item.id, going);
      }
    }
  return [...due.values()];
}

/**
 * Erase what's about someone in an item, now that they asked. What still has to be kept goes by itself
 * once it doesn't.
 */
export function eraseAsked(
  db: Database,
  plain: PlainItems,
  def: ContentType,
  item: { id: string; type: string } & Ages,
  now: string,
  taxYears: number,
): void {
  const fields = keptFields(db, item.type, def);
  const going = fields.filter((f) => mayGo(f, item, now, taxYears));
  scrubFields(
    db,
    plain,
    item,
    going.map((f) => f.name),
  );
  if (going.length < fields.length) db.eraseRequests.put({ documentId: item.id, at: now });
}

/**
 * Where a business keeps its records, and for how long the law there says to keep them (D-213). The
 * years count from the end of the year of the sale, which is the longest way any of these count.
 */
export const recordPlaces = {
  us: {
    name: "United States",
    years: 7,
    law: "https://www.irs.gov/businesses/small-businesses-self-employed/how-long-should-i-keep-records",
    note: "The IRS asks for 3 years in most cases and 7 for some, such as a bad debt, so 7 is safe.",
  },
  uk: {
    name: "United Kingdom",
    years: 6,
    law: "https://www.gov.uk/guidance/record-keeping-for-vat-notice-70021",
    note: "HMRC asks for 6 years.",
  },
  ca: {
    name: "Canada",
    years: 6,
    law: "https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/keeping-records/where-keep-your-records-long-request-permission-destroy-them-early.html",
    note: "The CRA asks for 6 years from the end of the year.",
  },
  au: {
    name: "Australia",
    years: 5,
    law: "https://www.ato.gov.au/businesses-and-organisations/preparing-lodging-and-paying/record-keeping-for-business/overview-of-record-keeping-rules-for-business/",
    note: "The ATO asks for 5 years. Companies keep financial records for 7 under ASIC's rules.",
  },
  de: {
    name: "Germany",
    years: 8,
    law: "https://www.gesetze-im-internet.de/ao_1977/__147.html",
    note: "§ 147 AO asks for 8 years for receipts and invoices since 2025, and 10 for books and annual accounts.",
  },
  fr: {
    name: "France",
    years: 10,
    law: "https://bpifrance-creation.fr/encyclopedie/gerer-lentreprise/gestion-commerciale-administrative-documentaire/duree-conservation",
    note: "The Code de commerce (L123-22) asks for 10 years for accounting records and invoices.",
  },
} as const;
export type RecordPlace = keyof typeof recordPlaces | "other";
export const defaultRecordPlace: RecordPlace = "us";

/** The end of the year a record no longer has to be kept: years after the end of the year it's from. */
export const keptUntil = (createdAt: string, years: number): string =>
  new Date(Date.UTC(new Date(createdAt).getUTCFullYear() + years + 1, 0, 1)).toISOString();
