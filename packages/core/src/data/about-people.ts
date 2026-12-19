import type { TypeDef } from "@contentflurry/schema";
import type { Database } from "./database.ts";

/**
 * Items that are about one person, such as orders (D-211, D-213). Their type says which field has the
 * person's email address, which other fields are about them, and which of those the law needs on the
 * record. They're in that person's export. When the person is erased, or when the item hasn't changed
 * for as long as its type says, what's about them is taken out and the rest stays: what was bought,
 * when and for how much. Fields the law needs stay until the record no longer has to be kept.
 */
export interface KeptAbout {
  type: string;
  id: string;
  createdAt: string;
  data: Record<string, unknown>;
}

type Types = Readonly<Record<string, TypeDef>>;
type Personal = NonNullable<TypeDef["personal"]>;

const aboutSomeone = (types: Types) =>
  Object.entries(types).flatMap(([type, def]) =>
    def.personal ? [[type, def.personal] as const] : [],
  );

/** Every field that's about the person, the address first. */
export const personalFields = (p: Personal): string[] => [
  p.email,
  ...(p.fields ?? []).filter((f) => f !== p.email),
];

/** The fields that are about the person and that the law doesn't need on the record. */
const notForTax = (p: Personal): string[] =>
  personalFields(p).filter((f) => !(p.forTax ?? []).includes(f));

/** The items about whoever has this address, newest version of each. */
export function keptAbout(db: Database, types: Types, email: string): KeptAbout[] {
  const address = email.trim().toLowerCase();
  return aboutSomeone(types).flatMap(([type, { email: field }]) =>
    (
      db.ask(
        `SELECT d.id, d.created_at AS createdAt, v.data FROM documents d
         JOIN versions v ON v.id = COALESCE(d.draft_version_id, d.published_version_id)
         WHERE d.type = ? AND EXISTS (SELECT 1 FROM versions o WHERE o.document_id = d.id
           AND lower(trim(json_extract(o.data, ?))) = ?)
         ORDER BY d.created_at`,
        type,
        `$.${field}`,
        address,
      ) as { id: string; createdAt: string; data: string }[]
    ).map((row) => ({
      type,
      id: row.id,
      createdAt: row.createdAt,
      data: JSON.parse(row.data) as Record<string, unknown>,
    })),
  );
}

/**
 * Take fields out of every version of an item, so no earlier version still has them. Copies of it
 * waiting to go to webhooks or plugins go too.
 */
export function scrubFields(db: Database, id: string, fields: readonly string[]): void {
  if (!fields.length) return;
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

/**
 * Take what's about someone out of an item. What the law needs on the record is held until it no longer
 * has to be kept. Returns whether anything was held.
 */
export function anonymize(db: Database, def: TypeDef, id: string, at: string): boolean {
  const p = def.personal;
  if (!p) return false;
  scrubFields(db, id, notForTax(p));
  const held = (p.forTax ?? []).length > 0;
  if (held) db.heldForTax.put({ documentId: id, at });
  return held;
}

/** Items whose personal details haven't changed for as long as their type keeps them, and are still there. */
export function overdueAbout(
  db: Database,
  types: Types,
  now: string,
): { id: string; type: string }[] {
  return aboutSomeone(types).flatMap(([type, p]) => {
    const fields = notForTax(p);
    if (!fields.length) return [];
    // Still has something about the person: one taken out already isn't found again.
    const there = fields.map(() => "json_extract(v.data, ?) IS NOT NULL").join(" OR ");
    return db
      .ask<{ id: string }>(
        `SELECT d.id FROM documents d JOIN versions v ON v.id = COALESCE(d.draft_version_id, d.published_version_id)
         WHERE d.type = ? AND d.updated_at < ? AND (${there})`,
        type,
        new Date(Date.parse(now) - p.days * 86_400_000).toISOString(),
        ...fields.map((f) => `$.${f}`),
      )
      .map((d) => ({ id: d.id, type }));
  });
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
