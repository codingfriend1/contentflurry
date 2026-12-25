import { type FieldDef, linksTo } from "../schema/define.ts";

/*
 * The parts of a form for one record of a collection, decided from the collections' descriptions:
 * its fields under their headings, the fields that link to other records, the records elsewhere that
 * link to it, and the sections its collection has besides (publishing, who can see it, languages).
 */

export interface FormCollection {
  fields: Readonly<Record<string, FieldDef>>;
  /** It has drafts, publishing and versions. */
  drafts?: boolean;
  /** Each record can be in several languages. */
  languages?: boolean;
  /** Each record can be for some people only. */
  audience?: boolean;
}

/** A field of another collection that links to records of this one. */
export interface LinkedFrom {
  collection: string;
  field: string;
  /** Each record there can link to several. */
  many: boolean;
  /** It links to this collection only, so a list of them can be filtered by one record. */
  only: boolean;
}

export interface Form {
  /** Fields under the headings they ask for (`group`), in order. The ones without come first. */
  groups: { heading: string; fields: string[] }[];
  /** The fields that link to other records, for a Links section. */
  links: string[];
  /** What links to records of this collection. */
  linkedFrom: LinkedFrom[];
  publishing: boolean;
  languages: boolean;
  audience: boolean;
}

/** The parts of a form for a record of `name`, among all the collections. */
export function formOf(
  name: string,
  collections: Readonly<Record<string, FormCollection>>,
  shown: (field: string) => boolean = () => true,
): Form {
  const own = collections[name];
  if (!own) throw new Error(`There's no collection called ${name}`);
  const names = Object.keys(own.fields).filter(shown);
  const groups = new Map<string, string[]>([["", []]]);
  for (const field of names) {
    const heading = own.fields[field]?.group ?? "";
    groups.set(heading, [...(groups.get(heading) ?? []), field]);
  }
  const linkedFrom = Object.entries(collections).flatMap(([collection, def]) =>
    Object.entries(def.fields).flatMap(([field, f]) =>
      f.kind === "reference" && linksTo(f).includes(name)
        ? [{ collection, field, many: Boolean(f.many), only: linksTo(f).length === 1 }]
        : [],
    ),
  );
  return {
    groups: [...groups]
      .filter(([, fields]) => fields.length)
      .map(([heading, fields]) => ({ heading, fields })),
    links: names.filter((field) => own.fields[field]?.kind === "reference"),
    linkedFrom,
    publishing: Boolean(own.drafts),
    languages: Boolean(own.languages),
    audience: Boolean(own.audience),
  };
}
