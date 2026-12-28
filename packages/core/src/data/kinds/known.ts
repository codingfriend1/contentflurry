import { type ContentType, linksTo, type PluginContentType } from "@contentflurry/schema";
import type { z } from "zod";
import { ContentFlurryError } from "../../errors/content-flurry-error.ts";
import type { Data, DocRow } from "../broker/types.ts";
import type { Database } from "../database.ts";
import { renameType } from "../fit-content.ts";
import type { BrokerHost } from "../members.ts";
import type { CustomField } from "./fields.ts";

/** What the site knows about its kinds of content while it runs. All the subjects here share one. */
export interface KnownKinds {
  /** Every kind there is, with the fields it has now. */
  readonly types: Record<string, ContentType>;
  /** What each kind a site can add fields to comes with. */
  readonly own: Map<string, ContentType["fields"]>;
  /** The ones this site made. */
  readonly made: Set<string>;
  /** The ones plugins bring, as they describe them. */
  readonly plugin: Map<string, PluginContentType>;
  /** The ones only a plugin reads and writes. */
  readonly collected: Set<string>;
  /** Fields that were added and removed again. */
  readonly removed: Map<string, ReadonlySet<string>>;
  /** Where each kind's pages are unless the owner chose otherwise. */
  readonly usualPrefixes: Map<string, string>;
  readonly validators: Map<string, { full: z.ZodObject; draft: z.ZodObject }>;
}

export interface KindHost extends BrokerHost {
  known: KnownKinds;
  typeDef(type: string): ContentType;
  one(type: string): string;
  titleOf(type: string): string;
  /** Say what's different now, so pages are drawn again. */
  changed(tags: string[]): void;
  indexAll(types?: string[]): void;
  /** Give a kind the address the owner chose for it. */
  addressed(type: string, def: ContentType): ContentType;
  chosenPrefixes(): Map<string, string>;
  forgetPrefixes(): void;
  /** Whether anything of a kind is kept, as content or in the table of a kind that's never published. */
  holdsAny(type: string): boolean;
}

/** An item, with all its versions. */
export interface Item {
  row: DocRow;
  versions: { id: string; data: Data }[];
}

export const itemsOf = (db: Database, type: string): Item[] =>
  db.documents
    .find({ type })
    .all()
    .map((row) => ({ row, versions: db.versions.find({ documentId: row.id }).all() }));

/** The fields this site added, in their order, with the ones that were removed. */
export const savedFields = (db: Database, type?: string): CustomField[] =>
  db.customFields
    .oldest("position")
    .all()
    .filter((f) => !type || f.type === type)
    .map(({ position: _, ...field }) => field);

/** After the ones there are. */
export const nextFieldPosition = (db: Database): number =>
  (db.customFields.newest("position").first()?.position ?? 0) + 1;

export function checkMade({ made }: KnownKinds, type: string): void {
  if (!made.has(type))
    throw new ContentFlurryError("CF-DOC005", { type, known: [...made].join(", ") });
}

/** Whether a field that nobody can change in the admin links to this type, as a post does to categories. */
export function linkedInCode({ db, known }: KindHost, type: string): boolean {
  const added = new Set(savedFields(db).map((f) => `${f.type}/${f.name}`));
  return Object.entries(known.types).some(
    ([from, def]) =>
      from !== type &&
      Object.entries(def.fields).some(
        ([name, f]) =>
          f.kind === "reference" && linksTo(f).includes(type) && !added.has(`${from}/${name}`),
      ),
  );
}

/** Have the fields that link to one kind of content link to another. */
export function relink(db: Database, from: string, to: string): void {
  for (const { type, name, field } of savedFields(db))
    if (field.kind === "reference" && field.to === from)
      db.customFields.find({ type, name }).set({ field: { ...field, to } });
}

/** Nothing names it any more, so one made later with the same name starts closed. */
export function forgetKind(db: Database, type: string): void {
  db.customTypes.find({ type }).remove();
  db.customFields.find({ type }).remove();
  db.addresses.find({ type }).remove();
  renameType(db, type, null);
}
